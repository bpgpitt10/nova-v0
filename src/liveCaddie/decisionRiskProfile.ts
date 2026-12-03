import { penaltyReliefPoint, resolveCarryAwareLanding } from './carryAwareLanding'
import type {
  CourseHoleGeometry,
  CoursePointYds,
  CourseSurfaceClassification,
} from '../courseGeometry/types'
import type {
  DecisionPlayerClubModel,
  DecisionShotGoal,
  DecisionShotQuality,
} from './decisionEngine'
import { flightBlockedAt, resolveLanding, type LandingTransform, type ModeledAimSample } from './aimOutcomeSampling'
import {
  buildDecisionLandingState,
  type DecisionLandingState,
} from './decisionLandingState'

export type DecisionRiskTier =
  | 'success'
  | 'manageable'
  | 'serious_trouble'
  | 'catastrophe'
  | 'unknown'

export type DecisionRiskTailLanding = {
  landing: CoursePointYds
  kind: CourseSurfaceClassification
  tier: DecisionRiskTier
  quality: DecisionShotQuality
  /** Exact geometric next-shot state used by the state-value model. */
  state: DecisionLandingState
  /** Overall probability mass contributed by this observed tail shot. */
  weight: number
}

export type DecisionRiskProfile = {
  bySurface: Partial<Record<CourseSurfaceClassification, number>>
  success: number
  manageable: number
  seriousTrouble: number
  catastrophe: number
  unknown: number
  expectedSeverity: number
  /** Modeled normal/core probability mass. */
  coreProbability: number
  /** Empirically learned planning-excluded tail probability mass. */
  tailProbability: number
  /** Weighted frequency of classified mishit + severe_mishit shots. */
  mishitProbability: number
  /** Weighted frequency of severe_mishit shots alone. */
  severeMishitProbability: number
  coreSampleCount: number
  tailSampleCount: number
  tailLandings: DecisionRiskTailLanding[]
}

const vector = (from: CoursePointYds, to: CoursePointYds): CoursePointYds => [
  to[0] - from[0],
  to[1] - from[1],
]

const unit = (value: CoursePointYds): CoursePointYds => {
  const length = Math.hypot(value[0], value[1])
  return length > 1e-9 ? [value[0] / length, value[1] / length] : [0, 1]
}

const rightOf = (forward: CoursePointYds): CoursePointYds => [forward[1], -forward[0]]

const addScaled = (
  origin: CoursePointYds,
  forward: CoursePointYds,
  forwardYds: number,
  right: CoursePointYds,
  rightYds: number,
): CoursePointYds => [
  origin[0] + forward[0] * forwardYds + right[0] * rightYds,
  origin[1] + forward[1] * forwardYds + right[1] * rightYds,
]

const distance = (a: CoursePointYds, b: CoursePointYds) =>
  Math.hypot(b[0] - a[0], b[1] - a[1])

/**
 * Outcome severity is intentionally separate from shot-quality labels.
 * A mishit that finishes in ordinary rough can still be manageable; a normal
 * strike that reaches water is still a catastrophe.
 */
export const decisionRiskTierForSurface = (
  kind: CourseSurfaceClassification,
  goal: DecisionShotGoal,
): DecisionRiskTier => {
  if (kind === 'unknown') return 'unknown'
  if (kind === 'water' || kind === 'penalty') return 'catastrophe'
  if (kind === 'bunker' || kind === 'deep-rough') return 'serious_trouble'

  if (goal === 'green') {
    if (kind === 'green') return 'success'
    return 'manageable'
  }

  if (kind === 'fairway' || kind === 'green') return 'success'
  return 'manageable'
}

const severityForTier = (tier: DecisionRiskTier) => {
  if (tier === 'success') return 0
  if (tier === 'manageable') return 1
  if (tier === 'serious_trouble') return 3
  if (tier === 'catastrophe') return 5
  return 2
}

type WeightedOutcome = {
  kind: CourseSurfaceClassification
  tier: DecisionRiskTier
  weight: number
}

