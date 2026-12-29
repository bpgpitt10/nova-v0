// A club Looper locked in by itself (Settings → Aim for me → Every shot), not one the player tapped.
//
// Brian, 22 Dec 2026: asking after the round doesn't work ("I'm not sure that I would even really
// remember the club I hit"), so nobody is asked. A swing whose ball doesn't fit the locked club stays
// in the round and the score and never reaches the bag. A club the player tapped is trusted as before.
//
// The check: the ball's flat, calm carry (from its speed, launch and spin) against the club's own
// number. Set on the 391 full swings from a clean lie where players had tapped the club themselves
// (24 players, to 22 Dec), and re-set on 388 of them on 29 Dec when the carry moved to GSPro's own
// numbers: 84% fall between 85% and 110% of the club's number. The same balls held against the
// player's other clubs: a lock 60 yd or more off gets through 1% of the time, 30 to 60 yd off 12%,
// 15 to 30 yd off 47%, a neighbouring club 67%. Launch and spin added little. So it catches the wrong
// part of the bag, not one club more or less.
import { simulateFlight } from '../liveCaddie/flightPhysics'
import { nearestMeasuredLaunch, predictGsproCarry } from '../liveCaddie/gsproCarryModel'

export const LOOPER_LOCK_FIT = { low: 0.85, high: 1.1 } as const

const flightCarry = (ballSpeedMph: number, vlaDeg: number, totalSpinRpm: number): number | null => {
  const { carryYds } = simulateFlight({ ballSpeedMph, vlaDeg, hlaDeg: 0, totalSpinRpm, spinAxisDeg: 0 })
  return carryYds != null && Number.isFinite(carryYds) && carryYds > 0 ? carryYds : null
}

/**
 * Flat, calm carry from launch-monitor numbers, as GSPro flies it; null when they can't say.
 *
 * Read from GSPro's measured carries, the same thing a range swing saves. Until 29 Dec 2026 it was
 * Looper's own flight model, which runs long: on 216 range swings 12% with a 9i, 8% with a 7i, level
 * with a Driver. Course irons went into the bag too long, and good ones were turned away as "too long
 * to be that club". Outside what was measured, the flight model carries on from the nearest launch.
 */
export const flatCarryFromLaunch = (
  speedMph: number | null | undefined, launchDeg: number | null | undefined, spinRpm: number | null | undefined,
): number | null => {
  if (speedMph == null || launchDeg == null || spinRpm == null) return null
  if (!(speedMph > 30) || !(launchDeg > 0) || !(spinRpm > 0)) return null
  const launch = { ballSpeedMph: speedMph, vlaDeg: launchDeg, totalSpinRpm: spinRpm }
  const measured = predictGsproCarry(launch)
  if (measured != null) return measured
  const near = nearestMeasuredLaunch(launch)
  const flown = flightCarry(speedMph, launchDeg, spinRpm)
  const nearFlown = flightCarry(near.ballSpeedMph, near.vlaDeg, near.totalSpinRpm)
  const nearMeasured = predictGsproCarry(near)
  return flown != null && nearFlown != null && nearMeasured != null ? flown * (nearMeasured / nearFlown) : flown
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
