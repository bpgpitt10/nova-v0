import { confidenceConfig } from '../lib/confidenceConfig'
import type { ModeledAimSample } from './aimOutcomeSampling'
import type { DecisionRiskProfile } from './decisionRiskProfile'
import {
  evaluateCandidateNextStateValue,
  type CandidateNextStateValue,
} from './nextStateValue'

export type AimDecisionPolicy = {
  /**
   * Candidates within this absolute catastrophe-probability margin of the
   * safest authoritative choice may compete on expected future strokes.
   *
   * Default: no guardrail (Infinity). Water and penalty landings are already
   * charged their penalty stroke and relief lie in expected future strokes; a
   * hard cutoff on top of that rejected the lowest-strokes club whenever it
   * carried ~2 points more water than the safest one (e.g. Driver over a 5i on a
   * 186-yd par 3, giving up 1.2 strokes). A finite value restores the old cutoff.
   */
  catastropheToleranceAboveBest: number
  /** @deprecated Next-state value replaces target-fit carry gating. Retained for API compatibility. */
  carryGapToleranceAboveBestYds: number
  /**
   * @deprecated A hard authoritative-support cliff is intentionally no longer
   * used for club ranking. Retained for compatibility with older callers.
   */
  minimumAuthoritativeSupportShots: number
  /**
   * Below this support, a club remains visible but cannot outrank a comparison-
   * ready alternative. This is a cold-start floor, not a maturity threshold.
   */
  minimumComparisonSupportShots?: number
  /**
   * Even equally confident models should not flip recommendations over a few
   * thousandths of a stroke. Retained as the toss-up/decision-strength band.
   */
  evIndifferenceBaseStrokes?: number
  /**
   * Maximum uncertainty penalty, in strokes, applied to a zero-confidence club
   * model. The penalty scales linearly to zero at 100% model confidence.
   */
  confidenceIndifferenceMaxStrokes?: number
}

export const DEFAULT_AIM_DECISION_POLICY: AimDecisionPolicy = {
  catastropheToleranceAboveBest: Number.POSITIVE_INFINITY,
  carryGapToleranceAboveBestYds: 12,
  minimumAuthoritativeSupportShots: 5,
  minimumComparisonSupportShots: confidenceConfig.insufficientData.minIncludedShots,
  evIndifferenceBaseStrokes: 0.015,
  confidenceIndifferenceMaxStrokes: 0.10,
}

export type RiskRankableAim = {
  aimOffsetYds: number
  riskProfile: DecisionRiskProfile | null
  /** Canonical deterministic core cloud. Used to compute next-shot state value. */
  modeledSamples?: readonly ModeledAimSample[]
  /** Optional precomputed value, useful for proofs and diagnostics. */
  stateValue?: CandidateNextStateValue | null
  /** Legacy V0 utility is diagnostic only and is never used for authoritative ranking. */
  score: number | null
}

export type RankedAimChoice<T extends RiskRankableAim> = {
  candidate: T
  rank: number
  withinCatastropheGuardrail: boolean
  decisionReason: string
}

export const nextStateValueForAimCandidate = (candidate: RiskRankableAim): CandidateNextStateValue | null => {
  if (typeof candidate.stateValue !== 'undefined') return candidate.stateValue
  if (!candidate.riskProfile || !candidate.modeledSamples) return null
  return evaluateCandidateNextStateValue(candidate.modeledSamples, candidate.riskProfile)
}

/** The candidate valued with GSPro's lie costs instead of the tour's (shadow only, never the pick). */
export const withSimStateValue = <T extends RiskRankableAim>(candidate: T): T => {
  const value = nextStateValueForAimCandidate(candidate)
  return {
    ...candidate,
    stateValue: value ? { ...value, expectedFutureStrokes: value.simExpectedFutureStrokes ?? null } : null,
  }
}

const compareAimValue = <T extends RiskRankableAim>(
  a: { candidate: T; stateValue: CandidateNextStateValue; risk: DecisionRiskProfile },
  b: { candidate: T; stateValue: CandidateNextStateValue; risk: DecisionRiskProfile },
) => {
  const aValue = a.stateValue.expectedFutureStrokes!
  const bValue = b.stateValue.expectedFutureStrokes!
  if (Math.abs(aValue - bValue) > 1e-9) return aValue - bValue
  if (Math.abs(a.risk.catastrophe - b.risk.catastrophe) > 1e-9) {
    return a.risk.catastrophe - b.risk.catastrophe
  }
  if (Math.abs(a.risk.unknown - b.risk.unknown) > 1e-9) return a.risk.unknown - b.risk.unknown
  return Math.abs(a.candidate.aimOffsetYds) - Math.abs(b.candidate.aimOffsetYds)
}

