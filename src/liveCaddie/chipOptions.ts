/**
 * Around the green: the four chip shots, each sized to finish at the hole.
 *
 * Flight comes from GSPro itself: the same four shots fired at Briarwood West on 20 Nov (bump 12°, chip 20°,
 * pitch 28°, flop 40° launch; TrackMan-typical spin rising with ball speed), carry 5 to 43 yd. Release comes
 * from the chip fit in greenReleaseModel (landing on the green; a chip landing in the fairway is read as a
 * green of the fairway's grass and firmness, 1.2 yd mean on shots not in the fit).
 *
 * Every option is shown. A verdict only when there's a reason (Brian, 21 Nov): the flop is for tight windows
 * (short-sided, downhill, must stop), otherwise it's the hardest distance to judge; a shot that would land in
 * rough, sand or water is flagged. The rest are "pick what you're comfortable with".
 */
import {
  greenReleaseFromLanding,
  greenReleaseOnSlope,
  greenReleaseShape,
  type GreenConditions,
} from './greenReleaseModel'
import { sidehillLieShare, upDownLieShare } from './lieResponse'
import { puttSpeedFor, rollOnGreen, type SlopeField } from './puttRead'
import { sandSpeedFactor, sandSpinFactor } from './surfaceResponse'
import type { PlayerFamilyFit } from './playerShortGame'

/**
 * Partial wedges (23 Nov): from the chip zone up to the player's shortest full club, the same card
 * with four flights instead of four chips. Same sizing, same release model (its partial-wedge fit).
 */
export type WedgeType = 'runner' | 'flighted' | 'standard' | 'high'
export type ChipType = 'bump' | 'chip' | 'pitch' | 'flop' | WedgeType
export type ShotFamily = 'chip' | 'wedge'
export const CHIP_TYPES: readonly ChipType[] = ['bump', 'chip', 'pitch', 'flop']
export const WEDGE_TYPES: readonly WedgeType[] = ['runner', 'flighted', 'standard', 'high']
export const familyOf = (type: ChipType): ShotFamily => ((WEDGE_TYPES as readonly ChipType[]).includes(type) ? 'wedge' : 'chip')
const typesOf = (family: ShotFamily): readonly ChipType[] => (family === 'wedge' ? WEDGE_TYPES : CHIP_TYPES)
/**
 * The launch each flight is offered at until the player's own replaces it. The chips are the shots
 * golfers actually play (Brian, 29 Nov: a bump and run is a 7 or 8 iron, about 16°, not the 12° of a
 * hybrid or a 5 iron; his 8 iron came off at 18° to 23°). Other players' short shots agree: about
 * one in nine launches under 14°.
 */
export const CHIP_LAUNCH_DEG: Readonly<Record<ChipType, number>> = {
  bump: 16, chip: 21, pitch: 28, flop: 40, runner: 16, flighted: 23, standard: 29, high: 36,
}
/** The launch GSPro's test shots below were hit at. A flight offered between two is read between them. */
const MEASURED_LAUNCH_DEG: Readonly<Record<ChipType, number>> = {
  bump: 12, chip: 20, pitch: 28, flop: 40, runner: 16, flighted: 23, standard: 29, high: 36,
}
/** What each chip is (a description, never a pick). */
export const CHIP_NOTE: Readonly<Record<'bump' | 'chip' | 'pitch' | 'flop', string>> = {
  bump: 'Low, lands just on and runs like a putt',
  chip: 'A little air, more run than carry',
  pitch: 'About as much air as run',
  flop: 'High, lands soft, stops',
}
/**
 * The club a chip at this launch usually is, so "bump and run" reads as the 7 or 8 iron it is. Goes
 * by the launch shown, so a player whose own bump comes off at 12° is told a longer club.
 */
export const chipClubHint = (launchDeg: number): string =>
  launchDeg < 13 ? 'hybrid to 6 iron'
    : launchDeg < 19 ? '7 or 8 iron'
      : launchDeg < 25 ? '9 iron or PW'
        : launchDeg < 35 ? 'GW or SW'
          : 'LW or open SW'
export const CHIP_LABEL: Readonly<Record<ChipType, string>> = {
  bump: 'Bump and run', chip: 'Chip', pitch: 'Pitch', flop: 'Flop',
  runner: 'Runner', flighted: 'Flighted', standard: 'Standard', high: 'High',
}
/** What each wedge flight is, and the club it usually is (a hint, never a pick). */
export const WEDGE_NOTE: Readonly<Record<WedgeType, Readonly<{ what: string; usually: string }>>> = {
  runner: { what: 'Low, lands short, runs out', usually: 'PW or 9 iron' },
  flighted: { what: 'Low, one hop and checks', usually: 'any wedge, ball back' },
  standard: { what: 'Mid height, short release', usually: '50° to 56°' },
  high: { what: 'Lands soft, stops', usually: '58° or 60°' },
}
/** Chip cards take over from the club recommendation inside this distance, off the green. */
export const CHIP_ZONE_YDS = 40
/** Looper's green ending closer than this to the pin, on the ball's side, is probably a short outline. */
export const GREEN_EDGE_DOUBT_YDS = 7

/**
 * The chip to show first. Looper's pick when there is one. Otherwise never a low shot landing short
 * of the green (the bank and any sidehill there aren't read: Brian, 21 Nov): the highest shot that
 * isn't ruled out, which lands nearest the green with the least run over that ground.
 */
