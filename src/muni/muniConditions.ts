// EXPERIMENTAL Muni Golf (30 Nov): the round's own settings, in the terms Live Caddie already uses.
// Muni saves the numbers GSPro keeps to itself: the green speed, the wind's range and direction, and
// what each lie keeps of the ball's speed and spin (Brian's first Muni round: the card said stimp 11
// on a 10 green, read no wind in a breeze, and gave the rough GSPro's penalty).
import type { MuniLivePayload } from './muniLiveState'

type Firmness = 'soft' | 'medium' | 'firm'

export type MuniLieFactors = Readonly<{ speed: number; spin: number }>

export type MuniConditions = Readonly<{
  stimp: number | null
  greenFirmness: Firmness | null
  fairwayFirmness: Firmness | null
  altitudeFt: number | null
  /**
   * The wind for the round: the middle of Muni's range, and where it comes from (compass degrees).
   * Muni moves it shot to shot inside `speedRangeMph` and `directionRangeDeg` and doesn't save which.
   * Null when Muni didn't say.
   */
  wind: Readonly<{ speedMph: number; fromDeg: number; speedRangeMph: readonly [number, number] | null; directionRangeDeg: number | null }> | null
  /** What each lie keeps, by Muni's own name for it in lower-case letters only ("semirough"). */
  lies: Readonly<Record<string, MuniLieFactors>>
  /**
   * Muni has two kinds of sand: a ball in sand this close to the pin (yd) takes the greenside penalty,
   * one this far or farther takes the fairway bunker's. Muni's defaults are 30 and 60.
   */
  bunkerGreensideYds: number
  bunkerFairwayYds: number
  /** False when the round has lie penalties switched off. */
  liePenaltiesOn: boolean
  /** How much of the slope under the ball Muni applies: its "lie angle strength", 0 (off) to 1 and over. */
  lieAngleStrength: number
  /** Muni's name for the flight mode the round is played in (it has a standard and a beta one). Null when not given. */
  physicsModel: string | null
}>

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const key = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '')

const FIRMNESS: Readonly<Record<string, Firmness>> = { soft: 'soft', normal: 'medium', medium: 'medium', firm: 'firm', hard: 'firm' }
/** Muni names the way the wind blows TOWARD (its HUD arrow and `wind_toward_deg` agree: north is 0). */
const TOWARD_DEG: Readonly<Record<string, number>> = {
  north: 0, northeast: 45, east: 90, southeast: 135, south: 180, southwest: 225, west: 270, northwest: 315,
}
/** Presets seen so far, for a store that has only the name. */
const PRESET_RANGE_MPH: Readonly<Record<string, readonly [number, number]>> = { nowind: [0, 0], breezy: [8, 12] }

export const muniConditions = (payload: MuniLivePayload | null | undefined): MuniConditions | null => {
  if (!payload || payload.status !== 'live') return null
  const round = (payload.conditions?.round ?? {}) as Record<string, unknown>
  const settings = (payload.settings ?? {}) as Record<string, unknown>
  const firmness = (a: unknown, b: unknown) => FIRMNESS[key(text(a) ?? text(b) ?? '')] ?? null

  const speedName = key(text(round.wind_speed) ?? text(settings.windSpeed) ?? '')
  const min = num(round.wind_speed_min_mph), max = num(round.wind_speed_max_mph)
  const range: readonly [number, number] | null = min != null && max != null ? [min, max] : PRESET_RANGE_MPH[speedName] ?? null
  const toward = num(round.wind_toward_deg) ?? TOWARD_DEG[key(text(round.wind_direction) ?? text(settings.windDirection) ?? '')] ?? null
  const speedMph = range ? (range[0] + range[1]) / 2 : num(round.wind_speed_mph)
  const wind = speedMph == null ? null
    : speedMph <= 0 ? { speedMph: 0, fromDeg: 0, speedRangeMph: range, directionRangeDeg: null }
      : toward == null ? null
        : { speedMph, fromDeg: (toward + 180) % 360, speedRangeMph: range, directionRangeDeg: num(round.wind_direction_range_deg) }

  const lies: Record<string, MuniLieFactors> = {}
  for (const [name, values] of Object.entries(payload.conditions?.surfaces ?? {})) {
    const speed = num((values as Record<string, unknown>).lie_speed_kept_pct), spin = num((values as Record<string, unknown>).lie_spin_kept_pct)
    if (speed != null && spin != null && speed > 20 && speed <= 100 && spin > 20 && spin <= 100) lies[key(name)] = { speed: speed / 100, spin: spin / 100 }
  }
  const penalties = round.enable_surface_penalties ?? settings.bEnableSurfacePenalties
  return {
    stimp: num(round.green_stimp) ?? num(settings.greenStimp),
    greenFirmness: firmness(round.green_firmness, settings.greenFirmness),
    fairwayFirmness: firmness(round.fairway_firmness, settings.fairwayFirmness),
    // A round on the course's own elevation can be saved as 0 ft (6 Dec: a course at 5,004 ft, and the ball
    // flew like it). Then it is not known here, and Looper's map gives the altitude.
    altitudeFt: num(round.altitude_feet) === 0 && settings.bUseCourseElevation === true ? null : num(round.altitude_feet),
    wind,
    lies,
    liePenaltiesOn: !(penalties === 0 || penalties === false),
    bunkerGreensideYds: num(round.bunker_greenside_yd) ?? 30,
    bunkerFairwayYds: num(round.bunker_fairway_yd) ?? 60,
    lieAngleStrength: round.enable_lie_angles === 0 || round.enable_lie_angles === false ? 0
      : Math.min(2, Math.max(0, (num(round.lie_angle_strength_pct) ?? 100) / 100)),
    physicsModel: text(round.physics_model) ?? (num(round.physics_model) != null ? String(round.physics_model) : null),
  }
}

