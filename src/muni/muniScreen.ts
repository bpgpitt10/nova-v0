// EXPERIMENTAL Muni Golf (30 Nov): what only Muni's screen shows. Muni doesn't save the slope under
// the ball or the wind for each shot; the companion reads both off Muni's own window
// (helpers/muni_screen.py): the lie panel at the bottom left, the wind chip at the top.
import type { GsproLieObservation } from '../liveState/types'
import type { MuniConditions } from './muniConditions'

export type MuniScreenRead = Readonly<{
  status?: string
  reason?: string
  /** box: where the companion read the lie box (remembered, default, found) or that it wasn't on screen (not-found). */
  lie?: Readonly<{ status?: string; lie?: string | null; sidehillDegrees?: number | null; slopeDegrees?: number | null; box?: string; read?: string }>
  wind?: Readonly<{ status?: string; speedMph?: number | null; cardinal?: string | null }>
  /** FRONT / PIN / BACK under Muni's minimap. */
  green?: Readonly<{ status?: string; frontYds?: number | null; pinYds?: number | null; backYds?: number | null }>
  /** How long each step of the read took on the sim PC. */
  tookMs?: Readonly<Record<string, number>>
}>

export type SimGreenYards = Readonly<{ frontYds: number; backYds: number; pinYds: number | null }>

/** Muni's own front and back of the green (Looper's map edges were about 2 yd off, 8 Dec). */
export const muniGreenYards = (read: MuniScreenRead | null | undefined, looperPinYds?: number | null): SimGreenYards | null => {
  const green = read?.status === 'ok' && read.green?.status === 'READY' ? read.green : null
  if (!green || !finite(green.frontYds) || !finite(green.backYds) || green.backYds < green.frontYds) return null
  // A read from before the camera reached this ball: Muni's PIN must agree with Looper's (as Auto Aim).
  if (finite(looperPinYds) && finite(green.pinYds) && Math.abs(green.pinYds - looperPinYds) > Math.max(3, 0.02 * looperPinYds)) return null
  return { frontYds: green.frontYds, backYds: green.backYds, pinYds: finite(green.pinYds) ? green.pinYds : null }
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const letters = (name: string | null | undefined) => (name ?? '').toLowerCase().replace(/[^a-z]/g, '')

/** The panel's lie name is the lie Muni saved for this ball ("Semi-Rough" and "semi_rough"). */
export const muniScreenShowsLie = (read: MuniScreenRead | null | undefined, savedLie: string | null | undefined): boolean => {
  const shown = letters(read?.lie?.lie), saved = letters(savedLie)
  return !shown || !saved || shown === saved
}

/**
 * The slope under the ball, in the form Live Caddie already takes from GSPro: up is +, "Right" is +.
 * Muni's own "lie angle strength" scales it (off: flat). Null when the panel wasn't read.
 *
 * Not yet checked on the sim: that Muni's "Right" tilts the same way as GSPro's, and that Muni's
 * slope moves the ball as GSPro's does (the size of the effect is GSPro's, measured in the lie lab).
 */
export const muniLieObservation = (read: MuniScreenRead | null | undefined, conditions: MuniConditions | null): GsproLieObservation | null => {
  const lie = read?.status === 'ok' && read.lie?.status === 'READY' ? read.lie : null
  if (!lie || !finite(lie.slopeDegrees) || !finite(lie.sidehillDegrees)) return null
  const strength = conditions?.lieAngleStrength ?? 1
  return {
    surface: null,
    upDownDegrees: lie.slopeDegrees * strength,
    leftRightDegrees: lie.sidehillDegrees * strength,
    observedAt: new Date().toISOString(),
    source: "Muni's lie panel",
    status: 'READY',
  }
}

/**
 * The wind right now: the speed on Muni's screen, from the round's direction (the screen's arrow
 * turns with the camera and isn't read). The middle of the round's range when the screen can't be
 * read, or shows a speed the round's range rules out (a misread).
 */
export const muniWindNow = (read: MuniScreenRead | null | undefined, conditions: MuniConditions | null): { speedMph: number; fromDeg: number; fromScreen: boolean } | null => {
  const round = conditions?.wind ?? null
  if (!round) return null
  const seen = read?.status === 'ok' && read.wind?.status === 'READY' && finite(read.wind.speedMph) ? read.wind.speedMph : null
  const range = round.speedRangeMph
  const believable = seen != null && (range ? seen >= range[0] - 3 && seen <= range[1] + 3 : seen <= 40)
  return believable ? { speedMph: seen, fromDeg: round.fromDeg, fromScreen: true } : { speedMph: round.speedMph, fromDeg: round.fromDeg, fromScreen: false }
}

/** Why the lie box gave no slope, in plain words (shown on the Lie row, saved with the pick). */
export const muniScreenMissWords = (read: MuniScreenRead | null | undefined, savedLie: string | null | undefined): string => {
  if (!read) return "the companion didn't answer"
  if (read.status === 'not-running') return "Muni's window wasn't found"
  if (read.status !== 'ok') return `Muni's window couldn't be captured${read.reason ? ` (${read.reason})` : ''}`
  if (read.lie?.status !== 'READY' && read.lie?.box === 'not-found') return "Muni's lie box wasn't found on the screen"
  // What each line came back as (name | sidehill | slope), so the record says which one failed.
  if (read.lie?.status !== 'READY') return `the numbers in Muni's lie box couldn't be read${read.lie?.read ? ` (read: ${read.lie.read})` : ''}`
  if (!muniScreenShowsLie(read, savedLie)) return `Muni's lie box showed ${read.lie?.lie ?? 'another lie'}, not the lie Muni saved`
  return "Muni's lie box wasn't read"
}