/**
 * Rank lateral aims for a single club.
 *
 * The authoritative objective is expected future strokes from the exact
 * distribution of next-shot states (water/penalty charged their stroke and
 * drop). An optional catastrophe guardrail applies only when the policy sets a
 * finite tolerance; the default has none. Success/severity and the legacy
 * V0 utility remain diagnostics only.
 */
export const rankRiskAwareAimCandidates = <T extends RiskRankableAim>(
  candidates: readonly T[],
  policy: AimDecisionPolicy = DEFAULT_AIM_DECISION_POLICY,
): RankedAimChoice<T>[] => {
  const evaluated = candidates.map((candidate) => ({
    candidate,
    risk: candidate.riskProfile,
    stateValue: nextStateValueForAimCandidate(candidate),
  }))
  const usable = evaluated.filter(
    (row): row is {
      candidate: T
      risk: DecisionRiskProfile
      stateValue: CandidateNextStateValue & { expectedFutureStrokes: number }
    } => row.risk != null && row.stateValue?.expectedFutureStrokes != null,
  )
  const unavailable = evaluated.filter(
    (row) => row.risk == null || row.stateValue?.expectedFutureStrokes == null,
  )

  if (usable.length === 0) {
    return [...evaluated]
      .sort((a, b) => {
        const aCat = a.risk?.catastrophe ?? Number.POSITIVE_INFINITY
        const bCat = b.risk?.catastrophe ?? Number.POSITIVE_INFINITY
        if (Math.abs(aCat - bCat) > 1e-9) return aCat - bCat
        const aUnknown = a.risk?.unknown ?? Number.POSITIVE_INFINITY
        const bUnknown = b.risk?.unknown ?? Number.POSITIVE_INFINITY
        if (Math.abs(aUnknown - bUnknown) > 1e-9) return aUnknown - bUnknown
        return Math.abs(a.candidate.aimOffsetYds) - Math.abs(b.candidate.aimOffsetYds)
      })
      .map((row, index) => ({
        candidate: row.candidate,
        rank: index + 1,
        withinCatastropheGuardrail: false,
        decisionReason: 'Next-state value unavailable; diagnostic risk ordering only. Recommendation is not authoritative.',
      }))
  }

  const minCatastrophe = Math.min(...usable.map((row) => row.risk.catastrophe))
  const guardrail = minCatastrophe + policy.catastropheToleranceAboveBest
  const safe = usable
    .filter((row) => row.risk.catastrophe <= guardrail + 1e-9)
    .sort(compareAimValue)
  const outside = usable
    .filter((row) => row.risk.catastrophe > guardrail + 1e-9)
    .sort((a, b) => {
      const catastropheDelta = a.risk.catastrophe - b.risk.catastrophe
      return Math.abs(catastropheDelta) > 1e-9 ? catastropheDelta : compareAimValue(a, b)
    })

  const rankedUsable: RankedAimChoice<T>[] = [...safe, ...outside].map((row, index) => ({
    candidate: row.candidate,
    rank: index + 1,
    withinCatastropheGuardrail: row.risk.catastrophe <= guardrail + 1e-9,
    decisionReason: index === 0
      ? Number.isFinite(policy.catastropheToleranceAboveBest)
        ? `Within ${(policy.catastropheToleranceAboveBest * 100).toFixed(0)} pts of the safest catastrophe rate; lowest expected future strokes (${row.stateValue.expectedFutureStrokes.toFixed(3)}) in the safe set.`
        : `Lowest expected future strokes (${row.stateValue.expectedFutureStrokes.toFixed(3)}).`
      : row.risk.catastrophe > guardrail + 1e-9
        ? 'Rejected by the catastrophe guardrail before next-state value comparison.'
        : `Alternative with higher expected future strokes (${row.stateValue.expectedFutureStrokes.toFixed(3)}).`,
  }))

  const unavailableRows: RankedAimChoice<T>[] = unavailable.map((row, index) => ({
    candidate: row.candidate,
    rank: rankedUsable.length + index + 1,
    withinCatastropheGuardrail: false,
    decisionReason: 'Next-state value unavailable for this aim; not eligible ahead of value-ready choices.',
  }))

  return [...rankedUsable, ...unavailableRows]
}

