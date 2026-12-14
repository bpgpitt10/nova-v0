import { getSupabaseClient } from '../cloud/supabaseClient'
import { courseNameMatchScore } from './courseNameMatch'
import { gsproLinks, setGsproLinks } from '../courseGeometry/gsproLinks'
import { addGsproCourseNames } from '../courseGeometry/gsproCourseNames'
import { readLooperCompanionCourseLibrary } from '../adapters/looperCompanion'
import {
  applyLoadedCourseAreaRows,
  applyLoadedCourseRows,
  type LoadedCourseAreaRow,
  type LoadedCourseRow,
} from '../courseGeometry/runtimeCourses'

export { courseNameMatchScore }

/**
 * One-click course loading (client side): search OpenStreetMap for golf
 * courses, queue a load in Supabase (course_load_requests), start the loader
 * (Supabase function course-load-dispatch), and read progress back.
 */

export type CourseLoadStatus = 'queued' | 'running' | 'publishing' | 'ready' | 'failed'

export type CourseLoadRow = {
  id: string
  created_at: string
  course_name: string
  location: string | null
  slug: string | null
  gspro_course_key: string | null
  osm_id?: number | null
  status: CourseLoadStatus
  stage: string | null
  stage_index: number | null
  stage_count: number | null
  started_at: string | null
  finished_at: string | null
  error: string | null
  /** From the load report: 'area' when it loaded as a map area (OpenStreetMap doesn't number the holes). */
  mode?: string | null
  /** From the load report: why it couldn't load, in a form the site can put in plain words. */
  error_code?: string | null
  /** From the load report: the courses to ask about when it couldn't go ahead (inside the outline, or nearby). */
  course_choices?: readonly CourseChoice[] | null
}

/** A course on OpenStreetMap the player may have meant: loadable as it stands. */
/** `part`: one of two courses drawn inside the same outline ('north', 'south', ...). */
export type CourseChoice = Readonly<{ name: string; osmType: 'way' | 'relation'; osmId: number; lat: number; lon: number; part?: string }>

export type LoadOutcome = Readonly<{
  /** Short chip text. */
  label: string
  tone: 'ok' | 'note' | 'bad' | 'progress'
  /** One or two sentences for the person who asked for it, or null. */
  detail: string | null
  /** The course can still be played with what GSPro knows (no Looper map). */
  basicCaddie: boolean
}>

/** What a load came to, in plain words (24 Nov: Kenai showed the validator's text after 12 minutes). */
const SUPPORT_EMAIL = 'thelooper.golf.admin@gmail.com'
const BASIC_CADDIE = "You can still play it with the basic caddie: GSPro's yardages and club picks, no map."
const OSM = 'OpenStreetMap (the free community map The Looper builds courses from)'

/** Whose problem a failed load was (Brian, 28 Nov: "make it clear when it's not our fault"). */
export type LoadFailureSource = 'osm' | 'lidar' | 'looper'

/**
 * A failed load's error in plain words (Brian, 28 Nov: the sign-in box showed blocks of red worker
 * text: script names, file paths, Python tracebacks, server lists). The worker's raw text never
 * reaches the player; it's matched to one of a few reasons a load fails, and says whose it was:
 * OpenStreetMap's map, the public LiDAR height data, or The Looper itself.
 */
export const explainLoadFailure = (error: string | null | undefined, errorCode?: string | null): Omit<LoadOutcome, 'tone'> & { tone: 'note' | 'bad'; source: LoadFailureSource } => {
  const raw = error ?? ''
  const greens = raw.match(/area has (\d+) greens?/)
  if (errorCode === 'holes_not_mapped' || errorCode === 'greens_not_mapped' || greens || /No greens mapped/.test(raw)) {
    const have = greens ? `${OSM} only has ${greens[1]} of this course's 18 greens` : `${OSM} doesn't have this course's holes and greens yet`
    const plain = errorCode && raw && !/failed:|FAIL|Traceback/.test(raw) ? raw : `${have}, so the map can't be built.`
    return { label: 'Not fully on OpenStreetMap', tone: 'bad', basicCaddie: true, source: 'osm',
      detail: `${plain} Once it's mapped there, it will load. ${BASIC_CADDIE}` }
  }
  if (errorCode === 'multiple_courses') {
    return { label: 'More than one course here', tone: 'note', basicCaddie: false, source: 'osm',
      detail: raw && !/failed:/.test(raw) ? raw : "OpenStreetMap's outline here holds more than one course. Search for the one you play and load that." }
  }
  // Older loads (before the worker's reason codes): the same holes drawn twice on the map.
  if (/mapped twice/.test(raw)) {
    return { label: 'Holes drawn twice on OpenStreetMap', tone: 'bad', basicCaddie: true, source: 'osm',
      detail: `${OSM} has this course's holes drawn twice, so the map can't be built until that's cleaned up there. ${BASIC_CADDIE}` }
  }
  if (/holes missing/.test(raw)) {
    return { label: 'Only part of it is on OpenStreetMap', tone: 'bad', basicCaddie: true, source: 'osm',
      detail: `${OSM} only has some of this course's holes, so the map can't be built yet. Once the rest are mapped there, it will load. ${BASIC_CADDIE}` }
  }
  if (/HRDEM covers only|covers only 0%/.test(raw)) {
    return { label: 'No LiDAR height data here', tone: 'bad', basicCaddie: true, source: 'lidar',
      detail: `The public LiDAR height data The Looper uses for slopes and elevation doesn't cover this area yet, so the course can't be built. ${BASIC_CADDIE}` }
  }
  const busy = /overpass|timed out|time-?out|HTTP Error 5\d\d|Bad Gateway|Gateway|Internal Server Error|temporarily/i.test(raw)
  if (busy && /dem|3DEP|USGS|HRDEM|lidar/i.test(raw)) {
    return { label: 'LiDAR height service busy', tone: 'note', basicCaddie: false, source: 'lidar',
      detail: "The USGS LiDAR height service didn't answer while this loaded. That's on their end; try again in a few minutes." }
  }
  if (busy) {
    return { label: 'OpenStreetMap busy', tone: 'note', basicCaddie: false, source: 'osm',
      detail: "OpenStreetMap's servers were too busy to answer while this loaded. That's on their end; try again in a few minutes." }
  }
  if (/no leisure=golf_course|grew bbox|did not close into a polygon|^find failed/.test(raw)) {
    return { label: 'Not found on OpenStreetMap', tone: 'bad', basicCaddie: false, source: 'osm',
      detail: `${OSM} doesn't have a usable outline for this course. Try searching by the course's name and town.` }
  }
  return { label: "Didn't load", tone: 'bad', basicCaddie: false, source: 'looper',
    detail: `Something went wrong on The Looper's side building this course. Try again, or email ${SUPPORT_EMAIL} if it keeps happening.` }
}