export const defaultChip = (options: readonly ChipOption[], distanceYds?: number): ChipOption | null =>
  options.find((o) => o.verdict === 'good')
  // No pick, but one shot is left standing (everything else ruled out): that one.
  ?? options.find((o) => o.verdict === 'fine')
  ?? [...options].reverse().find((o) => o.verdict === 'short')
  // Every one is avoid (Bellerive 4, 21 Nov: an 8 yd chip to a pin on the edge of Looper's green):
  // still show something to aim, the one that finishes nearest the hole, since the map can be off.
  ?? (options.length
    ? options.reduce((best, o) => {
      const miss = (x: ChipOption) => Math.abs(x.flight.carryYds + x.runYds - (distanceYds ?? 0))
      return distanceYds == null
        ? (o.flight.carryYds + o.runYds < best.flight.carryYds + best.runYds ? o : best)
        : miss(o) < miss(best) ? o : best
    })
    : null)

/** GSPro, 20 Nov: [ball speed mph, launch spin rpm, carry yd, landing speed mph, descent deg, landing spin rpm]. */
const FLIGHT: Readonly<Record<ChipType, readonly (readonly number[])[]>> = {
  bump: [[23.6, 903, 4.99, 22.94, 10.54, 888], [26.0, 994, 5.77, 24.86, 8.84, 977], [28.2, 1078, 7.26, 27.06, 10.72, 1056],
    [31.6, 1207, 9.31, 30.06, 10.99, 1179], [34.0, 1301, 10.98, 31.93, 11.27, 1270], [36.5, 1396, 12.27, 33.89, 9.87, 1358],
    [41.5, 1585, 16.82, 37.83, 11.37, 1537], [60.6, 2318, 34.15, 50.15, 9.57, 2210], [65.9, 2518, 42.93, 52.31, 10.52, 2384]],
  chip: [[18.9, 1389, 4.98, 18.14, 18.87, 1361], [20.8, 1529, 5.53, 19.98, 15.54, 1493], [22.6, 1662, 6.91, 21.92, 17.86, 1617],
    [26.0, 1910, 9.56, 24.62, 19.41, 1852], [27.3, 2006, 10.59, 25.38, 19.58, 1945], [29.9, 2196, 12.41, 27.31, 18.45, 2122],
    [33.9, 2494, 16.5, 30.64, 20.05, 2394], [48.5, 3566, 32.85, 39.28, 19.74, 3365], [53.8, 3956, 41.19, 41.54, 20.93, 3696]],
  pitch: [[16.7, 2083, 4.8, 16.78, 25.86, 2027], [18.4, 2293, 5.83, 17.4, 25.68, 2231], [20.4, 2535, 7.39, 19.3, 27.53, 2458],
    [22.6, 2817, 9.09, 21.11, 27.87, 2723], [24.6, 3059, 10.79, 22.76, 28.19, 2947], [25.7, 3199, 11.52, 23.04, 27.16, 3081],
    [30.3, 3768, 16.36, 27.14, 28.93, 3593], [43.0, 5349, 31.71, 34.46, 29.69, 4997], [48.6, 6049, 40.45, 37.31, 31.46, 5574]],
  flop: [[15.4, 1805, 4.96, 14.8, 39.58, 1751], [17.0, 1987, 5.88, 16.24, 38.44, 1920], [18.5, 2162, 7.11, 17.76, 39.9, 2083],
    [20.9, 2453, 8.93, 20.56, 39.94, 2347], [22.3, 2609, 10.27, 20.57, 40.65, 2496], [23.6, 2768, 11.22, 21.8, 39.76, 2639],
    [28.2, 3298, 16.13, 25.56, 41.57, 3112], [39.6, 4635, 30.08, 32.76, 43.06, 4271], [46.0, 5388, 39.22, 36.78, 45.08, 4881]],
  // Partial wedges, GSPro at Briarwood, 23 Nov. Each row is halfway between the clean-contact shot and
  // the same shot with a quarter less spin (most players sit between the two until Looper has read
  // their own). Measured from 42 to 66 yd carry (the runner to 80). The last row of each is not
  // measured: the lofted flights are scaled up by what the measured full sand wedge (78.6 mph,
  // 88.6 yd) adds to the standard flight, and the runner is carried on in a straight line.
  runner: [[54.8, 2878, 41.72, 44.62, 20.78, 2698], [61.3, 3216, 52.16, 46.86, 20.84, 2984], [65.5, 3438, 59.8, 47.9, 21.42, 3168],
    [66.6, 3496, 61.94, 48.12, 21.63, 3216], [68.7, 3602, 65.98, 48.5, 22.09, 3302], [76.0, 3990, 80.08, 49.51, 23.39, 3606],
    [81.2, 4263, 90.0, 50.22, 24.31, 3819]],
  flighted: [[50.5, 5960, 43.25, 39.45, 29.96, 5500], [56.8, 6712, 53.91, 41.16, 31.16, 6122], [59.5, 7028, 58.64, 42.0, 31.95, 6366],
    [63.4, 7488, 65.19, 42.73, 32.95, 6730], [80.1, 8661, 88.03, 47.02, 35.99, 7528]],
  standard: [[48.9, 5862, 44.08, 38.69, 36.67, 5356], [55.3, 6632, 54.58, 40.76, 38.15, 5976], [57.5, 6884, 58.21, 41.46, 38.84, 6174],
    [61.8, 7410, 65.4, 42.39, 40.14, 6584], [78.1, 8571, 88.32, 46.64, 43.83, 7366]],
  high: [[48.5, 4874, 44.94, 38.8, 43.84, 4407], [55.0, 5540, 55.18, 41.47, 45.39, 4934], [56.8, 5712, 58.02, 42.4, 45.91, 5060],
    [61.3, 6176, 65.23, 43.79, 47.18, 5416], [77.5, 7143, 88.08, 48.18, 51.52, 6058]],
}

export type ChipFlight = Readonly<{
  carryYds: number
  ballSpeedMph: number
  spinRpm: number
  landing: Readonly<{ speedMph: number; descentDeg: number; spinRpm: number }>
}>

/**
 * The flight that carries `carryYds`. `launchDeltaDeg` is what the slope under the ball adds to the
 * launch (+ off an upslope): the same carry then comes in steeper and slower, like the next shot up,
 * so it runs less; off a downslope it comes in like the next shot down and runs more. The spin stays
 * this shot's own (per mph), since the swing hasn't changed.
 */
