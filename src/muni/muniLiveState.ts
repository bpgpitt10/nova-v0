/**
 * EXPERIMENTAL (29 Nov 2026): Live Caddie beside Muni Golf.
 *
 * The companion hands over Muni's round in progress (hole, the ball and every pin, the lie the last
 * shot ended in, Muni's settings). This finds Looper's map of the same OpenStreetMap course among
 * the courses the player has loaded (never loads one itself), places Muni's world on it from the
 * round's pins (muniCourseMatch), and publishes the same snapshot Live Caddie gets from GSPro's
 * files, with the ball and pin exact. Nothing here writes to Muni or to the player's rounds.
 */
import { muniLieLabel } from './muniConditions'
import { readLooperCompanionMuniLive } from '../adapters/looperCompanion'
import type { BrowserGsproCourseSnapshot } from '../adapters/browserGsproCourseState'
import type { BrowserGsproCourseStatus } from '../adapters/browserGsproCourseStateCore'
import { getSupabaseClient, isSupabaseConfigured } from '../cloud/supabaseClient'
import { courseRegistry, resolveCourseIdFromGsproName, type CourseId } from '../courseGeometry/courseCatalog'
import { refreshLoadedCourses } from '../courseLoading/courseLoads'
import { clearMuniWantedCourse, loadMuniWantedCourse, muniRoundAgainstPick } from './muniWantedCourse'
import { fitMuniCourse, muniPointOnMap, type MuniCm, type MuniCourseMatch } from './muniCourseMatch'
import { MUNI_COURSE_KEY_PREFIX, muniRoundNumber, muniSurfaceCode } from './muniRounds'

const POLL_MS = 1500
const YD_PER_CM = 1.0936132983377078 / 100

export type MuniLivePayload = {
  status: 'live' | 'idle' | 'absent' | 'busy' | 'error' | string
  muniRunning?: boolean
  sessionId?: string
  updatedAt?: string
  /** Muni hasn't written this round since it started: the last round, left unfinished (13 Dec). */
  leftOver?: boolean
  courseId?: string | null
  courseName?: string | null
  roundId?: string | null
  playerCount?: number
  teeId?: string | null
  holeNumber?: number | null
  shotNumber?: number | null
  holed?: boolean
  ball?: MuniCm | null
  aim?: MuniCm | null
  pins?: Record<string, MuniCm>
  settings?: Record<string, unknown>
  lastShot?: { id?: string; hole_number?: number; shot_number?: number; end_surface?: string | null } | null
  /** The round's own numbers (companion from 30 Nov): rounds columns, and each lie's speed and spin kept. */
  conditions?: { round?: Record<string, unknown>; surfaces?: Record<string, Record<string, unknown>> } | null
  groundPoints?: MuniCm[]
  course?: { name?: string | null; osm?: { type: string; id: string } | null } | null
}

/** What the header shows about the Muni course: matched, or why not. */
export type MuniCourseState = Readonly<{
  status: 'no-round' | 'not-loaded' | 'area-only' | 'matched' | 'poor'
  muniCourseName: string | null
  looperCourseId: CourseId | null
  detail: string
  match: MuniCourseMatch | null
  /** Muni's last unfinished round is waiting (not written since Muni started): offer it, for a resume. */
  leftOverSessionId?: string | null
  leftOverHole?: number | null
}>

// The left-over round the player asked to see (they are resuming it). One at a time.
let shownLeftOver: string | null = null
/** "Resuming your last round? Show it": follow that round even though Muni hasn't written it this run. */
export const showLeftOverMuniRound = (sessionId: string) => { shownLeftOver = sessionId; clearMuniWantedCourse() }

const SURFACE_LABEL: Readonly<Record<number, string>> = { 18: 'tee', 2: 'fairway', 12: 'fairway', 1: 'rough', 3: 'deep-rough', 11: 'sand', 5: 'green' }

// Where the ball sat on shot 1 of each hole, so a ball put back there (out of bounds, a mulligan) is
// a tee shot again. 12 Dec, Williamsport 1: hitting 3 from the tee was read as the rough the first
// drive ended in, and the pick was 3H, not Driver.
const teeBallSeen = new Map<string, MuniCm>()
const BACK_ON_TEE_CM = 300