export const loadOutcome = (row: Pick<CourseLoadRow, 'status' | 'error' | 'mode' | 'error_code'>): LoadOutcome => {
  if (row.status === 'queued' || row.status === 'running' || row.status === 'publishing') {
    return { label: 'Loading', tone: 'progress', detail: null, basicCaddie: false }
  }
  if (row.status === 'ready') {
    return row.mode === 'area'
      ? { label: 'Ready to play', tone: 'ok', basicCaddie: false,
        detail: "OpenStreetMap doesn't number this course's holes, so The Looper places GSPro's own holes on the map." }
      : { label: 'Ready to play', tone: 'ok', detail: null, basicCaddie: false }
  }
  return explainLoadFailure(row.error, row.error_code)
}

/**
 * The "can't load" log (Brian, 12 Dec: "keep a log of courses that fail so we don't keep trying.
 * Kenai just won't work for us."). Kenai was tried 3 times by 3 players (24 Nov, 25 Nov, 11 Dec),
 * Mountain Valley 4 times in one evening, all failing the same way, because the page only knew the
 * latest 40 loads. Every past load is the log: a course whose latest load failed for a reason that
 * won't change by trying again (the map data isn't there, or the outline holds several courses)
 * isn't loaded again. Busy servers and failures on Looper's side don't count: those are worth a retry.
 * After CANNOT_LOAD_RECHECK_DAYS one new try is allowed, in case OpenStreetMap has been filled in.
 */
export const CANNOT_LOAD_RECHECK_DAYS = 60

export type CannotLoadEntry = Readonly<{
  courseName: string
  /** Short chip text, e.g. "Not fully on OpenStreetMap". */
  label: string
  /** The plain-words reason, as the failed load gave it. */
  detail: string
  /** The outline holds more than one course: one of them, asked for by name, can still load. */
  severalCourses?: boolean
  /** How many loads of it failed for that reason. */
  tries: number
  lastTriedAt: string
}>

export type CannotLoadLog = ReadonlyMap<string, CannotLoadEntry>

type LogRow = Pick<CourseLoadRow, 'created_at' | 'course_name' | 'slug' | 'osm_id' | 'status' | 'error' | 'error_code'>

/** A failure that trying again won't fix. */
export const isLastingLoadFailure = (row: Pick<CourseLoadRow, 'status' | 'error' | 'error_code'>): boolean => {
  if (row.status !== 'failed') return false
  if (row.error_code === 'multiple_courses') return true
  return explainLoadFailure(row.error, row.error_code).basicCaddie
}

const logKeys = (row: Pick<CourseLoadRow, 'slug' | 'osm_id'>): string[] => [
  ...(row.osm_id ? [`osm:${row.osm_id}`] : []),
  ...(row.slug ? [`slug:${row.slug}`] : []),
]

