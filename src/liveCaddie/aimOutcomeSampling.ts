import { canopyNear, tacticalKindNear, woodsNear } from '../courseGeometry/tacticalClassification'
import { terrainFt } from '../courseGeometry/greenDetailFromTerrain'
import { TACTICAL_SURFACE_SEMANTICS } from '../courseGeometry/semantics'
import type {
  CourseHoleGeometry,
  CoursePointYds,
  CourseSurfaceClassification,
} from '../courseGeometry/types'
import { penaltyReliefPoint, resolveCarryAwareLanding } from './carryAwareLanding'
import {
  buildDecisionLandingState,
  type DecisionLandingState,
} from './decisionLandingState'

export const MODELED_AIM_SAMPLE_COUNT = 2048

export type AimSurfaceDistribution = {
  bySurface: Partial<Record<CourseSurfaceClassification, number>>
  preferred: number
  rough: number
  trouble: number
  penalty: number
  unknown: number
}

export type ModeledAimSample = {
  /** Airborne touchdown point. */
  carryLanding: CoursePointYds
  /**
   * Where the ball finishes: the rest point after rollout (scaled by surface and
   * slope when a roll model is applied), unless it touched down in, or rolled
   * into, water / penalty / bunker (carryAwareLanding).
   */
  landing: CoursePointYds
  /** Rest point if no hazard stopped the rollout. */
  unobstructedLanding?: CoursePointYds
  /** The player's stock rollout for this sample, before any surface/slope scaling. */
  stockRollYds?: number
  /** The flight ran into trees: right after launch, or on the way down. The landing is where it hit. */
  flightTag?: FlightTreeTag
  kind: CourseSurfaceClassification
  /** Exact geometric state retained for later SG/value evaluation. */
  state: DecisionLandingState
}

/** Where the ball first meets the ground, and where it comes to rest. */
export type LandingResolution = Readonly<{ touchdown: CoursePointYds; rest: CoursePointYds }>

export type LandingTransform = ((
  carryLanding: CoursePointYds,
  baselineLanding: CoursePointYds,
) => CoursePointYds) & {
  /**
   * Touchdown and rest together. The roll model's touchdown can be short of the
   * carry point (a ball flying into the face of a hill), and hazard capture has
   * to start from where the ball really comes down.
   */
  resolve?: (carryLanding: CoursePointYds, baselineLanding: CoursePointYds) => LandingResolution
}

export const resolveLanding = (
  transform: LandingTransform | undefined,
  carryLanding: CoursePointYds,
  baselineLanding: CoursePointYds,
): LandingResolution => {
  if (!transform) return { touchdown: carryLanding, rest: baselineLanding }
  if (transform.resolve) return transform.resolve(carryLanding, baselineLanding)
  return { touchdown: carryLanding, rest: transform(carryLanding, baselineLanding) }
}

export type AimProbabilityContour = {
  probability: 0.5 | 0.8 | 0.95
  carryRadiusYds: number
  lateralRadiusYds: number
}

