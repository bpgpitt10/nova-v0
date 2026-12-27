import type { CourseId } from '../courseGeometry/courseCatalog'
import type { CoursePointYds } from '../courseGeometry/types'
import { nativeCourseContextForLive } from '../courseGeometry/nativeCourseRuntime'
import {
  NATIVE_METERS_TO_YARDS, PLAYABLE_TEES, nativeHole, nativeRouteDistanceM, resolveNativeTee,
  type NativeHole, type NativePin, type NativeTee,
} from '../courseGeometry/nativeGkd'
import { nativeHoleLocalYdsToWorld, nativeWorldToHoleLocalYds } from '../courseGeometry/nativeRegistration'

/**
 * The tee GSPro's own yardage says the player is on, when it isn't the one picked on Start a Round.
 *
 * 3s Greenville 1, 26 Dec: Green tees picked (116 yd), GSPro on a tee 26 yd back and showing 142. Looper
 * kept the tee and moved the pin to 142, off the green, then picked for the green at 115.
 *
 * Careful on purpose, because the player box is right less often than it looks. Of 36 tee shots in 40 days
 * where it was more than 8 yd from Looper's number and the hole was later holed out, Looper's was the right
 * one on 20: doglegs, where GSPro measures around the bend, and boxes read from another hole. So the tee only
 * moves when the hole is straight, nothing fits from the tee Looper has, and exactly one other tee does.
 */
const FITS_M = 3
const SURELY_OFF_M = 8
/** A tee change on the same hole. Further than this, the box was more likely another hole's. */
const MOST_YDS = 75
const SAME_SPOT_M = 5
const STRAIGHT_M = 2

type Spot = Readonly<{ x: number; z: number }>
const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z)

export const teeForHudDistance = (
  hole: NativeHole, teeNow: Spot, dayPin: NativePin | null, distanceYds: number,
): NativeTee | null => {
  if (!Number.isFinite(distanceYds) || distanceYds <= 0 || hole.pins.length === 0) return null
  const wantedM = distanceYds / NATIVE_METERS_TO_YARDS
  // A par 3 is one straight shot, whatever aim points its file holds.
  const bends = (from: Spot, pin: NativePin) => hole.par !== 3 && hole.aimPoints.length > 0
    && nativeRouteDistanceM({ ...from, y: 0 }, hole.aimPoints, pin) - apart(from, pin) > STRAIGHT_M
  if (hole.pins.some((pin) => bends(teeNow, pin))) return null
  const offNow = Math.min(...hole.pins.map((pin) => Math.abs(apart(teeNow, pin) - wantedM)))
  if (offNow <= SURELY_OFF_M || offNow * NATIVE_METERS_TO_YARDS > MOST_YDS) return null

  const others: NativeTee[] = []
  for (const tee of Object.values(hole.tees)) {
    if (!(PLAYABLE_TEES as readonly string[]).includes(tee.name) || apart(tee, teeNow) <= SAME_SPOT_M) continue
    if (hole.pins.some((pin) => bends(tee, pin))) return null
    if (!others.some((other) => apart(other, tee) <= SAME_SPOT_M)) others.push(tee)
  }
  // The pin day picked is most likely right. Only when no tee fits it is every pin tried.
  const fitting = (pins: readonly NativePin[]) => others.filter((tee) => pins.some((pin) => Math.abs(apart(tee, pin) - wantedM) <= FITS_M))
  const onDayPin = dayPin ? fitting([dayPin]) : []
  const found = onDayPin.length > 0 ? onDayPin : fitting(hole.pins)
  return found.length === 1 ? found[0] : null
}

export type HudTee = Readonly<{ teeLocal: CoursePointYds; teeName: string; wasName: string | null }>

export const teeFromHudDistance = async ({ courseId, courseKey, holeNumber, teeLocal, pinLocal, distanceYds }: Readonly<{
  courseId: CourseId
  courseKey: string | null
  holeNumber: number
  teeLocal: CoursePointYds
  /** The pin of the day picked, when Looper has it. */
  pinLocal: CoursePointYds | null
  distanceYds: number
}>): Promise<HudTee | null> => {
  const context = await nativeCourseContextForLive(courseId, courseKey).catch(() => null)
  const hole = context ? nativeHole(context.layout, holeNumber) : null
  const teeNow = context ? nativeHoleLocalYdsToWorld(context.registration, holeNumber, teeLocal) : null
  if (!context || !hole || !teeNow) return null
  const pinNow = pinLocal ? nativeHoleLocalYdsToWorld(context.registration, holeNumber, pinLocal) : null
  const dayPin = pinNow ? hole.pins.find((pin) => apart(pin, pinNow) <= 2) ?? null : null
  const tee = teeForHudDistance(hole, teeNow, dayPin, distanceYds)
  const local = tee ? nativeWorldToHoleLocalYds(context.registration, holeNumber, tee) : null
  if (!tee || !local) return null
  const was = resolveNativeTee(hole, teeNow)
  return { teeLocal: local, teeName: tee.name, wasName: was.status === 'no-match' ? null : was.tee.name }
}

const REFUSED_KEY = 'looper.tee-from-gspro.refused.v1'
/** "No, I'm on White": not raised again this round, a reload included. */
export const refuseHudTee = (roundId: string) => {
  try { window.sessionStorage.setItem(REFUSED_KEY, roundId) } catch { /* asked again after a reload; nothing worse */ }
}
export const hudTeeRefused = (roundId: string | null): boolean => {
  if (!roundId) return false
  try { return window.sessionStorage.getItem(REFUSED_KEY) === roundId } catch { return false }
}

/** One look at the player box: what it showed for which tee, and which reading it was. */
export type HudTeeLook = Readonly<{ key: string; yds: number; at: string }>
/** How long into a hole GSPro's screen can still show the last one. */
export const TEE_LOOK_SETTLED_MS = 4_000
/** Two different readings of the same tee, showing the same yardage. */
export const sameLookTwice = (before: HudTeeLook | null, now: HudTeeLook): boolean =>
  before != null && before.key === now.key && before.at !== now.at && Math.abs(before.yds - now.yds) <= 1