export const chipFlight = (type: ChipType, carryYds: number, launchDeltaDeg = 0): ChipFlight => {
  const family = familyOf(type)
  const carry = measuredChipFlight(type, carryYds).carryYds
  const stock = flightAtLaunch(family, CHIP_LAUNCH_DEG[type], carry)
  if (Math.abs(launchDeltaDeg) < 0.25) return stock
  const moved = flightAtLaunch(family, CHIP_LAUNCH_DEG[type] + launchDeltaDeg, carry)
  if (!(stock.ballSpeedMph > 0)) return moved
  return {
    ...moved,
    spinRpm: (stock.spinRpm / stock.ballSpeedMph) * moved.ballSpeedMph,
    landing: { ...moved.landing, spinRpm: (stock.landing.spinRpm / stock.ballSpeedMph) * moved.ballSpeedMph },
  }
}

/**
 * The family's flight at this launch, read between the two measured flights either side of it:
 * speed, landing and spin per mph all move together, as they do from one club to the next.
 */
const flightAtLaunch = (family: ShotFamily, launchDeg: number, carryYds: number): ChipFlight => {
  const types = typesOf(family)
  const highest = types[types.length - 1]
  const launch = Math.max(MEASURED_LAUNCH_DEG[types[0]], Math.min(MEASURED_LAUNCH_DEG[highest], launchDeg))
  const upper = types.find((t) => MEASURED_LAUNCH_DEG[t] >= launch) ?? highest
  const lower = types[Math.max(0, types.indexOf(upper) - 1)]
  const b = measuredChipFlight(upper, carryYds)
  if (upper === lower || launch >= MEASURED_LAUNCH_DEG[upper]) return { ...b, carryYds }
  const a = measuredChipFlight(lower, carryYds)
  const t = (launch - MEASURED_LAUNCH_DEG[lower]) / (MEASURED_LAUNCH_DEG[upper] - MEASURED_LAUNCH_DEG[lower])
  if (t <= 0) return { ...a, carryYds }
  const mix = (x: number, y: number) => x + (y - x) * t
  const ballSpeedMph = mix(a.ballSpeedMph, b.ballSpeedMph)
  return {
    carryYds,
    ballSpeedMph,
    spinRpm: mix(a.spinRpm / a.ballSpeedMph, b.spinRpm / b.ballSpeedMph) * ballSpeedMph,
    landing: {
      speedMph: mix(a.landing.speedMph, b.landing.speedMph),
      descentDeg: mix(a.landing.descentDeg, b.landing.descentDeg),
      spinRpm: mix(a.landing.spinRpm / a.ballSpeedMph, b.landing.spinRpm / b.ballSpeedMph) * ballSpeedMph,
    },
  }
}

/** The flight as GSPro measured it from a level lie, interpolated between the measured shots. */
const measuredChipFlight = (type: ChipType, carryYds: number): ChipFlight => {
  const rows = FLIGHT[type]
  const c = Math.max(rows[0][2] * 0.5, Math.min(longestCarry(type), carryYds))
  let i = rows.findIndex((row) => row[2] >= c)
  // Past the last row (wedges only): carry the last stretch on in a straight line.
  if (i < 0) i = rows.length - 1
  if (i <= 0) i = 1
  const [a, b] = [rows[i - 1], rows[i]]
  // Below the shortest shot, scale down from it (speed and spin roughly as carry^0.53).
  const t = c < a[2] ? 0 : (c - a[2]) / (b[2] - a[2])
  const lerp = (k: number) => a[k] + (b[k] - a[k]) * t
  const shrink = c < a[2] ? (c / a[2]) ** 0.53 : 1
  return {
    carryYds: c,
    ballSpeedMph: lerp(0) * shrink,
    spinRpm: lerp(1) * shrink,
    landing: { speedMph: lerp(3) * shrink, descentDeg: lerp(4), spinRpm: lerp(5) * shrink },
  }
}

/**
 * The longest carry each shot is sized to. Chips stop at their last measured shot. Wedges go a little
 * past theirs, for a player whose shortest full club carries more than 90 yd.
 */
const longestCarry = (type: ChipType) => {
  const last = FLIGHT[type][FLIGHT[type].length - 1][2]
  return familyOf(type) === 'wedge' ? last * 1.15 : last
}

export type LandingSurface = 'green' | 'fairway' | 'fringe' | 'rough' | 'deep-rough' | 'bunker' | 'water' | 'other'

/** What the ball lands on `carryYds` along the line to the hole, and the slope it then rolls over. */
export type LandingProbe = (carryYds: number) => Readonly<{
  surface: LandingSurface
  /** Rise over run from the landing spot to the hole (+ uphill), when the green map has it. */
  gradeToHole: number | null
  /** Sand or water within a few yards either side of the landing spot, when there is any. */
  sideTrouble?: LandingSurface | null
  /** Height of the landing spot above (+) or below (-) the ball, feet, when known. */
  riseFt?: number | null
}>

export type ChipSetting = Readonly<{
  green: GreenConditions
  fairway: Readonly<{ courseType: GreenConditions['courseType']; fairwayFirmness: GreenConditions['greenFirmness'] }>
  /** Hit from the rough: about a third less spin (GSPro's rough), so a little more run. */
  fromRough: boolean
  /**
   * Hit from sand: only the pitch and flop are offered. GSPro takes about a quarter of a short
   * shot's speed, so the card says how big a swing it takes; spin is scaled by GSPro's sand numbers.
   */
  fromSand?: boolean
  /**
   * The sim's own penalty for the lie (Muni Golf: what it keeps of speed and spin), in place of GSPro's
   * rough and sand numbers. The flight is still sized by its carry; the spin it lands with follows.
   */
  lieFactors?: Readonly<{ speed: number; spin: number }> | null
  /** Slope under the ball along the shot, degrees (+ uphill): changes the launch, so the run. */
  lieUpDownDeg?: number | null
  /**
   * Partial wedges only: what the mapped trees do to a flight (labTrees.ts). Chips fly too low and
   * short for trees on the line to count.
   */
  flightTrees?: (flight: Readonly<{ carryYds: number; launchDeg: number; descentDeg: number }>) =>
    'blocked' | 'close-left' | 'close-right' | 'close-both' | null
  /**
   * The player's own flights of this family, from their rounds (playerShortGame.ts): their launch and
   * spin where they hit a flight often, and the flights they almost never hit.
   */
  player?: PlayerFamilyFit | null
}>

