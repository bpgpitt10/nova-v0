import { sendLooperCompanionAimClick, type LooperCompanionAimClick } from '../adapters/looperCompanion'
import type { CourseId } from '../courseGeometry/courseCatalog'
import { nativeCourseContextForLive } from '../courseGeometry/nativeCourseRuntime'
import { nativeHoleLocalYdsToWorld } from '../courseGeometry/nativeRegistration'
import type { CoursePointYds } from '../courseGeometry/types'

export type AimInGsproResult = Readonly<{
  /** 'aimed': GSPro's aim reticle seen where Looper clicked. */
  outcome: 'aimed' | 'clicked-unverified' | 'clicked-mismatch' | 'not-sent'
  message: string
  /** The companion's own account of what went wrong, for diagnosis. Not shown to the player. */
  detail?: string
  /** A short code for why it wasn't a clean aim, saved with the shot. Not shown to the player. */
  reason?: string
}>

const REASONS: Record<string, string> = {
  'gspro-not-connected': 'GSPro is not running',
  'gspro-minimized': 'GSPro is minimized',
  'target-off-map': "the aim is outside GSPro's minimap",
  'minimap-not-read': "couldn't read GSPro's minimap",
  'minimap-not-aligned': "GSPro's minimap isn't showing ball below pin",
  'preflight-failed': 'GSPro window check failed',
  'click-failed': "couldn't click GSPro",
  'too-soon': 'already aimed a moment ago',
  'invalid-request': 'positions not available',
  'missing-shot': 'no current shot',
  unavailable: 'companion error',
}

/** Where Looper clicked and where GSPro's marker was seen, in minimap pixels, so a wrong one can be told from a misread. */
const clickNumbers = ({ minimap, markerPixel, pairing }: LooperCompanionAimClick): string => {
  const at = (point: readonly number[] | undefined) => (point ? point.map((v) => Math.round(v)).join(',') : '-')
  return `map ${minimap ? `${minimap.width}x${minimap.height} ${minimap.side ?? ''}` : '-'} ball ${at(minimap?.ball)} pin ${at(minimap?.pin)} aim ${at(minimap?.target)} seen ${at(markerPixel)} ${pairing ?? ''}`.trim()
}

/**
 * The companion never got a picture of GSPro's window at all, which is not the same as a minimap it couldn't
 * read: that player has no wind or lie either (27 Dec: one player, 42 aims out of 43).
 */
const windowNotSeen = (detail: string | undefined) => /capture unavailable/i.test(detail ?? '')

/** Looper's aim into GSPro: hole-local yards -> GSPro world -> one minimap click. */
export const aimInGspro = async ({
  courseId, courseKey, holeNumber, ball, pin, target, shotKey,
}: Readonly<{
  courseId: CourseId | null
  courseKey: string | null
  holeNumber: number
  ball: CoursePointYds | null
  pin: CoursePointYds | null
  target: CoursePointYds | null
  shotKey: string
}>): Promise<AimInGsproResult> => {
  if (!courseId) return { outcome: 'not-sent', message: 'Aim by hand: no course selected.', reason: 'no-course' }
  const context = await nativeCourseContextForLive(courseId, courseKey).catch(() => null)
  if (!context) return { outcome: 'not-sent', message: "Aim by hand: Looper hasn't matched this course to GSPro yet (see Course match).", reason: 'course-not-matched' }
  const toWorld = (local: CoursePointYds | null) => nativeHoleLocalYdsToWorld(context.registration, holeNumber, local)
  const points = { ball: toWorld(ball), pin: toWorld(pin), target: toWorld(target) }
  if (!points.ball || !points.pin || !points.target) {
    return { outcome: 'not-sent', message: 'Aim by hand: ball, pin or aim position not known yet.', reason: 'positions-unknown' }
  }
  try {
    const result = await sendLooperCompanionAimClick(
      { ball: points.ball, pin: points.pin, target: points.target }, shotKey)
    if (result.status !== 'clicked') {
      const why = result.reason === 'minimap-not-read' && windowNotSeen(result.detail) ? "Looper can't see GSPro's window"
        : REASONS[result.reason ?? ''] ?? result.reason ?? 'unknown reason'
      // One short line for the player; the companion's detail is long and technical (Brian, 21 Nov).
      if (result.detail) console.info('[Looper] Auto Aim not sent:', result.reason, result.detail)
      return { outcome: 'not-sent', message: `Aim by hand: ${why}.`, reason: result.reason ?? 'unknown', ...(result.detail ? { detail: result.detail } : {}) }
    }
    if (result.verified === 'match') return { outcome: 'aimed', message: 'Aimed in GSPro.' }
    if (result.verified === 'mismatch') {
      return {
        outcome: 'clicked-mismatch',
        message: "Clicked GSPro, but its aim marker isn't where Looper aimed"
          + (result.markerOffsetPx != null ? ` (${Math.round(result.markerOffsetPx)} px off on the minimap)` : '')
          + '. Check the aim.',
        reason: result.markerOffsetPx != null ? `marker ${Math.round(result.markerOffsetPx)} px off` : 'marker-off',
        detail: clickNumbers(result),
      }
    }
    // The click went in and only the marker wasn't found, about 1 aim in 80: nothing for the player to do, so
    // nothing is said (Brian, 26 Dec: "if we think we've got it, the message should go away"). Still saved with the shot.
    console.info('[Looper] Auto Aim clicked, not confirmed:', result.verified ?? 'no check', result)
    return { outcome: 'clicked-unverified', message: '', reason: `not-confirmed: ${result.verified ?? 'no check'}`, detail: clickNumbers(result) }
  } catch (error) {
    return { outcome: 'not-sent', message: `Aim by hand: ${error instanceof Error ? error.message : String(error)}`, reason: 'companion-error' }
  }
}

