/**
 * How Muni Golf flies and lands a ball against Looper's GSPro-fitted models (14 Dec 2026).
 *
 * Carry: Muni's own calm, flat carry on 256 shots from two players, divided by Looper's flight model
 * on the same ball speed, launch and spin (claude/muni-physics-second-look-2026-12-14.md). Muni
 * carries soft shots about 14% farther, low-spin drives about 6% farther, and high-spin irons and
 * wedges 3 to 7% shorter. With this factor the median carry miss drops from 6.5 yd to 2.0 yd (9 in 10 shots within 4.1 yd, from 12.4).
 *
 * Green release: 54 Muni shots that finished on a green (normal firmness, stimp 9 to 12) released a
 * median 4.3 yd more than Looper's GSPro release model says, much the same at every spin and speed
 * past a chip. Adding 4 yd takes the mean miss from 4.4 yd to 1.9 yd (slope not separated out).
 *
 * Fairway roll: 60 Muni shots that finished on a fairway, against Looper's GSPro roll model. From
 * 3,000 rpm up the two agree (median within a yard). Below that Muni lets the ball run farther: low-
 * spin drives rolled a median 4.7 yd more (17 shots, 27 yd against 22). muniFairwayRollFactor.
 *
 * Two players, one of them most of the shots: closer, not final.
 */
import type { Shot } from '../types'

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value))
const MPS_TO_MPH = 2.2369362920544

export type MuniLaunch = Readonly<{ ballSpeedMph: number; launchDeg: number; spinRpm: number }>

/** Muni's carry over Looper's GSPro-fitted carry for the same launch. 1 without usable numbers. */
export const muniCarryFactor = (launch: Partial<MuniLaunch> | null | undefined): number => {
  const speed = launch?.ballSpeedMph, vla = launch?.launchDeg, spin = launch?.spinRpm
  if (![speed, vla, spin].every((value) => typeof value === 'number' && Number.isFinite(value) && value > 0)) return 1
  // Nothing was measured past about 9,500 rpm or under 40 mph; the trend isn't pushed beyond.
  const thousands = clamp(spin as number, 1000, 9500) / 1000
  // The speed trend comes from shots up to about 140 mph; faster drives fit better with it held there.
  const full = 1.153 - 0.034 * thousands - 0.021 * (Math.min(speed as number, 138) - 110) / 10 + 0.021 * ((vla as number) - 18) / 10
  const soft = 1.172 - 0.008 * thousands
  // Under 75 mph the soft-shot number, over 85 the full-swing one.
  const weight = clamp(((speed as number) - 75) / 10, 0, 1)
  return clamp(weight * full + (1 - weight) * soft, 0.9, 1.2)
}

const shotLaunch = (shot: Shot): MuniLaunch | null => {
  const ballSpeedMph = shot.ballSpeedMph ?? (shot.ballSpeedMetersPerSecond != null ? shot.ballSpeedMetersPerSecond * MPS_TO_MPH : undefined)
  const launchDeg = shot.verticalLaunchAngleDegrees ?? shot.launchAngleDeg
  const spinRpm = shot.totalSpinRpm ?? shot.spinRpm
  return ballSpeedMph != null && launchDeg != null && spinRpm != null ? { ballSpeedMph, launchDeg, spinRpm } : null
}

/**
 * A swing measured in one sim, as the other sim would carry it: beside Muni a GSPro swing is
 * multiplied by the factor, beside GSPro a Muni swing is divided by it. Left/right moves with the
 * carry; the roll the shot had is kept. A swing without launch numbers is left as it is.
 */
export const shotForSim = <S extends Shot>(shot: S, toSim: 'gspro' | 'muni'): S => {
  const launch = shotLaunch(shot)
  if (!launch || typeof shot.carryYards !== 'number' || !Number.isFinite(shot.carryYards)) return shot
  const muni = muniCarryFactor(launch)
  const factor = toSim === 'muni' ? muni : 1 / muni
  if (Math.abs(factor - 1) < 0.002) return shot
  const carryYards = shot.carryYards * factor
  return {
    ...shot,
    carryYards,
    ...(typeof shot.totalYards === 'number' ? { totalYards: shot.totalYards + (carryYards - shot.carryYards) } : {}),
    ...(typeof shot.offlineYards === 'number' ? { offlineYards: shot.offlineYards * factor } : {}),
  }
}

/**
 * Muni's fairway roll over Looper's GSPro roll for the same ball: 1 from 3,000 rpm up, rising to 1.3
 * at 1,000 rpm. On the 60 fairway finishes the mean miss drops from 4.3 to 3.6 yd (low-spin drives
 * 6.4 to 3.9 yd), for both players.
 */
export const muniFairwayRollFactor = (spinRpm: number | null | undefined): number => {
  if (typeof spinRpm !== 'number' || !Number.isFinite(spinRpm) || spinRpm <= 0) return 1
  return Math.min(1.3, 1 + 0.15 * Math.max(0, 3 - spinRpm / 1000))
}

/** Yards a Muni green releases past Looper's GSPro release model, for anything landing harder than a chip. */
export const MUNI_EXTRA_GREEN_RELEASE_YDS = 4
