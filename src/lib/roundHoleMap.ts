import { readLooperCompanionCourseLayouts } from '../adapters/looperCompanion'
import {
  getCurrentLooperUser,
  getSupabaseClient,
  isSupabaseConfigured,
} from '../cloud/supabaseClient'
import {
  courseGsproAliases,
  courseRegistry,
  resolveCourseIdFromGsproName,
  type RegisteredCourseId,
} from '../courseGeometry/courseCatalog'
import { loadCourseHoleGeometry } from '../courseGeometry/courseProvider'
import { NativeGkdError, parseGkdLayout } from '../courseGeometry/nativeGkd'
import {
  nativeWorldToHoleLocalYds,
  parseNativeRegistration,
  type NativeRegistration,
} from '../courseGeometry/nativeRegistration'
import type { CourseHoleGeometry, CoursePointYds } from '../courseGeometry/types'
import { courseNameMatchScore } from '../courseLoading/courseNameMatch'
import { saveAccountRegistration } from './courseAlignmentStore'

/**
 * Rounds: draw a round's shots on the real hole when the GSPro course is one
 * Looper has loaded. GSPro world positions go through the same registration
 * Live Caddie uses (GSPro scene → the course's LiDAR/OSM frame, tee at the
 * origin), so the shots sit on the same fairways, greens and hazards the
 * caddie plans with.
 *
 * Registration sources, first found wins:
 *   1. the player's account (live_course_info.registration), so any device can draw;
 *   2. the one shipped with the course package (FarmLinks);
 *   3. fitted here from the GSPro course file (companion, sim PC only) and the
 *      course's LiDAR package, then saved to the account.
 */

export type HoleMapContext = {
  courseId: RegisteredCourseId
  registration: NativeRegistration
  source: 'account' | 'package' | 'fitted'
}

/** Why the real hole can't be drawn, in words the player can act on. */
export type HoleMapGap = 'not-loaded' | 'needs-sim-pc' | 'area-needs-live-caddie' | 'sim-pc-only' | 'other' | 'muni'

export type HoleMapResult =
  | { status: 'ready'; geometry: CourseHoleGeometry; toLocal: (world: { x: number; z: number }) => CoursePointYds | null; source: HoleMapContext['source'] }
  | { status: 'unavailable'; reason: string; gap: HoleMapGap }

const keyAsName = (key: string) =>
  key.replace(/_gsp$/i, '').replace(/_v\d+$/i, '').replace(/[_-]+/g, ' ')

const packageUrlFor = (courseId: RegisteredCourseId) => {
  const entry = courseRegistry.find((candidate) => candidate.id === courseId)
  return entry && 'staticPackageUrl' in entry ? entry.staticPackageUrl : null
}

/**
 * The loaded Looper course for a GSPro course key ("royal_new_kent_gsp" →
 * Royal New Kent Golf Club). Aliases first; otherwise a clear, unique name
 * match. Only courses with a package can be drawn.
 */
export const loadedCourseIdFor = (courseKey: string, courseName: string | null): RegisteredCourseId | null => {
  const direct = resolveCourseIdFromGsproName(courseKey) ?? (courseName ? resolveCourseIdFromGsproName(courseName) : null)
  if (direct) return packageUrlFor(direct) ? direct : null
  const names = [keyAsName(courseKey), courseName ?? ''].filter(Boolean)
  const scored = courseRegistry
    .filter((entry) => 'staticPackageUrl' in entry && entry.staticPackageUrl)
    .map((entry) => ({
      id: entry.id,
      score: Math.max(0, ...[entry.name, ...courseGsproAliases(entry)].flatMap((label) =>
        names.map((name) => courseNameMatchScore(name, label)))),
    }))
    .sort((a, b) => b.score - a.score)
  const [best, next] = scored
  if (!best || best.score < 0.8) return null
  if (next && next.score >= best.score) return null
  return best.id
}

const sameKey = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

const fetchJson = async (url: string) => {
  const response = await fetch(url, { cache: 'no-cache' }).catch(() => null)
  return response?.ok ? response.json().catch(() => null) : null
}

type InfoRow = { course_id: string | null; registration: unknown }