/** True when the ball is back where this hole's tee shot was hit from. */
export const muniBackOnTee = (payload: MuniLivePayload): boolean => {
  if (!payload.ball || !payload.holeNumber) return false
  const key = `${payload.roundId ?? ''}|${payload.holeNumber}`
  if ((payload.shotNumber ?? 1) <= 1) {
    teeBallSeen.set(key, payload.ball)
    return true
  }
  const tee = teeBallSeen.get(key)
  return tee != null && Math.hypot(tee[0] - payload.ball[0], tee[1] - payload.ball[1]) <= BACK_ON_TEE_CM
}

/** The lie for the next shot: the tee on shot 1 or when the ball is back on it, else where the last shot of this hole ended. */
export const muniLieForNextShot = (payload: MuniLivePayload): string | null => {
  if (muniBackOnTee(payload) || (payload.shotNumber ?? 1) <= 1) return 'tee'
  const raw = muniRawLieForNextShot(payload)
  if (!raw) return null
  // Muni's own name first (semi-rough is its own lie), then the surface code.
  const code = muniSurfaceCode(raw)
  return muniLieLabel(raw) ?? (code == null ? null : SURFACE_LABEL[code] ?? null)
}

/** Muni's own name for the lie the next shot is hit from ("semi_rough"); null on the tee or unknown. */
export const muniRawLieForNextShot = (payload: MuniLivePayload): string | null => {
  if (muniBackOnTee(payload) || (payload.shotNumber ?? 1) <= 1) return null
  const last = payload.lastShot
  if (!last || last.hole_number !== payload.holeNumber) return null
  return last.end_surface ?? null
}

const osmCourseCache = new Map<string, CourseId | null>()
// "Not loaded" is only believed for a little while (14 Dec: a course that finished loading a minute
// before the page opened stayed "Not loaded" until a second refresh, because the first look ran
// before the list of loaded courses had arrived and its answer was kept for the whole visit).
const NOT_LOADED_RECHECK_MS = 20_000
const notLoadedAt = new Map<string, number>()
const osmSiblings = new Map<string, readonly CourseId[]>()
// Muni courses this player's rounds have lined up with a Looper course that Muni's own name and
// outline didn't lead to. Kept in the browser.
const LEARNED_KEY = 'looper.muni-course-links'
const readLearned = (): Record<string, string> => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LEARNED_KEY) ?? '{}') as unknown
    return parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {}
  } catch {
    return {}
  }
}
const learnedMuniCourse = (key: string): string | null => readLearned()[key] ?? null
const learnMuniCourse = (key: string, courseId: string) => {
  try {
    window.localStorage.setItem(LEARNED_KEY, JSON.stringify({ ...readLearned(), [key]: courseId }))
  } catch {
    // no storage: the pick is needed again next time
  }
}
const muniCourseKey = (payload: MuniLivePayload) =>
  `${payload.course?.osm?.type ?? ''}:${payload.course?.osm?.id ?? ''}:${payload.course?.name ?? payload.courseName ?? ''}`

/** Every loaded course built from the outline Muni is playing (more than one: a club's two 18s). */
export const looperCoursesSharingMuniOutline = (payload: MuniLivePayload): readonly CourseId[] =>
  osmSiblings.get(muniCourseKey(payload)) ?? []

/** The better of two fits: more pins on greens, then pins nearer the green centres. */
export const betterMuniFit = (a: MuniCourseMatch | null, b: MuniCourseMatch | null): MuniCourseMatch | null => {
  if (!a || !b) return a ?? b
  if (Boolean(a.registration) !== Boolean(b.registration)) return a.registration ? a : b
  if (a.pinsOnGreen !== b.pinsOnGreen) return a.pinsOnGreen > b.pinsOnGreen ? a : b
  return (a.greenRmsM ?? Infinity) <= (b.greenRmsM ?? Infinity) ? a : b
}

/**
 * Courses built into the site, by the OpenStreetMap element they were built from (their
 * config/course-geometry/*-v1.json; tools/test-muni-built-in-osm.mjs keeps this in step).
 * Loaded courses are found in loaded_courses instead.
 */