const playerFit = (type: ChipType, setting?: Pick<ChipSetting, 'player'>) => setting?.player?.byType[type] ?? null

/** The launch this flight leaves at: the player's own when they hit it often, else GSPro's stock shot. */
export const launchFor = (type: ChipType, setting?: Pick<ChipSetting, 'player'>) =>
  playerFit(type, setting)?.launchDeg ?? CHIP_LAUNCH_DEG[type]

/**
 * The flight that carries `carryYds` for this player: GSPro's measured flights read at the player's
 * launch (plus what the slope under the ball adds), then the spin set to the player's own per mph.
 */
const flightFor = (type: ChipType, carryYds: number, setting: ChipSetting): ChipFlight => {
  const launch = launchFor(type, setting)
  const slopeDeg = (setting.lieUpDownDeg ?? 0) * upDownLieShare(launch)
  const flight = chipFlight(type, carryYds, launch - CHIP_LAUNCH_DEG[type] + slopeDeg)
  const perMph = playerFit(type, setting)?.spinPerMph
  if (perMph == null || !(flight.ballSpeedMph > 0) || !(flight.spinRpm > 0)) return flight
  const scale = perMph / (flight.spinRpm / flight.ballSpeedMph)
  return { ...flight, spinRpm: flight.spinRpm * scale, landing: { ...flight.landing, spinRpm: flight.landing.spinRpm * scale } }
}

const ROUGH = { speed: 0.97, spin: 0.68 }

export type ChipOption = Readonly<{
  type: ChipType
  launchDeg: number
  flight: ChipFlight
  /** Yards it runs after landing. */
  runYds: number
  landsOn: LandingSurface
  /** The trouble it flies over on the way, and how far past it the ball lands. */
  carries: Readonly<{ surface: LandingSurface; overYds: number; landsPastYds: number }> | null
  /**
   * good: Looper's pick (the lowest shot that lands on the green and stops at the hole);
   * fine: also lands on the green; short: lands short of the green and runs on (the bank and the
   * apron decide it); not-needed: the flop when a lower shot lands on the green; avoid: trouble.
   */
  verdict: 'good' | 'fine' | 'short' | 'not-needed' | 'avoid'
  reason: string | null
  /** From sand: the clean-lie carry of the swing this takes ("swing it like a 27 yd pitch"). */
  swingLikeYds: number | null
  /** Height of the landing spot above (+) or below (-) the ball, feet; null when not known. */
  landingRiseFt: number | null
  /** Mapped trees within a few yards of this flight's line, and which side; null when clear or not checked. */
  treesClose: 'left' | 'right' | 'both' | null
  /** Slope the run rolls over, landing spot to hole (rise over run, + uphill); null when not known. */
  runGrade: number | null
  /** The carry this swing flies on level ground: more than `flight.carryYds` when landing uphill. */
  levelCarryYds: number
  /** The ball as it leaves the lie for that swing (ball data). */
  swingFlight: ChipFlight
  /** Launch and spin are the player's own (from their rounds), not GSPro's stock shot. */
  ownFlight: boolean
  /** A flight the player almost never hits: GSPro's stock numbers, and not Looper's pick while another works. */
  rarelyHit: boolean
  /**
   * From GSPro's rough (19 Dec): how much bigger the swing is than the carry, because the rough takes
   * about 3% of the ball speed (ROUGH). 1.05 means swing it like 5% more. Null off the rough.
   */
  roughSwingRatio?: number | null
}>

/** The swing a part wedge needs: its carry times what the conditions do. `lieIncluded`: the rough is already in the ratio. */
export const wedgeSwingYds = (option: Pick<ChipOption, 'levelCarryYds' | 'roughSwingRatio'>, playRatio: number, lieIncluded: boolean) =>
  option.levelCarryYds * playRatio * (lieIncluded ? 1 : option.roughSwingRatio ?? 1)

/** Ball speed and spin off the club for a swing that carries `swingYds` on the level, with this option's own spin per mph. */
export const swingBall = (option: Pick<ChipOption, 'type' | 'swingFlight'>, swingYds: number) => {
  const rows = FLIGHT[option.type]
  const last = rows[rows.length - 1]
  const before = rows[rows.length - 2]
  const ballSpeedMph = swingYds > last[2]
    ? last[0] + ((last[0] - before[0]) * (swingYds - last[2])) / (last[2] - before[2])
    : chipFlight(option.type, swingYds).ballSpeedMph
  const perMph = option.swingFlight.ballSpeedMph > 0 ? option.swingFlight.spinRpm / option.swingFlight.ballSpeedMph : 0
  return { ballSpeedMph, spinRpm: perMph * ballSpeedMph }
}

/**
 * The level-ground carry of a flight that lands `carryYds` out on ground `riseFt` above the ball.
 * The flight is taken as a parabola through the ball whose slope at its level landing is the shot's
 * measured descent: landing higher cuts it off sooner, so it needs a longer level carry (and lower,
 * a shorter one). 2.5 ft up on a 29 yd pitch: about 30.5. Capped where the flight can't climb that high.
 */
