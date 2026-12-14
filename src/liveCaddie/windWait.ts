/**
 * When Live Caddie can stop waiting for GSPro's wind (1 Dec 2026).
 *
 * One player's picks waited the full 12 s for wind on 44 of 47 shots, tee shots included.
 * Two rules cut that wait; the companion keeps reading either way, and a wind that does
 * show up replaces the calm pick.
 *
 * 1. A round that has read 0 mph on two different shots, and no wind on any, is being
 *    played with the wind off. Later shots don't wait for the wind.
 * 2. A shot whose wind the companion has twice answered it can't read stops waiting, but not
 *    in the first 5 s: right after a shot GSPro's camera is still moving and a read can miss.
 */
export const CALM_SHOTS_NEEDED = 2
export const FAILED_READS_NEEDED = 2
export const GIVE_UP_AFTER_MS = 5_000

export type WindWaitRead = Readonly<{ status?: string | null; speedMph?: number | null }>

type RoundWind = { roundId: string; zeroShots: Set<string>; sawWind: boolean; speeds: Map<string, number> }
let round: RoundWind | null = null

const isReady = (read: WindWaitRead) => (read.status ?? 'READY') === 'READY' && typeof read.speedMph === 'number' && Number.isFinite(read.speedMph)

/** A read that came back with a wind speed counts toward the round; anything else doesn't. */
export const noteRoundWindRead = (roundId: string | null, shotKey: string | null, read: WindWaitRead) => {
  if (!roundId || !shotKey || !isReady(read)) return
  if (round?.roundId !== roundId) round = { roundId, zeroShots: new Set(), sawWind: false, speeds: new Map() }
  round.speeds.set(shotKey, read.speedMph as number)
  if (read.speedMph === 0) round.zeroShots.add(shotKey)
  else round.sawWind = true
}

/** The wind is off this round, as far as Looper has seen. */
export const roundPlaysCalm = (roundId: string | null) =>
  round != null && round.roundId === roundId && !round.sawWind && round.zeroShots.size >= CALM_SHOTS_NEEDED

/**
 * GSPro's wind stays in one band for a whole round (14 Dec 2026: 927 read shots, 25 rounds, 15
 * players; project doc gspro-wind-bands-2026-12-14). Every round read 0 on each shot (no wind),
 * 1 to 3 mph (Calm) or 5 to 10 mph (Breezy), and inside a band the speed changes shot to shot
 * across the whole band. Gusty (Brian: 18 mph and up) has not been seen, so it has no band here.
 */
export const BAND_SHOTS_NEEDED = 2
export const CALM_BAND_MAX_MPH = 3.5
export const BREEZY_BAND_MAX_MPH = 10
export const CALM_BAND_MIDDLE_MPH = 2
export const BREEZY_BAND_MIDDLE_MPH = 7

/** The middle of the band a round's read speeds sit in; a faster round (Gusty) gives its own middle. */
export const windBandMiddleMph = (speeds: readonly number[]): number | null => {
  const read = speeds.filter((speed) => Number.isFinite(speed) && speed >= 0).sort((a, b) => a - b)
  if (read.length < BAND_SHOTS_NEEDED) return null
  const middle = read.length % 2 ? read[(read.length - 1) / 2] : (read[read.length / 2 - 1] + read[read.length / 2]) / 2
  if (middle <= 0) return 0
  if (middle <= CALM_BAND_MAX_MPH) return CALM_BAND_MIDDLE_MPH
  if (middle <= BREEZY_BAND_MAX_MPH) return BREEZY_BAND_MIDDLE_MPH
  return Math.round(middle)
}

/**
 * The speed to use on a shot whose wind arrow was read but whose number wasn't: the middle of this
 * round's band. Null until two shots this round have had their speed read (one could be a misread).
 */
export const roundWindMiddleMph = (roundId: string | null): number | null =>
  round != null && round.roundId === roundId ? windBandMiddleMph([...round.speeds.values()]) : null

/**
 * A round on GSPro's Calm setting (1 to 3 mph): a wind that light can't change the club, so its
 * shots don't wait for a wind read at all (14 Dec: tee shots in these rounds waited 5.4 s for one,
 * typically). Stricter than the band middle, since it skips the wait: three shots read, the middle
 * in the Calm band, and next to nothing above it (one stray misread in eight is allowed).
 */
export const LIGHT_SHOTS_NEEDED = 3
export const windIsLight = (speeds: readonly number[]): boolean => {
  const read = speeds.filter((speed) => Number.isFinite(speed) && speed >= 0)
  if (read.length < LIGHT_SHOTS_NEEDED) return false
  if (windBandMiddleMph(read) !== CALM_BAND_MIDDLE_MPH) return false
  return read.filter((speed) => speed > CALM_BAND_MAX_MPH).length <= Math.floor(read.length / 8)
}
export const roundPlaysLight = (roundId: string | null) =>
  round != null && round.roundId === roundId && windIsLight([...round.speeds.values()])

/** A failed read that still says where the wind is from: the arrow or the compass letters were read. */
export type WindDirectionRead = Readonly<{ directionDegrees: number; convention: 'from' | 'toward'; referenceFrame: 'shot-relative' | 'compass' }>
export const directionOfFailedRead = (read: Readonly<{
  status?: string | null; speedMph?: number | null; directionDegrees?: number | null; convention?: string | null; referenceFrame?: string | null
}> | null | undefined): WindDirectionRead | null => {
  if (!read || isReady(read)) return null
  if (typeof read.directionDegrees !== 'number' || !Number.isFinite(read.directionDegrees)) return null
  if (read.convention !== 'from' && read.convention !== 'toward') return null
  if (read.referenceFrame !== 'shot-relative' && read.referenceFrame !== 'compass') return null
  return { directionDegrees: read.directionDegrees, convention: read.convention, referenceFrame: read.referenceFrame }
}

/** The companion answered, and the answer had no wind in it. */
export const windReadFailed = (read: WindWaitRead | null | undefined) => !read || !isReady(read)

export type ShotWindWait = Readonly<{ key: string | null; failed: number; calmRound: boolean; lightRound?: boolean }>

/** A new shot: nothing failed yet, and calm if the round has been. */
export const startShotWindWait = (roundId: string | null, shotKey: string | null): ShotWindWait =>
  ({ key: shotKey, failed: 0, calmRound: roundPlaysCalm(roundId), lightRound: roundPlaysLight(roundId) })

/** One companion answer for the shot on screen. Wind showing up ends the calm assumption. */
export const afterWindRead = (current: ShotWindWait, shotKey: string | null, read: WindWaitRead | null | undefined): ShotWindWait => {
  if (current.key !== shotKey) return current
  const failed = windReadFailed(read)
  return {
    key: current.key, failed: failed ? current.failed + 1 : current.failed,
    calmRound: current.calmRound && (failed || read?.speedMph === 0),
    // A read above the Calm band ends it for this shot: that wind is worth waiting for.
    lightRound: current.lightRound === true && (failed || (read?.speedMph ?? 0) <= CALM_BAND_MAX_MPH),
  }
}

/** Go ahead without this shot's wind: the round is calm, or the read has failed enough and long enough. */
export const windWaitOver = (current: ShotWindWait, shotKey: string | null, minWaitPassed: boolean) =>
  current.key === shotKey && (current.calmRound || current.lightRound === true || (minWaitPassed && current.failed >= FAILED_READS_NEEDED))

export const resetWindWaitForTests = () => { round = null }