/** Builds the log from load rows (any order). A later ready or running load clears a course. */
export const buildCannotLoadLog = (rows: readonly LogRow[], nowMs = Date.now()): CannotLoadLog => {
  const byKey = new Map<string, LogRow[]>()
  for (const row of rows) for (const key of logKeys(row)) byKey.set(key, [...(byKey.get(key) ?? []), row])
  const log = new Map<string, CannotLoadEntry>()
  const recheckMs = CANNOT_LOAD_RECHECK_DAYS * 86_400_000
  for (const [key, list] of byKey) {
    const sorted = [...list].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    const latest = sorted[0]
    if (!latest || !isLastingLoadFailure(latest)) continue
    if (nowMs - Date.parse(latest.created_at) > recheckMs) continue
    // Count the run of lasting failures since the last load that wasn't one.
    let tries = 0
    for (const row of sorted) { if (!isLastingLoadFailure(row)) break; tries += 1 }
    const outcome = latest.error_code === 'multiple_courses'
      ? loadOutcome(latest)
      : explainLoadFailure(latest.error, latest.error_code)
    log.set(key, { courseName: latest.course_name, label: outcome.label, detail: outcome.detail ?? '', tries, lastTriedAt: latest.created_at,
      ...(latest.error_code === 'multiple_courses' ? { severalCourses: true } : {}) })
  }
  return log
}

/**
 * Real courses that are gone, so there will never be a map to load (Brian, 14 Dec: SGT's weekly
 * course was Sable Oaks, which closed in 2019 and has been taken off OpenStreetMap; "provide the
 * reason when people try to load it. It won't be available at all."). A load of one fails as
 * "not found", which reads as worth another try; this says why instead, without a load.
 * Keyed by the course's slug (courseSlugFromName).
 */
const GONE_COURSES: Readonly<Record<string, Readonly<{ courseName: string; why: string }>>> = {
  'sable-oaks': { courseName: 'Sable Oaks Golf Club', why: 'The real course in South Portland, Maine closed in 2019' },
}

/** The "can't load" entry for a course that no longer exists, by slug, or null. */
export const goneCourseFor = (slug: string | null | undefined): CannotLoadEntry | null => {
  const gone = slug ? GONE_COURSES[slug] : undefined
  if (!gone) return null
  return {
    courseName: gone.courseName, label: 'Course closed · no map', tries: 0, lastTriedAt: '',
    detail: `${gone.why} and is no longer on ${OSM}, so there is nothing to build its map from and it won't become available. ${BASIC_CADDIE}`,
  }
}

/** The log entry for a course about to be loaded, by its OpenStreetMap id or its slug. */
export const cannotLoadFor = (log: CannotLoadLog, course: Readonly<{ osmId?: number | null; slug?: string | null }>): CannotLoadEntry | null =>
{
  const gone = goneCourseFor(course.slug)
  if (gone) return gone
  const bySlug = course.slug ? log.get(`slug:${course.slug}`) : undefined
  const byOutline = course.osmId ? log.get(`osm:${course.osmId}`) : undefined
  // Two courses in one outline share its OpenStreetMap id (Antelope Hills, 14 Dec): the outline's
  // "more than one course here" doesn't stop a load that names one of them ("... (North)").
  const namesOne = /-(north|south|east|west)$/.test(course.slug ?? '')
  return (byOutline?.severalCourses && namesOne ? undefined : byOutline) ?? bySlug ?? null
}

/**
 * What the player reads when they try to load a course in the log: a plain state and the reason
 * (Brian, 12 Dec: no count of tries, no dates; "this is not able to be loaded").
 */
export const cannotLoadMessage = (entry: CannotLoadEntry): string =>
  `${entry.courseName} can't be loaded. ${entry.detail}`.trim()

/** Every load's outcome, for the log. The table is small; the newest 1,000 are plenty. */
export const listCannotLoadLog = async (nowMs = Date.now()): Promise<CannotLoadLog> => {
  const client = await getSupabaseClient()
  const { data, error } = await client
    .from<LogRow[]>('course_load_requests')
    .select('created_at, course_name, slug, osm_id, status, error, error_code:report->>errorCode')
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) throw new Error(error.message)
  return buildCannotLoadLog(data ?? [], nowMs)
}

export type GolfCourseSearchResult = Readonly<{
  name: string
  location: string
  lat: number
  lon: number
  osmType: 'way' | 'relation'
  osmId: number
}>

const STOP_WORDS = new Set(['the', 'golf', 'club', 'course', 'country', 'links', 'resort', 'at', 'of', 'and', 'gc', 'cc'])

/** URL-safe course slug from its name: "Valhalla Golf Club" -> "valhalla". */
export const courseSlugFromName = (name: string) => {
  const words = name.normalize('NFKD').replace(/[^\w\s-]/g, '').toLowerCase().split(/[\s_-]+/).filter(Boolean)
  const kept = words.filter((w) => !STOP_WORDS.has(w))
  return (kept.length ? kept : words).join('-').slice(0, 60) || 'course'
}

// Measured on GitHub Actions (Valhalla, Royal New Kent, Muirfield Village):
// typical seconds per stage. The LiDAR download varies most (40 s - 4.6 min).
const TYPICAL_STAGE_SECONDS: Record<string, number> = {
  setup: 60, find: 90, config: 0, import: 60, osm: 35, dem: 11, lidar: 120, trees: 20, enrich: 30, publish: 180,
}
const STAGE_ORDER = ['setup', 'find', 'config', 'import', 'osm', 'dem', 'lidar', 'trees', 'enrich', 'publish']

export const typicalLoadMinutes = () =>
  Math.round(Object.values(TYPICAL_STAGE_SECONDS).reduce((a, b) => a + b, 0) / 60)