export const levelCarryFor = (carryYds: number, descentDeg: number, riseFt: number | null | undefined) => {
  if (riseFt == null || !Number.isFinite(riseFt) || Math.abs(riseFt) < 0.1 || !(carryYds > 0)) return carryYds
  const slope = Math.tan((descentDeg * Math.PI) / 180)
  const d = carryYds * 3
  const denom = slope * d - riseFt
  if (denom <= slope * d * 0.25) return carryYds * 1.6
  return Math.min(carryYds * 1.6, Math.max(carryYds * 0.6, (slope * d * d) / denom / 3))
}

/**
 * A partial wedge's landing on ground `riseFt` above the ball. Landing higher, the ball
 * hasn't finished dropping: it comes in flatter, so it runs more (Bandon Dunes 1, 26 Dec 2026: a green 13 ft
 * up, card 4.8 yd of run, real 12 to 14).
 *
 * Measured on 3,658 of players' own shots of 40 to 85 mph (51 players, 24 Nov to 26 Dec): every foot up takes
 * 17 mph^2 off the square of the downward speed (gravity alone would be 30; the spin holds the ball up), and
 * the forward speed doesn't change (0.005 mph a foot). With it the descent angle is right to 0.1 deg on
 * average for landings more than 6 ft up (458), from 3 deg off. The run on 92 wedges that landed on greens
 * more than 4 ft up (27 players): 1.0 yd short on average before, 0.3 now.
 * Uphill only: below the ball the same rule made the run a little worse on the 12 there are to check.
 */
const DROP_MPH2_PER_FT = 17
export const landingAtRise = <L extends Readonly<{ speedMph: number; descentDeg: number }>>(landing: L, riseFt: number | null | undefined): L => {
  if (riseFt == null || !Number.isFinite(riseFt) || riseFt < 0.1) return landing
  const down = landing.speedMph * Math.sin((landing.descentDeg * Math.PI) / 180)
  const forward = landing.speedMph * Math.cos((landing.descentDeg * Math.PI) / 180)
  // Never less than half the drop: past that the flight barely clears the ground, and nothing was measured.
  const downThere = Math.sqrt(Math.max((down * 0.5) ** 2, down ** 2 - DROP_MPH2_PER_FT * Math.min(60, riseFt)))
  return { ...landing, speedMph: Math.hypot(forward, downThere), descentDeg: (Math.atan2(downThere, forward) * 180) / Math.PI }
}

/** The raw (before the sand) ball speed that leaves the sand at `afterMph`. */
const rawSpeedFromSand = (afterMph: number, launchDeg?: number) => {
  let raw = afterMph / 0.8
  for (let i = 0; i < 12; i += 1) raw = afterMph / sandSpeedFactor(raw, launchDeg)
  return raw
}

/** The clean-lie carry of a chip hit at `ballSpeedMph`. */
const carryForSpeed = (type: ChipType, ballSpeedMph: number) => {
  const rows = FLIGHT[type]
  if (ballSpeedMph <= rows[0][0]) return rows[0][2] * (ballSpeedMph / rows[0][0]) ** (1 / 0.53)
  for (let i = 1; i < rows.length; i += 1) {
    if (ballSpeedMph <= rows[i][0]) {
      const t = (ballSpeedMph - rows[i - 1][0]) / (rows[i][0] - rows[i - 1][0])
      return rows[i - 1][2] + (rows[i][2] - rows[i - 1][2]) * t
    }
  }
  return rows[rows.length - 1][2]
}

/**
 * What the lie does to a chip. Side slope starts the ball off line (more for the low shots), so the
 * aim moves the other way; an up or down slope changes the launch.
 * `lieLeftRightDeg` is + when the ball will start left; `lieUpDownDeg` is + uphill.
 */
export const chipLieRead = (
  option: Pick<ChipOption, 'launchDeg'>,
  distanceYds: number,
  lieLeftRightDeg: number | null,
  lieUpDownDeg: number | null,
) => {
  const startLeftDeg = lieLeftRightDeg == null ? 0 : lieLeftRightDeg * sidehillLieShare(option.launchDeg)
  return {
    /** Feet to aim left (+) or right (-) of the pin to cancel the lie. */
    aimLeftFt: -distanceYds * 3 * Math.sin((startLeftDeg * Math.PI) / 180),
    /** Degrees the ball launches higher (+) or lower (-) than the card's launch. */
    launchDeltaDeg: lieUpDownDeg == null ? 0 : lieUpDownDeg * upDownLieShare(option.launchDeg),
  }
}

const SURFACE_NAME: Readonly<Record<LandingSurface, string>> = {
  green: 'green', fairway: 'fairway', fringe: 'fringe', rough: 'rough', 'deep-rough': 'deep rough', bunker: 'bunker', water: 'water', other: 'trouble',
}

const BAD_LANDING: Partial<Record<LandingSurface, string>> = {
  rough: 'Lands in the rough', 'deep-rough': 'Lands in deep rough', bunker: 'Lands in the bunker', water: 'Lands in the water', other: 'Lands off the short grass',
}

/**
 * A chip has to land at least this far past sand, water or rough it flies over (Brian, 21 Nov: the
 * first card landed on the bunker's lip). A yard or two short is an ordinary miss with a chip.
 */
export const CLEAR_TROUBLE_YDS = 2.5

/** The last stretch of trouble on the line before `carry`: where it ends, or null if the line is clean. */
const troubleBefore = (carry: number, probe: LandingProbe) => {
  let end: number | null = null
  let surface: LandingSurface | null = null
  for (let at = 0.5; at < carry; at += 0.5) {
    const kind = probe(at).surface
    if (BAD_LANDING[kind] && kind !== 'other') {
      end = at
      surface = kind
    }
  }
  return end == null || surface == null ? null : { end, surface }
}

