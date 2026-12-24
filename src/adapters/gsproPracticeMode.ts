/**
 * On Course Practice (22 Dec 2026).
 *
 * In a round, the next shot is played from where the last one finished. In GSPro's On Course
 * Practice it isn't: GSPro puts the ball back where the shot STARTED, until the player drops it
 * somewhere else, presses "go to ball" or changes hole. Live Caddie followed the finish, so it sat
 * on the wrong spot for about two practice shots in three.
 *
 * What the saved shots show (60 days, all players, 4,084 shot-to-shot steps in practice):
 *   65% hit again from the same spot, 32% from a new drop, under 1% from where the ball finished,
 *   2% on another hole.
 * A practice shot is recognized by GSPro's own count: its running shot number for the round
 * (GlobalShotNumber) is 0. A round counts from 1 (414 of 414 plain rounds). The shot number on the
 * hole is no help: it starts at 0 in practice but also in some rounds, and in one form of practice
 * it never moves off 0.
 *
 * Nothing here is GSPro-only in shape: `PracticeState` is what any sim's snapshot can carry
 * (Muni Golf's on-course practice is to use the same field).
 */

export type PracticeState = Readonly<{
  /**
   * tee: no practice shot on this hole yet, or the next one is still from the tee box, so the tee
   *      is placed the way it is in a round.
   * spot: the next shot is from a known spot that isn't a round's "where the last one finished".
   */
  ball: 'tee' | 'spot'
  /**
   * How Looper knows the spot:
   *   no-shot-yet       nothing hit on this hole in this session; a hole starts on its tee.
   *   same-spot         the sim puts the ball back where the last shot started.
   *   sim-current-shot  the sim's own record of the shot coming up names the spot (a drop, or go to ball).
   */
  from: 'no-shot-yet' | 'same-spot' | 'sim-current-shot'
}>

type NumberLike = unknown
const num = (value: NumberLike): number | null => {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null
}

/** GSPro's shot record, as far as practice needs it. */
export type PracticeShotRecord = Readonly<{
  RoundID?: unknown
  Hole?: unknown
  HoleShot?: unknown
  GlobalShotNumber?: unknown
}>

/** A practice shot: GSPro did not count it toward the round. */
export const isPracticeShotRecord = (record: PracticeShotRecord | null | undefined): boolean =>
  record != null && num(record.GlobalShotNumber) === 0

/**
 * The practice session now on: the newest shots in the file, back to the first one that was counted
 * toward a round or belongs to another round. Empty when the newest shot is a round's shot.
 * `recordsInFileOrder` must be in the order GSPro wrote them (it appends), not sorted: practice
 * shots all carry the same count, and a practice session can share its round id with a round.
 */
export const practiceSessionRecords = <T extends PracticeShotRecord>(recordsInFileOrder: readonly T[]): T[] => {
  const newest = recordsInFileOrder[recordsInFileOrder.length - 1]
  if (!isPracticeShotRecord(newest)) return []
  const roundId = num(newest.RoundID)
  let start = recordsInFileOrder.length - 1
  while (start > 0) {
    const before = recordsInFileOrder[start - 1]
    if (!isPracticeShotRecord(before) || num(before.RoundID) !== roundId) break
    start -= 1
  }
  return recordsInFileOrder.slice(start)
}

/**
 * Is the sim's "shot coming up" record newer than the latest practice shot? Only then does it say
 * anything about where the next shot is from; otherwise it is the record of a shot already hit.
 * Newer means: the same round, and either another hole or a later shot number on the same hole.
 */
export const currentShotIsAfter = (
  current: PracticeShotRecord | null | undefined,
  latest: PracticeShotRecord,
): boolean => {
  if (!current) return false
  const currentRound = num(current.RoundID)
  if (currentRound != null && currentRound !== num(latest.RoundID)) return false
  const currentHole = num(current.Hole)
  const latestHole = num(latest.Hole)
  if (currentHole == null || latestHole == null) return false
  if (Math.round(currentHole) !== Math.round(latestHole)) return true
  const currentShot = num(current.HoleShot)
  const latestShot = num(latest.HoleShot)
  return currentShot != null && latestShot != null && currentShot > latestShot
}

type WorldXZ = Readonly<{ x: number; z: number }>

/** Two spots in the sim's world are the same place to stand (metres). */
export const SAME_SPOT_M = 1

export const sameSpot = (a: WorldXZ | null | undefined, b: WorldXZ | null | undefined): boolean =>
  a != null && b != null && Math.hypot(a.x - b.x, a.z - b.z) <= SAME_SPOT_M

type MinimapRead = Readonly<{
  status?: string | null
  ballPixel?: { x: number; y: number } | null
  pinPixel?: { x: number; y: number } | null
  scale?: { status?: string; yardsPerPixel?: number; waypointCount?: number } | null
}>

/**
 * Yards from the ball to the pin, measured on GSPro's minimap. In On Course Practice the box at the
 * top left (name, shot, yards) isn't shown (Brian, 22 Dec) but the minimap is the same as in a round.
 * GSPro zooms the map to fit ball and pin, so the two dots alone say nothing: the map's scale has to
 * be measured on the same picture. Only two scales count: GSPro's own gray yardage markers (two or
 * more that agree), or the tee picture's scale carried over by matching the two pictures. Never a
 * scale worked out from GSPro's shot record, which in practice is the OLD spot. Distance only: the
 * map is turned so the pin is above the ball, so it can't say which side of the hole the ball is on.
 */
export const practiceMinimapYds = (minimap: MinimapRead | null | undefined): number | null => {
  const perPixel = minimap?.scale?.yardsPerPixel
  if (!minimap || minimap.status !== 'markers_found' || !minimap.ballPixel || !minimap.pinPixel) return null
  if (typeof perPixel !== 'number' || !Number.isFinite(perPixel) || perPixel <= 0) return null
  const from = minimap.scale?.status ?? ''
  if (from === 'provisional_gray_waypoint') { if ((minimap.scale?.waypointCount ?? 0) < 2) return null }
  else if (from !== 'provisional_registered_tee') return null
  const yds = Math.hypot(minimap.ballPixel.x - minimap.pinPixel.x, minimap.ballPixel.y - minimap.pinPixel.y) * perPixel
  return Number.isFinite(yds) && yds >= 10 && yds <= 750 ? yds : null
}