/** Rough minutes left for a load in progress. */
export const minutesLeft = (row: CourseLoadRow): number | null => {
  if (row.status === 'ready' || row.status === 'failed') return null
  const current = row.status === 'queued' ? 'setup' : row.status === 'publishing' ? 'publish' : row.stage ?? 'find'
  const index = Math.max(0, STAGE_ORDER.indexOf(current))
  const seconds = STAGE_ORDER.slice(index).reduce((sum, stage) => sum + (TYPICAL_STAGE_SECONDS[stage] ?? 0), 0)
  return Math.max(1, Math.round(seconds / 60))
}

export const STAGE_LABELS: Record<string, string> = {
  find: 'Finding the course on the map',
  config: 'Preparing',
  import: 'Building holes, tees and greens',
  osm: 'Adding paths, roads and hazards',
  dem: 'Downloading elevation',
  lidar: 'Reading LiDAR (trees and terrain)',
  trees: 'Finding trees',
  enrich: 'Assembling the course',
  publish: 'Publishing to thelooper.golf',
}

export const listCourseLoads = async (): Promise<CourseLoadRow[]> => {
  const client = await getSupabaseClient()
  const { data, error } = await client
    .from<CourseLoadRow[]>('course_load_requests')
    .select('id, created_at, course_name, location, slug, gspro_course_key, osm_id, status, stage, stage_index, stage_count, started_at, finished_at, error, mode:report->>mode, error_code:report->>errorCode, course_choices:report->courseChoices')
    .order('created_at', { ascending: false })
    .limit(40)
  if (error) throw new Error(error.message)
  return data ?? []
}

export const requestCourseLoad = async (course: Readonly<{
  name: string
  location: string
  lat: number
  lon: number
  osmType?: 'way' | 'relation' | null
  osmId?: number | null
  gsproCourseKey?: string | null
}>): Promise<{ dispatched: boolean }> => {
  const client = await getSupabaseClient()
  const { error } = await client.from('course_load_requests').insert({
    course_name: course.name.slice(0, 120),
    location: course.location.slice(0, 120) || null,
    lat: course.lat,
    lon: course.lon,
    osm_type: course.osmType ?? null,
    osm_id: course.osmId ?? null,
    gspro_course_key: course.gsproCourseKey ?? null,
    slug: courseSlugFromName(course.name),
  })
  if (error) {
    throw new Error(/duplicate key|one_active_per_slug/i.test(error.message)
      ? 'This course is already loading.'
      : error.message)
  }
  // Start the loader now; if the function is not configured, the 6-hourly
  // backstop still picks the request up.
  const { data } = await client.functions.invoke<{ dispatched?: boolean }>('course-load-dispatch', { body: {} })
    .catch(() => ({ data: null }))
  return { dispatched: Boolean(data?.dispatched) }
}

type NominatimPlace = {
  name?: string
  display_name?: string
  lat?: string
  lon?: string
  osm_type?: string
  osm_id?: number
  category?: string
  type?: string
  address?: Record<string, string>
}

const placeLocation = (address: Record<string, string> | undefined) => {
  if (!address) return ''
  const town = address.city ?? address.town ?? address.village ?? address.hamlet ?? address.county ?? ''
  const region = address.state ?? address.region ?? address.country ?? ''
  return [town, region].filter(Boolean).join(', ')
}

/** Golf courses by name from OpenStreetMap (Nominatim). */
/** OpenStreetMap's search refused us (too many searches); not "no match". */
export class CourseSearchBusyError extends Error {}

// Nominatim allows about one request per second per site. Every search on this
// page goes through one queue, spaced, and identical searches are remembered:
// loading several courses in a row used to trip the limit, every search came
// back empty, and real courses (Bethpage Black, Mammoth Dunes) "didn't match".
let searchChain: Promise<unknown> = Promise.resolve()
let lastSearchAt = 0
const searchCache = new Map<string, NominatimPlace[]>()

const nominatimSearch = (q: string, extra: Record<string, string> = {}): Promise<NominatimPlace[]> => {
  const cacheKey = `${q}|${JSON.stringify(extra)}`
  const cached = searchCache.get(cacheKey)
  if (cached) return Promise.resolve(cached)
  const run = async () => {
    const again = searchCache.get(cacheKey)
    if (again) return again
    const wait = lastSearchAt + NOMINATIM_SPACING_MS - Date.now()
    if (wait > 0) await pause(wait)
    lastSearchAt = Date.now()
    const params = new URLSearchParams({ format: 'jsonv2', q, limit: '15', addressdetails: '1', ...extra })
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { headers: { Accept: 'application/json' } })
      .catch(() => { throw new CourseSearchBusyError('OpenStreetMap search did not answer.') })
    if (response.status === 429 || response.status === 403 || response.status === 503) {
      lastSearchAt = Date.now() + 5000
      throw new CourseSearchBusyError(`OpenStreetMap search is busy (${response.status}).`)
    }
    if (!response.ok) throw new Error(`Course search failed (${response.status}).`)
    const places = (await response.json()) as NominatimPlace[]
    searchCache.set(cacheKey, places)
    return places
  }
  const next = searchChain.then(run, run)
  searchChain = next.catch(() => undefined)
  return next
}

