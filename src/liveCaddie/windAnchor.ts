import type { WindObservation } from '../liveState/types'

/**
 * The wind from the last shot on the same hole, as a starting point for the next one (2 Dec 2026).
 *
 * GSPro's wind changes from shot to shot, but on one hole it stays near the same speed and
 * direction; it is on a new hole that it can swing round (Brian: "behind you is now in your
 * face"). So for the second and later shots on a hole Live Caddie starts from the last wind it
 * read on that hole, straight away, instead of waiting for a new read. When this shot's own read
 * comes in, it replaces the starting wind. The tee shot always waits for its own read, as before.
 *
 * A READY read is this shot's: the wind connection marks every read STALE the moment GSPro's
 * shot changes (gsproWindObservation.ts), in the same tick as the new shot reaches the page.
 *
 * Guards, each against a way this could go wrong:
 * - Never on a tee shot, and never from a read older than 15 minutes (a new round on the same
 *   hole number can come round with the same keys).
 * - Only when the course is matched to GSPro's scene (`canAnchor`): the wind is kept as a
 *   true-north bearing, and without the match that bearing isn't known yet.
 * Kept in the compass frame, so a dogleg's new shot line still gets the right crosswind.
 * GSPro 4 gives an arrow from the aim line, not a compass wind: holeWindFromArrow turns it into one.
 */
export const ANCHOR_MAX_AGE_MS = 15 * 60_000
export type ShotWind = Readonly<{ key: string; wind: WindObservation | null; basis: 'read' | 'same-hole' | null }>
export type HoleWind = Readonly<{
  holeKey: string
  wind: WindObservation
  readMs: number
  /** The read this was worked out from, when it came from GSPro 4's arrow (see holeWindFromArrow). */
  from?: WindObservation
}>
export type WindMemory = Readonly<{ shot: ShotWind | null; hole: HoleWind | null }>

/**
 * A READY read this shot's pick can use: true compass, or GSPro 4's arrow measured from the
 * aim line ('shot-relative'). The shot-relative read was dropped from 2 Dec (#305) to 5 Dec:
 * on GSPro 4 no wind reached any pick while following GSPro (Brian, Cape Kidnappers: "3 mph,
 * Looper uses none"; Cape and Grey Wolf: read on 87 shots, used on 0).
 */
const usable = (wind: WindObservation | null | undefined): wind is WindObservation =>
  wind != null && wind.status === 'READY'
  && (wind.referenceFrame === 'compass' || wind.referenceFrame === 'shot-relative')
  && typeof wind.speedMph === 'number' && Number.isFinite(wind.speedMph)
  && typeof wind.directionDegrees === 'number' && Number.isFinite(wind.directionDegrees)
  && wind.convention != null

/** A compass read can start the next shot on the hole as it is. */
const anchorable = (wind: WindObservation) => wind.referenceFrame === 'compass'

const normalizeDegrees = (value: number) => ((value % 360) + 360) % 360

/**
 * GSPro 4's arrow as a true compass wind, so it can start the next shot on the hole too
 * (11 Dec 2026). The arrow is measured from the aim line, so on its own it says nothing about the
 * next shot's line; turned by the true bearing of the aim line it was read on, it does. Before
 * this, a GSPro 4 shot whose wind box couldn't be read had no wind at all: 11 of one player's 59
 * full shots in a round, 10 of them second shots or later on the hole.
 */
export const holeWindFromArrow = (wind: WindObservation, shotBearingDegTrue: number): WindObservation => ({
  ...wind,
  referenceFrame: 'compass',
  convention: 'from',
  directionDegrees: normalizeDegrees((wind.directionDegrees ?? 0) + (wind.convention === 'toward' ? 180 : 0) + shotBearingDegTrue),
})

/**
 * The wind this shot's pick should use, after the page sees a (possibly unchanged) read.
 * `fresh` is the latest read in true compass, or null.
 */
export const nextWindMemory = (
  memory: WindMemory,
  input: Readonly<{
    shotKey: string | null; holeKey: string | null; fresh: WindObservation | null; isTee: boolean; canAnchor: boolean; nowMs: number
    /** True compass bearing of this shot's aim line, when the hole's heading is known. */
    shotBearingDegTrue?: number | null
  }>,
): WindMemory => {
  const { shotKey, holeKey, fresh, isTee, canAnchor, nowMs } = input
  const bearing = input.shotBearingDegTrue != null && Number.isFinite(input.shotBearingDegTrue) ? input.shotBearingDegTrue : null
  if (!shotKey || !holeKey) return memory.shot == null ? memory : { shot: null, hole: memory.hole }
  const shot: ShotWind = memory.shot?.key === shotKey ? memory.shot : { key: shotKey, wind: null, basis: null }
  let hole = memory.hole?.holeKey === holeKey && nowMs - memory.hole.readMs <= ANCHOR_MAX_AGE_MS ? memory.hole : null
  if (usable(fresh)) {
    const parsed = Date.parse(fresh.observedAt)
    const readMs = Number.isFinite(parsed) ? Math.min(parsed, nowMs) : nowMs
    if (canAnchor && anchorable(fresh) && hole?.wind !== fresh) hole = { holeKey, wind: fresh, readMs }
    // GSPro 4's arrow: kept as a compass wind, worked out once, on the aim line it was first seen with.
    else if (fresh.referenceFrame === 'shot-relative' && bearing != null && hole?.from !== fresh) {
      hole = { holeKey, wind: holeWindFromArrow(fresh, bearing), readMs, from: fresh }
    }
    const next = shot.wind === fresh && shot.basis === 'read' ? shot : { ...shot, wind: fresh, basis: 'read' as const }
    return next === memory.shot && hole === memory.hole ? memory : { shot: next, hole }
  }
  if (shot.basis === 'read') return shot === memory.shot && hole === memory.hole ? memory : { shot, hole }
  // A wind worked out from the arrow needs this shot's true bearing to be used, not the scene match.
  const anchored = !isTee && hole && (hole.from ? bearing != null : canAnchor) ? hole.wind : null
  const next = anchored
    ? (shot.wind === anchored ? shot : { ...shot, wind: anchored, basis: 'same-hole' as const })
    : (shot.wind == null ? shot : { ...shot, wind: null, basis: null })
  return next === memory.shot && hole === memory.hole ? memory : { shot: next, hole }
}
