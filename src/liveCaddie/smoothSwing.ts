import { simulateFlight } from './flightPhysics'
import type { LiveCaddieClubProfile } from './types'

/**
 * A smooth swing: the same club with some taken off, for a shot between two full numbers.
 *
 * Until 29 Dec 2026 Looper only weighed full swings, one per club. With a 138 yd PW and a 120 yd GW, a
 * 127 yd shot got a full GW that came up short; a 151 yd 9i was sent at a 145 yd shot with nothing said.
 */

/**
 * The least of a club still called that club. Below it, under the player's shortest club, the part-wedge
 * cards take over (Brian, 29 Dec: "an 80 yard lob wedge is pretty clearly still a LW for me", his goes 101).
 */
export const SMOOTH_MIN_SHARE = 0.8
/** The swing itself may go a little under that: the 80% is the yardage to the pin, and the ball still rolls some of it. */
const SMOOTH_SEARCH_MIN_SHARE = 0.72
/** Fewer yards off than this isn't worth asking for: it's inside what a full swing varies by. */
export const SMOOTH_MIN_YDS = 4

export type SmoothSwing = Readonly<{
  /** The swing as flat, calm carry, on the same scale as the club's bag number. */
  swingCarryYds: number
  /** What a full swing would carry in these conditions. */
  fullModeledCarryYds: number
  /** Yards of carry under a full swing here: whole yards, the difference of the two numbers shown. */
  lessYds: number
}>

/** What a full swing carries here, also when the club was rated on a smooth one. */
export const fullCarryHere = (club: { modeledCarryYds: number; smooth?: SmoothSwing | null }) =>
  club.smooth?.fullModeledCarryYds ?? club.modeledCarryYds

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** Ball speed (as a share of full) that flies `share` of the full carry, with the club's own launch. */
const speedShareFor = (launch: { ballSpeedMph: number; vlaDeg: number; totalSpinRpm: number }, share: number) => {
  const flown = (k: number) => simulateFlight({ ballSpeedMph: launch.ballSpeedMph * k, vlaDeg: launch.vlaDeg, hlaDeg: 0, totalSpinRpm: launch.totalSpinRpm * k, spinAxisDeg: 0 })
  const full = flown(1)
  if (!finite(full.carryYds) || full.carryYds <= 0) return null
  let low = 0.5
  let high = 1
  for (let i = 0; i < 14; i += 1) {
    const middle = (low + high) / 2
    if ((flown(middle).carryYds ?? 0) < (full.carryYds as number) * share) low = middle
    else high = middle
  }
  const k = (low + high) / 2
  return { k, full, eased: flown(k) }
}

/**
 * The club's profile for a swing of `share` of its full carry. The spread stays the full club's, in yards:
 * nobody has measured whether players are tighter or looser when they take some off.
 */
export const smoothProfile = (profile: LiveCaddieClubProfile, share: number): LiveCaddieClubProfile => {
  const carry = profile.stock_carry_yds * share
  const roll = finite(profile.stock_total_yds) ? Math.max(0, profile.stock_total_yds - profile.stock_carry_yds) : 0
  const launch = profile.launch_profile
  const solved = launch && finite(launch.ball_speed_mph) && finite(launch.vla_deg) && finite(launch.total_spin_rpm)
    ? speedShareFor({ ballSpeedMph: launch.ball_speed_mph, vlaDeg: launch.vla_deg, totalSpinRpm: launch.total_spin_rpm }, share) : null
  return {
    ...profile,
    stock_carry_yds: carry,
    stock_total_yds: carry + roll,
    ...(launch && solved ? {
      launch_profile: {
        ...launch,
        ball_speed_mph: (launch.ball_speed_mph as number) * solved.k,
        total_spin_rpm: (launch.total_spin_rpm as number) * solved.k,
        ...(finite(launch.peak_height_yds) && finite(solved.full.apexFt) && finite(solved.eased.apexFt) && solved.full.apexFt > 0
          ? { peak_height_yds: launch.peak_height_yds * (solved.eased.apexFt / solved.full.apexFt) } : {}),
        ...(finite(launch.descent_angle_deg) && finite(solved.full.landingAngleDeg) && finite(solved.eased.landingAngleDeg)
          ? { descent_angle_deg: launch.descent_angle_deg + solved.eased.landingAngleDeg - solved.full.landingAngleDeg } : {}),
      },
    } : {}),
  }
}

/**
 * The share of a full swing that carries `carryYds` here; null when that's no smooth swing.
 * `leastCarryYds`: the next club down's full carry here: under that, it's the shorter club's shot.
 */
export const smoothShareFor = ({ carryYds, fullModeledCarryYds, leastCarryYds, modeledCarryAt }: {
  carryYds: number
  fullModeledCarryYds: number
  leastCarryYds: number | null
  modeledCarryAt: (share: number) => number
}): number | null => {
  if (!finite(carryYds) || fullModeledCarryYds - carryYds < SMOOTH_MIN_YDS) return null
  if (leastCarryYds != null && carryYds <= leastCarryYds) return null
  if (modeledCarryAt(SMOOTH_SEARCH_MIN_SHARE) > carryYds) return null
  let low = SMOOTH_SEARCH_MIN_SHARE
  let high = 1
  for (let i = 0; i < 10; i += 1) {
    const middle = (low + high) / 2
    if (modeledCarryAt(middle) < carryYds) low = middle
    else high = middle
  }
  return (low + high) / 2
}