const golfCoursesIn = (places: readonly NominatimPlace[]): GolfCourseSearchResult[] => {
  const seen = new Set<string>()
  const out: GolfCourseSearchResult[] = []
  for (const place of places) {
    if (place.category !== 'leisure' || place.type !== 'golf_course') continue
    if (place.osm_type !== 'way' && place.osm_type !== 'relation') continue
    const lat = Number(place.lat), lon = Number(place.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !place.osm_id) continue
    const key = `${place.osm_type}/${place.osm_id}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      name: place.name || (place.display_name ?? '').split(',')[0],
      location: placeLocation(place.address),
      lat, lon, osmType: place.osm_type, osmId: place.osm_id,
    })
  }
  return out
}

// About 6 km around a place: a resort's courses (Sand Valley: Mammoth Dunes).
const NEARBY_DEG = 0.06
const GOLF_WORDS = /\b(golf|country club|links|cc|gc)\b/i
const STRONG_NAME_MATCH = 0.75

const PHOTON_URL = 'https://photon.komoot.io/api/'
const photonCache = new Map<string, GolfCourseSearchResult[]>()

type PhotonFeature = {
  properties?: { osm_type?: string; osm_id?: number; name?: string; city?: string; county?: string; state?: string; country?: string }
  geometry?: { coordinates?: [number, number] }
}

/**
 * Golf courses by name from Photon (komoot's OpenStreetMap search). It
 * filters to leisure=golf_course itself and tolerates partial names and
 * spelling ("sand valley", "paynes valley"), where Nominatim's free text
 * often answers with streets or towns (11/4: "bellerive" -> Rue du Golf;
 * "sand valley" -> nothing on the sim PC). Null when Photon can't be reached.
 */
const photonGolfCourses = async (q: string): Promise<GolfCourseSearchResult[] | null> => {
  const cached = photonCache.get(q)
  if (cached) return cached
  const params = new URLSearchParams({ q, limit: '15', osm_tag: 'leisure:golf_course' })
  const response = await fetch(`${PHOTON_URL}?${params}`, { headers: { Accept: 'application/json' } }).catch(() => null)
  if (!response?.ok) return null
  const body = (await response.json().catch(() => null)) as { features?: PhotonFeature[] } | null
  if (!body || !Array.isArray(body.features)) return null
  const out: GolfCourseSearchResult[] = []
  const seen = new Set<string>()
  for (const feature of body.features) {
    const props = feature.properties ?? {}
    const osmType = props.osm_type === 'W' ? 'way' : props.osm_type === 'R' ? 'relation' : null
    const [lon, lat] = feature.geometry?.coordinates ?? []
    // Courses mapped only as a point can't be loaded (no outline).
    if (!osmType || !props.osm_id || !props.name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue
    const key = `${osmType}/${props.osm_id}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      name: props.name,
      location: [props.city ?? props.county, props.state ?? props.country].filter(Boolean).join(', '),
      lat: lat as number, lon: lon as number, osmType, osmId: props.osm_id,
    })
  }
  photonCache.set(q, out)
  return out
}

const byNameMatch = (results: readonly GolfCourseSearchResult[], q: string) => results
  .map((result) => ({ result, score: courseNameMatchScore(result.name, q) }))
  .sort((a, b) => b.score - a.score)
  .map(({ result }) => result)

export const searchGolfCourses = async (
  query: string,
  { nearby = true }: Readonly<{ nearby?: boolean }> = {},
): Promise<GolfCourseSearchResult[]> => {
  const q = query.trim()
  if (q.length < 3) return []
  // The search box (nearby = true) asks Photon first; the installed-course
  // matcher stays on Nominatim's stricter name matching, so a fuzzy hit never
  // stands in for a course.
  if (nearby) {
    const photon = await photonGolfCourses(q)
    if (photon?.length) return byNameMatch(photon, q)
  }
  // "bellerive golf" finds streets called Rue du Golf, not Bellerive Country
  // Club (11/4): search a few forms of the name and keep the golf courses,
  // closest name first. Stop as soon as one clearly matches.
  const variants = GOLF_WORDS.test(q) ? [q] : [`${q} golf`, q, `${q} country club`, `${q} golf club`]
  const found = new Map<string, GolfCourseSearchResult>()
  for (const variant of variants) {
    for (const result of golfCoursesIn(await nominatimSearch(variant))) {
      found.set(`${result.osmType}/${result.osmId}`, result)
    }
    if ([...found.values()].some((result) => courseNameMatchScore(result.name, q) >= STRONG_NAME_MATCH)) break
  }
  const direct = byNameMatch([...found.values()], q)
  if (direct.length || !nearby) return direct
  // Nothing tagged as a golf course by that name. OpenStreetMap often files a
  // resort course under the resort, or under a slightly different name: find
  // the place by name (any kind), then list the golf courses around it, best
  // name match first.
  const anyPlace = (await nominatimSearch(q.replace(/\bgolf\b/gi, ' ').replace(/\s+/g, ' ').trim() || q))
    .find((p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon)))
  if (!anyPlace) return []
  const lat = Number(anyPlace.lat), lon = Number(anyPlace.lon)
  const around = golfCoursesIn(await nominatimSearch('golf course', {
    viewbox: `${lon - NEARBY_DEG},${lat + NEARBY_DEG},${lon + NEARBY_DEG},${lat - NEARBY_DEG}`,
    bounded: '1',
  }))
  return around
    .map((result) => ({ result, score: courseNameMatchScore(result.name, q) }))
    .sort((a, b) => b.score - a.score)
    .map(({ result }) => result)
}