/**
 * Where the shot is played from, for the lay-up rules (layUpPick below). Every club's evaluation
 * carries the same context, so a ranking merged from several workers sees it too.
 */
export type ClubShotContext = {
  /** Yards from the ball to the pin. */
  toPinYds: number | null
  /** A tee shot on a par 3 (the hole's par, or a tee shot of 230 yd or less when the par isn't known). */
  par3Tee: boolean
  /** The lie, as the ranking's caller knows it (GSPro's when there is one): 'tee', 'fairway', 'rough', ... */
  lie?: string | null
}

export type ClubAimChoice<T extends RiskRankableAim> = {
  club: string
  shotContext?: ClubShotContext | null
  /** Retained for diagnostics; no longer a strategic ranking gate. */
  modeledCarryYds: number
  /** Retained for diagnostics; no longer a strategic ranking gate. */
  targetDistanceYds: number
  supportShots: number
  supportingSessions?: number
  bestCandidate: T | null
}

export type ClubDecisionStrength = 'clear' | 'lean' | 'toss-up' | 'provisional'

export type RankedClubAimChoice<T extends RiskRankableAim, C extends ClubAimChoice<T>> = {
  evaluation: C
  rank: number
  /** Compatibility field. Next-state V1 does not use target-fit gating. */
  targetFit: boolean
  withinCatastropheGuardrail: boolean
  decisionReason: string
  /** 0–1 confidence from the same shot/session evidence targets used elsewhere in Looper. */
  modelConfidence: number
  decisionStrength: ClubDecisionStrength
  /** Positive means this row's EV is worse than the raw lowest-EV safe option. */
  evDeltaToRawBest: number | null
  /** Raw expected strokes to hole out from the best aim's outcome distribution (null when unavailable). */
  expectedFutureStrokes: number | null
  /** The same with the model-confidence penalty the ranking actually compares. */
  confidenceAdjustedStrokes: number | null
  /** Probability of a catastrophe (penalty, OB, lost) at the best aim. */
  catastropheProbability: number | null
}

const policyMinimumComparisonSupport = (policy: AimDecisionPolicy) =>
  policy.minimumComparisonSupportShots ?? confidenceConfig.insufficientData.minIncludedShots

const policyBaseIndifference = (policy: AimDecisionPolicy) =>
  policy.evIndifferenceBaseStrokes ?? DEFAULT_AIM_DECISION_POLICY.evIndifferenceBaseStrokes!

const policyConfidenceIndifference = (policy: AimDecisionPolicy) =>
  policy.confidenceIndifferenceMaxStrokes ?? DEFAULT_AIM_DECISION_POLICY.confidenceIndifferenceMaxStrokes!

/**
 * Graduated evidence confidence. Five shots no longer flip a binary switch from
 * provisional to fully trusted. The existing Looper evidence targets are used:
 * 20 included shots and 3 supporting sessions, with the same 65/35 weighting.
 */
export const clubModelConfidence = (
  supportShots: number,
  supportingSessions = 1,
) => {
  const targetShots = Math.max(1, confidenceConfig.dataConfidence.targetIncludedShots)
  const targetSessions = Math.max(1, confidenceConfig.dataConfidence.targetSessions)
  const shotEvidence = Math.min(1, Math.max(0, supportShots) / targetShots)
  const sessionEvidence = Math.min(1, Math.max(0, supportingSessions) / targetSessions)
  return (
    shotEvidence * confidenceConfig.dataConfidence.shotEvidenceWeight +
    sessionEvidence * confidenceConfig.dataConfidence.sessionEvidenceWeight
  )
}

/**
 * Player-facing club decision score. Lower is better.
 *
 * The raw next-state expected strokes remain visible and untouched. We add a
 * linear uncertainty penalty of up to 0.100 strokes for an unsupported model,
 * tapering to zero at 100% model confidence. This is the exact score used to
 * order eligible clubs after the catastrophe and cold-start guardrails.
 */
export const confidenceAdjustedFutureStrokes = (
  expectedFutureStrokes: number,
  modelConfidence: number,
  policy: AimDecisionPolicy = DEFAULT_AIM_DECISION_POLICY,
) => {
  const confidence = Math.min(1, Math.max(0, modelConfidence))
  const maxPenalty = Math.max(0, policyConfidenceIndifference(policy))
  return expectedFutureStrokes + (1 - confidence) * maxPenalty
}

