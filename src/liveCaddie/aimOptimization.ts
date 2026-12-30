import type { GivenSurfaceFactors } from './surfaceResponse'
import { classifyPoint, fairwayCorridorAtForwardY } from '../courseGeometry/geometry'
import { classifyTacticalLandingPoint } from '../courseGeometry/tacticalClassification'
import { makeRollLandingTransform } from './rollModel'
import { estimateFairwayRoll, type FairwayConditions, type FairwayRollEstimate } from './fairwayRollModel'
import { estimateGreenRelease, type GreenConditions, type GreenReleaseEstimate } from './greenReleaseModel'
import { estimateGreywolfTerrain as estimateCourseTerrain } from '../courseGeometry/lidar'
import type { CourseGreenDetail } from '../courseGeometry/courseGreenDetail'
import type {
  CourseHoleGeometry,
  CoursePointYds,
  CourseSurfaceClassification,
} from '../courseGeometry/types'
import type { SavedSession } from '../types'
import { buildAirAltitudeAdjustment } from './airAltitudeAdjustment'
import { clubEligibleForShot, clubRecommendableFromLie, resolveShotOriginEligibility, type ShotOriginEligibility } from './clubShotEligibility'
import {
  rankRiskAwareAimCandidates,
  rankRiskAwareClubChoices,
  type ClubShotContext,
} from './aimDecisionRanking'
import type { QuickBagPrior } from '../lib/quickBag'
import { applyQuickBagToPlayers, applyQuickBagToProfileSet, type StartingBagMark } from './quickBagProfiles'
import {
  DEFAULT_PEAK_YDS,
  flightBlockedAt,
  MODELED_AIM_SAMPLE_COUNT,
  resolveLanding,
  sampleModeledAimDistribution,
  type AimProbabilityContour,
  type LandingTransform,
  type AimSurfaceDistribution,
  type ModeledAimSample,
} from './aimOutcomeSampling'
import {
  buildDecisionPlayerModels,
  inferDecisionShotGoal,
} from './decisionEngine'
import {
  buildDecisionRiskProfile,
  type DecisionRiskProfile,
} from './decisionRiskProfile'
import {
  buildWeightedEmpiricalStockShots,
  evaluateEmpiricalAimDistribution,
  type EmpiricalAimSurfaceDistribution,
} from './empiricalAimOutcomes'
import { resolveCarryAwareLanding } from './carryAwareLanding'
import { buildEmpiricalShotCore, EMPIRICAL_CORE_MIN_SHOTS } from './empiricalShotCore'
import { redirectCourseGreenRollout } from './greenTargeting'
import { buildLiveCaddieProfileSet } from './profileProvider'
import { modelShotContext } from './shotContextModel'
import type { LiveCaddieClubProfile } from './types'
import { smoothProfile, smoothShareFor, type SmoothSwing } from './smoothSwing'

/** Quick look at every aim line: 1 shot in 8 (256 of 2,048). */
/** With no par on the map, a tee shot this short or shorter is taken as a par 3. */
const PAR3_UNKNOWN_MAX_YDS = 230

export const AIM_SCREEN_KEEP_ONE_IN = 8
/** How many of the quick look's best lines get the full cloud (plus the line either side of each). */
export const AIM_SCREEN_FULL_LINES = 2
const PLAYABLE_LIES = new Set(['tee', 'fairway', 'rough', 'semi-rough', 'first cut', 'fringe', 'sand', 'bunker'])

export const AIM_OFFSETS_YDS = [-15, -12, -9, -6, -3, 0, 3, 6, 9, 12, 15] as const

/**
 * Expand the lateral search for wider player patterns while keeping the old
 * ±15 yd sweep as the floor. This is search-space plumbing, not strategy: the
 * ranking policy still decides whether an extreme line is worthwhile.
 */
export const buildAimOffsetsYds = (lateralSigmaYds: number | null | undefined) => {
  const sigma = typeof lateralSigmaYds === 'number' && Number.isFinite(lateralSigmaYds)
    ? Math.max(0, lateralSigmaYds)
    : 0
  const halfWidth = Math.max(15, Math.min(36, Math.ceil((sigma * 1.5) / 3) * 3))
  const offsets: number[] = []
  for (let offset = -halfWidth; offset <= halfWidth + 1e-9; offset += 3) offsets.push(offset)
  return offsets
}

/**
 * Legacy V0 utility remains visible for diagnostics and as a final tie-breaker.
 * It is no longer the authoritative recommendation policy when full-risk data
 * is available.
 */
export const AIM_SCORE_ASSUMPTIONS = {
  preferredWeight: 100,
  nonPenaltyTroubleWeight: -80,
  penaltyWeight: -180,
  unknownWeight: -40,
  carryGapPerYard: -1.5,
} as const

export type AimLabEnvironment = {
  /**
   * The player's Quick Bag (handicap + three carries), laid under the range
   * data so every club in the bag has numbers from the first hole. Clubs fade
   * to their own range data by shot count (lib/quickBag BLEND_RULES).
   */
  quickBag?: QuickBagPrior | null
  windMph?: number
  windRelativeDeg?: number
  elevationDeltaFt?: number | null
  elevationSource?: string
  /** Absolute ball elevation above sea level used for air-density flight adjustment. */
  airAltitudeFt?: number | null
  airAltitudeSource?: string
  /** Authoritative current GSPro lie surface. OSM remains the landing-outcome classifier. */
  surfaceOverride?: string | null
  /** The sim's own lie penalty for the ball's lie (Muni Golf), in place of GSPro's measured ones. */
  surfaceLaunchFactors?: GivenSurfaceFactors | null
  /** Driver and Mini Driver are eligible ONLY when the tee shot is affirmed.
   * Live callers MUST pass the actual GSPro tee/shot state explicitly. */
  shotOrigin?: ShotOriginEligibility
  /** Positive = GSPro Up. V0 applies a conservative 25% VLA prior with tight caps. */
  lieUpDownDeg?: number | null
  /** Positive = GSPro Left / ball above feet. V0 applies the existing conservative sidehill prior. */
  lieLeftRightDeg?: number | null
  lieSource?: string
  /** Exact GSPro pin in the same hole-local coordinate system as the course geometry. */
  exactPinLocalYds?: CoursePointYds | null
  /** Optional high-resolution course green grid used to shape destination rollout. */
  greenDetail?: CourseGreenDetail | null
  /** GSPro's Course Type and Fairway Firmness for this round (picked at Start a Round). */
  fairwayConditions?: FairwayConditions | null
  /** The round's GSPro Course Type and Green Firmness, for shots that land on a green. */
  greenConditions?: GreenConditions | null
  /**
   * Use the fairway roll model for outcomes. Off (the default): the roll it
   * expects is still worked out and reported, but outcomes keep the range rollout.
   */
  applyFairwayRoll?: boolean
  /**
   * Optional per-club strategic target. Used by off-sim natural-landing
   * diagnostics so Driver, 3W, hybrid, etc. can aim through the corridor at
   * their own natural carry rather than sharing an arbitrary fixed distance.
   * Default/live behavior remains unchanged when omitted.
   */
  clubTargets?: Readonly<Record<string, CoursePointYds | undefined>>
  /**
   * The pin. A club that can't reach the green (carry more than 25 yd short)
   * plans around its own spot, the fairway centre at its modeled carry toward
   * the pin, instead of the shared target (a min(220, 65%) lay-up spot far
   * out, the pin or a green spot within 260 yd).
   */
  layupPin?: CoursePointYds | null
  /** Evaluate only these clubs (parallel workers each take a share of the bag). */
  onlyClubs?: readonly string[]
  /** False plays every aim line in full (the old single pass); used to prove the two passes agree. */
  aimScreening?: boolean
}

