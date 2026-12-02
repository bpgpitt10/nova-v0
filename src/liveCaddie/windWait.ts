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

type RoundWind = { roundId: string; zeroShots: Set<string>; sawWind: boolean }
let round: RoundWind | null = null

const isReady = (read: WindWaitRead) => (read.status ?? 'READY') === 'READY' && typeof read.speedMph === 'number' && Number.isFinite(read.speedMph)

/** A read that came back with a wind speed counts toward the round; anything else doesn't. */
export const noteRoundWindRead = (roundId: string | null, shotKey: string | null, read: WindWaitRead) => {
  if (!roundId || !shotKey || !isReady(read)) return
  if (round?.roundId !== roundId) round = { roundId, zeroShots: new Set(), sawWind: false }
  if (read.speedMph === 0) round.zeroShots.add(shotKey)
  else round.sawWind = true
}

/** The wind is off this round, as far as Looper has seen. */
export const roundPlaysCalm = (roundId: string | null) =>
  round != null && round.roundId === roundId && !round.sawWind && round.zeroShots.size >= CALM_SHOTS_NEEDED

/** The companion answered, and the answer had no wind in it. */
export const windReadFailed = (read: WindWaitRead | null | undefined) => !read || !isReady(read)

export type ShotWindWait = Readonly<{ key: string | null; failed: number; calmRound: boolean }>

/** A new shot: nothing failed yet, and calm if the round has been. */
export const startShotWindWait = (roundId: string | null, shotKey: string | null): ShotWindWait =>
  ({ key: shotKey, failed: 0, calmRound: roundPlaysCalm(roundId) })

/** One companion answer for the shot on screen. Wind showing up ends the calm assumption. */
export const afterWindRead = (current: ShotWindWait, shotKey: string | null, read: WindWaitRead | null | undefined): ShotWindWait => {
  if (current.key !== shotKey) return current
  const failed = windReadFailed(read)
  return { key: current.key, failed: failed ? current.failed + 1 : current.failed, calmRound: current.calmRound && (failed || read?.speedMph === 0) }
}

/** Go ahead without this shot's wind: the round is calm, or the read has failed enough and long enough. */
export const windWaitOver = (current: ShotWindWait, shotKey: string | null, minWaitPassed: boolean) =>
  current.key === shotKey && (current.calmRound || (minWaitPassed && current.failed >= FAILED_READS_NEEDED))

export const resetWindWaitForTests = () => { round = null }