type StandardizedSample = {
  carryZ: number
  lateralZ: number
  radius: number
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

const halton = (index: number, base: number) => {
  let result = 0
  let fraction = 1 / base
  let value = index
  while (value > 0) {
    result += fraction * (value % base)
    value = Math.floor(value / base)
    fraction /= base
  }
  return result
}

const buildStandardizedSamples = (): StandardizedSample[] => {
  const halfCount = MODELED_AIM_SAMPLE_COUNT / 2
  const samples: StandardizedSample[] = []

  for (let index = 1; index <= halfCount; index += 1) {
    // Deterministic low-discrepancy uniforms transformed through Box-Muller.
    // Mirroring every point makes the finite cloud exactly centered at zero.
    const u1 = Math.max(1e-12, halton(index, 2))
    const u2 = halton(index, 3)
    const radius = Math.sqrt(-2 * Math.log(u1))
    const theta = 2 * Math.PI * u2
    const carryZ = radius * Math.cos(theta)
    const lateralZ = radius * Math.sin(theta)
    const standardizedRadius = Math.hypot(carryZ, lateralZ)

    samples.push({ carryZ, lateralZ, radius: standardizedRadius })
    samples.push({ carryZ: -carryZ, lateralZ: -lateralZ, radius: standardizedRadius })
  }

  return samples
}

const STANDARDIZED_SAMPLES = buildStandardizedSamples()

/** The deterministic standard-normal pairs behind every modeled cloud (read-only). */
export const standardizedAimSamples = (): readonly StandardizedSample[] => STANDARDIZED_SAMPLES

/**
 * One simulated shot, already in live conditions: touchdown distance, rest
 * distance and offline (yards right of the aim line). Supplied when the core
 * is built from the player's own shots (empiricalShotCore) instead of the
 * bell curve around Stock.
 */
export type ShotDraw = {
  carryYds: number
  totalYds: number
  offlineYds: number
}
const SORTED_RADII = STANDARDIZED_SAMPLES.map((sample) => sample.radius).sort((a, b) => a - b)

const sampledQuantile = (probability: number) => {
  const index = Math.max(
    0,
    Math.min(SORTED_RADII.length - 1, Math.ceil(probability * SORTED_RADII.length) - 1),
  )
  return SORTED_RADII[index]
}

const CONTOUR_RADII = {
  0.5: sampledQuantile(0.5),
  0.8: sampledQuantile(0.8),
  0.95: sampledQuantile(0.95),
} as const

const summarizeSurfaceKinds = (
  samples: readonly ModeledAimSample[],
): AimSurfaceDistribution => {
  const counts: Partial<Record<CourseSurfaceClassification, number>> = {}
  samples.forEach((sample) => {
    counts[sample.kind] = (counts[sample.kind] ?? 0) + 1
  })

  const denominator = Math.max(1, samples.length)
  const bySurface: Partial<Record<CourseSurfaceClassification, number>> = {}
  Object.entries(counts).forEach(([kind, count]) => {
    bySurface[kind as CourseSurfaceClassification] = count / denominator
  })

  let preferred = 0
  let rough = 0
  let trouble = 0
  let penalty = 0
  let unknown = 0
  Object.entries(bySurface).forEach(([kind, fraction]) => {
    const typedKind = kind as CourseSurfaceClassification
    const semantics = TACTICAL_SURFACE_SEMANTICS[typedKind]
    if (semantics.preferred) preferred += fraction
    if (typedKind === 'rough') rough += fraction
    if (semantics.countsAsTrouble) trouble += fraction
    if (semantics.countsAsPenalty) penalty += fraction
    if (typedKind === 'unknown') unknown += fraction
  })

  return { bySurface, preferred, rough, trouble, penalty, unknown }
}

/**
 * Trees in the flight path (spec: claude/spec-long-shot-engine.md, piece 3).
 * Only the landing used to be classified, so a drive through the trees 25 yd
 * ahead, or one coming down through a tree line short of the fairway, counted
 * as landing clean.
 * - Launch: points 12, 24 and 36 yd along the flight. The ball is below tree
 *   height there for every club, so 2 of the 3 in woods = blocked (one woods
 *   point alone is usually an outline brushing the line).
 * - Descent: 8 and 16 yd before touchdown, where the ball is under 15 yd high
 *   (d × tan(descent) < 15): woods there = it came down through the trees.
 * Woods = mapped trees (woods/scrub context) whatever the surface under them,
 * or what the tactical classifier calls deep rough.
 */
const LAUNCH_CHECK_YDS = [12, 24, 36] as const
const DESCENT_CHECK_YDS = [8, 16] as const
const TREE_HEIGHT_YDS = 15
/**
 * Mid-flight (Georgia Golf Club 2 and 9, 20 Nov: a tee shot through a stand of
 * pines to the next fairway passed both checks above). Between them, every
 * MID_STEP_YDS the ball's height is compared with the canopy: two points in a row
 * inside mapped trees with the ball below CANOPY_YDS = it flew into them. No
 * canopy heights are in the course packages yet, so one height for all trees,
 * set high on purpose (tall pines run 80-100 ft): the caddie should not
 * recommend threading a stand.
 */
const CANOPY_YDS = 27
const MID_STEP_YDS = 8
/** When the club has no measured peak height. */
export const DEFAULT_PEAK_YDS = 28
/** Share of the carry at which the ball peaks (a little past halfway for full shots). */
const APEX_SHARE = 0.56

export type FlightTreeTag = 'trees-early' | 'trees-mid' | 'trees-late'

/** Height of the ball (yd above the launch) `d` yd along a flight of `carry` yd. */
export const ballHeightAt = (d: number, carry: number, peakYds: number, descentDeg: number | null) => {
  const apex = carry * APEX_SHARE
  if (d <= apex) return peakYds * (1 - ((apex - d) / apex) ** 2)
  // Fall from the apex so the arrival angle matches the club's descent where known.
  const fall = carry - apex
  const tan = typeof descentDeg === 'number' && descentDeg > 0 ? Math.tan((descentDeg * Math.PI) / 180) : null
  const power = tan ? Math.min(4, Math.max(1.2, (tan * fall) / peakYds)) : 2
  return peakYds * (1 - ((d - apex) / fall) ** power)
}

/**
 * Mapped trees are not a wall (1 Dec, Big Met and True Blue: every long club marked down by up to
 * 0.9 strokes while players hit them clean). A loaded course's tree map is real-world tree cover,
 * dense and coarse; GSPro's trees are single trees with gaps. So a flight that crosses mapped trees
 * is a chance of trouble that grows with how much of them it crosses, and a stand (the Georgia
 * pines the mid check was written for) is still close to certain.
 */
// Trees at launch height right ahead: close to certain when they are really there.
const EARLY_CERTAINTY = { 2: 0.85, 3: 0.95 } as const
const LATE_CERTAINTY = { 1: 0.5, 2: 0.85 } as const
/** Two points in a row (16 yd of trees) to six or more (a stand). */
const midCertainty = (pointsInARow: number) => Math.min(0.9, 0.3 + (pointsInARow - 2) * 0.15)

/**
 * For a flight from `from` to `to`: at distance d along it, how far (yards) the ground sits below
 * the straight line between the two ends' ground. 0 everywhere without terrain, or where any of
 * the three heights is missing (sea, off the grid).
 */
export const groundReliefAlong = (
  hole: CourseHoleGeometry,
  from: CoursePointYds,
  to: CoursePointYds,
): ((d: number) => number) => {
  const terrain = hole.terrain
  if (!terrain) return () => 0
  const startFt = terrainFt(terrain, from[0], from[1])
  const endFt = terrainFt(terrain, to[0], to[1])
  if (!Number.isFinite(startFt) || !Number.isFinite(endFt)) return () => 0
  const length = Math.hypot(to[0] - from[0], to[1] - from[1])
  if (length <= 0) return () => 0
  const ux = (to[0] - from[0]) / length, uy = (to[1] - from[1]) / length
  return (d: number) => {
    const groundFt = terrainFt(terrain, from[0] + ux * d, from[1] + uy * d)
    if (!Number.isFinite(groundFt)) return 0
    const lineFt = startFt + (endFt - startFt) * Math.min(1, Math.max(0, d / length))
    return (lineFt - groundFt) / 3
  }
}

export const flightBlockedAt = (
  hole: CourseHoleGeometry,
  ball: CoursePointYds,
  carryLanding: CoursePointYds,
  descentDeg: number | null,
  peakHeightYds?: number | null,
  /**
   * GSPro itself reports the ball on a playable lie (tee, fairway, rough, sand). If the map has
   * that same spot inside trees, the map is wrong here, and its trees just ahead prove nothing:
   * the launch check is skipped (Big Met 9: a ball in GSPro's rough, 93% "blocked at launch").
   */
  ballOnPlayableLie = false,
  /**
   * GSPro has the ball on the fairway. From there the line to the target is the hole's own line:
   * trees just ahead aren't in play, and trees in flight only when it is a real stand (four
   * points in a row), at half the chance (Brian, 1 Dec: "that should be damn rare"). A shot
   * that comes down in trees wide of the target is still counted.
   */
  ballOnFairway = false,
): { point: CoursePointYds; tag: FlightTreeTag; certainty: number } | null => {
  const dx = carryLanding[0] - ball[0]
  const dy = carryLanding[1] - ball[1]
  const carry = Math.hypot(dx, dy)
  if (carry < 50) return null
  const ux = dx / carry, uy = dy / carry
  const at = (d: number): CoursePointYds => [ball[0] + ux * d, ball[1] + uy * d]
  // Trees whatever the ground under them (trees on mapped rough used to be missed), or mapped deep rough/scrub.
  const woods = (p: CoursePointYds) => woodsNear(hole, p) || tacticalKindNear(hole, p) === 'deep-rough'
  const peak = typeof peakHeightYds === 'number' && peakHeightYds > 0.3 ? peakHeightYds : DEFAULT_PEAK_YDS
  // How far the ground under the flight sits below the straight line from the ball's ground to
  // the landing's (yards): a valley under the flight lifts the ball that much clear of its trees,
  // a rise between brings it closer (Cape Kidnappers 6: tee and green high, scrub in the valley).
  const relief = groundReliefAlong(hole, ball, carryLanding)
  // Trees of known height (LiDAR canopy): in the way only where the ball is below their tops.
  // Unknown height: as before.
  const knownCanopy = (p: CoursePointYds) => {
    const canopy = canopyNear(hole, p)
    return canopy > 0 && Number.isFinite(canopy) ? canopy : null
  }
  if (!ballOnFairway && !(ballOnPlayableLie && woods(ball))) {
    const early = LAUNCH_CHECK_YDS.filter((d) => d < carry - 10).map((d) => {
      const p = at(d)
      const known = knownCanopy(p)
      return { d, hit: known != null ? ballHeightAt(d, carry, peak, descentDeg) + relief(d) < known : woods(p) }
    })
    const hits = early.filter((e) => e.hit).length
    if (hits >= 2) {
      return { point: at(early.find((e) => e.hit)!.d), tag: 'trees-early', certainty: EARLY_CERTAINTY[hits as 2 | 3] }
    }
  }
  if (typeof descentDeg === 'number' && descentDeg > 0) {
    const tan = Math.tan((descentDeg * Math.PI) / 180)
    let first: CoursePointYds | null = null
    let hits = 0
    for (const back of [...DESCENT_CHECK_YDS].reverse()) {
      if (back > carry - 40) continue
      const p = at(carry - back)
      const known = knownCanopy(p)
      const hit = known != null
        ? back * tan + relief(carry - back) < known
        : back * tan < TREE_HEIGHT_YDS && woods(p)
      if (hit) {
        hits += 1
        first ??= p
      }
    }
    if (first) return { point: first, tag: 'trees-late', certainty: LATE_CERTAINTY[hits as 1 | 2] }
  }
  // The longest run of points in a row inside mapped trees with the ball below the canopy.
  let run = 0, runStart: number | null = null
  let longest = 0, longestStart: number | null = null
  for (let d = LAUNCH_CHECK_YDS[LAUNCH_CHECK_YDS.length - 1] + MID_STEP_YDS; d < carry - DESCENT_CHECK_YDS[0]; d += MID_STEP_YDS) {
    const canopy = canopyNear(hole, at(d))
    const low = canopy > 0 && ballHeightAt(d, carry, peak, descentDeg) + relief(d) < (Number.isFinite(canopy) ? canopy : CANOPY_YDS)
    if (low) {
      if (run === 0) runStart = d
      run += 1
      if (run > longest) { longest = run; longestStart = runStart }
    } else {
      run = 0
    }
  }
  if (ballOnFairway) {
    return longest >= 4 && longestStart !== null ? { point: at(longestStart), tag: 'trees-mid', certainty: midCertainty(longest) / 2 } : null
  }
  if (longest >= 2 && longestStart !== null) return { point: at(longestStart), tag: 'trees-mid', certainty: midCertainty(longest) }
  return null
}

export const sampleModeledAimDistribution = ({
  hole,
  ball,
  aimPoint,
  carryMeanYds,
  totalMeanYds,
  lateralMeanYds,
  carrySigmaYds,
  totalSigmaYds,
  lateralSigmaYds,
  pinLocalYds,
  landingTransform,
  flightCheck,
  shotDraws,
  keepOneIn,
}: {
  hole: CourseHoleGeometry
  ball: CoursePointYds
  aimPoint: CoursePointYds
  carryMeanYds: number
  /** Resting-distance mean. Falls back to carry when total is unavailable. */
  totalMeanYds?: number | null
  lateralMeanYds: number
  carrySigmaYds: number | null | undefined
  /** Resting-distance variability. Falls back to carry sigma when unavailable. */
  totalSigmaYds?: number | null
  lateralSigmaYds: number | null | undefined
  /** Exact live pin when available; falls back to the imported geometry marker. */
  pinLocalYds?: CoursePointYds | null
  /** Optional destination-terrain transform applied after baseline rollout. */
  landingTransform?: LandingTransform
  /** Check the flight against woods right after launch and on the way down (spec piece 3). */
  flightCheck?: Readonly<{ descentDeg: number | null; peakHeightYds?: number | null; ballOnPlayableLie?: boolean; ballOnFairway?: boolean }> | null
  /**
   * The player's own shot shape (empiricalShotCore). When present these draws
   * replace the bell curve; carry/lateral sigmas still size the map's rings.
   */
  shotDraws?: readonly ShotDraw[] | null
  /**
   * Screening: play 1 shot in this many (a quick look at a line before the full cloud). The
   * player's own draws are laid out shot by shot, so every Nth keeps each shot's share; the
   * bell curve's are a low-discrepancy sequence in mirrored pairs, so its start is itself a
   * centered, even cloud.
   */
  keepOneIn?: number
}): {
  distribution: AimSurfaceDistribution
  meanCarryLanding: CoursePointYds
  meanLanding: CoursePointYds
  samples: ModeledAimSample[]
  probabilityContours: AimProbabilityContour[]
} | null => {
  if (
    typeof carrySigmaYds !== 'number' ||
    !Number.isFinite(carrySigmaYds) ||
    carrySigmaYds <= 0 ||
    typeof lateralSigmaYds !== 'number' ||
    !Number.isFinite(lateralSigmaYds) ||
    lateralSigmaYds <= 0
  ) {
    return null
  }

  const forward = unit(vector(ball, aimPoint))
  const right = rightOf(forward)
  const resolvedTotalMean =
    typeof totalMeanYds === 'number' && Number.isFinite(totalMeanYds)
      ? Math.max(carryMeanYds, totalMeanYds)
      : carryMeanYds
  const resolvedTotalSigma =
    typeof totalSigmaYds === 'number' && Number.isFinite(totalSigmaYds) && totalSigmaYds > 0
      ? totalSigmaYds
      : carrySigmaYds
  const thin = typeof keepOneIn === 'number' && keepOneIn > 1 ? Math.floor(keepOneIn) : 1
  const draws: readonly ShotDraw[] = shotDraws && shotDraws.length > 0
    ? (thin > 1 ? shotDraws.filter((_, index) => index % thin === 0) : shotDraws)
    : (thin > 1 ? STANDARDIZED_SAMPLES.slice(0, Math.max(2, 2 * Math.floor(STANDARDIZED_SAMPLES.length / thin / 2))) : STANDARDIZED_SAMPLES).map(({ carryZ, lateralZ }) => {
        const carry = Math.max(0, carryMeanYds + carryZ * carrySigmaYds)
        // Use the same longitudinal quantile for carry and total so the modeled
        // rollout does not invent an independent second source of shot-length noise.
        return {
          carryYds: carry,
          totalYds: Math.max(carry, resolvedTotalMean + carryZ * resolvedTotalSigma),
          offlineYds: lateralMeanYds + lateralZ * lateralSigmaYds,
        }
      })
  const average = (pick: (draw: ShotDraw) => number) =>
    draws.reduce((sum, draw) => sum + pick(draw), 0) / draws.length
  const centerCarry = shotDraws?.length ? average((draw) => draw.carryYds) : carryMeanYds
  const centerTotal = shotDraws?.length ? average((draw) => draw.totalYds) : resolvedTotalMean
  const centerOffline = shotDraws?.length ? average((draw) => draw.offlineYds) : lateralMeanYds
  const meanCarryLanding = addScaled(ball, forward, centerCarry, right, centerOffline)
  const baselineMeanLanding = addScaled(ball, forward, centerTotal, right, centerOffline)
  const meanLanding = landingTransform
    ? landingTransform(meanCarryLanding, baselineMeanLanding)
    : baselineMeanLanding

  const samples = draws.map(({ carryYds: carry, totalYds: total, offlineYds: offline }, drawIndex): ModeledAimSample => {
    const carryLanding = addScaled(ball, forward, carry, right, offline)
    const baselineLanding = addScaled(ball, forward, total, right, offline)
    const crossing = flightCheck
      ? flightBlockedAt(hole, ball, carryLanding, flightCheck.descentDeg, flightCheck.peakHeightYds, flightCheck.ballOnPlayableLie === true, flightCheck.ballOnFairway === true)
      : null
    // Crossing mapped trees is a chance of hitting them, not a certainty: this share of the
    // flights that cross are stopped (the same ones every run: an even spread by draw number).
    const blocked = crossing && ((drawIndex + 0.5) * 0.6180339887498949) % 1 < crossing.certainty ? crossing : null
    if (blocked) {
      const classification = { kind: 'deep-rough' as const, surfaceId: null, confidence: 'medium' as const }
      return {
        carryLanding,
        landing: blocked.point,
        stockRollYds: total - carry,
        flightTag: blocked.tag,
        kind: classification.kind,
        state: buildDecisionLandingState(hole, blocked.point, classification, pinLocalYds),
      }
    }
    const { touchdown, rest } = resolveLanding(landingTransform, carryLanding, baselineLanding)
    const { landing, classification } = resolveCarryAwareLanding(hole, touchdown, rest)
    const relief = classification.kind === 'water' || classification.kind === 'penalty'
      ? penaltyReliefPoint(hole, ball, landing)
      : null
    return {
      carryLanding,
      landing,
      unobstructedLanding: rest,
      stockRollYds: total - carry,
      kind: classification.kind,
      state: buildDecisionLandingState(hole, landing, classification, pinLocalYds, ball, relief),
    }
  })

  const probabilityContours: AimProbabilityContour[] = [0.5, 0.8, 0.95].map(
    (probability) => {
      const radius = CONTOUR_RADII[probability as keyof typeof CONTOUR_RADII]
      return {
        probability: probability as AimProbabilityContour['probability'],
        carryRadiusYds: radius * resolvedTotalSigma,
        lateralRadiusYds: radius * lateralSigmaYds,
      }
    },
  )

  return {
    distribution: summarizeSurfaceKinds(samples),
    meanCarryLanding,
    meanLanding,
    samples,
    probabilityContours,
  }
}
