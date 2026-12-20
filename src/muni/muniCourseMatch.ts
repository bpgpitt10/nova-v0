/**
 * EXPERIMENTAL (29 Nov 2026): place a Muni Golf course on Looper's map of the same course.
 *
 * Muni builds each course from OpenStreetMap and USGS LiDAR, the same sources as Looper's loader,
 * and names the OpenStreetMap course it built from. So the player's own load of that course in
 * Looper is the same ground. What's unknown is how Muni's world sits on it; this fits that, the same
 * way a GSPro course without a published registration is fitted (nativeRegistrationAuto.ts):
 *  - starting guess: each hole's Muni pin against the map's green for that hole (turn, mirror and
 *    shift, from greenSimilarity);
 *  - then the heights: pins and every ball-at-rest point Muni has recorded on this course, against
 *    the package's LiDAR terrain (fitNativeRegistration). Too few points for that (a course's first
 *    round): placed from the greens alone, graded B.
 * The result is an ordinary NativeRegistration over Muni's world converted to GSPro-style metres
 * (muniWorld), so everything that places GSPro balls on Looper's map works on Muni unchanged.
 *
 * It is only trusted when the pins land on their greens: every pin must be inside its own hole's
 * green (within a small edge allowance). Jefferson District, 28 Nov: all 27 pins of three rounds did.
 */
import { pointInPolygon } from '../courseGeometry/geometry'
import { greenSimilarity } from '../courseGeometry/nativeRegistrationAuto'
import {
  latLonToHoleLocalYds,
  nativeWorldToLatLon,
  type NativeHoleFrame,
  type NativeRegistration,
} from '../courseGeometry/nativeRegistration'
import { fitNativeRegistration, registrationFromGreens, terrainSamplerFromHoles } from '../courseGeometry/nativeRegistrationFit'
import { parsePackageTerrain, type RawTerrain } from '../courseGeometry/routePackagedCourseLoader'
import type { CoursePointYds, CoursePolygonYds, CourseTerrainGrid } from '../courseGeometry/types'
import { muniWorld } from './muniRounds'

/** A pin may sit right on the green's mapped edge; allow this much outside it. */
export const PIN_EDGE_ALLOWANCE_YDS = 2.5
/** Greens-only placement is trusted to this rms (pins against green centres, metres). */
const GREEN_FIT_MAX_RMS_M = 15
const MIRROR_BETTER_BY = 3

type RawFrame = { anchorLatLon?: unknown; headingDegreesTrue?: unknown; origin?: unknown; targetGreenLatLon?: unknown }
type RawHole = { coordinateFrame?: RawFrame; terrain?: RawTerrain; surfaces?: { green?: unknown } }
type RawPackage = { courseId?: unknown; holes?: Record<string, RawHole> }

/** Muni world point in centimetres, as Muni stores it (Unreal: X forward, Y right, Z up). */
export type MuniCm = readonly [number, number, number]

export type MuniPinCheck = Readonly<{
  hole: number
  /** On the map, in that hole's yards (x right, y toward the green). */
  local: CoursePointYds | null
  onGreen: boolean
  /** How far outside the green's edge, yards (0 when on it). */
  outsideYds: number
}>

export type MuniCourseMatch = Readonly<{
  status: 'matched' | 'poor' | 'no-greens'
  registration: NativeRegistration | null
  /** 'terrain': heights fitted to the LiDAR (grade A or B); 'greens': placed from the greens alone. */
  method: 'terrain' | 'greens' | null
  mirrored: boolean
  rotationDeg: number | null
  /** Pins against the map's green centres after the turn and shift, metres. */
  greenRmsM: number | null
  pins: readonly MuniPinCheck[]
  pinsOnGreen: number
  reason: string
  /** The height fit's own numbers, when one was tried: how far the points sit from the LiDAR ground. */
  terrain: Readonly<{ grade: string; medianAbsM: number; halvesAgreeM: number; points: number }> | null
}>

const pair = (value: unknown): readonly [number, number] | null =>
  Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === 'number' && Number.isFinite(v))
    ? [value[0] as number, value[1] as number] : null

const polygons = (value: unknown): CoursePolygonYds[] =>
  Array.isArray(value)
    ? value.filter((poly): poly is CoursePolygonYds => Array.isArray(poly) && poly.length >= 3 && poly.every((p) => pair(p) != null))
    : []