/** "Paynes Valley" -> also try "Payne's Valley", the way OpenStreetMap often spells it. */
const nameVariants = (name: string) => {
  const plain = name.replace(/[^\p{L}\p{N}'\s-]/gu, ' ').replace(/\s+/g, ' ').trim()
  const possessive = plain.replace(/\b([A-Za-z]{3,})s\b/g, "$1's")
  // GSPro designers often prefix their tag ("DPC Pebble"); also try without it.
  const untagged = plain.replace(/^[A-Z]{2,4}\s+(?=\S)/, '')
  return [...new Set([name.trim(), plain, possessive, untagged].filter((v) => v.length >= 3))]
}

const NOMINATIM_SPACING_MS = 1100 // Nominatim usage policy: at most one request per second.
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Best OpenStreetMap match for an installed GSPro course ("Name", "Town, ST").
 * Tries the name with and without the location, a possessive spelling, then
 * golf courses near the location, and keeps the closest name. A location-only
 * result is accepted only when its name clearly matches.
 */
export const findGolfCourseFor = async (
  name: string,
  location: string,
) => {
  const queries: Array<{ query: string; byName: boolean }> = []
  for (const variant of nameVariants(name)) {
    if (location) queries.push({ query: `${variant} ${location}`, byName: true })
    queries.push({ query: variant, byName: true })
  }
  if (location) queries.push({ query: `golf course ${location}`, byName: false })

  let best: { result: GolfCourseSearchResult; score: number } | null = null
  let fallback: GolfCourseSearchResult | null = null
  for (const { query, byName } of queries) {
    // A busy search is not "no match": let the page say so.
    // Name searches only: a nearby course must never stand in for this one.
    const results = await searchGolfCourses(query, { nearby: false }).catch((error: unknown) => {
      if (error instanceof CourseSearchBusyError) throw error
      return []
    })
    for (const result of results) {
      const score = courseNameMatchScore(result.name, name)
      if (!best || score > best.score) best = { result, score }
    }
    if (byName && !fallback && results.length) fallback = results[0]
    if (best && best.score >= 1) break
  }
  if (best && best.score >= 0.5) return best.result
  return fallback
}

/** Courses published by the one-click loader (no site redeploy): add them to the catalog. */
export const refreshLoadedCourses = async (): Promise<number> => {
  const client = await getSupabaseClient()
  const { data, error } = await client
    .from<LoadedCourseRow[]>('loaded_courses')
    .select('slug, course_id, name, location, gspro_aliases, package_url, lidar, hole_headings')
    .limit(2000)
  if (error) throw new Error(error.message)
  const added = applyLoadedCourseRows(data ?? [])
  // Courses loaded as a whole map area (holes from GSPro's course file on the PC).
  const areas = await client
    .from<LoadedCourseAreaRow[]>('loaded_course_areas')
    .select('slug, course_id, name, location, gspro_aliases, package_url, lidar')
    .limit(2000)
  return added + (areas.error ? 0 : applyLoadedCourseAreaRows(areas.data ?? []))
}

export type SavedGsproCourse = Readonly<{
  courseKey: string
  courseName: string
  location: string
  designer: string
  holes: number
}>

type GsproLibraryRow = { course_key: string; course_name: string; location: string; designer: string; holes: number; seen_at: string }

/**
 * Save the player's installed GSPro courses (read from the companion on the
 * sim PC) to their account, so the Load page can list them on any device.
 * Names, locations and keys only.
 */
export const saveGsproLibrary = async (courses: readonly SavedGsproCourse[]) => {
  if (!courses.length) return
  const client = await getSupabaseClient()
  const seenAt = new Date().toISOString()
  const rows = courses.slice(0, 2000).map((course) => ({
    course_key: course.courseKey.slice(0, 160),
    course_name: (course.courseName ?? '').slice(0, 160),
    location: (course.location ?? '').slice(0, 160),
    designer: (course.designer ?? '').slice(0, 160),
    holes: Math.max(1, Math.min(36, Math.round(course.holes || 18))),
    seen_at: seenAt,
  }))
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await client.from('gspro_library').upsert(rows.slice(i, i + 500), { onConflict: 'user_id,course_key' })
    if (error) throw new Error(error.message)
  }
}

/** The installed GSPro courses saved from the sim PC, newest sighting first. */
export const loadSavedGsproLibrary = async (): Promise<{ courses: SavedGsproCourse[]; seenAt: string | null }> => {
  const client = await getSupabaseClient()
  const { data, error } = await client
    .from<GsproLibraryRow[]>('gspro_library')
    .select('course_key, course_name, location, designer, holes, seen_at')
    .order('seen_at', { ascending: false })
    .limit(2000)
  if (error) throw new Error(error.message)
  const rows = data ?? []
  // Only the latest sighting: courses uninstalled since then drop out.
  const latest = rows[0]?.seen_at ?? null
  const latestMs = latest ? Date.parse(latest) : 0
  return {
    seenAt: latest,
    courses: rows
      .filter((row) => !latest || Math.abs(Date.parse(row.seen_at) - latestMs) < 60_000)
      .map((row) => ({ courseKey: row.course_key, courseName: row.course_name, location: row.location, designer: row.designer, holes: row.holes }))
      .sort((a, b) => (a.courseName || a.courseKey).localeCompare(b.courseName || b.courseKey)),
  }
}

const LIBRARY_SAVED_KEY = 'looper.gspro-library-saved-day.v1'

/**
 * GSPro's own course names for the course lookup (gsproCourseNames.ts): the list saved to the
 * account, then this PC's companion list on top (the sim PC's is the freshest). Best effort:
 * no account, or no companion on this device, just leaves the other source.
 */
export const refreshGsproCourseNames = async (): Promise<void> => {
  const saved = await loadSavedGsproLibrary().catch(() => null)
  if (saved?.courses.length) addGsproCourseNames(saved.courses)
  const onThisPc = await readLooperCompanionCourseLibrary(8000).catch(() => null)
  if (!onThisPc?.courses.length) return
  addGsproCourseNames(onThisPc.courses)
  // Saved to the account once a day too (until now only the Load page saved it), so the course
  // loader can name the player's GSPro course when they load a map (course_load_worker.py).
  const today = new Date().toISOString().slice(0, 10)
  try {
    if (window.localStorage.getItem(LIBRARY_SAVED_KEY) === today) return
  } catch {
    // no storage: save anyway
  }
  await saveGsproLibrary(onThisPc.courses)
  try {
    window.localStorage.setItem(LIBRARY_SAVED_KEY, today)
  } catch {
    // saved; just not remembered
  }
}

type GsproLinkRow = { gspro_course_key: string; gspro_course_name: string | null; course_slug: string }

/** Load everyone's GSPro → Looper course links (Load page "Link"). */
export const refreshGsproLinks = async (): Promise<void> => {
  const client = await getSupabaseClient()
  const { data, error } = await client
    .from<GsproLinkRow[]>('course_gspro_links')
    .select('gspro_course_key, gspro_course_name, course_slug')
    .limit(1000)
  if (error) throw new Error(error.message)
  setGsproLinks((data ?? []).map((row) => ({
    gsproCourseKey: row.gspro_course_key, gsproCourseName: row.gspro_course_name, courseSlug: row.course_slug,
  })))
}

/** "DPC Pebble is Pebble Beach": link a GSPro course to a loaded course, for everyone. */
export const linkGsproCourse = async (link: Readonly<{ gsproCourseKey: string; gsproCourseName: string; courseSlug: string }>) => {
  const client = await getSupabaseClient()
  const { error } = await client.from('course_gspro_links').upsert({
    gspro_course_key: link.gsproCourseKey.slice(0, 120),
    gspro_course_name: link.gsproCourseName.slice(0, 120) || null,
    course_slug: link.courseSlug,
    linked_at: new Date().toISOString(),
  }, { onConflict: 'gspro_course_key' })
  if (error) throw new Error(error.message)
  setGsproLinks([
    ...gsproLinks().filter((l) => l.gsproCourseKey !== link.gsproCourseKey),
    { gsproCourseKey: link.gsproCourseKey, gsproCourseName: link.gsproCourseName, courseSlug: link.courseSlug },
  ])
}

export const unlinkGsproCourse = async (gsproCourseKey: string) => {
  const client = await getSupabaseClient()
  const { error } = await client.from('course_gspro_links').delete().eq('gspro_course_key', gsproCourseKey)
  if (error) throw new Error(error.message)
  setGsproLinks(gsproLinks().filter((l) => l.gsproCourseKey !== gsproCourseKey))
}

/** Lat/lon of a place name ("Hollister, MO") via the same spaced Nominatim queue, or null. */
export const geocodePlace = async (text: string): Promise<readonly [number, number] | null> => {
  const q = text.trim()
  if (q.length < 3) return null
  const places = await nominatimSearch(q)
  const hit = places.find((p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon)))
  return hit ? [Number(hit.lat), Number(hit.lon)] : null
}