/** Sand, water or rough the ball would have to roll through between landing and the hole. */
const troubleOnTheRun = (carry: number, distanceYds: number, probe: LandingProbe): LandingSurface | null => {
  for (let at = carry + 0.5; at < distanceYds; at += 0.5) {
    const kind = probe(at).surface
    if (BAD_LANDING[kind] && kind !== 'other') return kind
  }
  return null
}

const releaseFor = (type: ChipType, carry: number, probe: LandingProbe, setting: ChipSetting) => {
  const flight = flightFor(type, carry, setting)
  // From sand the flight is the ball as it leaves the sand; its spin is GSPro's sand share of the bigger swing's.
  const own = setting.lieFactors ?? null
  const sandSpin = own ? own.spin / own.speed
    : setting.fromSand
      ? (() => { const launch = launchFor(type, setting); const raw = rawSpeedFromSand(flight.ballSpeedMph, launch); return sandSpinFactor(raw) / sandSpeedFactor(raw, launch) })()
      : 1
  const at = probe(carry)
  const levelLanding = own || setting.fromSand
    ? { ...flight.landing, spinRpm: flight.landing.spinRpm * sandSpin }
    : setting.fromRough
      ? { speedMph: flight.landing.speedMph * ROUGH.speed, descentDeg: flight.landing.descentDeg, spinRpm: flight.landing.spinRpm * ROUGH.spin }
      : flight.landing
  const landing = familyOf(type) === 'wedge' ? landingAtRise(levelLanding, at.riseFt) : levelLanding
  // Rough, sand and water landings weren't measured; take them as stopping where they land, so sizing
  // carries the ball over them onto short grass where it can. Landing just past them counts as in them.
  if (BAD_LANDING[at.surface]) return { flight, run: 0, landsOn: at.surface, grade: at.gradeToHole }
  const trouble = troubleBefore(carry, probe)
  if (trouble && carry - trouble.end < CLEAR_TROUBLE_YDS) {
    return { flight, run: 0, landsOn: trouble.surface, grade: at.gradeToHole }
  }
  // A chip landing in the fairway runs about as it would on a green of the fairway's grass and firmness.
  const conditions: GreenConditions = at.surface === 'green'
    ? setting.green
    : { courseType: setting.fairway.courseType, greenFirmness: setting.fairway.fairwayFirmness, stimp: setting.green.stimp }
  const level = greenReleaseFromLanding(landing, conditions)
  const run = at.gradeToHole != null
    ? greenReleaseOnSlope(level, at.gradeToHole, setting.green.stimp ?? null, greenReleaseShape(landing, conditions))
    : level
  return { flight, run: Math.max(0, run), landsOn: at.surface, grade: at.gradeToHole }
}

/** Size a chip type to finish at the hole `distanceYds` away. */
export const sizeChip = (type: ChipType, distanceYds: number, probe: LandingProbe, setting: ChipSetting) => {
  let lo = FLIGHT[type][0][2] * 0.5
  let hi = Math.min(distanceYds, longestCarry(type))
  if (releaseFor(type, hi, probe, setting).run + hi < distanceYds) return { ...releaseFor(type, hi, probe, setting), short: true, tooHot: false }
  // Even the softest one runs well past: the slope or the ground won't let this shot stop at the hole.
  const softest = releaseFor(type, lo, probe, setting)
  if (lo + softest.run > distanceYds + 1) return { ...softest, short: false, tooHot: true }
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2
    const { run } = releaseFor(type, mid, probe, setting)
    if (mid + run < distanceYds) lo = mid
    else hi = mid
  }
  const at = releaseFor(type, (lo + hi) / 2, probe, setting)
  // Stuck on the edge of trouble: the answer is the first carry onto short grass.
  if (BAD_LANDING[at.landsOn]) {
    for (let carry = hi + 0.05; carry <= hi + CLEAR_TROUBLE_YDS + 0.6; carry += 0.25) {
      const over = releaseFor(type, carry, probe, setting)
      if (!BAD_LANDING[over.landsOn]) return { ...over, short: false, tooHot: false }
    }
  }
  return { ...at, short: false, tooHot: false }
}

/** A chip that lands on the green lands at least this far onto it (Brian, 21 Nov: land on the green first). */
export const ONTO_GREEN_YDS = 2

/**
 * A chip that has to land past rough or a collar to reach the green can't always be sized to stop at
 * the hole. Finishing up to this far past still leaves a short putt, so it isn't "avoid" (Bellerive 4,
 * 21 Nov: a flop that cleared the collar and ran 2 yd past was marked avoid).
 */
export const RUNS_PAST_OK_YDS = 3

/**
 * The four options for a chip of `distanceYds`, each sized to finish at the hole.
 *
 * Landing on the green comes first (Brian, 21 Nov): the apron, the bank and the bunkers beside it
 * are what make a chip hard to judge, and the green is the one surface measured for release. So
 * Looper's pick is the lowest shot that lands at least ONTO_GREEN_YDS onto the green and still stops
 * at the hole. A low shot that would have to land short to stop is offered as "short", never the pick.
 * The flop is the pick only when nothing lower lands on the green and stops.
 *
 * `greenToWorkWithYds` is green between where the line first reaches the green and the hole.
 */