export const BUILT_IN_OSM: Readonly<Record<string, string>> = {
  'way:293247442': 'arcadia-bluffs',
  'way:676091202': 'cabot-cliffs',
  'way:1054726077': 'farmlinks',
  'way:51854019': 'jefferson-district',
  'relation:17647608': 'kiawah-island-ocean',
  'relation:337418': 'muirfield-village',
  'way:891038975': 'paynes-valley',
  'relation:3741806': 'pebble-beach',
  'relation:6209148': 'royal-new-kent',
  'way:43150786': 'triggs-memorial',
  'way:245580388': 'trosper',
  'way:59737644': 'valhalla',
  'way:27910587': 'wynn',
}

/** Looper's load of the OpenStreetMap course Muni is playing, if the player has one. Never loads. */
// Words that say nothing about which course it is.
const GENERIC_COURSE_WORDS = new Set(['golf', 'club', 'course', 'country', 'the', 'at', 'of', 'and', 'resort', 'gc', 'cc', 'links', 'municipal', 'public'])
const courseWords = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((word) => word && !GENERIC_COURSE_WORDS.has(word))

/**
 * A mapped course whose name says the same thing once "Golf Club" and the like are dropped: Muni's
 * "Farmlinks Golf Club" is Looper's "FarmLinks at Pursell Farms" (alias "FarmLinks"). Only when
 * exactly one course fits; the pins-on-greens fit afterwards refuses a wrong one.
 */
export const looperCourseByLooseName = (name: string): CourseId | null => {
  const wanted = courseWords(name)
  if (wanted.length === 0) return null
  const fits = courseRegistry.filter((course) => {
    if (course.source === 'gspro-only') return false
    const names = [course.name, ...((course as { gsproAliases?: readonly string[] }).gsproAliases ?? [])]
    return names.some((candidate) => {
      const words = courseWords(candidate)
      return words.length > 0 && words.length === wanted.length && words.every((word) => wanted.includes(word))
    })
  })
  return fits.length === 1 ? fits[0].id as CourseId : null
}

export const looperCourseForMuni = async (payload: MuniLivePayload): Promise<CourseId | null> => {
  const osm = payload.course?.osm
  const name = payload.course?.name ?? payload.courseName ?? ''
  const key = muniCourseKey(payload)
  const cached = osmCourseCache.get(key)
  if (cached) return cached
  if (cached === null && Date.now() - (notLoadedAt.get(key) ?? 0) < NOT_LOADED_RECHECK_MS) return null
  let found: CourseId | null = null
  const builtIn = osm ? BUILT_IN_OSM[`${osm.type}:${osm.id}`] : undefined
  const builtInEntry = builtIn ? courseRegistry.find((c) => c.slug === builtIn && c.source !== 'gspro-only') : null
  if (builtInEntry) found = builtInEntry.id as CourseId
  if (!found && osm && isSupabaseConfigured()) {
    try {
      const client = await getSupabaseClient()
      const rows = await client.from<Array<{ course_id: string | null; slug: string | null }>>('loaded_courses')
        .select('course_id, slug').eq('osm_type', osm.type).eq('osm_id', Number(osm.id))
      // Two courses loaded from one outline share its OpenStreetMap id (a club's North and South,
      // 14 Dec): all are kept, and the pins-on-greens fit says which one Muni is playing.
      const find = () => (rows.data ?? [])
        .map((row) => courseRegistry.find((c) => c.id === row.course_id || c.slug === row.slug))
        .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry && entry.source !== 'gspro-only'))
      let entries = find()
      // Loaded, but this page's course list is older than the load: fetch the list again.
      if ((rows.data ?? []).length > entries.length) {
        await refreshLoadedCourses().catch(() => undefined)
        entries = find()
      }
      if (entries[0]) found = entries[0].id as CourseId
      osmSiblings.set(key, entries.map((entry) => entry.id as CourseId))
    } catch {
      // Fall through to the name.
    }
  }
  if (!found && name) found = resolveCourseIdFromGsproName(name, { includeGsproOnly: false })
    ?? (courseRegistry.find((c) => c.source !== 'gspro-only' && c.name.trim().toLowerCase() === name.trim().toLowerCase())?.id as CourseId | undefined)
    ?? looperCourseByLooseName(name)
  osmCourseCache.set(key, found)
  if (!found) notLoadedAt.set(key, Date.now())
  return found
}