const accountRegistration = async (courseKey: string, courseId: string) => {
  if (!isSupabaseConfigured()) return null
  const user = await getCurrentLooperUser()
  if (!user) return null
  const client = await getSupabaseClient()
  const result = await client
    .from<InfoRow>('live_course_info')
    .select('course_id,registration')
    .eq('user_id', user.id)
    .eq('course_key', courseKey)
    .maybeSingle()
  if (result.error || !result.data) return null
  const registration = parseNativeRegistration(result.data.registration)
  if (!registration || !sameKey(registration.gsproCourseKey, courseKey) || registration.courseId !== courseId) return null
  return registration
}

const packageRegistration = async (courseKey: string, courseId: RegisteredCourseId) => {
  const url = packageUrlFor(courseId)?.replace(/course-v1\.json$/, 'native-registration-v1.json')
  if (!url) return null
  const registration = parseNativeRegistration(await fetchJson(url))
  return registration && sameKey(registration.gsproCourseKey, courseKey) ? registration : null
}

/** Fit GSPro's course to the course's LiDAR terrain, as Live Caddie does on a new course. */
const fittedRegistration = async (courseKey: string, courseId: RegisteredCourseId) => {
  const packageUrl = packageUrlFor(courseId)
  if (!packageUrl) return null
  let layouts
  try {
    layouts = await readLooperCompanionCourseLayouts(courseKey, 12000)
  } catch {
    return null // no companion on this device
  }
  if (layouts.status !== 'ready') return null
  const file = layouts.layouts.find((entry) => entry.kind === 'main') ?? layouts.layouts[0]
  if (!file) return null
  let layout
  try {
    layout = parseGkdLayout(file.text)
  } catch (error) {
    if (error instanceof NativeGkdError) return null
    throw error
  }
  let packageJson = await fetchJson(packageUrl.replace(/course-v1\.json$/, 'course-v1-lidar.json'))
  if (!packageJson) return null
  // A height map flattened by the old loader cap (terrainSanity.ts): fit to the base package's heights.
  const { packageTerrainLooksFlat } = await import('../courseGeometry/terrainSanity')
  if (await packageTerrainLooksFlat(packageJson)) packageJson = await fetchJson(packageUrl) ?? packageJson
  const { fitRegistrationFromPackage } = await import('../courseGeometry/nativeRegistrationAuto')
  const result = await fitRegistrationFromPackage({ courseId, gsproCourseKey: courseKey, layout, packageJson })
  return result.registration ?? null
}

/**
 * A Muni Golf round's own evidence of where Muni's course sits (22 Dec): where each hole was holed
 * (that is the pin) and every spot a ball came to rest, in Muni's world as saved with the round.
 */
export type MuniRoundPoints = Readonly<{
  pins: Readonly<Record<string, { x: number; y: number; z: number }>>
  atRest: readonly { x: number; y: number; z: number }[]
}>

const MUNI_KEY = /^muni:/i
/** Saved round positions are Muni's world in GSPro-style metres (muniWorld): back to Muni's centimetres. */
const muniCm = (point: { x: number; y: number; z: number }) => [point.z * 100, point.x * 100, point.y * 100] as const

/**
 * Line a Muni course up with Looper's map of it, the way Live Caddie does during the round
 * (fitMuniCourse): pins against their greens, then heights against the LiDAR. Trusted only when
 * every pin lands on its own green. Needs three holes finished.
 */
const fittedMuniRegistration = async (courseKey: string, courseId: RegisteredCourseId, points: MuniRoundPoints) => {
  const packageUrl = packageUrlFor(courseId)
  if (!packageUrl || Object.keys(points.pins).length < 3) return null
  const packageJson = await fetchJson(packageUrl)
  if (!packageJson) return null
  const { fitMuniCourse } = await import('../muni/muniCourseMatch')
  const match = await fitMuniCourse({ courseId, muniCourseId: courseKey.replace(MUNI_KEY, ''), ...muniFitPoints(points), packageJson })
  return match.registration
}

/** The round's points as fitMuniCourse takes them (Muni's centimetres). */
export const muniFitPoints = (points: MuniRoundPoints) => ({
  pins: Object.fromEntries(Object.entries(points.pins).map(([hole, point]) => [hole, muniCm(point)])),
  groundPoints: points.atRest.map(muniCm),
})

const contexts = new Map<string, Promise<HoleMapContext | null>>()

