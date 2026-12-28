import { gsproAltitudeCarryFraction } from './airAltitudeAdjustment'
import { simulateFlight } from './flightPhysics'
import { applySurfaceLaunchFactors, getSurfaceResponse, surfaceResponseFromFactors, type GivenSurfaceFactors } from './surfaceResponse'

/**
 * How big a swing a part wedge needs: the level, calm, sea-level carry that lands `carryYds` out in
 * these conditions.
 *
 * It flies the part wedge itself. Before (to 28 Dec 2026) Looper worked out what the conditions did to the
 * player's shortest FULL club and took a share of it by distance. That is wrong for height and sand: a green
 * 15 ft up costs a 60 yd wedge more than a full one, because it comes in flatter, not two thirds as much.
 * Sanctuary 16, 28 Dec: 69 yd from sand to a green 17 ft up said 73; it needed about 85.
 *
 * The flight model runs short of GSPro on wedges, so it is only used for ratios: the same ball in these
 * conditions against that ball on level ground. The ball speeds are GSPro's own (WEDGE_SPEED), and so
 * is what altitude adds (gsproAltitudeCarryFraction).
 */

/** The standard wedge flight of the wedge card. */
export const PARTIAL_LAUNCH_DEG = 28.5
const SPIN_PER_MPH = 138
/** GSPro ball speed and level carry of that flight: the 'standard' rows in chipOptions. */
const WEDGE_SPEED: ReadonlyArray<readonly [mph: number, carryYds: number]> = [[48.9, 44.08], [55.3, 54.58], [57.5, 58.21], [61.8, 65.4], [78.1, 88.32]]
/** Shorter than this wasn't checked against real shots; the chip card has its own numbers there. */
export const PARTIAL_SWING_MIN_YDS = 40

export type PartialSwingInput = Readonly<{
  carryYds: number
  /** Landing spot above (+) or below the ball, feet. */
  riseFt?: number | null
  altitudeFt?: number | null
  windMph?: number | null
  /** Where the wind comes from: 0 = into the player, 90 = from the right. */
  windRelativeDeg?: number | null
  /** Null: from a clean lie (the wedge card prices the rough on its own). */
  surface?: string | null
  surfaceFactors?: GivenSurfaceFactors | null
}>

export type PartialSwing = Readonly<{
  swingYds: number
  /** Yards each thing adds to the swing (+ plays longer). They add up to swingYds - carryYds. */
  altitudeYds: number
  windYds: number
  heightYds: number
  surfaceYds: number
  /** How far the wind carries the ball sideways, yards (+ right). */
  windDriftYds: number
}>

const finite = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value)

const speedForSwing = (carryYds: number) => {
  const rows = WEDGE_SPEED
  let i = 1
  while (i < rows.length - 1 && carryYds > rows[i][1]) i += 1
  const [a, b] = [rows[i - 1], rows[i]]
  return a[0] + ((b[0] - a[0]) * (carryYds - a[1])) / (b[1] - a[1])
}

type Conditions = Readonly<{ altitudeFt: number; windMph: number; windRelativeDeg: number; riseFt: number; surface: string | null; surfaceFactors: GivenSurfaceFactors | null }>

const flown = (swingYds: number, at: Conditions) => {
  const mph = speedForSwing(swingYds)
  const clean = { ballSpeedMph: mph, vlaDeg: PARTIAL_LAUNCH_DEG, hlaDeg: 0, totalSpinRpm: mph * SPIN_PER_MPH, spinAxisDeg: 0 }
  const level = simulateFlight(clean)
  if (!level.ok || !finite(level.carryYds) || level.carryYds <= 0) return null
  const launch = at.surface || at.surfaceFactors
    ? applySurfaceLaunchFactors(clean, at.surfaceFactors
      ? surfaceResponseFromFactors(at.surface, at.surfaceFactors) : getSurfaceResponse(at.surface, clean))
    : clean
  const here = simulateFlight(launch, { windMph: at.windMph, windRelativeDeg: at.windRelativeDeg, landingElevationDeltaFt: at.riseFt })
  // Never climbs to a landing that high: no carry there at all.
  if (!here.ok || !finite(here.carryYds)) return { carryYds: 0, driftYds: 0 }
  const air = 1 + gsproAltitudeCarryFraction(launch, at.altitudeFt)
  return { carryYds: swingYds * (here.carryYds / level.carryYds) * air, driftYds: here.offlineYds ?? 0 }
}

const solve = (carryYds: number, at: Conditions) => {
  let low = Math.max(15, carryYds * 0.5)
  let high = carryYds * 2
  let drift = 0
  for (let i = 0; i < 16; i += 1) {
    const middle = (low + high) / 2
    const result = flown(middle, at)
    if (!result) return null
    drift = result.driftYds
    if (result.carryYds < carryYds) low = middle
    else high = middle
  }
  return { swingYds: (low + high) / 2, driftYds: drift }
}

// The page asks on every render; the answer only changes with the shot.
const kept = new Map<string, PartialSwing | null>()
export const partialSwing = (input: PartialSwingInput): PartialSwing | null => {
  const key = JSON.stringify([input.carryYds, input.riseFt, input.altitudeFt, input.windMph, input.windRelativeDeg, input.surface, input.surfaceFactors])
  const before = kept.get(key)
  if (before !== undefined) return before
  const answer = workOut(input)
  if (kept.size > 40) kept.clear()
  kept.set(key, answer)
  return answer
}

const workOut = (input: PartialSwingInput): PartialSwing | null => {
  const { carryYds } = input
  if (!finite(carryYds) || carryYds < PARTIAL_SWING_MIN_YDS) return null
  const calm: Conditions = { altitudeFt: 0, windMph: 0, windRelativeDeg: 0, riseFt: 0, surface: null, surfaceFactors: null }
  const thin = { ...calm, altitudeFt: finite(input.altitudeFt) ? input.altitudeFt : 0 }
  const windy = { ...thin, windMph: finite(input.windMph) ? input.windMph : 0, windRelativeDeg: finite(input.windRelativeDeg) ? input.windRelativeDeg : 0 }
  const high = { ...windy, riseFt: finite(input.riseFt) ? input.riseFt : 0 }
  const lie = { ...high, surface: input.surface ?? null, surfaceFactors: input.surfaceFactors ?? null }
  const steps = [calm, thin, windy, high, lie].map((at) => solve(carryYds, at))
  if (steps.some((step) => step == null)) return null
  const [base, air, wind, height, surface] = steps as { swingYds: number; driftYds: number }[]
  return {
    swingYds: carryYds + surface.swingYds - base.swingYds,
    altitudeYds: air.swingYds - base.swingYds,
    windYds: wind.swingYds - air.swingYds,
    heightYds: height.swingYds - wind.swingYds,
    surfaceYds: surface.swingYds - height.swingYds,
    windDriftYds: surface.driftYds,
  }
}