export const snapshotFromMuni = (payload: MuniLivePayload, match: MuniCourseMatch): BrowserGsproCourseSnapshot | null => {
  const hole = payload.holeNumber
  if (!hole || !payload.ball || !match.registration) return null
  const ball = muniPointOnMap(match, hole, payload.ball)?.local ?? null
  const pinCm = payload.pins?.[String(hole)] ?? null
  const pin = pinCm ? muniPointOnMap(match, hole, pinCm)?.local ?? null : null
  const toPinYds = pinCm ? Math.hypot(pinCm[0] - payload.ball[0], pinCm[1] - payload.ball[1]) * YD_PER_CM : null
  const surface = muniLieForNextShot(payload)
  const warnings: string[] = []
  if ((payload.playerCount ?? 1) > 1) warnings.push('More than one player in this Muni round: Looper follows the player whose turn it is.')
  if (surface == null) warnings.push("Muni hasn't said what lie this is: pick it on the card.")
  return {
    courseKey: `${MUNI_COURSE_KEY_PREFIX}${payload.courseId ?? 'unknown'}`,
    roundId: payload.roundId ? muniRoundNumber(payload.roundId) : null,
    holeNumber: hole,
    ballLocalYds: ball,
    ballSource: ball ? 'native-gkd' : 'unavailable',
    surface,
    surfaceSource: surface ? 'currentRound' : 'unavailable',
    distanceToPinYds: toPinYds,
    nextShotNumber: payload.shotNumber ?? null,
    latestShot: null,
    latestShotKey: payload.lastShot?.id ?? null,
    warnings,
    observedAt: new Date().toISOString(),
    preShotStart: null,
    pinLocalYds: pin,
    pinSource: pin ? 'native-gkd' : 'unavailable',
    pinDistanceValidationErrorYds: null,
    pinWorldYM: pinCm ? pinCm[2] / 100 : null,
    // Muni's world is centimetres with z up: its own heights, the ones its elevation readout uses.
    ballWorldYM: Number.isFinite(payload.ball[2]) ? payload.ball[2] / 100 : null,
    teePlacement: 'mapped',
    publishedFrom: 'gspro',
  }
}

/**
 * The round Looper was following is no longer Muni's round in progress, and no new one has started:
 * it was finished (or quit). Muni then has no round, or only an older one it left unfinished. Before
 * this the page sat on the last shot it had seen (Brian, 22 Dec: a tee shot to gimme range on the
 * last hole, Muni ended the round, and Live Caddie still showed the putt).
 */
export const muniRoundIsOver = (
  followedSessionId: string | null,
  payload: Readonly<{ status?: string; sessionId?: string; leftOver?: boolean }>,
): boolean => {
  if (!followedSessionId) return false
  if (payload.status === 'idle') return true
  return payload.status === 'live' && payload.leftOver === true && payload.sessionId !== followedSessionId
}