const MUNI_REASONS: Record<string, string> = {
  'muni-not-connected': 'Muni Golf is not running',
  'muni-minimized': 'Muni Golf is minimized',
  'target-off-map': "the aim is outside Muni's minimap",
  'minimap-not-read': "couldn't read Muni's minimap",
  'minimap-not-aligned': "Muni's pin distance doesn't match Looper's",
  'preflight-failed': 'Muni window check failed',
  'minimap-moved': "Muni's map moved while it was read. Press Arm again",
  'too-slow': 'Muni took too long to read',
  'capture-mismatch': "Muni's window couldn't be read at full size",
  'click-failed': "couldn't click Muni",
}

/**
 * EXPERIMENTAL: Looper's aim into Muni Golf with one minimap click. Muni's ball and pin are
 * already in Looper's hole yards, so they go as they are (no GSPro course match needed).
 */
export const aimInMuni = async ({
  ball, pin, target, shotKey,
}: Readonly<{
  ball: CoursePointYds | null
  pin: CoursePointYds | null
  target: CoursePointYds | null
  shotKey: string
}>): Promise<AimInGsproResult> => {
  if (!ball || !pin || !target) {
    return { outcome: 'not-sent', message: 'Aim by hand: ball, pin or aim position not known yet.', reason: 'positions-unknown' }
  }
  const point = (p: CoursePointYds) => ({ x: p[0], z: p[1] })
  try {
    const result = await sendLooperCompanionAimClick(
      { ball: point(ball), pin: point(pin), target: point(target) }, shotKey, 15000, 'muni')
    if (result.status !== 'clicked') {
      // The one reason a player can act on: the green is off Muni's map (zoom it out, or aim by hand).
      const why = result.reason === 'minimap-not-read' && result.detail === "the green isn't on Muni's map" ? result.detail
        : MUNI_REASONS[result.reason ?? ''] ?? REASONS[result.reason ?? ''] ?? result.reason ?? 'unknown reason'
      if (result.detail) console.info('[Looper] Muni Auto Aim not sent:', result.reason, result.detail)
      return { outcome: 'not-sent', message: `Aim by hand: ${why}.`, reason: result.reason ?? 'unknown', ...(result.detail ? { detail: result.detail } : {}) }
    }
    if (result.verified === 'match') return { outcome: 'aimed', message: 'Aimed in Muni.' }
    if (result.verified === 'mismatch') {
      return {
        outcome: 'clicked-mismatch',
        message: "Clicked Muni, but its aim dot isn't where Looper aimed. Check the aim.",
        reason: result.markerOffsetPx != null ? `marker ${Math.round(result.markerOffsetPx)} px off` : 'marker-off',
      }
    }
    console.info('[Looper] Muni Auto Aim clicked, not confirmed:', result.verified ?? 'no check', result)
    return { outcome: 'clicked-unverified', message: '', reason: `not-confirmed: ${result.verified ?? 'no check'}` }
  } catch (error) {
    return { outcome: 'not-sent', message: `Aim by hand: ${error instanceof Error ? error.message : String(error)}`, reason: 'companion-error' }
  }
}