const distanceToSegment = (p: CoursePointYds, a: CoursePointYds, b: CoursePointYds) => {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

const outsideBy = (point: CoursePointYds, greens: readonly CoursePolygonYds[]) => {
  if (greens.some((poly) => pointInPolygon(point, poly))) return 0
  let best = Number.POSITIVE_INFINITY
  for (const poly of greens) {
    for (let i = 0; i < poly.length; i += 1) best = Math.min(best, distanceToSegment(point, poly[i], poly[(i + 1) % poly.length]))
  }
  return best
}

const sha256Hex = async (text: string) => {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The greens' placement with no heights at all (a package without terrain): centroids matched, the
 * green fit's turn, Muni's height left as is. Graded C; still has to put every pin on its green.
 */
const flatPlacement = (input: Parameters<typeof registrationFromGreens>[0]): NativeRegistration | null => {
  if (input.greens.length < 3) return null
  const n = input.greens.length
  return {
    schemaVersion: 'looper-native-registration-v1',
    courseId: input.courseId,
    gsproCourseKey: input.gsproCourseKey,
    layoutFingerprint: input.layoutFingerprint,
    sceneFingerprint: input.sceneFingerprint,
    grade: 'C',
    reference: {
      latLon: [input.greens.reduce((s, g) => s + g.latLon[0], 0) / n, input.greens.reduce((s, g) => s + g.latLon[1], 0) / n],
      worldXZ: [input.greens.reduce((s, g) => s + g.world.x, 0) / n, input.greens.reduce((s, g) => s + g.world.z, 0) / n],
    },
    rotationDeg: input.rotationDeg ?? 0,
    scale: 1,
    ...(input.mirrored ? { mirrored: true } : {}),
    worldYToElevationOffsetM: 0,
    holes: input.holes,
  }
}

export const fitMuniCourse = async ({
  courseId,
  muniCourseId,
  pins,
  groundPoints = [],
  packageJson,
}: Readonly<{
  /** Looper's id for its load of the course. */
  courseId: string
  muniCourseId: string
  /** This round's pins by hole number, from Muni's session snapshot (cm). */
  pins: Readonly<Record<string, MuniCm>>
  /** Other points Muni says are on the ground here: earlier rounds' pins, every ball at rest (cm). */
  groundPoints?: readonly MuniCm[]
  packageJson: unknown
}>): Promise<MuniCourseMatch> => {
  const pkg = packageJson as RawPackage
  const frames: Record<string, NativeHoleFrame> = {}
  const greensByHole = new Map<number, CoursePolygonYds[]>()
  const terrainHoles: Array<{ frame: NativeHoleFrame; terrain: CourseTerrainGrid }> = []
  const pairs: Array<{ hole: number; world: { x: number; z: number }; latLon: readonly [number, number] }> = []
  for (const [key, raw] of Object.entries(pkg.holes ?? {})) {
    const cf = raw.coordinateFrame
    const anchor = pair(cf?.anchorLatLon)
    const heading = cf?.headingDegreesTrue
    if (!anchor || typeof heading !== 'number' || !Number.isFinite(heading)) continue
    const frame: NativeHoleFrame = { anchorLatLon: anchor, headingDegreesTrue: heading, origin: typeof cf?.origin === 'string' ? cf.origin : null }
    frames[key] = frame
    greensByHole.set(Number(key), polygons(raw.surfaces?.green))
    const terrain = raw.terrain ? await parsePackageTerrain(raw.terrain, courseId, Number(key)).catch(() => null) : null
    if (terrain) terrainHoles.push({ frame, terrain })
    const green = pair(cf?.targetGreenLatLon)
    const pin = pins[key]
    const world = pin ? muniWorld(pin[0], pin[1], pin[2]) : null
    if (green && world) pairs.push({ hole: Number(key), world: { x: world.x, z: world.z }, latLon: green })
  }
  const empty = (reason: string, status: MuniCourseMatch['status'] = 'no-greens'): MuniCourseMatch => ({
    status, registration: null, method: null, mirrored: false, rotationDeg: null, greenRmsM: null, pins: [], pinsOnGreen: 0, reason, terrain: null,
  })
  if (pairs.length < 3) return empty(`Only ${pairs.length} of this round's pins pair with a mapped green (3 needed).`)

  const plain = greenSimilarity(pairs)
  const flipped = greenSimilarity(pairs, true)
  const mirrored = flipped != null && (plain == null || flipped.rmsM * MIRROR_BETTER_BY < plain.rmsM)
  const similarity = mirrored ? flipped : plain
  if (!similarity || similarity.rmsM > GREEN_FIT_MAX_RMS_M) {
    return empty(`Muni's pins don't line up with the map's greens (${similarity ? similarity.rmsM.toFixed(0) : '?'} m apart): `
      + 'probably a different course or a renumbered one.', 'poor')
  }

  const points = [...Object.values(pins), ...groundPoints]
    .map((p) => muniWorld(p[0], p[1], p[2]))
    .filter((p): p is NonNullable<typeof p> => p != null)
  const fingerprint = await sha256Hex(`muni:${muniCourseId}:${Object.entries(pins).map(([h, p]) => `${h}:${p.join(',')}`).join(';')}`)
  const input = {
    courseId,
    gsproCourseKey: `muni:${muniCourseId}`,
    layoutFingerprint: fingerprint,
    sceneFingerprint: fingerprint,
    points,
    greens: pairs,
    holes: frames,
    sampler: terrainSamplerFromHoles(terrainHoles),
    rotationDeg: similarity.rotationDeg,
    scale: 1, // Muni builds in true metres (28 Nov: a free scale came out 0.998); keep its distances exact.
    ...(mirrored ? { mirrored: true } : {}),
  }
  const terrainFit = terrainHoles.length ? fitNativeRegistration(input) : null
  const registration = terrainFit?.registration ?? registrationFromGreens(input) ?? flatPlacement(input)
  const method: MuniCourseMatch['method'] = terrainFit?.registration ? 'terrain' : registration ? 'greens' : null
  if (!registration) return { ...empty('No terrain to place the course on, and too few points to place it from the greens.', 'poor'), greenRmsM: similarity.rmsM }

  const checks: MuniPinCheck[] = Object.entries(pins).map(([key, pin]) => {
    const hole = Number(key)
    const world = muniWorld(pin[0], pin[1], pin[2])
    const frame = frames[key]
    if (!world || !frame) return { hole, local: null, onGreen: false, outsideYds: Number.POSITIVE_INFINITY }
    const [lat, lon] = nativeWorldToLatLon(registration, { x: world.x, z: world.z })
    const local = latLonToHoleLocalYds(frame, lat, lon)
    const outside = outsideBy(local, greensByHole.get(hole) ?? [])
    return { hole, local, onGreen: outside <= PIN_EDGE_ALLOWANCE_YDS, outsideYds: Math.round(outside * 10) / 10 }
  }).sort((a, b) => a.hole - b.hole)
  const pinsOnGreen = checks.filter((c) => c.onGreen).length
  const matched = pinsOnGreen === checks.length && checks.length >= 3
  const off = checks.filter((c) => !c.onGreen).map((c) => `${c.hole} (${Number.isFinite(c.outsideYds) ? `${c.outsideYds} yd off` : 'not mapped'})`)
  return {
    status: matched ? 'matched' : 'poor',
    registration: matched ? registration : null,
    method,
    mirrored,
    rotationDeg: Math.round((registration.rotationDeg ?? 0) * 100) / 100,
    greenRmsM: Math.round(similarity.rmsM * 10) / 10,
    pins: checks,
    pinsOnGreen,
    terrain: terrainFit ? { grade: terrainFit.grade, medianAbsM: Math.round(terrainFit.medianAbsM * 100) / 100,
      halvesAgreeM: Math.round(terrainFit.halvesAgreeM * 100) / 100, points: terrainFit.points } : null,
    reason: matched
      ? `All ${checks.length} pins land on their greens (${method === 'terrain' ? `heights fitted, grade ${registration.grade}` : 'placed from the greens'}).`
      : `${pinsOnGreen} of ${checks.length} pins land on their greens; off: holes ${off.join(', ')}.`,
  }
}

/** Where a Muni ball (cm) is on Looper's map: lat/lon, and the hole's own yards. */
export const muniPointOnMap = (
  match: MuniCourseMatch,
  holeNumber: number,
  point: MuniCm,
): Readonly<{ latLon: readonly [number, number]; local: CoursePointYds | null }> | null => {
  const registration = match.registration
  const world = muniWorld(point[0], point[1], point[2])
  if (!registration || !world) return null
  const latLon = nativeWorldToLatLon(registration, { x: world.x, z: world.z })
  const frame = registration.holes[String(holeNumber)]
  return { latLon, local: frame ? latLonToHoleLocalYds(frame, latLon[0], latLon[1]) : null }
}

export const _test = { outsideBy }