export const connectToMuniCourseState = ({
  onSnapshot,
  onStatusChange,
  onCourse,
  onLive,
  onRoundOver,
  onError,
}: Readonly<{
  onSnapshot: (snapshot: BrowserGsproCourseSnapshot) => void
  onStatusChange?: (status: BrowserGsproCourseStatus) => void
  /** The Muni course's state against Looper's maps, whenever it changes. */
  onCourse?: (state: MuniCourseState) => void
  /** Every reading, for wind and green settings. */
  onLive?: (payload: MuniLivePayload) => void
  /** The round being followed ended in Muni (seen on two looks in a row). Once per round. */
  onRoundOver?: () => void
  onError?: (error: unknown) => void
}>) => {
  let stopped = false
  let busy = false
  let followedSessionId: string | null = null
  let overLooks = 0
  let fitKey = ''
  let match: MuniCourseMatch | null = null
  let courseState: MuniCourseState | null = null
  let lastSignature = ''
  const packages = new Map<string, unknown>()
  let siblingKey = ''
  let siblingPick: string | null = null
  const loadPackage = async (url: string): Promise<unknown> => {
    let pkg = packages.get(url)
    if (!pkg) {
      const response = await fetch(url, { cache: 'force-cache' })
      if (!response.ok) throw new Error(`Course map ${url}: ${response.status}`)
      pkg = await response.json()
      packages.set(url, pkg)
    }
    return pkg
  }
  onStatusChange?.('connecting')

  const setCourse = (next: MuniCourseState) => {
    if (courseState && courseState.status === next.status && courseState.looperCourseId === next.looperCourseId
      && courseState.detail === next.detail) return
    courseState = next
    onCourse?.(next)
  }

  const poll = async () => {
    if (stopped || busy) return
    busy = true
    try {
      const payload = await readLooperCompanionMuniLive() as unknown as MuniLivePayload
      if (stopped) return
      if (muniRoundIsOver(followedSessionId, payload)) {
        overLooks += 1
        if (overLooks >= 2) { followedSessionId = null; overLooks = 0; onRoundOver?.() }
      } else if (payload.status !== 'busy') overLooks = 0
      if (payload.status === 'live' && payload.leftOver && payload.sessionId !== shownLeftOver) {
        // The last round, not the one being started: wait, and offer it in case it is being resumed.
        onStatusChange?.('waiting')
        setCourse({ status: 'no-round', muniCourseName: payload.course?.name ?? payload.courseName ?? null, looperCourseId: null, match: null,
          detail: 'Start a round in Muni Golf.', leftOverSessionId: payload.sessionId ?? null, leftOverHole: payload.holeNumber ?? null })
        return
      }
      onLive?.(payload)
      if (payload.status === 'busy') return
      if (payload.status !== 'live') {
        onStatusChange?.('waiting')
        setCourse({ status: 'no-round', muniCourseName: null, looperCourseId: null, match: null,
          detail: payload.status === 'absent' ? "Muni Golf isn't installed on this PC." : 'Start a round in Muni Golf.' })
        return
      }
      const muniCourseName = payload.course?.name ?? payload.courseName ?? null
      const looperCourseId = await looperCourseForMuni(payload)
      let entry = looperCourseId ? courseRegistry.find((c) => c.id === looperCourseId) : null
      // Two 18s from one outline: play on whichever one Muni's pins sit on (checked as pins arrive).
      const siblings = looperCoursesSharingMuniOutline(payload)
        .map((id) => courseRegistry.find((c) => c.id === id))
        .filter((c): c is NonNullable<typeof c> => Boolean(c?.staticPackageUrl && c.packageKind !== 'area'))
      const pinCount = Object.keys(payload.pins ?? {}).length
      // The player picked another course on the start-a-round screen and Muni hasn't touched this
      // round since: it is the one they left. Wait for the picked course (and offer this one).
      const wanted = loadMuniWantedCourse()
      // Muni's name and outline don't lead to a loaded course (14 Dec: Muni calls Antelope Hills'
      // north 18 just "North"). Try the course this player matched to it before, else the one they
      // just picked; the pins-on-greens fit below refuses a course that isn't the one being played.
      let trial: 'learned' | 'picked' | null = null
      if (!entry) {
        const usable = (id: string | null | undefined) => (id
          ? courseRegistry.find((c) => c.id === id && c.source !== 'gspro-only' && c.staticPackageUrl && c.packageKind !== 'area') ?? null : null)
        const learned = usable(learnedMuniCourse(muniCourseKey(payload)))
        const picked = learned ? null : usable(wanted?.courseId)
        entry = learned ?? picked
        trial = learned ? 'learned' : picked ? 'picked' : null
      }
      const roundCourseIds = [...new Set([...(looperCourseId ? [looperCourseId] : []), ...siblings.map((c) => c.id)])]
      if (trial) {
        // Decided by the fit, below.
      } else if (wanted && roundCourseIds.includes(wanted.courseId)) clearMuniWantedCourse()
      else if (payload.sessionId !== shownLeftOver
        && muniRoundAgainstPick({ wanted, roundCourseIds, roundUpdatedAt: payload.updatedAt }) === 'wait') {
        onStatusChange?.('waiting')
        setCourse({ status: 'no-round', muniCourseName, looperCourseId: null, match: null,
          detail: `Waiting for Muni Golf to start ${wanted?.name || 'the course you picked'}.`,
          leftOverSessionId: payload.sessionId ?? null, leftOverHole: payload.holeNumber ?? null })
        return
      }
      if (siblings.length > 1 && pinCount > 0) {
        const pickKey = `${payload.sessionId}|${pinCount}`
        if (pickKey !== siblingKey) {
          let best: { id: string; fit: MuniCourseMatch | null } | null = null
          for (const sibling of siblings) {
            const fit = await fitMuniCourse({ courseId: sibling.id, muniCourseId: payload.courseId ?? 'unknown', pins: payload.pins ?? {},
              groundPoints: payload.groundPoints ?? [], packageJson: await loadPackage(sibling.staticPackageUrl!) })
            if (!best || betterMuniFit(best.fit, fit) !== best.fit) best = { id: sibling.id, fit }
          }
          if (stopped) return
          siblingKey = pickKey
          siblingPick = best?.id ?? null
        }
        entry = siblings.find((c) => c.id === siblingPick) ?? entry
      }
      if (!entry?.staticPackageUrl) {
        onStatusChange?.('waiting')
        setCourse({ status: 'not-loaded', muniCourseName, looperCourseId: null, match: null,
          detail: `${muniCourseName ?? 'This course'} isn't loaded in The Looper yet. Loading it takes about 10 minutes, once, for everyone.` })
        return
      }
      if (entry.packageKind === 'area') {
        onStatusChange?.('waiting')
        setCourse({ status: 'area-only', muniCourseName, looperCourseId: null, match: null,
          detail: `${entry.name} is only partly mapped, which Muni Golf can't use yet.` })
        return
      }
      // Re-fit when the round, its pins or the amount of ground evidence changes.
      const pins = payload.pins ?? {}
      const key = `${entry.id}|${payload.sessionId}|${Object.keys(pins).length}|${Math.floor((payload.groundPoints?.length ?? 0) / 10)}`
      if (key !== fitKey) {
        const pkg = await loadPackage(entry.staticPackageUrl)
        match = await fitMuniCourse({ courseId: entry.id, muniCourseId: payload.courseId ?? 'unknown', pins,
          groundPoints: payload.groundPoints ?? [], packageJson: pkg })
        fitKey = key
        if (stopped) return
      }
      if (trial === 'picked') {
        if (match?.registration) {
          // It is the picked course: remember that for this Muni course, so no pick is needed next time.
          learnMuniCourse(muniCourseKey(payload), entry.id)
          clearMuniWantedCourse()
        } else if (payload.sessionId !== shownLeftOver
          && muniRoundAgainstPick({ wanted, roundCourseIds: [], roundUpdatedAt: payload.updatedAt }) === 'wait') {
          // Not the picked course, and untouched since the pick: the round they left.
          onStatusChange?.('waiting')
          setCourse({ status: 'no-round', muniCourseName, looperCourseId: null, match: null,
            detail: `Waiting for Muni Golf to start ${wanted?.name || 'the course you picked'}.`,
            leftOverSessionId: payload.sessionId ?? null, leftOverHole: payload.holeNumber ?? null })
          return
        } else {
          onStatusChange?.('waiting')
          setCourse({ status: 'not-loaded', muniCourseName, looperCourseId: null, match: null,
            detail: `${muniCourseName ?? 'This course'} isn't loaded in The Looper yet (it doesn't line up with ${entry.name}). Loading it takes about 10 minutes, once, for everyone.` })
          return
        }
      }
      if (!match?.registration) {
        onStatusChange?.('waiting')
        setCourse({ status: 'poor', muniCourseName, looperCourseId: entry.id as CourseId, match,
          detail: `Muni's course doesn't line up with The Looper's map: ${match?.reason ?? 'no match'}` })
        return
      }
      setCourse({ status: 'matched', muniCourseName, looperCourseId: entry.id as CourseId, match, detail: match.reason })
      const snapshot = snapshotFromMuni(payload, match)
      if (!snapshot) return
      const signature = JSON.stringify([snapshot.holeNumber, snapshot.nextShotNumber, snapshot.ballLocalYds, snapshot.pinLocalYds, snapshot.surface, snapshot.latestShotKey])
      onStatusChange?.('received-state')
      if (payload.sessionId) followedSessionId = payload.sessionId
      if (signature === lastSignature) return
      lastSignature = signature
      onSnapshot(snapshot)
    } catch (error) {
      if (!stopped) { onStatusChange?.('error'); onError?.(error) }
    } finally {
      busy = false
    }
  }
  void poll()
  const timer = window.setInterval(() => void poll(), POLL_MS)
  return { disconnect: () => { stopped = true; window.clearInterval(timer) } }
}