type ValueReadyClubRow<T extends RiskRankableAim, C extends ClubAimChoice<T>> = {
  evaluation: C
  candidate: T
  risk: DecisionRiskProfile
  stateValue: CandidateNextStateValue & { expectedFutureStrokes: number }
  modelConfidence: number
}

const rawValueCompare = <T extends RiskRankableAim, C extends ClubAimChoice<T>>(
  a: ValueReadyClubRow<T, C>,
  b: ValueReadyClubRow<T, C>,
) => {
  const valueDelta = a.stateValue.expectedFutureStrokes - b.stateValue.expectedFutureStrokes
  if (Math.abs(valueDelta) > 1e-9) return valueDelta
  const catastropheDelta = a.risk.catastrophe - b.risk.catastrophe
  if (Math.abs(catastropheDelta) > 1e-9) return catastropheDelta
  const unknownDelta = a.risk.unknown - b.risk.unknown
  if (Math.abs(unknownDelta) > 1e-9) return unknownDelta
  const confidenceDelta = b.modelConfidence - a.modelConfidence
  if (Math.abs(confidenceDelta) > 1e-9) return confidenceDelta
  return b.evaluation.supportShots - a.evaluation.supportShots
}

/**
 * How much worse a higher-confidence candidate may be on raw EV and still be
 * treated as a toss-up for decision-strength language. Ranking itself now uses
 * the explicit confidence-adjusted-strokes score exposed in Live Caddie.
 */
const indifferenceThresholdAgainstRawBest = <
  T extends RiskRankableAim,
  C extends ClubAimChoice<T>,
>(
  rawBest: ValueReadyClubRow<T, C>,
  challenger: ValueReadyClubRow<T, C>,
  policy: AimDecisionPolicy,
) => {
  const confidenceAdvantage = Math.max(0, challenger.modelConfidence - rawBest.modelConfidence)
  return (
    policyBaseIndifference(policy) +
    confidenceAdvantage * policyConfidenceIndifference(policy)
  )
}

const confidenceAwareSafeOrder = <
  T extends RiskRankableAim,
  C extends ClubAimChoice<T>,
>(
  rows: readonly ValueReadyClubRow<T, C>[],
  policy: AimDecisionPolicy,
) => [...rows].sort((a, b) => {
  const adjustedDelta =
    confidenceAdjustedFutureStrokes(
      a.stateValue.expectedFutureStrokes,
      a.modelConfidence,
      policy,
    ) -
    confidenceAdjustedFutureStrokes(
      b.stateValue.expectedFutureStrokes,
      b.modelConfidence,
      policy,
    )
  if (Math.abs(adjustedDelta) > 1e-9) return adjustedDelta
  return rawValueCompare(a, b)
})

/**
 * A lay-up needs a real reason (Brian, 11 Dec 2026: "The layups stuff is a real issue").
 *
 * Expected strokes from the sim are close for many clubs off a tee or from long range, and the
 * lowest number used to win by a few hundredths. In players' own rounds the long club is worth
 * more than the model gives it: the same players finished 0.32 strokes better with a wood off par
 * 4 and 5 tees than with an iron or hybrid (432 against 52 tee shots, 14 players, to 11 Dec; not
 * adjusted for how hard each hole was).
 *
 * Par 3 tees never lay up (Brian, 11 Dec: "the idea you'd layup 30 yards on a par 3 is insane. We
 * should NEVER do that."): see par3TeeOrder. Everywhere else, when the best club would stop well
 * short of the pin (a lay-up):
 * - Off a tee or the fairway, a close call goes long. A longer club within
 *   LAYUP_CLOSE_CALL_STROKES (0.15) of the pick, with no more than LAYUP_EXTRA_DISASTER (5 points) more water or
 *   out of bounds, is the pick (the longest such club that doesn't fly the pin by more than
 *   PAR3_REACH_LONG_YDS). From the rough the same, but never a wood
 *   (3W from the rough at 227 yd went fat twice at Big Met; that lay-up stays). From deep rough,
 *   sand or trees a chip-out stays a chip-out.
 */
export const LAYUP_SHORT_OF_PIN_YDS = 25
export const PAR3_REACH_SHORT_YDS = 20
export const PAR3_REACH_LONG_YDS = 25
export const LAYUP_CLOSE_CALL_STROKES = 0.15
export const LAYUP_EXTRA_DISASTER = 0.05