const summarizeOutcomes = (
  outcomes: readonly WeightedOutcome[],
  metadata: Omit<
    DecisionRiskProfile,
    | 'bySurface'
    | 'success'
    | 'manageable'
    | 'seriousTrouble'
    | 'catastrophe'
    | 'unknown'
    | 'expectedSeverity'
  >,
): DecisionRiskProfile => {
  const bySurface: Partial<Record<CourseSurfaceClassification, number>> = {}
  let success = 0
  let manageable = 0
  let seriousTrouble = 0
  let catastrophe = 0
  let unknown = 0
  let expectedSeverity = 0

  outcomes.forEach((outcome) => {
    bySurface[outcome.kind] = (bySurface[outcome.kind] ?? 0) + outcome.weight
    expectedSeverity += severityForTier(outcome.tier) * outcome.weight
    if (outcome.tier === 'success') success += outcome.weight
    else if (outcome.tier === 'manageable') manageable += outcome.weight
    else if (outcome.tier === 'serious_trouble') seriousTrouble += outcome.weight
    else if (outcome.tier === 'catastrophe') catastrophe += outcome.weight
    else unknown += outcome.weight
  })

  // The player-facing outcome buckets must represent the full probability mass.
  // If any mass survives the core/tail construction without a tactical surface
  // assignment, keep it conservative and explicit as unknown. The UI maps this
  // internal unknown bucket to "Outside Map Area" and folds it into Trouble.
  const accountedProbability = success + manageable + seriousTrouble + catastrophe + unknown
  const residualProbability = Math.max(0, 1 - accountedProbability)
  if (residualProbability > 1e-9) {
    unknown += residualProbability
    bySurface.unknown = (bySurface.unknown ?? 0) + residualProbability
    expectedSeverity += severityForTier('unknown') * residualProbability
  }

  return {
    bySurface,
    success,
    manageable,
    seriousTrouble,
    catastrophe,
    unknown,
    expectedSeverity,
    ...metadata,
  }
}