export const chipOptions = (
  distanceYds: number,
  probe: LandingProbe,
  setting: ChipSetting,
  greenToWorkWithYds: number | null,
  family: ShotFamily = 'chip',
): ChipOption[] => {
  const sized = typesOf(family).map((type) => ({ type, ...sizeChip(type, distanceYds, probe, setting) }))
  const greenStarts = greenToWorkWithYds == null ? null : distanceYds - greenToWorkWithYds
  const finish = (s: (typeof sized)[number]) => s.flight.carryYds + s.run

  const judged = sized.map((s) => {
    const bad = BAD_LANDING[s.landsOn]
    const inTheWay = bad ? null : troubleOnTheRun(s.flight.carryYds, distanceYds, probe)
    const trees = family === 'wedge' && setting.flightTrees
      ? setting.flightTrees({ carryYds: s.flight.carryYds, launchDeg: launchFor(s.type, setting), descentDeg: s.flight.landing.descentDeg })
      : null
    const side = probe(s.flight.carryYds).sideTrouble ?? null
    const onGreen = s.landsOn === 'green' && (greenStarts == null || s.flight.carryYds - greenStarts >= ONTO_GREEN_YDS - 0.25)
    let verdict: ChipOption['verdict']
    let reason: string | null = null
    if (setting.fromSand && (s.type === 'bump' || s.type === 'chip')) {
      verdict = 'avoid'
      reason = 'Not from sand: it takes loft to get out.'
    } else if (bad) {
      verdict = 'avoid'
      reason = `${bad} or too close to it to trust.`
    } else if (trees === 'blocked') {
      verdict = 'avoid'
      reason = 'Flies into the trees on this line.'
    } else if (inTheWay) {
      verdict = 'avoid'
      reason = `Would have to run through the ${SURFACE_NAME[inTheWay]}.`
    } else if (s.short) {
      verdict = 'avoid'
      reason = 'Can’t get there with this shot.'
    } else if (s.tooHot) {
      verdict = 'avoid'
      reason = `Runs past even landed as short as it can: about ${Math.round(finish(s) - distanceYds)} yd by.`
    } else if (onGreen && finish(s) <= distanceYds + RUNS_PAST_OK_YDS) {
      verdict = 'fine'
    } else if (finish(s) > distanceYds + 1) {
      verdict = 'avoid'
      reason = `Lands on the ${SURFACE_NAME[s.landsOn]} and runs about ${Math.round(finish(s) - distanceYds)} yd past.`
    } else if (onGreen) {
      verdict = 'fine'
    } else if (side && s.landsOn !== 'green') {
      verdict = 'avoid'
      reason = `Lands short of the green with the ${SURFACE_NAME[side]} right beside it.`
    } else {
      verdict = 'short'
      reason = s.landsOn === 'green'
        ? 'Lands on the front edge of the green: a yard short and the apron decides it.'
        : greenStarts != null
          ? `Lands ${Math.max(1, Math.round(greenStarts - s.flight.carryYds))} yd short of the green and runs on: the bank decides it.`
          : 'Lands short of the green and runs on: the bank decides it.'
    }
    const treesClose = trees === 'close-left' ? 'left' as const : trees === 'close-right' ? 'right' as const
      : trees === 'close-both' ? 'both' as const : null
    return { s, verdict: verdict as ChipOption['verdict'], reason, treesClose }
  })

  // Looper's pick: the lowest shot that lands on the green and stops.
  // One that stops at the hole first; one that runs a little past only if none does.
  //
  // Partial wedges: the stock flight first. Standard when it lands on the green and stops; then
  // flighted, then high; the runner only when nothing with loft does (it needs 15 yd of green or
  // more to run across, or firm ground short of it: Brian, 23 Nov).
  const order = family === 'wedge'
    ? (['standard', 'flighted', 'high', 'runner'] as ChipType[]).map((type) => judged.find((j) => j.s.type === type)!)
    : judged
  // A flight the player almost never hits is the pick only when nothing they do hit works (Brian,
  // 24 Nov: armed Chip, swung his usual 25 degree pitch, and it ran half what the card said).
  const rarely = new Set(setting.player?.rarely ?? [])
  const usual = order.filter((j) => !rarely.has(j.s.type))
  const pick = usual.find((j) => j.verdict === 'fine' && finish(j.s) <= distanceYds + 1)
    ?? usual.find((j) => j.verdict === 'fine')
    ?? order.find((j) => j.verdict === 'fine' && finish(j.s) <= distanceYds + 1)
    ?? order.find((j) => j.verdict === 'fine')
  if (pick) {
    pick.verdict = 'good'
    const past = Math.round(finish(pick.s) - distanceYds)
    const others = judged.some((j) => j !== pick && j.verdict === 'fine')
    pick.reason = past >= 1
      ? `${others ? 'Lands' : 'The only shot that lands'} on the green: it runs about ${past} yd past.`
      : family === 'wedge'
        ? others ? 'Lands on the green and stops.' : 'The only flight that lands on the green and stops.'
        : pick.s.type === 'flop'
          ? 'The only shot that lands on the green and stops.'
          : 'Lands on the green and stops: the lowest shot that does.'
  }
  judged.forEach((j) => {
    if (j !== pick && j.verdict === 'fine' && rarely.has(j.s.type)) {
      j.reason = `You rarely hit this one, so it's GSPro's stock ${CHIP_LABEL[j.s.type].toLowerCase()}.`
    }
  })
  const flop = judged.find((j) => j.s.type === 'flop')
  if (flop && pick && pick !== flop && flop.verdict === 'fine') {
    flop.verdict = 'not-needed'
    flop.reason = 'Not needed here: a lower shot lands on the green too, and the flop is the hardest distance to judge.'
  }
  const runner = judged.find((j) => j.s.type === 'runner')
  if (runner && pick && pick !== runner && (runner.verdict === 'fine' || runner.verdict === 'short')) {
    runner.verdict = 'not-needed'
    runner.reason = `Not needed here: a shot with loft lands on the green and stops. The runner has ${Math.round(runner.s.run)} yd of kick and roll-out to judge.`
  }

  // Every shot ruled out, and at least one only for running past: the one that finishes nearest is
  // the shot there is to hit, so it isn't Avoid (Brian, 23 Nov: a flop over a bunker that runs 4 yd by).
  if (judged.every((j) => j.verdict === 'avoid')) {
    const ranPast = judged.filter((j) => !BAD_LANDING[j.s.landsOn] && !j.s.short && finish(j.s) > distanceYds
      && !troubleOnTheRun(j.s.flight.carryYds, distanceYds, probe)
      && !(setting.fromSand && (j.s.type === 'bump' || j.s.type === 'chip')))
    const nearest = ranPast.sort((a, b) => finish(a.s) - finish(b.s))[0]
    if (nearest) {
      nearest.verdict = 'fine'
      nearest.reason = `Nothing stops at the hole from here. This finishes nearest: about ${Math.round(finish(nearest.s) - distanceYds)} yd past.`
    }
  }

  return judged.map(({ s, verdict, reason, treesClose }) => {
    const trouble = verdict === 'avoid' && BAD_LANDING[s.landsOn] ? null : troubleBefore(s.flight.carryYds, probe)
    const carryNote = trouble
      ? setting.fromSand && trouble.surface === 'bunker'
        ? `Out of the bunker: lands ${Math.round(s.flight.carryYds - trouble.end)} yd past its edge.`
        : `Carries the ${SURFACE_NAME[trouble.surface]}: lands ${Math.round(s.flight.carryYds - trouble.end)} yd past it.`
      : null
    const landingRiseFt = probe(s.flight.carryYds).riseFt ?? null
    const levelCarryYds = levelCarryFor(s.flight.carryYds, s.flight.landing.descentDeg, landingRiseFt)
    const swingFlight = Math.abs(levelCarryYds - s.flight.carryYds) < 0.05 ? s.flight
      : flightFor(s.type, levelCarryYds, setting)
    return {
      type: s.type,
      launchDeg: Math.round(launchFor(s.type, setting)),
      flight: s.flight,
      runYds: s.run,
      landsOn: s.landsOn,
      carries: trouble ? { surface: trouble.surface, overYds: trouble.end, landsPastYds: s.flight.carryYds - trouble.end } : null,
      verdict,
      reason: carryNote && verdict !== 'avoid' ? (reason ? `${reason} ${carryNote}` : carryNote) : reason,
      // How big a swing it takes: only said when the lie takes a tenth or more of the speed.
      swingLikeYds: verdict === 'avoid' ? null
        : setting.lieFactors
          ? (setting.lieFactors.speed < 0.9 ? carryForSpeed(s.type, swingFlight.ballSpeedMph / setting.lieFactors.speed) : null)
          : setting.fromSand ? carryForSpeed(s.type, rawSpeedFromSand(swingFlight.ballSpeedMph, launchFor(s.type, setting))) : null,
      landingRiseFt,
      treesClose,
      runGrade: s.grade ?? null,
      levelCarryYds,
      swingFlight,
      ownFlight: playerFit(s.type, setting) != null,
      rarelyHit: rarely.has(s.type),
      roughSwingRatio: setting.fromRough && !setting.lieFactors && !setting.fromSand && verdict !== 'avoid'
        ? (() => {
          const clean = carryForSpeed(s.type, swingFlight.ballSpeedMph)
          const ratio = clean > 0 ? carryForSpeed(s.type, swingFlight.ballSpeedMph / ROUGH.speed) / clean : 1
          return Number.isFinite(ratio) && ratio > 1 ? ratio : null
        })()
        : null,
    }
  })
}