/** Muni's name for a lie ("semi_rough", "deepRough") to the label Live Caddie uses for it. */
const LIE_LABEL: Readonly<Record<string, string>> = {
  tee: 'tee', fairway: 'fairway', fringe: 'fairway', collar: 'fairway', firstcut: 'semi-rough', semirough: 'semi-rough',
  rough: 'rough', deeprough: 'deep-rough', pinestraw: 'rough', dirt: 'fairway', sand: 'sand', bunker: 'sand',
  greensidesand: 'sand', fairwaysand: 'sand', green: 'green',
}

export const muniLieLabel = (surface: string | null | undefined): string | null => (surface ? LIE_LABEL[key(surface)] ?? null : null)

/**
 * What the lie the ball is in keeps of speed and spin, in Muni's own numbers for this round. Null for
 * a clean lie, with penalties off, or when Muni didn't say (Live Caddie then has nothing to apply).
 */
const SAND_NAMES = new Set(['sand', 'bunker', 'greensidesand', 'fairwaysand'])

/**
 * Sand by how far the ball is from the pin, as Muni does it (first sim test, 7 Dec: x0.70 / x0.80
 * beside the green on Pebble 1, x0.95 / x0.95 from 276 yd on Pebble 2, and Muni saves both as sand).
 * Between the two distances the penalty is blended in a straight line: that part is a guess, Muni's
 * own rule there hasn't been seen.
 */
const sandFactors = (conditions: MuniConditions, distanceToPinYds: number | null | undefined, saved: MuniLieFactors | undefined): MuniLieFactors | undefined => {
  const greenside = conditions.lies.greensidesand, fairway = conditions.lies.sand ?? conditions.lies.fairwaysand
  if (!greenside || !fairway || distanceToPinYds == null || !Number.isFinite(distanceToPinYds)) return saved ?? fairway ?? greenside
  const near = conditions.bunkerGreensideYds, far = Math.max(near, conditions.bunkerFairwayYds)
  if (distanceToPinYds <= near) return greenside
  if (distanceToPinYds >= far) return fairway
  const share = (distanceToPinYds - near) / (far - near)
  return { speed: greenside.speed + (fairway.speed - greenside.speed) * share, spin: greenside.spin + (fairway.spin - greenside.spin) * share }
}

export const muniLieFactors = (conditions: MuniConditions | null, surface: string | null | undefined, distanceToPinYds?: number | null): MuniLieFactors | null => {
  if (!conditions || !surface || !conditions.liePenaltiesOn) return null
  const name = key(surface)
  const found = SAND_NAMES.has(name) ? sandFactors(conditions, distanceToPinYds, conditions.lies[name]) : conditions.lies[name]
  return found && (found.speed < 0.999 || found.spin < 0.999) ? found : null
}