export const buildDecisionRiskProfile = ({
  hole,
  ball,
  aimPoint,
  goal,
  coreSamples,
  player,
  carryAdjustmentYds = 0,
  lateralAdjustmentYds = 0,
  pinLocalYds,
  landingTransform,
  flightCheck,
}: {
  hole: CourseHoleGeometry
  ball: CoursePointYds
  aimPoint: CoursePointYds
  goal: DecisionShotGoal
  /** Same canonical core samples used by the map contours and core percentages. */
  coreSamples: readonly ModeledAimSample[]
  /** Weighted historical population used only to learn and replay the tail. */
  player: DecisionPlayerClubModel | null | undefined
  /** Current-condition translation relative to the Stock baseline. */
  carryAdjustmentYds?: number
  /** Current-condition translation relative to the Stock lateral baseline. */
  lateralAdjustmentYds?: number
  /** Exact live pin when available; falls back to imported geometry. */
  pinLocalYds?: CoursePointYds | null
  /** Same destination-terrain transform used by the modeled core cloud. */
  landingTransform?: LandingTransform
  /** Same flight check as the core cloud: mishits through trees end in the trees. */
  flightCheck?: Readonly<{ descentDeg: number | null; peakHeightYds?: number | null; ballOnPlayableLie?: boolean; ballOnFairway?: boolean }> | null
}): DecisionRiskProfile => {
  const historicalSamples = player?.samples ?? []
  const totalHistoricalWeight = historicalSamples.reduce(
    (sum, sample) => sum + Math.max(0, sample.weight),
    0,
  )
  const tailSamples = historicalSamples.filter((sample) => !sample.planningEligible)
  const tailWeight = tailSamples.reduce((sum, sample) => sum + Math.max(0, sample.weight), 0)
  const tailProbability = totalHistoricalWeight > 0
    ? Math.max(0, Math.min(1, tailWeight / totalHistoricalWeight))
    : 0
  const coreProbability = 1 - tailProbability

  const mishitWeight = historicalSamples.reduce(
    (sum, sample) =>
      sample.quality === 'mishit' || sample.quality === 'severe_mishit'
        ? sum + Math.max(0, sample.weight)
        : sum,
    0,
  )
  const severeMishitWeight = historicalSamples.reduce(
    (sum, sample) =>
      sample.quality === 'severe_mishit' ? sum + Math.max(0, sample.weight) : sum,
    0,
  )
  const mishitProbability = totalHistoricalWeight > 0 ? mishitWeight / totalHistoricalWeight : 0
  const severeMishitProbability = totalHistoricalWeight > 0
    ? severeMishitWeight / totalHistoricalWeight
    : 0

  const outcomes: WeightedOutcome[] = []
  if (coreSamples.length > 0 && coreProbability > 0) {
    const coreSampleWeight = coreProbability / coreSamples.length
    coreSamples.forEach((sample) => {
      outcomes.push({
        kind: sample.kind,
        tier: decisionRiskTierForSurface(sample.kind, goal),
        weight: coreSampleWeight,
      })
    })
  }

  // Tail records historically store carry but not a dedicated final-position vector.
  // Inherit the core model's observed Stock rollout distance so the mishit tail is
  // evaluated at a resting position too, rather than silently reverting to carry.
  // Use the stock roll (before surface/slope scaling): the landing transform
  // scales the tail's roll at its own touchdown point.
  const coreRolloutYds = coreSamples.length > 0
    ? coreSamples.reduce(
        (sum, sample) => sum + (sample.stockRollYds ?? distance(sample.carryLanding, sample.unobstructedLanding ?? sample.landing)),
        0,
      ) / coreSamples.length
    : 0

  const tailLandings: DecisionRiskTailLanding[] = []
  if (tailWeight > 0 && tailProbability > 0) {
    const forward = unit(vector(ball, aimPoint))
    const right = rightOf(forward)

    tailSamples.forEach((sample, sampleIndex) => {
      const carry = Math.max(0, sample.carryYds + carryAdjustmentYds)
      const finalDistance = carry + coreRolloutYds
      const offline = sample.offlineYds + lateralAdjustmentYds
      const carryLanding = addScaled(ball, forward, carry, right, offline)
      const baselineLanding = addScaled(ball, forward, finalDistance, right, offline)
      // Crossing mapped trees is a chance of hitting them (aimOutcomeSampling), spread evenly over the tail shots.
      const crossing = flightCheck
        ? flightBlockedAt(hole, ball, carryLanding, flightCheck.descentDeg, flightCheck.peakHeightYds, flightCheck.ballOnPlayableLie === true, flightCheck.ballOnFairway === true)
        : null
      const blocked = crossing && ((sampleIndex + 0.5) * 0.6180339887498949) % 1 < crossing.certainty ? crossing : null
      const resolved = blocked ? null : resolveLanding(landingTransform, carryLanding, baselineLanding)
      const { landing, classification } = blocked
        ? { landing: blocked.point, classification: { kind: 'deep-rough' as const, surfaceId: null, confidence: 'medium' as const } }
        : resolveCarryAwareLanding(hole, resolved!.touchdown, resolved!.rest)
      const kind = classification.kind
      const tier = decisionRiskTierForSurface(kind, goal)
      const relief = kind === 'water' || kind === 'penalty'
        ? penaltyReliefPoint(hole, ball, landing)
        : null
      const state = buildDecisionLandingState(hole, landing, classification, pinLocalYds, ball, relief)
      // Normalize inside the empirical tail, then allocate only the learned tail mass.
      const weight = (Math.max(0, sample.weight) / tailWeight) * tailProbability
      const tailLanding: DecisionRiskTailLanding = {
        landing,
        kind,
        tier,
        quality: sample.quality,
        state,
        weight,
      }
      tailLandings.push(tailLanding)
      outcomes.push({ kind, tier, weight })
    })
  }

  // If no core sample was available, preserve probability accounting rather than
  // pretending the empirical tail alone represents the whole player distribution.
  if (outcomes.length === 0) {
    return summarizeOutcomes([], {
      coreProbability,
      tailProbability,
      mishitProbability,
      severeMishitProbability,
      coreSampleCount: coreSamples.length,
      tailSampleCount: tailSamples.length,
      tailLandings,
    })
  }

  return summarizeOutcomes(outcomes, {
    coreProbability,
    tailProbability,
    mishitProbability,
    severeMishitProbability,
    coreSampleCount: coreSamples.length,
    tailSampleCount: tailSamples.length,
    tailLandings,
  })
}
