import type { WindObservation } from '../liveState/types'

/**
 * The wind from the last shot on the same hole, as a starting point for the next one (2 Dec 2026).
 *
 * GSPro's wind changes from shot to shot, but on one hole it stays near the same speed and
 * direction; it is on a new hole that it can swing round (Brian: "behind you is now in your
 * face"). So for the second and later shots on a hole Live Caddie starts from the last wind it
 * read on that hole, straight away, instead of waiting for a new read. A new read replaces it
 * only when it is really different, so the pick doesn't flicker for a 1 mph wobble. A new hole
 * starts with nothing and waits for its own read, as before.
 *
 * Kept in the compass frame (true north), so a dogleg's new shot line still gets the right
 * crosswind and headwind.
 */
export const ANCHOR_SPEED_CHANGE_MPH = 3
export const ANCHOR_DIRECTION_CHANGE_DEG = 30

export type ShotWind = Readonly<{ key: string; wind: WindObservation; basis: 'read' | 'same-hole' }>
export type HoleWind = Readonly<{ holeKey: string; wind: WindObservation }>

const usable = (wind: WindObservation | null | undefined): wind is WindObservation =>
  wind != null && wind.status === 'READY' && wind.referenceFrame === 'compass'
  && typeof wind.speedMph === 'number' && Number.isFinite(wind.speedMph)
  && typeof wind.directionDegrees === 'number' && Number.isFinite(wind.directionDegrees)
  && wind.convention != null

const fromDegrees = (wind: WindObservation) =>
  (((wind.directionDegrees as number) + (wind.convention === 'toward' ? 180 : 0)) % 360 + 360) % 360

/** Two winds are close enough that a pick made on one holds for the other. */
export const windsClose = (a: WindObservation, b: WindObservation) => {
  const speedGap = Math.abs((a.speedMph as number) - (b.speedMph as number))
  if (speedGap >= ANCHOR_SPEED_CHANGE_MPH) return false
  // Under 3 mph the direction hardly moves the ball.
  if (Math.max(a.speedMph as number, b.speedMph as number) < 3) return true
  const turn = Math.abs(((fromDegrees(a) - fromDegrees(b)) % 360 + 540) % 360 - 180)
  return turn < ANCHOR_DIRECTION_CHANGE_DEG
}

/**
 * The wind this shot's pick uses, and the hole's latest wind, after a (possibly null) read.
 * `fresh` is the read for this shot (in true compass), or null while none has come in.
 */
export const nextShotWind = (
  current: ShotWind | null,
  hole: HoleWind | null,
  shotKey: string | null,
  holeKey: string | null,
  fresh: WindObservation | null,
): { shot: ShotWind | null; hole: HoleWind | null } => {
  if (!shotKey || !holeKey) return { shot: null, hole }
  const holeWind = hole?.holeKey === holeKey ? hole : null
  const forThisShot = current?.key === shotKey ? current : null
  if (usable(fresh)) {
    const nextHole = { holeKey, wind: fresh }
    // Started from the last shot's wind and the read agrees: keep the pick as it is.
    if (forThisShot?.basis === 'same-hole' && windsClose(forThisShot.wind, fresh)) return { shot: forThisShot, hole: nextHole }
    return { shot: { key: shotKey, wind: fresh, basis: 'read' }, hole: nextHole }
  }
  if (forThisShot) return { shot: forThisShot, hole: holeWind }
  if (holeWind) return { shot: { key: shotKey, wind: holeWind.wind, basis: 'same-hole' }, hole: holeWind }
  return { shot: null, hole: holeWind }
}