/**
 * How far left (+) or right (-) of the pin to aim a chip so its run breaks to the hole, in feet.
 *
 * The run is rolled across the green's slope like a putt (rollOnGreen: GSPro's putting friction and
 * 68% of gravity along the slope), starting where the chip lands at the pace that rolls its run on a
 * level green. An estimate: a chip's first bounces don't take break like a rolling ball, and the roll
 * maths hasn't been checked against GSPro's own putts yet. Null when the green map doesn't cover it.
 */
export const chipBreakAimFt = (
  slope: SlopeField,
  ball: readonly [number, number],
  pin: readonly [number, number],
  option: Pick<ChipOption, 'flight' | 'runYds'>,
  stimp: number | null | undefined,
): number | null => {
  const distance = Math.hypot(pin[0] - ball[0], pin[1] - ball[1])
  if (!(distance > 1) || !(option.runYds > 0.5)) return 0
  const speed = puttSpeedFor(option.runYds * 3, stimp)
  if (speed == null) return null
  const base = (Math.atan2(pin[0] - ball[0], pin[1] - ball[1]) * 180) / Math.PI
  const fx = (pin[0] - ball[0]) / distance
  const fy = (pin[1] - ball[1]) / distance
  /** Where the roll passes the hole, yards right (+) of the ball-to-pin line; null off the map. */
  const missRight = (offsetDeg: number): number | null => {
    const rad = ((base + offsetDeg) * Math.PI) / 180
    const landing: [number, number] = [ball[0] + Math.sin(rad) * option.flight.carryYds, ball[1] + Math.cos(rad) * option.flight.carryYds]
    if (!slope(landing)) return null
    const roll = rollOnGreen(slope, landing, base + offsetDeg, speed, stimp, pin)
    let best: readonly [number, number] = roll.end
    let bestD = Infinity
    for (const point of roll.path) {
      const d = Math.hypot(point[0] - pin[0], point[1] - pin[1])
      if (d < bestD) { bestD = d; best = point }
    }
    return (best[0] - pin[0]) * fy - (best[1] - pin[1]) * fx
  }
  let lo = -20
  let hi = 20
  const atLo = missRight(lo)
  const atHi = missRight(hi)
  if (atLo == null || atHi == null || atLo > 0 || atHi < 0) {
    const straight = missRight(0)
    // Can't bracket it: fall back to the straight shot's miss, mirrored.
    return straight == null ? null : straight * 3
  }
  for (let i = 0; i < 14; i += 1) {
    const mid = (lo + hi) / 2
    const miss = missRight(mid)
    if (miss == null) return null
    if (miss < 0) lo = mid
    else hi = mid
  }
  // A heading right of the pin is a negative "aim left".
  return -distance * 3 * Math.tan((((lo + hi) / 2) * Math.PI) / 180)
}