const isWood = (club: string) => /^(driver|mini driver|\d+w)$/i.test(club.trim())

type LayUpRow = {
  evaluation: { club: string; modeledCarryYds: number; shotContext?: ClubShotContext | null }
  stateValue: { expectedFutureStrokes: number }
  risk: { catastrophe: number }
}

export type LayUpPick<R> = { row: R; rule: 'close-call-goes-long'; from: R }

type Par3Fit = 'reaches' | 'short' | 'long'

/**
 * On a par 3 tee, where a club's carry (in today's conditions) leaves it against the pin: it
 * reaches from PAR3_REACH_SHORT_YDS short (short of a back pin is fine) to PAR3_REACH_LONG_YDS
 * past. Null when this isn't a par 3 tee shot.
 */
export const par3TeeFit = (
  evaluation: { modeledCarryYds: number; shotContext?: ClubShotContext | null },
): Par3Fit | null => {
  const context = evaluation.shotContext
  const toPin = context?.toPinYds
  if (!context?.par3Tee || toPin == null || !Number.isFinite(toPin) || !Number.isFinite(evaluation.modeledCarryYds)) return null
  if (evaluation.modeledCarryYds < toPin - PAR3_REACH_SHORT_YDS) return 'short'
  if (evaluation.modeledCarryYds > toPin + PAR3_REACH_LONG_YDS) return 'long'
  return 'reaches'
}

/**
 * Par 3 tees: the pick is never a lay-up. Clubs that reach the green come first, in the ranking's
 * own order (best expected strokes first), even a club with few shots behind it. When none
 * reaches, the club that gets closest is first: the longest of the short ones, then the shortest
 * of the long ones. Everything else follows the same way. Null when this isn't a par 3 tee shot.
 */
export const par3TeeOrder = <R extends { evaluation: { modeledCarryYds: number; shotContext?: ClubShotContext | null } }>(
  ranked: readonly R[],
): R[] | null => {
  if (!ranked.some((row) => par3TeeFit(row.evaluation) != null)) return null
  const fit = (row: R) => par3TeeFit(row.evaluation)
  const carry = (row: R) => row.evaluation.modeledCarryYds
  const reaching = ranked.filter((row) => fit(row) === 'reaches')
  const short = ranked.filter((row) => fit(row) === 'short').sort((a, b) => carry(b) - carry(a))
  const long = ranked.filter((row) => fit(row) === 'long').sort((a, b) => carry(a) - carry(b))
  const other = ranked.filter((row) => fit(row) == null)
  // With nothing that reaches, the closest miss goes first, short or long.
  const misses = [...short, ...long].sort((a, b) => {
    const toPin = a.evaluation.shotContext?.toPinYds ?? 0
    return Math.abs(carry(a) - toPin) - Math.abs(carry(b) - toPin)
  })
  return reaching.length > 0 ? [...reaching, ...short, ...long, ...other] : [...misses, ...other]
}

/** The row that should be the pick instead of `winner` (rows in ranked order), or null. */
export const layUpPick = <R extends LayUpRow>(winner: R | null, ranked: readonly R[]): LayUpPick<R> | null => {
  if (!winner) return null
  const context = ranked.find((row) => row.evaluation.shotContext)?.evaluation.shotContext ?? null
  const toPin = context?.toPinYds
  if (toPin == null || !Number.isFinite(toPin)) return null
  const carry = (row: R) => row.evaluation.modeledCarryYds
  if (!Number.isFinite(carry(winner)) || carry(winner) >= toPin - LAYUP_SHORT_OF_PIN_YDS) return null

  // Par 3 tees have their own rule (par3TeeOrder).
  if (context?.par3Tee) return null

  const lie = (context?.lie ?? '').toLowerCase()
  const fromRough = lie === 'rough'
  if (!['tee', 'fairway', 'rough'].includes(lie)) return null
  const longer = ranked
    .filter((row) => row !== winner
      && !(fromRough && isWood(row.evaluation.club))
      && carry(row) > carry(winner) + 5
      && carry(row) <= toPin + PAR3_REACH_LONG_YDS
      && row.stateValue.expectedFutureStrokes <= winner.stateValue.expectedFutureStrokes + LAYUP_CLOSE_CALL_STROKES + 1e-9
      && row.risk.catastrophe <= winner.risk.catastrophe + LAYUP_EXTRA_DISASTER + 1e-9)
    .sort((a, b) => carry(b) - carry(a))[0]
  return longer ? { row: longer, rule: 'close-call-goes-long', from: winner } : null
}