export type { AimSurfaceDistribution } from './aimOutcomeSampling'

export type AimPureFinish = {
  carryYds: number
  totalYds: number
  landing: CoursePointYds
  kind: CourseSurfaceClassification
  distanceToPinYds: number | null
}

export type AimCandidateEvaluation = {
  /** True when this line only had the quick look (1 shot in AIM_SCREEN_KEEP_ONE_IN): never the pick. */
  screenedOnly?: boolean
  aimOffsetYds: number
  aimPoint: CoursePointYds
  /** Resting/final expected center after historical rollout. */
  meanLanding: CoursePointYds
  /** Expected touchdown (carry) point on the aim line, before roll. */
  meanCarryLanding?: CoursePointYds
  /** Probabilities and the map cloud come from this exact deterministic sample set. */
  surfaceOutcomes: AimSurfaceDistribution | null
  modeledSamples: ModeledAimSample[]
  probabilityContours: AimProbabilityContour[]
  /**
   * Authoritative tactical risk profile: normal/core probability mass plus the
   * empirically learned planning-excluded tail.
   */
  riskProfile: DecisionRiskProfile | null
  /** Weighted historical Stock shots, including the observed mishit tail, replayed at this aim. */
  empiricalAllShots: EmpiricalAimSurfaceDistribution | null
  empiricalShotCount: number
  /**
   * Explanation only: where the yardage-book Pure carry/total finishes on this
   * line in live conditions. Not used for ranking (the core already contains
   * the player's flushed shots at their real frequency).
   */
  pureFinish?: AimPureFinish | null
  /** Legacy V0 utility retained for diagnostics and final deterministic tie-breaking. */
  score: number | null
  scoreParts: {
    preferred: number
    nonPenaltyTrouble: number
    penalty: number
    unknown: number
    carryFit: number
  } | null
  decisionRank: number | null
  withinCatastropheGuardrail: boolean | null
  decisionReason: string | null
}

export type ClubAimEvaluation = {
  /** False for a wood from sand or deep rough: evaluated (an armed wood keeps its numbers) but never ranked. */
  recommendable?: boolean
  club: string
  /** Yards to the pin and whether this is a par 3 tee shot, for the lay-up rules (layUpPick). */
  shotContext?: ClubShotContext | null
  variant: 'Stock'
  /** Set when the best this club can do here is less than a full swing; every other number is for that swing. */
  smooth?: SmoothSwing | null
  /** The club's full number in the bag, also when `smooth` asks for less. */
  stockCarryYds: number
  stockTotalYds: number
  modeledCarryYds: number
  modeledTotalYds: number
  /** Carry + mean roll of the best aim's outcomes after surface and slope (what the shot is expected to total). */
  expectedTotalYds?: number | null
  rolloutYds: number
  /** Roll expected under the round's course conditions, and whether outcomes used it; null without conditions or launch data. */
  fairwayRoll?: (FairwayRollEstimate & { applied: boolean }) | null
  /** Release on a level green in the round's conditions, and whether outcomes use it. */
  greenRelease?: (GreenReleaseEstimate & { applied: boolean }) | null
  airAltitudeFt: number | null
  altitudeCarryDeltaYds: number
  altitudeLateralDeltaYds: number
  airborneCarryDeltaYds: number
  /** Individual airborne components are exposed for the player-facing condition math. */
  elevationCarryDeltaYds?: number
  windCarryDeltaYds?: number
  windLateralDeltaYds?: number
  lieCarryDeltaYds?: number
  lieLateralDeltaYds?: number
  surfaceCarryDeltaYds: number
  surfaceLabel: string
  carrySigmaYds: number | null
  totalSigmaYds: number | null
  lateralBiasYds: number
  modeledLateralBiasYds: number
  airborneLateralDeltaYds: number
  surfaceLateralDeltaYds: number
  lateralSigmaYds: number | null
  planningTarget: CoursePointYds
  targetDistanceYds: number
  carryGapYds: number
  aimSearchHalfWidthYds: number
  supportShots: number
  supportingSessions: number
  modeledSampleCount: number
  empiricalShotCount: number
  /**
   * Where the core shot shape came from: the player's own good shots
   * (empiricalShotCore) or, under EMPIRICAL_CORE_MIN_SHOTS, the bell curve.
   */
  shotShape?: { source: 'your-shots' | 'bell-curve'; shotCount: number }
  /** Yardage-book Pure carry/total (shotProfiles bestAvailable), for explanation. */
  pureCarryYds?: number | null
  pureTotalYds?: number | null
  candidates: AimCandidateEvaluation[]
  bestCandidate: AimCandidateEvaluation | null
  decisionRank: number | null
  targetFit: boolean | null
  withinCatastropheGuardrail: boolean | null
  decisionReason: string | null
  /**
   * What the ranking saw for this club, kept so Arm can record the engine's
   * numbers for the pick and the alternatives (caddie vs you).
   */
  decisionValue?: ClubDecisionValue | null
  /** Set while the club's numbers still lean on the Quick Bag prior. */
  startingBag?: StartingBagMark | null
  notes: string[]
}

export type ClubDecisionValue = {
  expectedFutureStrokes: number | null
  confidenceAdjustedStrokes: number | null
  catastropheProbability: number | null
  modelConfidence: number
  evDeltaToRawBest: number | null
  decisionStrength: string
}

const finiteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** Where one shot of the given carry/total finishes on this aim line (same hazard and green rules as the cloud). */
const pureFinishOnLine = ({
  hole, ball, aimPoint, carryYds, totalYds, offlineYds, pin, landingTransform, descentDeg,
}: {
  hole: CourseHoleGeometry
  ball: CoursePointYds
  aimPoint: CoursePointYds
  carryYds: number
  totalYds: number
  offlineYds: number
  pin: CoursePointYds | null
  landingTransform?: LandingTransform
  descentDeg?: number | null
}): AimPureFinish => {
  const forward = unit(vector(ball, aimPoint))
  const right = rightOf(forward)
  const carry = Math.max(0, carryYds)
  const total = Math.max(carry, totalYds)
  const carryLanding = addScaled(ball, forward, carry, right, offlineYds)
  const baseline = addScaled(ball, forward, total, right, offlineYds)
  const blocked = flightBlockedAt(hole, ball, carryLanding, descentDeg ?? null)
  const { touchdown, rest } = resolveLanding(landingTransform, carryLanding, baseline)
  const { landing, classification } = blocked
    ? { landing: blocked.point, classification: { kind: 'deep-rough' as const } }
    : resolveCarryAwareLanding(hole, touchdown, rest)
  return {
    carryYds: carry,
    totalYds: total,
    landing,
    kind: classification.kind,
    distanceToPinYds: pin ? Math.hypot(landing[0] - pin[0], landing[1] - pin[1]) : null,
  }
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

const aimPointAtOffset = (
  ball: CoursePointYds,
  target: CoursePointYds,
  aimOffsetYds: number,
) => {
  const baseForward = unit(vector(ball, target))
  const baseRight = rightOf(baseForward)
  return addScaled(target, baseForward, 0, baseRight, aimOffsetYds)
}

const scoreCandidate = (
  distribution: AimSurfaceDistribution,
  carryGapYds: number,
) => {
  const nonPenaltyTrouble = Math.max(0, distribution.trouble - distribution.penalty)
  const scoreParts = {
    preferred: distribution.preferred * AIM_SCORE_ASSUMPTIONS.preferredWeight,
    nonPenaltyTrouble:
      nonPenaltyTrouble * AIM_SCORE_ASSUMPTIONS.nonPenaltyTroubleWeight,
    penalty: distribution.penalty * AIM_SCORE_ASSUMPTIONS.penaltyWeight,
    unknown: distribution.unknown * AIM_SCORE_ASSUMPTIONS.unknownWeight,
    carryFit: Math.abs(carryGapYds) * AIM_SCORE_ASSUMPTIONS.carryGapPerYard,
  }
  return {
    score: Object.values(scoreParts).reduce((sum, value) => sum + value, 0),
    scoreParts,
  }
}

type ModelClubCarryInput = Readonly<{
  profile: ReturnType<typeof buildLiveCaddieProfileSet>['clubs'][number]
  support: ReturnType<typeof buildLiveCaddieProfileSet>['club_support'][number] | undefined
  environment: AimLabEnvironment
  target: CoursePointYds
  ball: CoursePointYds
  hole: CourseHoleGeometry
  ballSurface: string
}>

/** One club's modeled carry for this shot (physics + altitude), shared by the
 * full evaluation and by the cheap all-club carry check used when clubs are
 * evaluated in parallel workers. */
/** Fairway centre at this carry toward the pin (never past the pin). */
/**
 * Where a club that can't reach the green should plan to land: on the circle
 * of its carry around the ball (the distance it actually flies), on fairway,
 * turned toward the pin as far as the fairway allows (spec:
 * claude/spec-long-shot-engine.md, piece 1). The old rule took the fairway
 * slice at a hole-local forward distance, which on a dogleg is not where the
 * club lands (RNK 2).
 *
 * Bearings out to ±60° from the pin line in 3° steps. Each spot scores its
 * remaining distance to the pin, plus 15 for each side (±8 yd across) that
 * isn't fairway (keeps it off the edge), plus 60 when anything within 10 yd is
 * water, penalty or woods. Fairway/tee spots first; rough if there are none;
 * the old corridor answer if neither.
 */
export const clubLayupTarget = (
  hole: CourseHoleGeometry,
  ball: CoursePointYds,
  pin: CoursePointYds,
  carryYds: number,
): CoursePointYds | null => {
  const dx = pin[0] - ball[0]
  const dy = pin[1] - ball[1]
  const distance = Math.hypot(dx, dy)
  if (!(distance > 0) || !(carryYds > 0)) return null
  const depth = Math.min(carryYds, distance)
  const pinBearing = Math.atan2(dx, dy)
  const at = (bearing: number, radius: number): CoursePointYds =>
    [ball[0] + Math.sin(bearing) * radius, ball[1] + Math.cos(bearing) * radius]
  const kindAt = (p: CoursePointYds) => classifyPoint(hole, p).kind
  const hazardous = (p: CoursePointYds) => {
    const kind = classifyTacticalLandingPoint(hole, p).kind
    return kind === 'water' || kind === 'penalty' || kind === 'deep-rough'
  }
  type Spot = { point: CoursePointYds; score: number }
  const fairwaySpots: Spot[] = []
  const roughSpots: Spot[] = []
  for (let deg = -LAYUP_SEARCH_DEG; deg <= LAYUP_SEARCH_DEG; deg += LAYUP_STEP_DEG) {
    const bearing = pinBearing + (deg * Math.PI) / 180
    const point = at(bearing, depth)
    const kind = kindAt(point)
    const onFairway = kind === 'fairway' || kind === 'tee'
    if (!onFairway && kind !== 'rough') continue
    const across = LAYUP_SIDE_YDS / depth
    const sides = [at(bearing - across, depth), at(bearing + across, depth)]
    const offSides = sides.filter((p) => {
      const k = kindAt(p)
      return k !== 'fairway' && k !== 'tee'
    }).length
    const clearance = [
      at(bearing, depth - LAYUP_CLEARANCE_YDS), at(bearing, depth + LAYUP_CLEARANCE_YDS),
      at(bearing - LAYUP_CLEARANCE_YDS / depth, depth), at(bearing + LAYUP_CLEARANCE_YDS / depth, depth),
    ]
    const score = Math.hypot(pin[0] - point[0], pin[1] - point[1])
      + LAYUP_EDGE_PENALTY * offSides
      + (clearance.some(hazardous) ? LAYUP_HAZARD_PENALTY : 0)
    ;(onFairway ? fairwaySpots : roughSpots).push({ point, score })
  }
  const best = (spots: Spot[]) => spots.reduce<Spot | null>((b, s) => (!b || s.score < b.score ? s : b), null)
  const pick = best(fairwaySpots) ?? best(roughSpots)
  if (pick) return pick.point
  const raw: CoursePointYds = [ball[0] + (dx / distance) * depth, ball[1] + (dy / distance) * depth]
  const corridor = fairwayCorridorAtForwardY(hole, raw[1], raw[0])
  return corridor ? [corridor.centerRightYds, raw[1]] : raw
}

const LAYUP_SEARCH_DEG = 60
const LAYUP_STEP_DEG = 3
const LAYUP_SIDE_YDS = 8
const LAYUP_CLEARANCE_YDS = 10
const LAYUP_EDGE_PENALTY = 15
const LAYUP_HAZARD_PENALTY = 60

/** Carry this far short of the pin still counts as going for the green. */
const LAYUP_REACH_SHORT_YDS = 25

const modelClubCarry = (input: ModelClubCarryInput) => {
  const { profile, environment, target, ball, hole } = input
  const fixed = environment.clubTargets?.[profile.club]
  const shared = modelClubCarryAt(input, fixed ?? target)
  if (fixed || !environment.layupPin) return shared
  // A club that can reach the green keeps the shared target (pin / green spot).
  // One that can't plays to the fairway at its own carry, even inside 260 yd:
  // otherwise a 7i from 247 out aimed at the pin through the trees and never
  // looked at the fairway slot short of the green (RNK 2, shot 2).
  const pinDistance = Math.hypot(environment.layupPin[0] - ball[0], environment.layupPin[1] - ball[1])
  if (shared.modeledCarryYds >= pinDistance - LAYUP_REACH_SHORT_YDS) return shared
  // Second pass at the club's own lay-up spot (carry barely depends on it).
  const own = clubLayupTarget(hole, ball, environment.layupPin, shared.modeledCarryYds)
  return own ? modelClubCarryAt(input, own) : shared
}

const modelClubCarryAt = (
  { profile, support, environment, ball, hole, ballSurface }: ModelClubCarryInput,
  planningTarget: CoursePointYds,
) => {
  const decisionGoal = inferDecisionShotGoal(hole, planningTarget)
  const targetDistanceYds = Math.hypot(
    planningTarget[0] - ball[0],
    planningTarget[1] - ball[1],
  )
  const aimOffsetsYds = buildAimOffsetsYds(profile.lateral_sigma_yds)
  const launch = profile.launch_profile
  const hasLieMeasurement =
    (typeof environment.lieUpDownDeg === 'number' && Number.isFinite(environment.lieUpDownDeg)) ||
    (typeof environment.lieLeftRightDeg === 'number' && Number.isFinite(environment.lieLeftRightDeg))
  const modeled = modelShotContext(
    {
      club: profile.club,
      variant: 'Stock',
      stockCarryYds: profile.stock_carry_yds,
      carrySigmaYds: profile.carry_sigma_yds ?? null,
      lateralBiasYds: profile.lateral_bias_yds ?? 0,
      lateralSigmaYds: profile.lateral_sigma_yds ?? null,
      supportShots: support?.included_stock_shots ?? 0,
      launchBallSpeedMph: launch?.ball_speed_mph ?? null,
      launchVlaDeg: launch?.vla_deg ?? null,
      launchHlaDeg: launch?.hla_deg ?? null,
      launchSpinRpm: launch?.total_spin_rpm ?? null,
      launchSpinAxisDeg: launch?.spin_axis_deg ?? null,
    },
    {
      targetDistanceYds,
      surface: ballSurface,
      surfaceFactors: environment.surfaceLaunchFactors ?? null,
      windMph: environment.windMph ?? 0,
      windRelativeDeg: environment.windRelativeDeg ?? 0,
      elevationDeltaFt: environment.elevationDeltaFt ?? 0,
      elevationSource: environment.elevationSource ?? 'Aim Lab target terrain',
      elevationConfidence: environment.elevationDeltaFt == null ? 'unknown' : 'medium',
      lieUpDownDeg: environment.lieUpDownDeg ?? null,
      sim: environment.greenConditions?.sim ?? environment.fairwayConditions?.sim,
      airAltitudeFt: environment.airAltitudeFt ?? null,
      lieLeftRightDeg: environment.lieLeftRightDeg ?? null,
      lieSource: environment.lieSource ?? 'GSPro lie OCR',
      lieConfidence: hasLieMeasurement ? 'high' : 'unknown',
    },
  )

  const altitudeLaunch =
    launch &&
    typeof launch.ball_speed_mph === 'number' && Number.isFinite(launch.ball_speed_mph) &&
    typeof launch.vla_deg === 'number' && Number.isFinite(launch.vla_deg) &&
    typeof launch.total_spin_rpm === 'number' && Number.isFinite(launch.total_spin_rpm)
      ? {
          ballSpeedMph: launch.ball_speed_mph,
          vlaDeg: launch.vla_deg,
          hlaDeg: launch.hla_deg ?? 0,
          totalSpinRpm: launch.total_spin_rpm,
          spinAxisDeg: launch.spin_axis_deg ?? 0,
        }
      : null
  const altitudeAdjustment = buildAirAltitudeAdjustment(
    altitudeLaunch,
    environment.airAltitudeFt,
    profile.stock_carry_yds,
  )

  const baseModeledCarryYds = modeled.modeledCarryYds ?? profile.stock_carry_yds
  const modeledCarryYds = baseModeledCarryYds + altitudeAdjustment.carryDeltaYds
  return {
    planningTarget, decisionGoal, targetDistanceYds, aimOffsetsYds, launch,
    hasLieMeasurement, modeled, altitudeAdjustment, baseModeledCarryYds, modeledCarryYds,
  }
}

/**
 * Shortest modeled carry among all eligible clubs with support, exactly as
 * evaluateAimLab would compute it, without the 2,048-sample aim search. Lets a
 * worker that evaluates only part of the bag make the bag-wide short-game check.
 */
export const shortestSupportedModeledCarryYds = (
  sessions: SavedSession[],
  hole: CourseHoleGeometry,
  ball: CoursePointYds,
  target: CoursePointYds,
  environment: AimLabEnvironment,
  nowMs: number,
): number => {
  const profileSet = applyQuickBagToProfileSet(buildLiveCaddieProfileSet(sessions, nowMs), environment.quickBag)
  const ballSurface = environment.surfaceOverride?.trim() || classifyPoint(hole, ball).kind
  const shotOrigin = resolveShotOriginEligibility(environment.shotOrigin, ballSurface)
  let shortest = Number.POSITIVE_INFINITY
  for (const profile of profileSet.clubs) {
    if (!clubEligibleForShot(profile.club, shotOrigin)) continue
    const support = profileSet.club_support.find((item) => item.club === profile.club)
    if (!((support?.included_stock_shots ?? 0) > 0)) continue
    const { modeledCarryYds } = modelClubCarry({ profile, support, environment, target, ball, hole, ballSurface })
    if (Number.isFinite(modeledCarryYds)) shortest = Math.min(shortest, modeledCarryYds)
  }
  return shortest
}

/**
 * One club run again with the whole bag behind it: the landing-height pass in
 * the Live Caddie worker. Only the shots of one club used to be passed, so the
 * starting bag lost the measured clubs it is fitted around (#288) and the
 * player's bag answers (#361, rescale): a starting-bag GW sat at its typed 110 yd
 * over a measured PW at 99 (Chambers Bay, 14 Dec). Same numbers as the club gets
 * in a whole-bag run at the same height.
 */
export const evaluateClubAimLab = (
  sessions: SavedSession[],
  hole: CourseHoleGeometry,
  ball: CoursePointYds,
  target: CoursePointYds,
  environment: AimLabEnvironment,
  nowMs: number,
  club: string,
): ClubAimEvaluation | null =>
  evaluateAimLab(sessions, hole, ball, target, { ...environment, onlyClubs: [club] }, nowMs)
    .find((evaluation) => evaluation.club === club) ?? null

export const evaluateAimLab = (
  sessions: SavedSession[],
  hole: CourseHoleGeometry,
  ball: CoursePointYds,
  target: CoursePointYds,
  environmentOrNowMs: AimLabEnvironment | number = {},
  explicitNowMs = Date.now(),
): ClubAimEvaluation[] => {
  const environment = typeof environmentOrNowMs === 'number' ? {} : environmentOrNowMs
  const nowMs = typeof environmentOrNowMs === 'number' ? environmentOrNowMs : explicitNowMs
  const profileSet = applyQuickBagToProfileSet(buildLiveCaddieProfileSet(sessions, nowMs), environment.quickBag)
  const decisionPlayers = applyQuickBagToPlayers(
    buildDecisionPlayerModels(sessions, nowMs), profileSet, environment.quickBag, nowMs,
  )
  const geometrySurface = classifyPoint(hole, ball).kind
  const ballSurface = environment.surfaceOverride?.trim() || geometrySurface
  const shotOrigin = resolveShotOriginEligibility(environment.shotOrigin, ballSurface)
  const exactPinLocalYds = environment.exactPinLocalYds ?? hole.markers.pin ?? null
  const greenRollout = environment.greenDetail
    ? (carryLanding: CoursePointYds, baselineLanding: CoursePointYds) =>
        redirectCourseGreenRollout({
          hole,
          detail: environment.greenDetail!,
          carryLanding,
          baselineLanding,
        }).landing
    : undefined
  // Where each ball comes down (descent vs LiDAR terrain, per club), roll
  // scaled by surface and slope there, then the green rollout.
  const ballElevationFt = estimateCourseTerrain(hole, ball)?.elevationFt ?? null

  // Hard exclusion BEFORE club physics, aim exploration, cache and ranking.
  // Never let the expected-value ranker select a non-tee Driver or Mini Driver.
  const eligibleProfiles = profileSet.clubs.filter(profile =>
    clubEligibleForShot(profile.club, shotOrigin)
      && (!environment.onlyClubs || environment.onlyClubs.includes(profile.club)),
  )
  const evaluateProfile = (fullProfile: LiveCaddieClubProfile, share = 1): ClubAimEvaluation => {
    const profile = share < 1 ? smoothProfile(fullProfile, share) : fullProfile
    const support = profileSet.club_support.find((item) => item.club === profile.club)
    const decisionPlayer = decisionPlayers.find((item) => item.club === profile.club) ?? null
    const {
      planningTarget, decisionGoal, targetDistanceYds, aimOffsetsYds,
      modeled, altitudeAdjustment, modeledCarryYds,
    } = modelClubCarry({ profile, support, environment, target, ball, hole, ballSurface })
    const stockTotalYds =
      typeof profile.stock_total_yds === 'number' && Number.isFinite(profile.stock_total_yds)
        ? Math.max(profile.stock_carry_yds, profile.stock_total_yds)
        : profile.stock_carry_yds
    const rolloutYds = Math.max(0, stockTotalYds - profile.stock_carry_yds)
    const descentDeg = profile.launch_profile?.descent_angle_deg
    // Roll for the round's Course Type and Fairway Firmness, from how this club's ball arrives.
    // Wind and elevation reach it as the flight model's change in landing angle.
    // From rough, deep rough or sand the ball that lands is the lie's: slower, less spin, a different
    // landing angle. A 3 wood out of deep rough comes in low with little spin and runs (Brian, 21 Nov:
    // Shinnecock 9 showed 0.2 yd of roll because this used the clean 3 wood).
    const lieFlight = modeled.lieFlight
    const landedDeg = modeled.upslopeLandedDeg ?? lieFlight?.landedDeg ?? modeled.physicsPrior.combined?.landingAngleDeg
    const calmLandedDeg = modeled.physicsPrior.baseline?.landingAngleDeg
    const descentDeltaDeg = finiteNumber(landedDeg) && finiteNumber(calmLandedDeg) ? landedDeg - calmLandedDeg : null
    const arrival = {
      ballSpeedMph: lieFlight?.ballSpeedMph ?? profile.launch_profile?.ball_speed_mph,
      spinRpm: lieFlight?.totalSpinRpm ?? profile.launch_profile?.total_spin_rpm,
      descentDeg: typeof descentDeg === 'number' && Number.isFinite(descentDeg) ? descentDeg : undefined,
    }
    const fairwayRollEstimate = estimateFairwayRoll({
      arrival,
      descentDeltaDeg,
      stockRolloutYds: rolloutYds,
      conditions: environment.fairwayConditions,
    })
    const fairwayRoll = fairwayRollEstimate
      ? { ...fairwayRollEstimate, applied: environment.applyFairwayRoll === true }
      : null
    // The same for a ball that lands on the green: Course Type and Green Firmness.
    const greenReleaseEstimate = estimateGreenRelease({
      arrival,
      descentDeltaDeg,
      stockRolloutYds: rolloutYds,
      conditions: environment.greenConditions,
    })
    const greenRelease = greenReleaseEstimate
      ? { ...greenReleaseEstimate, applied: environment.applyFairwayRoll === true }
      : null
    const greenLandingTransform = makeRollLandingTransform(hole, greenRollout,
      ballElevationFt != null && typeof descentDeg === 'number' && Number.isFinite(descentDeg)
        ? { ball, descentDeg, refElevationFt: ballElevationFt + (environment.elevationDeltaFt ?? 0) }
        : null,
      fairwayRoll?.applied ? fairwayRoll.scale : 1,
      greenRelease?.applied ? greenRelease.predictedYds : null,
      environment.greenConditions?.stimp ?? null)
    // Until destination-surface rollout physics are validated, preserve the player's
    // observed Stock rollout and translate both carry and total by the same live carry delta.
    const modeledTotalYds = modeledCarryYds + rolloutYds
    const baseLateralBiasYds = profile.lateral_bias_yds ?? 0
    const baseModeledLateralBiasYds = modeled.modeledLateralBiasYds ?? baseLateralBiasYds
    const modeledLateralBiasYds = baseModeledLateralBiasYds + altitudeAdjustment.lateralDeltaYds
    const carryGapYds = modeledCarryYds - targetDistanceYds
    const empiricalShots = buildWeightedEmpiricalStockShots(sessions, profile.club, nowMs)
    // From the player's own (full) swings to this one: conditions, and whatever a smooth swing takes off.
    const empiricalCarryAdjustmentYds = modeledCarryYds - fullProfile.stock_carry_yds
    const empiricalLateralAdjustmentYds = modeledLateralBiasYds - baseLateralBiasYds
    // The player's own good shots (mishits stay in the decision tail) as the core shape.
    const goodShots = (decisionPlayer?.samples ?? [])
      .filter((sample) => sample.planningEligible)
      .map((sample) => ({
        carryYds: sample.carryYds,
        totalYds: sample.totalYds ?? null,
        offlineYds: sample.offlineYds,
        weight: sample.weight,
      }))
    const shotCore = buildEmpiricalShotCore({
      shots: goodShots,
      carryAdjustmentYds: empiricalCarryAdjustmentYds,
      lateralAdjustmentYds: empiricalLateralAdjustmentYds,
      stockRolloutYds: rolloutYds,
    })
    const pureCarryYds = finiteNumber(profile.pure_carry_yds) ? profile.pure_carry_yds : null
    const pureTotalYds = finiteNumber(profile.pure_total_yds) ? profile.pure_total_yds : null
    const notes: string[] = []
    notes.push(shotCore
      ? `Shot shape from your ${shotCore.shotCount} good ${profile.club} shots (flushed and thin shots at their real frequency).`
      : `Shot shape is a bell curve around Stock (fewer than ${EMPIRICAL_CORE_MIN_SHOTS} good ${profile.club} shots).`)
    if (Math.abs(carryGapYds) > 35) {
      notes.push('Modeled carry is more than 35 yd from the selected landing target.')
    }
    if (support && support.included_stock_shots < 5) {
      notes.push('Thin Stock support (<5 included shots).')
    }
    if (empiricalShots.length < 5) {
      notes.push('Empirical all-shot aim outcomes are under-supported (<5 usable Stock shots).')
    }
    if (!decisionPlayer) {
      notes.push('No decision-tail population is available for this club yet.')
    }
    if (modeled.physicsPrior.status !== 'ready' && ((environment.windMph ?? 0) !== 0 || (environment.elevationDeltaFt ?? 0) !== 0)) {
      notes.push('Airborne physics unavailable for this club; Stock baseline used for environmental response.')
    }
    if (altitudeAdjustment.status === 'ready' && Math.abs(altitudeAdjustment.carryDeltaYds) >= 0.25) {
      notes.push(
        `Base altitude ${Math.round(altitudeAdjustment.altitudeFt ?? 0)} ft adjusts carry by ${altitudeAdjustment.carryDeltaYds >= 0 ? '+' : ''}${altitudeAdjustment.carryDeltaYds.toFixed(1)} yd from air density.`,
      )
    } else if (
      typeof environment.airAltitudeFt === 'number' &&
      Number.isFinite(environment.airAltitudeFt) &&
      Math.abs(environment.airAltitudeFt) >= 500 &&
      altitudeAdjustment.status !== 'ready'
    ) {
      notes.push('Base altitude is known but representative launch data are insufficient for the air-density adjustment.')
    }
    if (environment.surfaceOverride && environment.surfaceOverride !== geometrySurface) {
      notes.push(`GSPro current lie (${environment.surfaceOverride}) overrides cached-map surface (${geometrySurface}) for launch response.`)
    }
    if (rolloutYds > 0) {
      notes.push(`Final-position outcomes start from ${rolloutYds.toFixed(1)} yd of observed Stock rollout, scaled by the surface and slope where each ball lands.`)
    }
    if (greenRelease) {
      notes.push(`Greens (${greenRelease.conditions.courseType} type, ${greenRelease.conditions.greenFirmness} greens): `
        + `${greenRelease.predictedYds.toFixed(1)} yd of release on a level green against ${greenRelease.stockYds.toFixed(1)} yd of range rollout. `
        + (greenRelease.applied ? 'Applied to shots landing on the green.' : 'Preview only: outcomes still use the range rollout.'))
    }
    if (fairwayRoll) {
      notes.push(`Course conditions (${fairwayRoll.conditions.courseType} type, ${fairwayRoll.conditions.fairwayFirmness} fairways): `
        + `${fairwayRoll.predictedYds.toFixed(1)} yd of roll on a level fairway against ${fairwayRoll.stockYds.toFixed(1)} yd on the range. `
        + (fairwayRoll.applied ? 'Applied to shots landing off the green.' : 'Preview only: outcomes still use the range rollout.'))
    }

    // GSPro's own word for the lie: when it says the ball is on a playable lie, mapped trees at that spot are the map's mistake.
    // When GSPro gives no lie at all (about 1 shot in 13 off the tee and green, Dec 2026), the map's own
    // read of the spot stands in. With nothing, trees beside the hole counted in full even from the
    // middle of a fairway, and the clubs that reach lost about 0.4 strokes to a layup.
    // Ground the map can't name either is treated as rough here, as it already is when a shot lands on it.
    const mapLie = ballSurface.trim().toLowerCase()
    const lieForTrees = !environment.surfaceOverride?.trim() && mapLie === 'unknown' ? 'rough' : mapLie
    const ballOnPlayableLie = PLAYABLE_LIES.has(lieForTrees)
    const ballOnFairway = lieForTrees === 'fairway'
    // The height this lie sends the ball to and the angle it comes down at, not the club's usual ones.
    const usualPeakYds = profile.launch_profile?.peak_height_yds
    const flightPeakYds = (typeof usualPeakYds === 'number' && usualPeakYds > 5 ? usualPeakYds : DEFAULT_PEAK_YDS) * modeled.lieShape.peakShare
    const flightDescentDeg = typeof descentDeg === 'number' && Number.isFinite(descentDeg)
      ? Math.max(3, descentDeg + modeled.lieShape.descentChangeDeg) : null
    const evaluateLine = (aimOffsetYds: number, keepOneIn?: number): AimCandidateEvaluation => {
      const aimPoint = aimPointAtOffset(ball, planningTarget, aimOffsetYds)
      const empiricalAllShots = evaluateEmpiricalAimDistribution(
        hole,
        empiricalShots,
        ball,
        aimPoint,
        empiricalCarryAdjustmentYds,
        empiricalLateralAdjustmentYds,
      )
      const sampled = sampleModeledAimDistribution({
        hole,
        ball,
        aimPoint,
        carryMeanYds: modeledCarryYds,
        totalMeanYds: modeledTotalYds,
        lateralMeanYds: modeledLateralBiasYds,
        carrySigmaYds: profile.carry_sigma_yds,
        totalSigmaYds: profile.total_sigma_yds,
        lateralSigmaYds: profile.lateral_sigma_yds,
        pinLocalYds: exactPinLocalYds,
        landingTransform: greenLandingTransform,
        flightCheck: { descentDeg: flightDescentDeg, peakHeightYds: flightPeakYds, ballOnPlayableLie, ballOnFairway },
        shotDraws: shotCore?.draws ?? null,
        keepOneIn,
      })
      const pureFinish = pureCarryYds != null
        ? pureFinishOnLine({
            hole, ball, aimPoint,
            carryYds: pureCarryYds + empiricalCarryAdjustmentYds,
            totalYds: (pureTotalYds ?? pureCarryYds + rolloutYds) + empiricalCarryAdjustmentYds,
            offlineYds: modeledLateralBiasYds,
            pin: exactPinLocalYds,
            landingTransform: greenLandingTransform,
            descentDeg: typeof descentDeg === 'number' && Number.isFinite(descentDeg) ? descentDeg : null,
          })
        : null
      if (!sampled) {
        return {
          aimOffsetYds,
          aimPoint,
          meanLanding: aimPoint,
          surfaceOutcomes: null,
          modeledSamples: [],
          probabilityContours: [],
          riskProfile: null,
          empiricalAllShots,
          empiricalShotCount: empiricalShots.length,
          pureFinish,
          score: null,
          scoreParts: null,
          decisionRank: null,
          withinCatastropheGuardrail: null,
          decisionReason: null,
        }
      }
      const riskProfile = buildDecisionRiskProfile({
        hole,
        ball,
        aimPoint,
        goal: decisionGoal,
        coreSamples: sampled.samples,
        player: decisionPlayer,
        carryAdjustmentYds: empiricalCarryAdjustmentYds,
        lateralAdjustmentYds: empiricalLateralAdjustmentYds,
        pinLocalYds: exactPinLocalYds,
        landingTransform: greenLandingTransform,
        flightCheck: { descentDeg: flightDescentDeg, peakHeightYds: flightPeakYds, ballOnPlayableLie, ballOnFairway },
      })
      const scored = scoreCandidate(sampled.distribution, carryGapYds)
      return {
        aimOffsetYds,
        aimPoint,
        meanLanding: sampled.meanLanding,
        meanCarryLanding: sampled.meanCarryLanding,
        surfaceOutcomes: sampled.distribution,
        modeledSamples: sampled.samples,
        probabilityContours: sampled.probabilityContours,
        riskProfile,
        empiricalAllShots,
        empiricalShotCount: empiricalShots.length,
        pureFinish,
        score: scored.score,
        scoreParts: scored.scoreParts,
        decisionRank: null,
        withinCatastropheGuardrail: null,
        decisionReason: null,
      }
    }

    // Two passes (30 Nov): every line gets a quick look (1 shot in AIM_SCREEN_KEEP_ONE_IN), then
    // the full cloud goes only to the lines that could still be the pick: the quick look's best
    // AIM_SCREEN_FULL_LINES and the line either side of each. The pick and its numbers always
    // come from the full cloud. `environment.aimScreening === false` plays every line in full.
    const screening = environment.aimScreening !== false && aimOffsetsYds.length > AIM_SCREEN_FULL_LINES + 2
    let candidates: AimCandidateEvaluation[]
    if (!screening) {
      candidates = aimOffsetsYds.map((aimOffsetYds) => evaluateLine(aimOffsetYds))
    } else {
      const quick = aimOffsetsYds.map((aimOffsetYds) => evaluateLine(aimOffsetYds, AIM_SCREEN_KEEP_ONE_IN))
      const keep = new Set<number>()
      rankRiskAwareAimCandidates(quick).slice(0, AIM_SCREEN_FULL_LINES).forEach((ranked) => {
        const index = quick.indexOf(ranked.candidate)
        for (const near of [index - 1, index, index + 1]) if (near >= 0 && near < quick.length) keep.add(near)
      })
      // A club with no usable cloud ranks nothing: nothing to refine.
      candidates = quick.map((line, index) => (keep.has(index) ? evaluateLine(line.aimOffsetYds) : { ...line, screenedOnly: true }))
    }

    const fullLines = candidates.filter((candidate) => !candidate.screenedOnly)
    const rankedCandidates = [
      ...rankRiskAwareAimCandidates(fullLines),
      // Lines that only had the quick look follow, in their own order: shown, never the pick.
      ...rankRiskAwareAimCandidates(candidates.filter((candidate) => candidate.screenedOnly))
        .map((ranked) => ({ ...ranked, rank: ranked.rank + fullLines.length })),
    ]
    rankedCandidates.forEach((ranked) => {
      ranked.candidate.decisionRank = ranked.rank
      ranked.candidate.withinCatastropheGuardrail = ranked.withinCatastropheGuardrail
      ranked.candidate.decisionReason = ranked.decisionReason
    })
    const bestCandidate = rankedCandidates[0]?.candidate ?? null
    // Total: where flown balls come to rest (balls stopped by trees are outcomes,
    // not distance: they'd pull the number toward the tee).
    const bestSamples = (bestCandidate?.modeledSamples ?? []).filter((sample) => !sample.flightTag)
    // Where the ball comes to rest, measured from the ball (a ball that comes
    // down short into a hill rolls less AND carries less).
    const expectedTotalYds = bestSamples.length && bestCandidate
      ? (() => {
          const fx = bestCandidate.aimPoint[0] - ball[0], fy = bestCandidate.aimPoint[1] - ball[1]
          const fl = Math.hypot(fx, fy) || 1
          return bestSamples.reduce((sum, sample) =>
            sum + ((sample.landing[0] - ball[0]) * fx + (sample.landing[1] - ball[1]) * fy) / fl, 0) / bestSamples.length
        })()
      : null

    if (!bestCandidate) notes.push('No usable carry/lateral dispersion model for this club.')

    return {
      club: profile.club,
      variant: 'Stock',
      stockCarryYds: fullProfile.stock_carry_yds,
      stockTotalYds,
      modeledCarryYds,
      modeledTotalYds,
      expectedTotalYds,
      rolloutYds,
      fairwayRoll,
      greenRelease,
      airAltitudeFt: altitudeAdjustment.altitudeFt,
      altitudeCarryDeltaYds: altitudeAdjustment.carryDeltaYds,
      altitudeLateralDeltaYds: altitudeAdjustment.lateralDeltaYds,
      airborneCarryDeltaYds: modeled.appliedAdjustments.combinedAirborneCarryYds,
      elevationCarryDeltaYds: modeled.appliedAdjustments.elevationYds,
      windCarryDeltaYds: modeled.appliedAdjustments.windCarryYds,
      windLateralDeltaYds: modeled.appliedAdjustments.windLateralYds,
      lieCarryDeltaYds: modeled.appliedAdjustments.lieCarryYds,
      lieLateralDeltaYds: modeled.appliedAdjustments.lieLateralYds,
      surfaceCarryDeltaYds: modeled.appliedAdjustments.surfaceCarryYds,
      surfaceLabel: modeled.surfaceResponse.label,
      carrySigmaYds: profile.carry_sigma_yds ?? null,
      totalSigmaYds: profile.total_sigma_yds ?? null,
      lateralBiasYds: baseLateralBiasYds,
      modeledLateralBiasYds,
      airborneLateralDeltaYds:
        modeled.appliedAdjustments.combinedAirborneLateralYds + altitudeAdjustment.lateralDeltaYds,
      surfaceLateralDeltaYds: modeled.appliedAdjustments.surfaceLateralYds,
      lateralSigmaYds: profile.lateral_sigma_yds ?? null,
      planningTarget,
      targetDistanceYds,
      carryGapYds,
      aimSearchHalfWidthYds: Math.max(...aimOffsetsYds.map((offset) => Math.abs(offset))),
      supportShots: support?.included_stock_shots ?? 0,
      supportingSessions: support?.sessions ?? 0,
      startingBag: profileSet.starting_bag[profile.club] ?? null,
      modeledSampleCount: MODELED_AIM_SAMPLE_COUNT,
      empiricalShotCount: empiricalShots.length,
      shotShape: shotCore
        ? { source: 'your-shots', shotCount: shotCore.shotCount }
        : { source: 'bell-curve', shotCount: goodShots.length },
      pureCarryYds,
      pureTotalYds,
      candidates,
      bestCandidate,
      decisionRank: null,
      targetFit: null,
      withinCatastropheGuardrail: null,
      decisionReason: null,
      notes,
      recommendable: clubRecommendableFromLie(profile.club, ballSurface),
    }
  }

  const toPinYds = exactPinLocalYds ? Math.hypot(exactPinLocalYds[0] - ball[0], exactPinLocalYds[1] - ball[1]) : null
  const shotContext: ClubShotContext = {
    toPinYds,
    par3Tee: shotOrigin === 'tee' && (hole.par != null ? hole.par === 3 : toPinYds != null && toPinYds <= PAR3_UNKNOWN_MAX_YDS),
    lie: shotOrigin === 'tee' ? 'tee' : ballSurface,
  }
  // A full swing's carry here for every club in the bag, not only this worker's share, so a smooth swing
  // never goes under what the next club down does with a full one.
  let fullCarries: number[] | null = null
  const nextCarryDown = (carryYds: number) => {
    fullCarries ??= profileSet.clubs.filter((profile) => clubEligibleForShot(profile.club, shotOrigin)).map((profile) =>
      modelClubCarry({ profile, support: profileSet.club_support.find((item) => item.club === profile.club), environment, target, ball, hole, ballSurface }).modeledCarryYds)
    const below = fullCarries.filter((carry) => Number.isFinite(carry) && carry < carryYds - 0.5)
    return below.length ? Math.max(...below) : null
  }
  const smoothOption = (fullProfile: LiveCaddieClubProfile, full: ClubAimEvaluation): ClubAimEvaluation | null => {
    // Only a shot at the pin: a par 4 or 5 tee shot or a lay-up has no distance to dial in to.
    if (toPinYds == null || (shotOrigin === 'tee' && !shotContext.par3Tee) || full.recommendable === false) return null
    const support = profileSet.club_support.find((item) => item.club === fullProfile.club)
    const modeledCarryAt = (share: number) => modelClubCarry({
      profile: smoothProfile(fullProfile, share), support, environment, target, ball, hole, ballSurface,
    }).modeledCarryYds
    let roll = (full.expectedTotalYds ?? full.modeledTotalYds) - full.modeledCarryYds
    let smooth: ClubAimEvaluation | null = null
    // Twice at most: the shorter ball can land on another surface and roll differently.
    for (let pass = 0; pass < 2; pass += 1) {
      const share = smoothShareFor({
        carryYds: toPinYds - roll, fullModeledCarryYds: full.modeledCarryYds,
        leastCarryYds: nextCarryDown(full.modeledCarryYds), modeledCarryAt,
      })
      if (share == null) return smooth
      smooth = evaluateProfile(fullProfile, share)
      smooth.smooth = {
        swingCarryYds: fullProfile.stock_carry_yds * share,
        fullModeledCarryYds: full.modeledCarryYds,
        lessYds: Math.round(full.modeledCarryYds) - Math.round(smooth.modeledCarryYds),
      }
      const finish = smooth.expectedTotalYds ?? smooth.modeledTotalYds
      if (Math.abs(finish - toPinYds) <= 1.5) break
      roll = finish - smooth.modeledCarryYds
    }
    return smooth
  }
  const evaluations = eligibleProfiles.map((fullProfile): ClubAimEvaluation => {
    const full = evaluateProfile(fullProfile)
    full.shotContext = shotContext
    const smooth = smoothOption(fullProfile, full)
    if (!smooth?.bestCandidate) return full
    smooth.shotContext = shotContext
    return rankRiskAwareClubChoices([full, smooth])[0]?.evaluation ?? full
  })

  // Woods from sand or deep rough are never ranked (Brian, 25 Nov), so they can't be the pick.
  const unranked = evaluations.filter((evaluation) => evaluation.recommendable === false)
  const rankedClubs = rankRiskAwareClubChoices(evaluations.filter((evaluation) => evaluation.recommendable !== false))
  rankedClubs.forEach((ranked) => {
    ranked.evaluation.decisionRank = ranked.rank
    ranked.evaluation.targetFit = ranked.targetFit
    ranked.evaluation.withinCatastropheGuardrail = ranked.withinCatastropheGuardrail
    ranked.evaluation.decisionReason = ranked.decisionReason
    ranked.evaluation.decisionValue = {
      expectedFutureStrokes: ranked.expectedFutureStrokes,
      confidenceAdjustedStrokes: ranked.confidenceAdjustedStrokes,
      catastropheProbability: ranked.catastropheProbability,
      modelConfidence: ranked.modelConfidence,
      evDeltaToRawBest: ranked.evDeltaToRawBest,
      decisionStrength: ranked.decisionStrength,
    }
  })

  return [...rankedClubs.map((ranked) => ranked.evaluation), ...unranked]
}
