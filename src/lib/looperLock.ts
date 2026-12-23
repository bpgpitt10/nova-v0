// A club Looper locked in by itself (Settings → Aim for me → Every shot), not one the player tapped.
//
// Brian, 22 Dec 2026: asking after the round doesn't work ("I'm not sure that I would even really
// remember the club I hit"), so nobody is asked. A swing whose ball doesn't fit the locked club stays
// in the round and the score and never reaches the bag. A club the player tapped is trusted as before.
//
// The check: the ball's flat, calm carry (from its speed, launch and spin) against the club's own
// number. Set on the 391 full swings from a clean lie where players had tapped the club themselves
// (24 players, to 22 Dec): 81% fall between 85% and 112% of the club's number. The same balls held
// against the player's other clubs: a lock 60 yd or more off gets through 2% of the time, 30 to 60 yd
// off 22%, 15 to 30 yd off 57%, a neighbouring club 68%. Launch and spin added little. So it catches
// the wrong part of the bag, not one club more or less.
import { simulateFlight } from '../liveCaddie/flightPhysics'

export const LOOPER_LOCK_FIT = { low: 0.85, high: 1.12 } as const

/** Flat, calm carry from launch-monitor numbers; null when they can't say. */
export const flatCarryFromLaunch = (
  speedMph: number | null | undefined, launchDeg: number | null | undefined, spinRpm: number | null | undefined,
): number | null => {
  if (speedMph == null || launchDeg == null || spinRpm == null) return null
  if (!(speedMph > 30) || !(launchDeg > 0) || !(spinRpm > 0)) return null
  const flight = simulateFlight({
    ballSpeedMph: speedMph, vlaDeg: launchDeg, hlaDeg: 0, totalSpinRpm: spinRpm, spinAxisDeg: 0,
  })
  return flight.carryYds != null && Number.isFinite(flight.carryYds) && flight.carryYds > 0 ? flight.carryYds : null
}

/**
 * Does the ball look like the club Looper locked in? Null when it can't be told.
 * `plannedCarryYds`: the swing Looper asked for, when it was less than the club's full number, so a
 * smooth one isn't called the wrong club.
 */
export const looperLockFits = (
  flatCarryYds: number | null, stockCarryYds: number | null | undefined, plannedCarryYds?: number | null,
): boolean | null => {
  if (flatCarryYds == null || stockCarryYds == null || !(stockCarryYds > 0)) return null
  const least = plannedCarryYds != null && plannedCarryYds > 0 ? Math.min(stockCarryYds, plannedCarryYds) : stockCarryYds
  return flatCarryYds >= least * LOOPER_LOCK_FIT.low && flatCarryYds <= stockCarryYds * LOOPER_LOCK_FIT.high
}