/**
 * Rank club + aim recommendations on the value of where the full shot
 * distribution leaves the player next.
 *
 * 1) Keep only truly cold-start clubs (<4 shots by default) behind comparison-ready clubs.
 * 2) Apply the catastrophe guardrail (only if the policy sets a finite tolerance; default none).
 * 3) Inside the safe set, calculate exact raw EV for every club.
 * 4) Add the graduated model-confidence uncertainty penalty and rank on the
 *    resulting confidence-adjusted strokes. The raw EV is never overwritten.
 * 5) A lay-up needs a real reason: a par 3 tee never lays up (par3TeeOrder), and
 *    elsewhere a close call goes to the longer club (layUpPick).
 *
 * There is intentionally no carry-gap/target-fit gate here. A Driver leaving
 * 175 yards and a 3W leaving 200 yards must be allowed to compete directly;
 * the next-state value function prices that difference instead of an arbitrary
 * distance-target heuristic.
 */
export const rankRiskAwareClubChoices = <
  T extends RiskRankableAim,
  C extends ClubAimChoice<T>,
>(
  evaluations: readonly C[],
  policy: AimDecisionPolicy = DEFAULT_AIM_DECISION_POLICY,
): RankedClubAimChoice<T, C>[] => {
  const comparisonReady = (evaluation: C) =>
    evaluation.supportShots >= policyMinimumComparisonSupport(policy)

  const evaluated = evaluations.map((evaluation) => {
    const candidate = evaluation.bestCandidate
    return {
      evaluation,
      candidate,
      risk: candidate?.riskProfile ?? null,
      stateValue: candidate ? nextStateValueForAimCandidate(candidate) : null,
      modelConfidence: clubModelConfidence(
        evaluation.supportShots,
        evaluation.supportingSessions ?? 1,
      ),
    }
  })
  const usable = evaluated.filter(
    (row): row is ValueReadyClubRow<T, C> =>
      row.candidate != null && row.risk != null && row.stateValue?.expectedFutureStrokes != null,
  )
  const unavailable = evaluated.filter(
    (row) => row.candidate == null || row.risk == null || row.stateValue?.expectedFutureStrokes == null,
  )

  if (usable.length === 0) {
    return [...evaluated]
      .sort((a, b) => Number(comparisonReady(b.evaluation)) - Number(comparisonReady(a.evaluation)))
      .map((row, index) => ({
        evaluation: row.evaluation,
        rank: index + 1,
        targetFit: false,
        withinCatastropheGuardrail: false,
        decisionReason: 'Next-state value unavailable; no authoritative club recommendation.',
        modelConfidence: row.modelConfidence,
        decisionStrength: 'provisional',
        evDeltaToRawBest: null,
        expectedFutureStrokes: row.stateValue?.expectedFutureStrokes ?? null,
        confidenceAdjustedStrokes: null,
        catastropheProbability: row.risk?.catastrophe ?? null,
      }))
  }

  const ready = usable.filter((row) => comparisonReady(row.evaluation))
  const comparisonPool = ready.length > 0 ? ready : usable
  const coldStart = ready.length > 0
    ? usable.filter((row) => !comparisonReady(row.evaluation))
    : []

  const minCatastrophe = Math.min(...comparisonPool.map((row) => row.risk.catastrophe))
  const catastropheGuardrail = minCatastrophe + policy.catastropheToleranceAboveBest

  const safePool = comparisonPool.filter(
    (row) => row.risk.catastrophe <= catastropheGuardrail + 1e-9,
  )
  const rawBestSafe = [...safePool].sort(rawValueCompare)[0] ?? null
  const safe = confidenceAwareSafeOrder(safePool, policy)
  const catastropheRejected = comparisonPool
    .filter((row) => row.risk.catastrophe > catastropheGuardrail + 1e-9)
    .sort((a, b) => {
      const catastropheDelta = a.risk.catastrophe - b.risk.catastrophe
      return Math.abs(catastropheDelta) > 1e-9
        ? catastropheDelta
        : confidenceAwareSafeOrder([a, b], policy)[0] === a ? -1 : 1
    })
  coldStart.sort((a, b) => {
    const ordered = confidenceAwareSafeOrder([a, b], policy)
    return ordered[0] === a ? -1 : 1
  })

  const layUp = layUpPick(safe[0] ?? null, safe)
  const safeOrdered = layUp ? [layUp.row, ...safe.filter((row) => row !== layUp.row)] : safe
  const modelOrder = [...safeOrdered, ...catastropheRejected, ...coldStart]
  const par3Order = par3TeeOrder(modelOrder)
  const rankedUsable = par3Order ?? modelOrder
  // The club the numbers alone liked, when a par 3 sends the pick to the green instead.
  const par3From = par3Order && par3Order[0] !== modelOrder[0] ? modelOrder[0] ?? null : null
  const winner = rankedUsable[0] ?? null
  const rawBestValue = rawBestSafe?.stateValue.expectedFutureStrokes ?? null

  const safeIndifferencePeers = winner && rawBestSafe
    ? safePool.filter((row) => {
        if (row === winner) return false
        const lower = row.stateValue.expectedFutureStrokes <= winner.stateValue.expectedFutureStrokes
          ? row
          : winner
        const higher = lower === row ? winner : row
        const gap = higher.stateValue.expectedFutureStrokes - lower.stateValue.expectedFutureStrokes
        return gap <= indifferenceThresholdAgainstRawBest(lower, higher, policy) + 1e-9
      })
    : []

  const winnerStrength: ClubDecisionStrength = !winner
    ? 'provisional'
    : layUp?.rule === 'close-call-goes-long'
      ? 'toss-up'
      : par3From
        ? 'lean'
        : safeIndifferencePeers.length > 0
      ? 'toss-up'
      : winner.modelConfidence < 0.55
        ? 'lean'
        : (() => {
            const nextSafe = safe.find((row) => row !== winner)
            if (!nextSafe) return 'clear'
            const gap = Math.abs(
              confidenceAdjustedFutureStrokes(
                nextSafe.stateValue.expectedFutureStrokes,
                nextSafe.modelConfidence,
                policy,
              ) - confidenceAdjustedFutureStrokes(
                winner.stateValue.expectedFutureStrokes,
                winner.modelConfidence,
                policy,
              ),
            )
            return gap < 0.05 ? 'lean' : 'clear'
          })()

  const usableRows: RankedClubAimChoice<T, C>[] = rankedUsable.map((row, index) => {
    const isColdStart = ready.length > 0 && !comparisonReady(row.evaluation)
    const withinCatastropheGuardrail =
      !isColdStart && row.risk.catastrophe <= catastropheGuardrail + 1e-9
    const evDeltaToRawBest = rawBestValue == null
      ? null
      : row.stateValue.expectedFutureStrokes - rawBestValue
    const adjustedStrokes = confidenceAdjustedFutureStrokes(
      row.stateValue.expectedFutureStrokes,
      row.modelConfidence,
      policy,
    )

    let decisionReason: string
    let decisionStrength: ClubDecisionStrength = index === 0 ? winnerStrength : 'clear'

    if (index === 0 && par3From) {
      const gap = row.stateValue.expectedFutureStrokes - par3From.stateValue.expectedFutureStrokes
      decisionReason = par3TeeFit(row.evaluation) === 'reaches'
        ? `Par 3: plays to the green, never a lay-up. ${row.evaluation.club} is the best club that gets there; ` +
          `the numbers alone liked ${par3From.evaluation.club} by ${gap.toFixed(3)} strokes.`
        : `Par 3: plays to the green, never a lay-up. Nothing reaches; ${row.evaluation.club} gets closest.`
      decisionStrength = winnerStrength
    } else if (index === 0 && layUp) {
      const gap = row.stateValue.expectedFutureStrokes - layUp.from.stateValue.expectedFutureStrokes
      decisionReason = `Close call goes long: ${row.evaluation.club} is within ${gap.toFixed(3)} strokes of the ` +
        `${layUp.from.evaluation.club} lay-up with no more water or out of bounds.`
      decisionStrength = winnerStrength
    } else if (index === 0 && rawBestSafe && row !== rawBestSafe) {
      const rawGap = row.stateValue.expectedFutureStrokes - rawBestSafe.stateValue.expectedFutureStrokes
      const threshold = indifferenceThresholdAgainstRawBest(rawBestSafe, row, policy)
      decisionReason =
        `Toss-up: raw EV favors ${rawBestSafe.evaluation.club} by ${rawGap.toFixed(3)} strokes, ` +
        `inside the ${threshold.toFixed(3)} confidence-aware band; ` +
        `confidence-adjusted strokes ${adjustedStrokes.toFixed(3)} from expected future strokes (${row.stateValue.expectedFutureStrokes.toFixed(3)}) ` +
        `at ${(row.modelConfidence * 100).toFixed(0)}% model confidence.`
      decisionStrength = 'toss-up'
    } else if (index === 0) {
      const nextSafe = safe.find((candidate) => candidate !== row)
      const gap = nextSafe
        ? confidenceAdjustedFutureStrokes(
            nextSafe.stateValue.expectedFutureStrokes,
            nextSafe.modelConfidence,
            policy,
          ) - adjustedStrokes
        : null
      const confidenceNote = `model confidence ${(row.modelConfidence * 100).toFixed(0)}%`
      decisionReason = decisionStrength === 'toss-up'
        ? `Toss-up: lowest confidence-adjusted strokes ${adjustedStrokes.toFixed(3)} from expected future strokes (${row.stateValue.expectedFutureStrokes.toFixed(3)}); another safe club remains inside the confidence-aware band; ${confidenceNote}.`
        : decisionStrength === 'lean'
          ? `Lean: lowest confidence-adjusted strokes ${adjustedStrokes.toFixed(3)} from expected future strokes (${row.stateValue.expectedFutureStrokes.toFixed(3)})${gap == null ? '' : ` by ${gap.toFixed(3)}`}; ${confidenceNote}.`
          : `Clear: lowest confidence-adjusted strokes ${adjustedStrokes.toFixed(3)} from expected future strokes (${row.stateValue.expectedFutureStrokes.toFixed(3)})${gap == null ? '' : ` by ${gap.toFixed(3)}`}; ${confidenceNote}.`
    } else if (isColdStart) {
      decisionReason =
        `Provisional cold start: ${row.evaluation.supportShots} Stock shots is below the ` +
        `${policyMinimumComparisonSupport(policy)}-shot comparison floor; model confidence ${(row.modelConfidence * 100).toFixed(0)}%.`
      decisionStrength = 'provisional'
    } else if (!withinCatastropheGuardrail) {
      decisionReason = 'Rejected by the catastrophe guardrail before confidence-adjusted-strokes comparison.'
    } else if (winner && safeIndifferencePeers.includes(row)) {
      decisionReason =
        `Toss-up alternative: confidence-adjusted strokes ${adjustedStrokes.toFixed(3)} from expected future strokes (${row.stateValue.expectedFutureStrokes.toFixed(3)}); model confidence ${(row.modelConfidence * 100).toFixed(0)}%.`
      decisionStrength = 'toss-up'
    } else {
      decisionReason =
        `Alternative with confidence-adjusted strokes ${adjustedStrokes.toFixed(3)} from expected future strokes (${row.stateValue.expectedFutureStrokes.toFixed(3)}); model confidence ${(row.modelConfidence * 100).toFixed(0)}%.`
    }

    return {
      evaluation: row.evaluation,
      rank: index + 1,
      targetFit: true,
      withinCatastropheGuardrail,
      decisionReason,
      modelConfidence: row.modelConfidence,
      decisionStrength,
      evDeltaToRawBest,
      expectedFutureStrokes: row.stateValue.expectedFutureStrokes,
      confidenceAdjustedStrokes: adjustedStrokes,
      catastropheProbability: row.risk.catastrophe,
    }
  })

  unavailable.sort(
    (a, b) => Number(comparisonReady(b.evaluation)) - Number(comparisonReady(a.evaluation)),
  )
  const unavailableRows: RankedClubAimChoice<T, C>[] = unavailable.map((row, index) => ({
    evaluation: row.evaluation,
    rank: usableRows.length + index + 1,
    targetFit: false,
    withinCatastropheGuardrail: false,
    decisionReason: 'Next-state value unavailable for this club; not eligible ahead of value-ready choices.',
    modelConfidence: row.modelConfidence,
    decisionStrength: 'provisional',
    evDeltaToRawBest: null,
    expectedFutureStrokes: row.stateValue?.expectedFutureStrokes ?? null,
    confidenceAdjustedStrokes: null,
    catastropheProbability: row.risk?.catastrophe ?? null,
  }))

  return [...usableRows, ...unavailableRows]
}