export const holeMapContext = (courseKey: string, courseName: string | null, muni: MuniRoundPoints | null = null): Promise<HoleMapContext | null> => {
  const cacheKey = courseKey.toLowerCase()
  const existing = contexts.get(cacheKey)
  if (existing) return existing
  const promise = (async (): Promise<HoleMapContext | null> => {
    const courseId = loadedCourseIdFor(courseKey, courseName)
    if (!courseId) return null
    if (MUNI_KEY.test(courseKey)) {
      // Worked out from the round itself each visit: nothing is read from or saved to the account.
      const fitted = muni ? await fittedMuniRegistration(courseKey, courseId, muni).catch(() => null) : null
      return fitted ? { courseId, registration: fitted, source: 'fitted' } : null
    }
    const fromAccount = await accountRegistration(courseKey, courseId).catch(() => null)
    if (fromAccount) return { courseId, registration: fromAccount, source: 'account' }
    const fromPackage = await packageRegistration(courseKey, courseId).catch(() => null)
    if (fromPackage) return { courseId, registration: fromPackage, source: 'package' }
    const fitted = await fittedRegistration(courseKey, courseId).catch(() => null)
    if (!fitted) return null
    await saveAccountRegistration(courseKey, courseId, fitted).catch((error) => {
      console.warn('[Rounds] could not save the course alignment to the account.', error)
    })
    return { courseId, registration: fitted, source: 'fitted' }
  })()
  contexts.set(cacheKey, promise)
  // A miss (companion closed, network) may succeed on the next visit.
  void promise.then((value) => {
    if (!value) contexts.delete(cacheKey)
  })
  return promise
}

const ON_MAP_MARGIN_YDS = 80

/**
 * The real hole with a GSPro→hole transform, or why it can't be drawn. Shots
 * that would land well off the mapped hole (wrong course, renumbered holes)
 * fall back to the plain drawing rather than a misleading one.
 */
export const loadHoleMap = async (
  courseKey: string | null,
  courseName: string | null,
  holeNumber: number,
  worldPoints: readonly { x: number; z: number }[],
  muni: MuniRoundPoints | null = null,
): Promise<HoleMapResult> => {
  if (!courseKey) return { status: 'unavailable', reason: 'no course', gap: 'other' }
  const context = await holeMapContext(courseKey, courseName, muni)
  if (!context) {
    // A loaded course with no fit yet: the fit needs GSPro's course file, which only the sim PC has.
    const loadedId = loadedCourseIdFor(courseKey, courseName)
    if (!loadedId) return { status: 'unavailable', reason: 'not a loaded course', gap: 'not-loaded' }
    if (MUNI_KEY.test(courseKey)) return { status: 'unavailable', reason: "Muni's course didn't line up with the map", gap: 'muni' }
    // A map-area course is only ever fitted by Live Caddie, on the sim PC.
    const area = courseRegistry.find((entry) => entry.id === loadedId)?.packageKind === 'area'
    return { status: 'unavailable', reason: 'loaded, not aligned yet', gap: area ? 'area-needs-live-caddie' : 'needs-sim-pc' }
  }
  if (!context.registration.holes[String(holeNumber)]) return { status: 'unavailable', reason: 'hole not aligned', gap: 'other' }
  let geometry: CourseHoleGeometry
  try {
    geometry = await loadCourseHoleGeometry(context.courseId, holeNumber)
  } catch {
    // A map-area course's holes are built from GSPro's course file on the sim PC.
    const area = courseRegistry.find((entry) => entry.id === context.courseId)?.packageKind === 'area'
    return { status: 'unavailable', reason: 'hole geometry not available', gap: area ? 'sim-pc-only' : 'other' }
  }
  const toLocal = (world: { x: number; z: number }) =>
    nativeWorldToHoleLocalYds(context.registration, holeNumber, world)
  const bounds = geometry.viewBounds ?? geometry.bounds
  const onMap = worldPoints.every((point) => {
    const local = toLocal(point)
    return local != null
      && local[0] >= bounds.minX - ON_MAP_MARGIN_YDS && local[0] <= bounds.maxX + ON_MAP_MARGIN_YDS
      && local[1] >= bounds.minY - ON_MAP_MARGIN_YDS && local[1] <= bounds.maxY + ON_MAP_MARGIN_YDS
  })
  if (!onMap) return { status: 'unavailable', reason: 'shots fall outside the mapped hole', gap: 'other' }
  return { status: 'ready', geometry, toLocal, source: context.source }
}