// ---------------------------------------------------------------- "Your courses" at sign-in

export type MyCourseLoad = CourseLoadRow & Readonly<{ acknowledged_at: string | null; olderIds?: readonly string[] }>

/** Loads older than this never come back at sign-in. */
export const MY_LOADS_WINDOW_DAYS = 30

/**
 * The signed-in player's own load requests from the last 30 days that they haven't seen the end of:
 * finished and not acknowledged, or still running. Bulk loads have no requester, so they never show.
 */
export const listMyUnseenCourseLoads = async (userId: string, nowMs = Date.now()): Promise<MyCourseLoad[]> => {
  const client = await getSupabaseClient()
  const since = new Date(nowMs - MY_LOADS_WINDOW_DAYS * 86_400_000).toISOString()
  const { data, error } = await client
    .from<MyCourseLoad[]>('course_load_requests')
    .select('id, created_at, course_name, location, slug, gspro_course_key, osm_id, status, stage, stage_index, stage_count, started_at, finished_at, error, acknowledged_at, mode:report->>mode, error_code:report->>errorCode, course_choices:report->courseChoices')
    .eq('requested_by', userId)
    .gt('created_at', since)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) throw new Error(error.message)
  return unseenCourseLoads(data ?? [])
}

/**
 * The loads to tell the player about: unseen finished ones and running ones, newest first, one per
 * course (Brian, 28 Nov: four old Payne's Valley failures under a later try). Older unseen tries of
 * the same course ride along in `olderIds`, so "Got it" clears them too.
 */
