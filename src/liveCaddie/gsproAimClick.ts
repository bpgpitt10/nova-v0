import { sendLooperCompanionAimClick } from '../adapters/looperCompanion'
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
      const why = REASONS[result.reason ?? ''] ?? result.reason ?? 'unknown reason'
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
      }
    }
    // Why it couldn't confirm, for diagnosis (21 Nov: "check the aim" on most shots).
    console.info('[Looper] Auto Aim clicked, not confirmed:', result.verified ?? 'no check', result)
    return { outcome: 'clicked-unverified', message: "Clicked GSPro's minimap. Glance at the aim to confirm.", reason: `not-confirmed: ${result.verified ?? 'no check'}` }
  } catch (error) {
    return { outcome: 'not-sent', message: `Aim by hand: ${error instanceof Error ? error.message : String(error)}`, reason: 'companion-error' }
  }
}