export const unseenCourseLoads = (rows: readonly MyCourseLoad[]): MyCourseLoad[] => {
  const unseen = rows.filter((row) => (row.finished_at != null && row.acknowledged_at == null)
    || row.status === 'queued' || row.status === 'running' || row.status === 'publishing')
  const newest = [...unseen].sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
  const byCourse = new Map<string, MyCourseLoad & { olderIds: string[] }>() // olderIds filled below
  for (const row of newest) {
    const key = (row.slug || row.course_name || row.id).toLowerCase()
    const kept = byCourse.get(key)
    if (kept) { if (row.finished_at != null) kept.olderIds.push(row.id) } else byCourse.set(key, { ...row, olderIds: [] })
  }
  const keptIds = new Set([...byCourse.values()].map((row) => row.id))
  // Shown in the order they came in.
  return unseen.filter((row) => keptIds.has(row.id)).map((row) => [...byCourse.values()].find((kept) => kept.id === row.id)!)
}

/** "Got it": these finished loads won't show again. Only the player's own rows change (database function). */
export const acknowledgeCourseLoads = async (ids: readonly string[]): Promise<void> => {
  if (!ids.length) return
  const client = await getSupabaseClient()
  const { error } = await client.rpc<number>('acknowledge_course_loads', { request_ids: [...ids] })
  if (error) throw new Error(error.message)
}

/**
 * The question to ask when a load couldn't go ahead (Brian, 25 Nov: "this didn't load: was it this course,
 * this course or something else?"). The courses inside a multi-course outline, or nearby ones when the
 * outline couldn't be built. Null when there's nothing to ask.
 */
export const loadQuestion = (row: Pick<MyCourseLoad, 'status' | 'error_code' | 'course_choices'>) => {
  const choices = (row.course_choices ?? []).filter((c) => c?.name && c.osmId && Number.isFinite(c.lat) && Number.isFinite(c.lon))
  if (row.status !== 'failed' || !choices.length) return null
  return {
    prompt: row.error_code === 'multiple_courses' ? 'Which course do you play?' : 'Did you mean one of these?',
    choices,
  }
}

/** One line per load for the sign-in summary. */
export const myLoadLine = (row: MyCourseLoad): Readonly<{ icon: string; text: string; tone: LoadOutcome['tone'] }> => {
  const outcome = loadOutcome(row)
  const name = row.course_name
  if (outcome.tone === 'progress') {
    const step = row.stage_index && row.stage_count ? `, step ${row.stage_index} of ${row.stage_count}` : ''
    return { icon: '⏳', tone: 'progress', text: `${name} is loading${step}.` }
  }
  if (row.status === 'ready') {
    return { icon: '✅', tone: 'ok', text: `${name} is ready. Start a round in GSPro and the caddie picks it up.` }
  }
  // One short sentence per course: the reason and whose it was, never the worker's own text.
  if (outcome.label === 'More than one course here') {
    return { icon: '⚠️', tone: 'note', text: loadQuestion(row) ? `${name} has more than one course on OpenStreetMap.` : `${name}: ${outcome.detail}` }
  }
  const why: Record<string, string> = {
    'Not fully on OpenStreetMap': "can't load yet: OpenStreetMap doesn't have all its holes and greens.",
    'Only part of it is on OpenStreetMap': "can't load yet: OpenStreetMap only has some of its holes.",
    'Holes drawn twice on OpenStreetMap': "can't load yet: its holes are drawn twice on OpenStreetMap.",
    'No LiDAR height data here': "can't load yet: there's no public LiDAR height data for that area.",
  }
  if (outcome.basicCaddie) return { icon: '❌', tone: 'bad', text: `${name} ${why[outcome.label] ?? "can't load yet."} You can still play it with the basic caddie.` }
  if (outcome.label === 'OpenStreetMap busy') return { icon: '⏸️', tone: 'note', text: `${name} didn't finish: OpenStreetMap's servers were busy. Try again on the Load page.` }
  if (outcome.label === 'LiDAR height service busy') return { icon: '⏸️', tone: 'note', text: `${name} didn't finish: the USGS LiDAR height service was busy. Try again on the Load page.` }
  if (outcome.label === 'Not found on OpenStreetMap') return { icon: '❌', tone: 'bad', text: `${name} has no usable outline on OpenStreetMap yet. Try searching by its name and town.` }
  return { icon: '❌', tone: 'bad', text: `${name} didn't load because of a problem on The Looper's side. Try again on the Load page.` }
}
