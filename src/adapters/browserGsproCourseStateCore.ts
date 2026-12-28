import {
  courseGsproAliases,
  getCourseCatalogEntry,
  resolveCourseIdFromGsproName,
  UNSELECTED_COURSE_ID,
  type CourseId,
} from '../courseGeometry/courseCatalog'
import { capturePlayerLogText } from '../lib/playerLogCapture'
import { loadLastSelectedCourseId } from '../courseGeometry/courseSelection'
import { advanceLogHoleBoundary, logHoleMarkerIsFresh, type LogHoleBoundary } from './gsproLogHoleFreshness'
import { loadCourseHoleGeometry } from '../courseGeometry/courseProvider'
import { loadLiveTeeSessionAnchor } from '../courseGeometry/liveTeeSessionAnchor'
import { projectGsproWorldPointToHole, provisionalWorldPositionMatchesPinDistance } from '../courseGeometry/gsproWorldCourseProjection'
import { matchingTeeCandidates, courseGeometryFingerprint } from '../courseGeometry/shotOneTeeResolver'
import { loadTeeCalibration } from '../courseGeometry/teeCalibrationStore'
import { loadCourseHoleHeadingDegreesTrue } from '../liveState/courseHeading'
import {
  installedCourseCandidates,
  isNativePositionsEnabled,
  nativeCourseContextForLive,
  registrationForShotPositions,
} from '../courseGeometry/nativeCourseRuntime'
import { nativeWorldToHoleLocalYds } from '../courseGeometry/nativeRegistration'
import { gsproOnlyCourseKey } from '../courseGeometry/gsproOnlyCourse'
import { loadActiveLiveCaddieRound } from '../liveCaddie/roundRuntime'
import { followedView, honorsOrder, hostRecords, multiplayerView, playerKeyOf, upPlayerHintFor, upPlayerHintVersion, withGolfOrder, withLineup, withLinkedPlayers, type MultiplayerView } from '../liveCaddie/roundPlayers'
import { cachedLinkedPlayers, playerLinksVersion } from '../cloud/playerLinks'
import { coursePracticeOn, multiplayerOn } from '../lib/experiments'
import { mulliganVersion, newestShot, roundTextWithMulligan, waitingMulligan, type MulliganState } from './gsproMulligan'
import { currentLineup } from '../liveCaddie/roundLineup'
import { holedMarkIsReal } from '../liveCaddie/holeFinished'
import { logGimmeDistanceM, logTurnUp, noteTurnLogText, teeUp, turnLogShots, turnLogVersion, type LogShot } from './gsproTurnLog'
import { cachedPlayerClaims, GSPRO_PLAYER_EVENT } from '../lib/gsproPlayers'
import { surfaceFromGsproRaw } from './gsproSurfaceCodes'
import { currentShotIsAfter, practiceSessionRecords, sameSpot, type PracticeState } from './gsproPracticeMode'
import { forgetGsproConcededHoles, noteGsproConcededHoles, parseGsproConcededHoles } from './gsproHoleScoreLog'
import { advanceLogWatch, parseGsproLogConditions, publishGsproLogConditions, type LogWatch } from './gsproLogConditions'
import { readGsproVersionFromLog } from '../lib/gsproVersion'
import {
  learnedCodeLies,
  learnedSurfaceFactors,
  parseGsproPenaltyEvents,
  recordPenaltyEvents,
} from './gsproPenaltyLog'
import { setLearnedSurfaceFactors } from '../liveCaddie/surfaceResponse'
import type { CoursePointYds } from '../courseGeometry/types'
import {
  isGsproAccessAvailable,
  loadGsproDirectoryHandle,
  queryGsproDirectoryPermission,
  requestGsproDirectoryPermission,
  type BrowserDirectoryHandle,
} from './browserGsproAccess'

export type BrowserGsproCourseStatus =
  | 'idle'
  | 'connecting'
  | 'waiting'
  | 'received-state'
  | 'error'
  | 'disconnected'

export type BrowserGsproCourseShot = {
  key: string
  roundId: number | null
  holeNumber: number
  holeShot: number | null
  shotId: string
  courseKey: string | null
  startLocalYds: CoursePointYds | null
  endLocalYds: CoursePointYds | null
  positionQuality?: 'verified' | 'provisional'
  /** 'native-gkd' when placed directly from GSPro coordinates (native positions beta). */
  positionSource?: 'native-gkd'
  /** GSPro world metres (x east, z north, y up), as recorded in currentRound.dat. */
  startWorld?: { x: number; y: number; z: number } | null
  endWorld?: { x: number; y: number; z: number } | null
  endingSurface: string | null
  endingSurfaceRaw: number | null
  distanceToPinYds: number | null
  /**
   * A practice shot (On Course Practice): the next shot is played from where this one STARTED, and
   * distanceToPinYds is that spot's distance, not what was left where the ball finished.
   */
  practice?: true
}

export type BrowserGsproCourseSnapshot = {
  courseKey: string | null
  roundId: number | null
  holeNumber: number | null
  ballLocalYds: CoursePointYds | null
  ballSource: 'currentRound' | 'world-provisional' | 'cached-tee' | 'unavailable'
  surface: string | null
  surfaceSource: 'currentRound' | 'cached-tee' | 'unavailable'
  distanceToPinYds: number | null
  nextShotNumber: number | null
  latestShot: BrowserGsproCourseShot | null
  latestShotKey: string | null
  warnings: string[]
  observedAt: string
  /**
   * The last hole is finished: GSPro leaves the ball in the cup and moves nobody on. What this account took
   * over the holes it played (each hole's highest stroke number, as GSPro's own card counts them).
   */
  roundFinished?: Readonly<{ strokes: number; holes: number }>
  /** On-course practice is on, and where the next shot is from (any sim; gsproPracticeMode.ts). */
  practice?: PracticeState | null
  /**
   * With others in the round (multiplayer phase 1): who is playing and whose turn it is. Everything
   * else in the snapshot is then this account's own ball. Absent in a solo round.
   */
  multiplayer?: MultiplayerView
  /** With others in the round: every ball that has stopped on this hole, to name the pin. */
  sameHoleSpots?: readonly SameHoleSpot[]
  /** The last shot hit, and one taken back with a mulligan and not hit again yet (gsproMulligan). */
  mulligan?: MulliganState
}

export type SameHoleSpot = Readonly<{ world: Readonly<{ x: number; y: number; z: number }>; distanceToPinYds: number }>

export type BrowserGsproCourseConnection = {
  disconnect: () => void
}

type CourseStatePickerWindow = Window & {
  showDirectoryPicker?: (options?: {
    id?: string
    mode?: 'read' | 'readwrite'
    startIn?: unknown
  }) => Promise<BrowserDirectoryHandle>
}

type Vec3 = {
  x?: unknown
  y?: unknown
  z?: unknown
}

type RoundShotData = {
  isHoled?: unknown
  isGimme?: unknown
}

type ActiveShot = {
  sd?: RoundShotData
}

type RoundShotRecord = {
  ShotID?: unknown
  RoundID?: unknown
  Hole?: unknown
  HoleShot?: unknown
  GlobalShotNumber?: unknown
  CourseKey?: unknown
  StartingSurface?: unknown
  EndingSurface?: unknown
  DistanceToPin?: unknown
  BallSpeed?: unknown
  TotalDistance?: unknown
  StartingPOS?: Vec3
  EndingPOS?: Vec3
  activeShot?: ActiveShot
  PlayerName?: unknown
  UserGuid?: unknown
}

type OutputLogHoleState = {
  holeNumber: number | null
  terminalAfterLatestHoleMarker: boolean
  /** Where the latest hole marker starts in the log tail that was read. */
  markerIndex: number | null
}

const STATE_HANDLE_DB = 'looper-browser-gspro-course-state'
const STATE_HANDLE_STORE = 'handles'
const STATE_HANDLE_KEY = 'gspro-course-state-directory'
const CURRENT_ROUND_FILE = 'currentRound.dat'
const OUTPUT_LOG_FILE = 'output_log.txt'
const OUTPUT_LOG_TAIL_BYTES = 160_000
// GSPro 4 writes each shot's settings, altitude and lie penalty here instead.
const PLAYER_LOG_FILE = 'Player.log'
const POLL_INTERVAL_MS = 750
const ERROR_REPORT_THRESHOLD = 5
const METERS_TO_YARDS = 1.0936132983377078

let preparedStateHandle: BrowserDirectoryHandle | null = null

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const asNumber = (value: unknown): number | null => {
  if (finite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

const asString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

const asBoolean = (value: unknown) => {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    return normalized === 'true' || normalized === '1'
  }
  return false
}

const vec3 = (value: unknown): { x: number; y: number; z: number } | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = value as Vec3
  const x = asNumber(candidate.x)
  const y = asNumber(candidate.y)
  const z = asNumber(candidate.z)
  return x == null || y == null || z == null ? null : { x, y, z }
}

const openStateHandleDatabase = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(STATE_HANDLE_DB, 1)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STATE_HANDLE_STORE)) {
        database.createObjectStore(STATE_HANDLE_STORE)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open GSPro course-state handle storage.'))
  })

export const chooseGsproCourseStateDirectory = async () => {
  const picker = (window as CourseStatePickerWindow).showDirectoryPicker
  if (!picker) {
    throw new Error('Direct GSPro course-state access requires desktop Chrome or Edge.')
  }
  return picker({ id: 'looper-gspro-course-state', mode: 'read' })
}

export const saveGsproCourseStateDirectoryHandle = async (handle: BrowserDirectoryHandle) => {
  const database = await openStateHandleDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STATE_HANDLE_STORE, 'readwrite')
      const request = transaction.objectStore(STATE_HANDLE_STORE).put(handle, STATE_HANDLE_KEY)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error ?? new Error('Could not save the GSPro course-state folder.'))
    })
  } finally {
    database.close()
  }
}

export const loadGsproCourseStateDirectoryHandle = async () => {
  const database = await openStateHandleDatabase()
  try {
    return await new Promise<BrowserDirectoryHandle | null>((resolve, reject) => {
      const transaction = database.transaction(STATE_HANDLE_STORE, 'readonly')
      const request = transaction.objectStore(STATE_HANDLE_STORE).get(STATE_HANDLE_KEY)
      request.onsuccess = () => resolve((request.result as BrowserDirectoryHandle | undefined) ?? null)
      request.onerror = () => reject(request.error ?? new Error('Could not restore the GSPro course-state folder.'))
    })
  } finally {
    database.close()
  }
}

const canReadCurrentRound = async (handle: BrowserDirectoryHandle) => {
  try {
    const fileHandle = await handle.getFileHandle(CURRENT_ROUND_FILE)
    await fileHandle.getFile()
    return true
  } catch {
    return false
  }
}

export const prepareBrowserGsproCourseStateRuntime = async () => {
  preparedStateHandle = null
  if (!(await isGsproAccessAvailable())) return false

  const primaryHandle = await loadGsproDirectoryHandle().catch(() => null)
  if (primaryHandle) {
    const permission = await queryGsproDirectoryPermission(primaryHandle, 'read')
    if (permission === 'granted' && await canReadCurrentRound(primaryHandle)) {
      preparedStateHandle = primaryHandle
      return true
    }
  }

  const savedStateHandle = await loadGsproCourseStateDirectoryHandle().catch(() => null)
  if (!savedStateHandle) return false
  const permission = await queryGsproDirectoryPermission(savedStateHandle, 'read')
  if (permission !== 'granted' || !await canReadCurrentRound(savedStateHandle)) return false

  preparedStateHandle = savedStateHandle
  return true
}

export const connectBrowserGsproCourseStateFolder = async () => {
  const handle = await chooseGsproCourseStateDirectory()
  const permission = await requestGsproDirectoryPermission(handle, 'read')
  if (permission !== 'granted') {
    throw new Error('Read permission was not granted for the GSPro course-state folder.')
  }
  if (!await canReadCurrentRound(handle)) {
    throw new Error('That folder does not contain currentRound.dat. Choose the GSPro LocalLow runtime folder.')
  }
  await saveGsproCourseStateDirectoryHandle(handle)
  preparedStateHandle = handle
  return true
}

export const isBrowserGsproCourseStatePrepared = () => preparedStateHandle !== null

// Confirmed codes first; then codes GSPro itself paired with a lie name in
// output_log ("Penalty Surface TVGdeeprough ... corrected type 3").
let logLearnedCodes: ReadonlyMap<number, string> = new Map()
const surfaceFromRaw = (value: number | null) =>
  surfaceFromGsproRaw(value) ?? (value == null ? null : logLearnedCodes.get(value) ?? null)

/** Learn from GSPro's penalty lines: store new samples, refresh the learned
 * lie physics and code map. Never throws (storage may be unavailable). */
const learnFromPenaltyLog = (logTail: string) => {
  try {
    const events = parseGsproPenaltyEvents(logTail)
    if (recordPenaltyEvents(events) > 0 || logLearnedCodes.size === 0) {
      logLearnedCodes = learnedCodeLies()
      setLearnedSurfaceFactors(learnedSurfaceFactors())
    }
    return events.length > 0 ? events[events.length - 1] : null
  } catch {
    return null
  }
}

// GSPro 4's Player.log, watched for the life of the page (a hole change
// reconnects, and must not forget the round's settings).
let playerLogWatch: LogWatch | null = null
let playerLogReadTo = 0
let playerLogSignature = ''
// A line can be cut by the end of one read; start the next a little earlier.
const PLAYER_LOG_OVERLAP_BYTES = 4_000
const PLAYER_LOG_RETRY_MS = 60_000
let playerLogAskAgainAt = 0

/** Tests only. */
/** Test hook: the snapshot built from one round file (no folder, no polling). */
export const __buildSnapshotForTests = (
  roundText: string, logTail = '', courseId: CourseId = UNSELECTED_COURSE_ID, logHoleIsFresh = false,
) => buildSnapshot(roundText, logTail, courseId, logHoleIsFresh)

/**
 * Test hook: place GSPro's world straight onto the hole (x across, z along, metres to yards), so a
 * test can see where the ball is put without a course file or map. Never on outside tests.
 */
let placeWorldDirectlyForTests = false
export const __placeWorldDirectlyForTests = (on: boolean) => { placeWorldDirectlyForTests = on }

export const __resetPlayerLogWatchForTests = () => {
  playerLogWatch = null
  playerLogReadTo = 0
  playerLogSignature = ''
}

/**
 * Read what GSPro has logged since Looper started watching: the settings and
 * altitude of the latest shot, and any lie penalties to learn from. Only the
 * new part of the log is read each time. Never throws: a companion that
 * doesn't serve this file just leaves it unread.
 */
export const readPlayerLog = async (file: File | null) => {
  if (!file) return
  // Which GSPro version is running (every saved shot carries it).
  void readGsproVersionFromLog(file)
  try {
    const signature = `${file.size}:${file.lastModified}`
    if (signature === playerLogSignature) return
    // Shorter than what was already read: GSPro was reopened and started the log again.
    const restarted = playerLogWatch != null && file.size < playerLogReadTo
    const watch = restarted ? { fromByte: 0, conditions: null } : advanceLogWatch(playerLogWatch, file.size)
    if (watch !== playerLogWatch) playerLogReadTo = watch.fromByte
    const from = Math.max(watch.fromByte, playerLogReadTo - PLAYER_LOG_OVERLAP_BYTES, file.size - OUTPUT_LOG_TAIL_BYTES)
    const text = file.size > from ? await file.slice(from).text() : ''
    // A copy for study after GSPro closes (admin account only; lib/playerLogCapture).
    try { capturePlayerLogText(text, from, restarted) } catch { /* a copy only: never in the round's way */ }
    learnFromPenaltyLog(text)
    // Conceded holes: the score GSPro gave them (gsproHoleScoreLog.ts). `from` is in bytes and the
    // log is plain ASCII, so it also places the text in characters.
    if (restarted) forgetGsproConcededHoles()
    noteGsproConcededHoles(parseGsproConcededHoles(text, from))
    // Whose turn (multiplayer): GSPro logs who hit and "Next Player" the moment the ball stops.
    noteTurnLogText(text, restarted)
    const seen = parseGsproLogConditions(text)
    // A settings line past what was read before is a shot hit just now (the overlap only repeats old ones).
    const freshShot = parseGsproLogConditions(text.slice(Math.max(0, playerLogReadTo - from))) != null
    // A read that caught the settings but not yet the landing keeps the altitude already known.
    const conditions = seen
      ? {
          ...seen,
          altitudeFt: seen.altitudeFt ?? watch.conditions?.altitudeFt ?? null,
          shotSeenAtMs: freshShot ? Date.now() : watch.conditions?.shotSeenAtMs ?? null,
        }
      : watch.conditions
    playerLogWatch = { fromByte: watch.fromByte, conditions }
    playerLogReadTo = file.size
    playerLogSignature = signature
    if (conditions) publishGsproLogConditions(conditions)
  } catch {
    // keep whatever was read before
  }
}

const parseRoundCandidates = (text: string): RoundShotRecord[] => {
  const parsed = JSON.parse(text) as unknown
  const candidates: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? Object.values(parsed as Record<string, unknown>).flatMap((value) => Array.isArray(value) ? value : [])
      : []

  return candidates.flatMap((candidate): RoundShotRecord[] => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return []
    return [candidate as RoundShotRecord]
  })
}

const parseCurrentShotRecord = (text: string): RoundShotRecord | null => {
  const parsed = JSON.parse(text) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const root = parsed as Record<string, unknown>
  const candidate = root.CurrentShot ?? root.currentShot
  return candidate && typeof candidate === 'object' && !Array.isArray(candidate)
    ? candidate as RoundShotRecord
    : null
}

const parseRoundRecords = (text: string): RoundShotRecord[] => {
  const candidates = parseRoundCandidates(text)
  const seen = new Set<string>()
  return candidates.flatMap((record): RoundShotRecord[] => {
    const shotId = asString(record.ShotID)
    if (!shotId || seen.has(shotId) || !vec3(record.StartingPOS) || !vec3(record.EndingPOS)) return []
    const ballSpeed = asNumber(record.BallSpeed) ?? 0
    const totalDistance = asNumber(record.TotalDistance) ?? 0
    if (ballSpeed <= 0 && totalDistance <= 0) return []
    seen.add(shotId)
    return [record]
  })
}

const recordSortValue = (record: RoundShotRecord) =>
  asNumber(record.GlobalShotNumber) ?? asNumber(record.HoleShot) ?? 0

const recordIsTerminal = (record: RoundShotRecord) => {
  const activeShot = record.activeShot
  if (!activeShot || typeof activeShot !== 'object' || Array.isArray(activeShot)) return false
  const sd = activeShot.sd
  if (!sd || typeof sd !== 'object' || Array.isArray(sd)) return false
  return asBoolean(sd.isHoled) || asBoolean(sd.isGimme)
}

/**
 * The shots that finished a hole: marked by GSPro, and really in (liveCaddie/holeFinished). `records` in
 * order; each player's strokes are looked at on their own.
 */
const finishingRecords = (records: readonly RoundShotRecord[]): Set<RoundShotRecord> => {
  const done = new Set<RoundShotRecord>()
  const balls = new Map<string, { stroke: number | null; leftM: number | null; previousLeftM: number | null }>()
  for (const record of records) {
    const key = `${playerKeyOf(record).key}:${asNumber(record.RoundID)}:${asNumber(record.Hole)}`
    const stroke = asNumber(record.HoleShot)
    const leftM = asNumber(record.DistanceToPin)
    const before = balls.get(key)
    // A re-hit is the same stroke: it was hit from where the ball before both lay.
    const previousLeftM = before == null ? null : before.stroke === stroke ? before.previousLeftM : before.leftM
    balls.set(key, { stroke, leftM, previousLeftM })
    if (recordIsTerminal(record) && holedMarkIsReal({
      leftM, previousLeftM, fromSurface: asNumber(record.StartingSurface), gimmeM: logGimmeDistanceM(),
    })) done.add(record)
  }
  return done
}

const latestTerminalHoleForRound = (text: string, roundId: number | null, keep: (record: RoundShotRecord) => boolean = () => true) => {
  const candidates = parseRoundCandidates(text)
    .filter((record) => (roundId == null || asNumber(record.RoundID) === roundId) && keep(record))
    .sort((a, b) => recordSortValue(a) - recordSortValue(b))
  const finishing = finishingRecords(candidates)

  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const record = candidates[index]
    if (!finishing.has(record)) continue
    const rawHole = asNumber(record.Hole)
    if (rawHole == null) return null
    const holeNumber = Math.round(rawHole) + 1
    return holeNumber >= 1 && holeNumber <= 18 ? holeNumber : null
  }
  return null
}

/**
 * The hole GSPro's CurrentShot names when that record is stale: it says Shot 1 of a hole already
 * finished in this round (holed or gimmied), before 18. A finished hole has no Shot 1 left to play,
 * so the player is on the next tee. Seen on one player's PC on every tee (5 courses, 18 Dec 2026;
 * 0 of ~330 tees for everyone else). Null otherwise, including when the file can't be read.
 * With others in the round, only this account's own finished hole counts: someone else may have holed
 * out (an ace) while you are still on that tee.
 */
export const staleCurrentShotHole = (
  roundText: string, multiplayer: Pick<MultiplayerView, 'hostKeys'> | null = null,
): number | null => {
  let current: RoundShotRecord | null
  try {
    current = parseCurrentShotRecord(roundText)
  } catch {
    return null
  }
  const rawHole = asNumber(current?.Hole)
  if (rawHole == null || asNumber(current?.HoleShot) !== 1) return null
  const hole = Math.round(rawHole) + 1
  if (hole < 1 || hole >= 18) return null
  const mine = multiplayer && multiplayer.hostKeys.size > 0
    ? (record: RoundShotRecord) => multiplayer.hostKeys.has(playerKeyOf(record).key) : undefined
  return latestTerminalHoleForRound(roundText, asNumber(current?.RoundID), mine) === hole ? hole : null
}

const parseOutputLogHoleState = (text: string): OutputLogHoleState => {
  const holeMatches = [...text.matchAll(/currentHole\s*:\s*(-?\d+)/gi)]
  const validHoleMatches = holeMatches.filter((match) => {
    const raw = Number(match[1])
    return Number.isFinite(raw) && raw >= 0 && raw < 18
  })

  const latestValidHole = validHoleMatches[validHoleMatches.length - 1]
  const holeNumber = latestValidHole ? Number(latestValidHole[1]) + 1 : null
  const latestHoleMarkerIndex = latestValidHole?.index ?? -1
  const terminalMatches = [...text.matchAll(/AllPlayersHoledOut\s*:\s*1\b/gi)]
  const latestTerminalIndex = terminalMatches.length > 0
    ? terminalMatches[terminalMatches.length - 1].index ?? -1
    : -1

  return {
    holeNumber,
    terminalAfterLatestHoleMarker:
      holeNumber != null && latestTerminalIndex > latestHoleMarkerIndex,
    markerIndex: latestValidHole ? latestHoleMarkerIndex : null,
  }
}

const NO_LOG_HOLE: OutputLogHoleState = {
  holeNumber: null,
  terminalAfterLatestHoleMarker: false,
  markerIndex: null,
}

/** The identity of the newest shot in currentRound.dat (round + shot id). */
const latestRecordIdentity = (roundText: string): string | null => {
  const records = parseRoundRecords(roundText)
  const newest = records[records.length - 1]
  if (!newest) return null
  return `${asNumber(newest.RoundID) ?? 'round'}:${typeof newest.ShotID === 'string' ? newest.ShotID : 'shot'}`
}

// Cache static geometry fetches, not tee hypotheses (which can change during
// the active round after a fresh native minimap reading).
const importedGeometryCache = new Map<string, Promise<Awaited<ReturnType<typeof loadCourseHoleGeometry>>>>()
const loadImportedHole = (courseId: CourseId, holeNumber: number, roundId: string) => {
  // The provider normalizes to the selected tee as part of loading geometry.
  // A new round can select a different tee without leaving this browser tab.
  // Keying only by course/hole silently reused the previous tee frame.
  const key = courseId + ':' + holeNumber + ':' + roundId
  const cached = importedGeometryCache.get(key)
  if (cached) return cached
  const work = loadCourseHoleGeometry(courseId, holeNumber).catch(error => {
    importedGeometryCache.delete(key)
    throw error
  })
  importedGeometryCache.set(key, work)
  return work
}

const buildShot = async (
  record: RoundShotRecord,
  roundRecords: RoundShotRecord[],
  coordinateCourseId: CourseId | null,
  /** A practice shot: GSPro's DistanceToPin is the distance from where it started (the ball goes back there). */
  practice = false,
): Promise<BrowserGsproCourseShot | null> => {
  const holeIndex = asNumber(record.Hole)
  const shotId = asString(record.ShotID)
  if (holeIndex == null || shotId == null) return null
  const holeNumber = Math.round(holeIndex) + 1
  if (holeNumber < 1 || holeNumber > 18) return null

  let startLocalYds: CoursePointYds | null = null
  let endLocalYds: CoursePointYds | null = null
  let positionQuality: 'verified' | 'provisional' | undefined
  const sameHole = roundRecords
    .filter((item) => asNumber(item.Hole) === holeIndex)
    .sort((a, b) => recordSortValue(a) - recordSortValue(b))
  const firstStart = vec3(sameHole[0]?.StartingPOS)
  const start = vec3(record.StartingPOS)
  const end = vec3(record.EndingPOS)
  // Native positions (beta): with a fingerprint-verified GKD and the course's
  // LiDAR registration, GSPro world coordinates map straight onto the hole.
  // No tee anchor or heading guess is involved. Off unless enabled.
  const native = start && end && coordinateCourseId
    ? await nativeCourseContextForLive(coordinateCourseId, asString(record.CourseKey)).catch(() => null)
    : null
  // No full context (the course file wasn't read or fitted here): the registration the tee was
  // placed with still maps GSPro's world onto the hole, so later shots are placed the same way.
  const registration = native?.registration
    ?? (start && end && coordinateCourseId
      ? await registrationForShotPositions(coordinateCourseId, asString(record.CourseKey)).catch(() => null)
      : null)
  const nativeStart = registration ? nativeWorldToHoleLocalYds(registration, holeNumber, start) : null
  const nativeEnd = registration ? nativeWorldToHoleLocalYds(registration, holeNumber, end) : null
  if (placeWorldDirectlyForTests && start && end) {
    startLocalYds = [start.x * METERS_TO_YARDS, start.z * METERS_TO_YARDS]
    endLocalYds = [end.x * METERS_TO_YARDS, end.z * METERS_TO_YARDS]
    positionQuality = 'verified'
  } else if (nativeStart && nativeEnd) {
    startLocalYds = nativeStart
    endLocalYds = nativeEnd
    positionQuality = 'verified'
  } else if (firstStart && start && end && coordinateCourseId
    // This route measures from the hole's first shot as its tee. A practice session's first shot on
    // a hole can be from a dropped ball: then there is no tee to measure from, so no position.
    && (!practice || surfaceFromRaw(asNumber(sameHole[0]?.StartingSurface)) === 'tee')) {
    // New generic route: only align relative world movement after resolving
    // a genuine selected tee origin in our map frame. For an unmatched tee,
    // the native multi-waypoint ruler must first save a per-round tee anchor.
    // A bare package route/back-tee marker is NOT such an anchor.
    const round = loadActiveLiveCaddieRound()
    if (round?.courseId === coordinateCourseId) {
      try {
        const [geometry, heading] = await Promise.all([
          loadImportedHole(coordinateCourseId, holeNumber, round.id),
          loadCourseHoleHeadingDegreesTrue(coordinateCourseId, holeNumber),
        ])
        const locked = loadTeeCalibration(
          courseGeometryFingerprint(geometry), holeNumber, round.normalizedTeeSet,
        )
        const named = matchingTeeCandidates(geometry, round.normalizedTeeSet)
        const observed = loadLiveTeeSessionAnchor(round, holeNumber)
        const teeAnchor = locked?.status === 'locked'
          ? locked.courseLocalYds
          : observed?.point ?? (named.length === 1 ? named[0].coursePoint : null)
        if (teeAnchor && heading != null) {
          // Current FarmLinks H1 independent physical holdout: 227.1 yards
          // forward, 3.93 yards right vs GSPro 227.1 total / 3.9 offline.
          // For other imports 0° GSPro-world heading bias remains PROVISIONAL.
          startLocalYds = projectGsproWorldPointToHole(
            teeAnchor, firstStart, start, heading,
          )
          endLocalYds = projectGsproWorldPointToHole(
            teeAnchor, firstStart, end, heading,
          )
          const remainingYards = asNumber(record.DistanceToPin)
          const gsproRemainingYds = remainingYards == null ? null : remainingYards * METERS_TO_YARDS
          // Do not apply a world heading to any imported course blindly.
          // Independently cross-check current GSPro remaining straight distance
          // against the mapped GREEN centroid (not a supposedly exact pin).
          if (geometry.registration.status !== 'unavailable'
            && provisionalWorldPositionMatchesPinDistance(
              practice ? startLocalYds : endLocalYds, geometry.markers.pin ?? null, gsproRemainingYds,
            ) && startLocalYds) {
            positionQuality = 'provisional'
          } else {
            startLocalYds = null
            endLocalYds = null
          }
        }
      } catch (error) {
        console.warn('[GSPro state] Imported-course world-to-map position unavailable.', error)
      }
    }
  }

  const roundId = asNumber(record.RoundID)
  const endingSurfaceRaw = asNumber(record.EndingSurface)
  const distanceToPin = asNumber(record.DistanceToPin)

  return {
    key: `${roundId ?? 'round'}:${holeNumber}:${shotId}`,
    roundId,
    holeNumber,
    holeShot: asNumber(record.HoleShot),
    shotId,
    courseKey: asString(record.CourseKey),
    startLocalYds,
    endLocalYds,
    ...(positionQuality ? { positionQuality } : {}),
    ...(nativeStart && nativeEnd ? { positionSource: 'native-gkd' as const } : {}),
    startWorld: start,
    endWorld: end,
    endingSurface: surfaceFromRaw(endingSurfaceRaw),
    endingSurfaceRaw,
    distanceToPinYds: distanceToPin == null ? null : distanceToPin * METERS_TO_YARDS,
    ...(practice ? { practice: true as const } : {}),
  }
}

const readOptionalFile = async (handle: BrowserDirectoryHandle, name: string) => {
  try {
    const fileHandle = await handle.getFileHandle(name)
    return await fileHandle.getFile()
  } catch {
    return null
  }
}

const outputLogTail = async (file: File | null) => {
  if (!file) return ''
  const start = Math.max(0, file.size - OUTPUT_LOG_TAIL_BYTES)
  return file.slice(start).text()
}

const cachedTeeSnapshot = ({
  courseKey,
  roundId,
  holeNumber,
  warnings,
}: {
  courseKey: string | null
  roundId: number | null
  holeNumber: number
  warnings: string[]
}): BrowserGsproCourseSnapshot => ({
  courseKey,
  roundId,
  holeNumber,
  ballLocalYds: null,
  ballSource: 'cached-tee',
  surface: 'tee',
  surfaceSource: 'cached-tee',
  distanceToPinYds: null,
  nextShotNumber: 1,
  latestShot: null,
  latestShotKey: null,
  warnings,
  observedAt: new Date().toISOString(),
})

/**
 * On Course Practice: the snapshot while the newest shots in the file are practice shots
 * (gsproPracticeMode.ts). The ball is where the next shot is played from: where the last practice
 * shot on this hole STARTED (GSPro puts it back there), or the spot GSPro's own "shot coming up"
 * record names when that record is newer than the shot (a drop, or go to ball). A hole with no
 * practice shot yet starts on its tee, as in a round. Holing out doesn't move to the next hole.
 */
const buildPracticeSnapshot = async ({
  session, currentPreShot, logHole, selectedCourseId, warnings,
}: {
  /** This practice session's shots, in the order GSPro wrote them. */
  session: RoundShotRecord[]
  currentPreShot: RoundShotRecord | null
  /** The hole GSPro's log named after the latest shot, when it did. */
  logHole: number | null
  selectedCourseId: CourseId
  warnings: string[]
}): Promise<BrowserGsproCourseSnapshot> => {
  const latestRecord = session[session.length - 1]
  const roundId = asNumber(latestRecord.RoundID)
  const fresh = currentShotIsAfter(currentPreShot, latestRecord) ? currentPreShot : null
  const courseKey = asString(fresh?.CourseKey) ?? asString(latestRecord.CourseKey)
  const { coordinateCourseId } = coordinateCourseFor(courseKey, selectedCourseId, warnings)
  const latestShot = await buildShot(latestRecord, session, coordinateCourseId, true)
  const holeOf = (record: RoundShotRecord | null) => {
    const raw = asNumber(record?.Hole)
    const hole = raw == null ? null : Math.round(raw) + 1
    return hole != null && hole >= 1 && hole <= 18 ? hole : null
  }
  const latestHole = holeOf(latestRecord)
  // Another hole: GSPro's record of the shot coming up says so, or its log named one after the shot.
  const holeNumber = holeOf(fresh) ?? (logHole != null && logHole !== latestHole ? logHole : latestHole)
  const freshSurface = surfaceFromRaw(asNumber(fresh?.StartingSurface))
  const freshDistanceM = asNumber(fresh?.DistanceToPin)
  const freshDistanceYds = freshDistanceM == null ? null : freshDistanceM * METERS_TO_YARDS
  const base = {
    courseKey,
    roundId,
    latestShot,
    latestShotKey: latestShot?.key ?? null,
    observedAt: new Date().toISOString(),
  }
  warnings.push('On Course Practice: the ball goes back to where the last shot was hit from.')

  if (holeNumber == null) {
    return {
      ...base, holeNumber: null, ballLocalYds: null, ballSource: 'unavailable',
      surface: freshSurface, surfaceSource: freshSurface ? 'currentRound' : 'unavailable',
      distanceToPinYds: freshDistanceYds, nextShotNumber: null, warnings,
      practice: { ball: 'tee', from: 'no-shot-yet' },
    }
  }

  const holeRecords = session.filter((record) => holeOf(record) === holeNumber)
  const spotRecord = holeRecords[holeRecords.length - 1] ?? null
  const freshStart = fresh && holeOf(fresh) === holeNumber ? vec3(fresh.StartingPOS) : null

  // No practice shot on this hole and GSPro names no spot: the hole starts on its tee, as in a round.
  if (!spotRecord && !freshStart) {
    const cached = cachedTeeSnapshot({ courseKey, roundId, holeNumber, warnings })
    return {
      ...cached, latestShot, latestShotKey: latestShot?.key ?? null,
      surface: freshSurface ?? cached.surface,
      surfaceSource: freshSurface ? 'currentRound' : cached.surfaceSource,
      distanceToPinYds: freshDistanceYds,
      practice: { ball: 'tee', from: 'no-shot-yet' },
    }
  }

  // GSPro's record of the shot coming up, when it is newer than the last shot and names a place.
  // A spot within a metre of the last start is the same spot; anything else is a drop or go to ball.
  const spotStart = vec3(spotRecord?.StartingPOS)
  const moved = freshStart != null && !sameSpot(freshStart, spotStart)
  let spotShot = spotRecord
    ? spotRecord === latestRecord ? latestShot : await buildShot(spotRecord, session, coordinateCourseId, true)
    : null
  let from: PracticeState['from'] = 'same-spot'
  let surface = freshSurface ?? surfaceFromRaw(asNumber(spotRecord?.StartingSurface))
  let distanceToPinYds = freshDistanceYds ?? spotShot?.distanceToPinYds ?? null
  if (moved && fresh && freshStart) {
    // Placed the same way as a shot's own start: a stand-in record that starts (and stays) there.
    spotShot = await buildShot({
      ...fresh,
      ShotID: `practice-spot:${asNumber(fresh.HoleShot) ?? 'next'}`,
      EndingPOS: fresh.StartingPOS,
    }, [...session, fresh], coordinateCourseId, true)
    from = 'sim-current-shot'
    surface = freshSurface
    distanceToPinYds = freshDistanceYds
  }
  const ballLocalYds = spotShot?.startLocalYds ?? null
  // The next shot's number on the hole, the way GSPro will number it (a locked-in club and the
  // saved pick are matched to the shot by it). It can be 1 after the first practice shot, so
  // `practice.ball` says whether this is really the tee.
  const latestHoleShot = asNumber(spotRecord?.HoleShot)
  const nextShotNumber = asNumber(fresh && holeOf(fresh) === holeNumber ? fresh.HoleShot : null)
    ?? (latestHoleShot != null ? Math.max(1, Math.round(latestHoleShot) + 1) : holeRecords.length + 1)
  return {
    ...base,
    holeNumber,
    ballLocalYds,
    ballSource: ballLocalYds
      ? spotShot?.positionQuality === 'provisional' ? 'world-provisional' : 'currentRound'
      : 'unavailable',
    surface,
    surfaceSource: surface ? 'currentRound' : 'unavailable',
    distanceToPinYds,
    nextShotNumber,
    warnings,
    practice: { ball: surface === 'tee' && !moved ? 'tee' : 'spot', from },
  }
}

/**
 * Which Looper course GSPro's coordinates are placed on: the selected course when GSPro's course
 * key is one of its names (or a GSPro-only course's own key). Adds a note when they disagree.
 */
const coordinateCourseFor = (
  courseKey: string | null,
  selectedCourseId: CourseId,
  warnings: string[],
): { coordinateCourseId: CourseId | null; observedCourseId: CourseId | null; selectedGsproKey: string | null } => {
  const observedCourseId = courseKey ? resolveCourseIdFromGsproName(courseKey) : null
  const selectedCourse = getCourseCatalogEntry(selectedCourseId)
  let coordinateCourseId: CourseId | null = null
  const selectedGsproKey = gsproOnlyCourseKey(selectedCourseId)
  if (observedCourseId === selectedCourseId) {
    coordinateCourseId = selectedCourseId
  } else if (selectedGsproKey && courseKey && observedCourseId !== selectedCourseId
    && (selectedGsproKey.toLowerCase() === courseKey.trim().toLowerCase() || !observedCourseId)) {
    // GSPro-only course: the native context checks GSPro's key itself (a
    // GKDalt key is fine; another course is refused there).
    coordinateCourseId = selectedCourseId
  } else if (courseKey && observedCourseId && observedCourseId !== selectedCourseId) {
    warnings.push(
      `Selected ${selectedCourse.name}, but GSPro reports ${courseKey}. Keeping the user-selected course until confirmed.`,
    )
  } else if (courseKey && !observedCourseId && isNativePositionsEnabled()
    && installedCourseCandidates([selectedCourse.name, ...courseGsproAliases(selectedCourse)],
      [{ courseKey, courseName: courseKey }]).length > 0) {
    // Native positions check the GKD against this course's registration, so
    // a name match ("valhalla_v3_gsp" for Valhalla Golf Club) is enough to
    // place shots. Without this only Shot 1 (tee) was placed.
    coordinateCourseId = selectedCourseId
  } else if (courseKey && !observedCourseId) {
    warnings.push(
      `GSPro reports ${courseKey}, which is not a reviewed Looper alias yet. Keeping the user-selected ${selectedCourse.name}.`,
    )
  }

  return { coordinateCourseId, observedCourseId, selectedGsproKey }
}

/** The signed-in account on this browser (localUserScope's key; read here without importing it, which
 * would register its storage listener in every test that loads this file). */
const activeLocalUserId = (): string | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem('looper-active-local-user-v1')
  } catch {
    return null
  }
}

/** Who is in the current round and whose turn it is (multiplayer phase 1); null in a solo round. */
export const multiplayerForRound = (roundText: string, /** Whose mulligan is waiting to be hit: they are up. */ mulliganBy: string | null = null): MultiplayerView | null => {
  if (!multiplayerOn()) return null
  let records: RoundShotRecord[]
  let current: RoundShotRecord | null
  try {
    records = parseRoundRecords(roundText)
    current = parseCurrentShotRecord(roundText)
  } catch {
    return null
  }
  const roundId = asNumber(current?.RoundID)
    ?? asNumber([...records].sort((a, b) => recordSortValue(a) - recordSortValue(b)).at(-1)?.RoundID)
  const inRound = roundId == null ? records : records.filter((record) => asNumber(record.RoundID) === roundId)
  const host = activeLocalUserId()
  const claims = cachedPlayerClaims(host)
  const view = multiplayerView(inRound, current, claims, logGimmeDistanceM())
  // The first tee goes by the lineup set on Start a Round; after it, by GSPro's log.
  const lineup = currentLineup()
  const lined = withLineup(view ? withLogTurn(view, inRound, turnLogShots()) : null, inRound, lineup, claims)
  if (!lined) return lined
  const ordered = withGolfOrder(lined, lineup.length >= lined.players.length)
  const turned = mulliganBy && ordered.players.some((player) => player.key === mulliganBy) ? {
    ...ordered,
    upKey: mulliganBy,
    turn: ordered.hostKeys.size === 0 ? 'unknown' as const : ordered.hostKeys.has(mulliganBy) ? 'host' as const : 'other' as const,
    turnSource: 'log' as const,
    players: ordered.players.map((player) => ({ ...player, up: player.key === mulliganBy })),
  } : ordered
  return withLinkedPlayers(turned, cachedLinkedPlayers(host), upPlayerHintFor(turned))
}

/**
 * Who is up before anyone has hit: the Start a Round lineup alone, while Looper holds hole 1 and
 * GSPro's file still has the last round in it (Brian, 23 Dec: nothing on the first tee said whose turn
 * it was). Null with no lineup.
 */
export const firstTeeView = (): MultiplayerView | null => {
  if (!multiplayerOn()) return null
  const host = activeLocalUserId()
  const view = withLineup(null, [], currentLineup(), cachedPlayerClaims(host))
  return view ? withLinkedPlayers(view, cachedLinkedPlayers(host), upPlayerHintFor(view)) : null
}

/**
 * Whose turn by GSPro's Player.log (gsproTurnLog): exact and immediate, where the round file never
 * says (its CurrentShot names nobody). The log numbers players; a number gets its name when one of
 * its shots stops at the distance a shot record of this round finished at.
 */
export const withLogTurn = (view: MultiplayerView, records: readonly RoundShotRecord[], logShots: readonly LogShot[]): MultiplayerView => {
  const keyByNumber = new Map<number, string>()
  let firstOfRound = -1
  logShots.forEach((shot, index) => {
    if (shot.distanceM == null) return
    // The closest record of that hole and stroke: two balls can stop millimetres apart in distance
    // (Pebble 2, 9 Dec: 172.8907 m and 172.8875 m off the tee), so the first within 5 cm mixed the
    // players up. The log writes the metres to 4+ decimals.
    const off = (record: RoundShotRecord) => Math.abs((asNumber(record.DistanceToPin) ?? Infinity) - shot.distanceM!)
    const sameStroke = (record: RoundShotRecord) => asNumber(record.Hole) === shot.hole - 1
      && asNumber(record.HoleShot) === shot.previousScore + 1
    const pool = records.filter(sameStroke)
    const match = (pool.length > 0 ? pool : records)
      .filter((record) => off(record) < 0.002)
      .sort((a, b) => off(a) - off(b))[0]
    if (!match) return
    const key = playerKeyOf(match).key
    if (key === 'unknown') return
    keyByNumber.set(shot.player, key)
    if (firstOfRound < 0) firstOfRound = index
  })
  if (firstOfRound < 0) return view
  const allNamed = keyByNumber.size === view.players.length
  const numberByKey = new Map([...keyByNumber.entries()].map(([number, key]) => [key, number]))
  const shots = logShots.slice(firstOfRound)
  // Someone is still to tee off: GSPro placed the next ball on the tee (gsproTurnLog). On the round's
  // first tee Looper only knows the players who have hit; once you have teed off, it isn't you.
  const tee = teeUp(shots)
  if (tee) {
    const nextKey = tee.player == null ? null : keyByNumber.get(tee.player) ?? null
    const hostTeed = [...view.hostKeys].some((key) => numberByKey.has(key) && tee.teed.has(numberByKey.get(key)!))
    return {
      ...view,
      upKey: nextKey,
      turn: nextKey ? (view.hostKeys.has(nextKey) ? 'host' : 'other') : hostTeed ? 'other' : 'unknown',
      turnSource: 'log',
      players: view.players.map((player) => ({ ...player, up: player.key === nextKey })),
    }
  }
  if (!allNamed) return view
  const up = logTurnUp(shots, [...keyByNumber.keys()], (hole) => {
    const order = honorsOrder(view, hole)
    return order ? order.map((key) => numberByKey.get(key)).filter((n): n is number => n != null) : null
  })
  const upKey = up == null ? null : keyByNumber.get(up) ?? null
  if (upKey == null) return view
  return {
    ...view,
    upKey,
    turn: view.hostKeys.size === 0 ? 'unknown' : view.hostKeys.has(upKey) ? 'host' : 'other',
    turnSource: 'log',
    players: view.players.map((player) => ({ ...player, up: player.key === upKey })),
  }
}

/**
 * Where everyone's balls stopped on this hole and GSPro's distance to the pin from there, newest
 * first. The pin is the same for all of them, so any one names it: the second player on a tee has no
 * shot there yet (Calusa Pines 2, 23 Dec: "no exact pin yet" after the first had hit).
 */
export const sameHoleSpots = (roundText: string, holeNumber: number | null): SameHoleSpot[] => {
  if (holeNumber == null) return []
  const records = parseRoundRecords(roundText).sort((a, b) => recordSortValue(a) - recordSortValue(b))
  const roundId = asNumber(records.at(-1)?.RoundID)
  return records
    .filter((record) => asNumber(record.RoundID) === roundId && asNumber(record.Hole) === holeNumber - 1)
    .flatMap((record) => {
      const world = vec3(record.EndingPOS)
      const metres = asNumber(record.DistanceToPin)
      return world && metres != null && metres > 0 ? [{ world, distanceToPinYds: metres * METERS_TO_YARDS }] : []
    })
    .reverse()
}

/** The round as Live Caddie follows it: a shot taken back with a mulligan is out until its replay. */
const roundWithMulligan = (fileText: string): { roundText: string; mulligan: MulliganState } => {
  const records = parseRoundRecords(fileText)
  const roundId = asNumber(parseCurrentShotRecord(fileText)?.RoundID)
    ?? asNumber([...records].sort((a, b) => recordSortValue(a) - recordSortValue(b)).at(-1)?.RoundID)
  const inRound = records.filter((record) => asNumber(record.RoundID) === roundId)
  const waiting = waitingMulligan(inRound, roundId, playerKeyOf)
  return {
    roundText: roundTextWithMulligan(fileText, records, waiting, playerKeyOf),
    mulligan: { newest: waiting ? null : newestShot(inRound, playerKeyOf, turnLogShots().at(-1) ?? null), taken: waiting },
  }
}

const buildSnapshot = async (
  fileText: string,
  logTail: string,
  selectedCourseId: CourseId,
  /** false: the log's hole marker predates the latest shot, so ignore it. */
  logHoleIsFresh = true,
): Promise<BrowserGsproCourseSnapshot> => {
  const { roundText, mulligan } = roundWithMulligan(fileText)
  const multiplayer = multiplayerForRound(roundText, mulligan.taken?.playerKey ?? null)
  // A linked player who is up: their ball, as if they were the host (phase 2).
  const ball = await buildBallSnapshot(roundText, logTail, selectedCourseId, logHoleIsFresh,
    multiplayer ? followedView(multiplayer) : null)
  // On Course Practice keeps every ball: nothing to take back.
  const snapshot = ball.practice ? ball : { ...ball, mulligan }
  // On Course Practice has no turns: Looper follows the last ball hit, as in a solo session.
  return multiplayer && !snapshot.practice
    ? { ...snapshot, sameHoleSpots: sameHoleSpots(roundText, snapshot.holeNumber), multiplayer: { ...multiplayer, newestShotId: latestRecordIdentity(roundText)?.split(':').pop() ?? null } }
    : snapshot
}

const buildBallSnapshot = async (
  roundText: string,
  logTail: string,
  selectedCourseId: CourseId,
  logHoleIsFresh: boolean,
  multiplayer: MultiplayerView | null,
): Promise<BrowserGsproCourseSnapshot> => {
  const warnings: string[] = []
  const lastPenalty = learnFromPenaltyLog(logTail)
  if (lastPenalty) {
    const pct = (x: number) => `${Math.round(x * 100)}%`
    warnings.push(`GSPro penalty on the last penalty-lie shot: ${lastPenalty.surfaceName}`
      + `${lastPenalty.typeCode != null ? ` (code ${lastPenalty.typeCode})` : ''}`
      + ` · speed ${pct(lastPenalty.speed)} · spin ${pct(lastPenalty.spin)} · VLA ${pct(lastPenalty.vla)}.`)
  }
  const currentPreShot = parseCurrentShotRecord(roundText)
  const preShotRoundId = asNumber(currentPreShot?.RoundID)
  const preShotCourseKey = asString(currentPreShot?.CourseKey)
  const rawPreShotHole = asNumber(currentPreShot?.Hole)
  let preShotHole = rawPreShotHole == null ? null : Math.round(rawPreShotHole) + 1
  // The shot about to be hit. With others in the round these describe whoever is up, so below they
  // are kept only when that is this account's player.
  let preShotNumber = asNumber(currentPreShot?.HoleShot)
  let preShotSurface = surfaceFromRaw(asNumber(currentPreShot?.StartingSurface))
  const preShotDistanceMeters = asNumber(currentPreShot?.DistanceToPin)
  let preShotDistanceYds = preShotDistanceMeters == null
    ? null
    : preShotDistanceMeters * METERS_TO_YARDS
  const records = parseRoundRecords(roundText)
  const staleHole = staleCurrentShotHole(roundText, multiplayer)
  if (staleHole != null) {
    warnings.push(`GSPro's current shot still names finished Hole ${staleHole}; using the next tee.`)
    preShotHole = null
    preShotNumber = null
    preShotSurface = null
    preShotDistanceYds = null
  }
  // A hole marker left in the log by an earlier round says nothing about this one.
  const logState = logHoleIsFresh === false ? NO_LOG_HOLE : parseOutputLogHoleState(logTail)

  if (records.length === 0) {
    const waitingHole = preShotHole ?? logState.holeNumber
    if (waitingHole != null) {
      return cachedTeeSnapshot({
        courseKey: preShotCourseKey,
        roundId: preShotRoundId,
        holeNumber: waitingHole,
        warnings: ['Waiting for the first physical shot; using the selected course tee position.'],
      })
    }

    return {
      courseKey: preShotCourseKey,
      roundId: preShotRoundId,
      holeNumber: null,
      ballLocalYds: null,
      ballSource: 'unavailable',
      surface: preShotSurface,
      surfaceSource: preShotSurface ? 'currentRound' : 'unavailable',
      distanceToPinYds: preShotDistanceYds,
      nextShotNumber: preShotNumber,
      latestShot: null,
      latestShotKey: null,
      warnings: ['currentRound.dat did not contain a physical shot record yet.'],
      observedAt: new Date().toISOString(),
    }
  }

  // On Course Practice: the newest shots in the file (as GSPro wrote them) weren't counted toward a
  // round. Unless GSPro's record of the shot coming up belongs to another round (a round just started).
  const practiceSession = coursePracticeOn() ? practiceSessionRecords(records) : []
  if (practiceSession.length > 0
    && (preShotRoundId == null || preShotRoundId === asNumber(practiceSession[0].RoundID))) {
    return buildPracticeSnapshot({
      session: practiceSession,
      currentPreShot,
      logHole: logState.holeNumber,
      selectedCourseId,
      warnings,
    })
  }

  records.sort((a, b) => recordSortValue(a) - recordSortValue(b))
  const newest = records[records.length - 1]
  const activeRoundId = preShotRoundId ?? asNumber(newest.RoundID)
  const everyonesRecords = activeRoundId == null
    ? records
    : records.filter((record) => asNumber(record.RoundID) === activeRoundId)
  // Others in the round (multiplayer phase 1): follow this account's own ball only. Solo: no change.
  const roundRecords = hostRecords(everyonesRecords, multiplayer)
  const isHostRecord = (record: RoundShotRecord) =>
    !multiplayer || multiplayer.hostKeys.size === 0 || multiplayer.hostKeys.has(playerKeyOf(record).key)
  if (multiplayer && multiplayer.turn !== 'host') {
    preShotNumber = null
    preShotSurface = null
    preShotDistanceYds = null
  }

  if (roundRecords.length === 0) {
    const waitingHole = preShotHole ?? logState.holeNumber
    if (waitingHole != null) {
      return cachedTeeSnapshot({
        courseKey: preShotCourseKey,
        roundId: activeRoundId,
        holeNumber: waitingHole,
        warnings: ['Current GSPro round has no completed physical shot yet; using the selected course tee position.'],
      })
    }
  }

  // With others in the round, never someone else's ball: before this account's first shot, its tee.
  if (multiplayer && multiplayer.hostKeys.size > 0 && roundRecords.length === 0) {
    const rawHole = asNumber(newest.Hole)
    return cachedTeeSnapshot({
      courseKey: preShotCourseKey ?? asString(newest.CourseKey),
      roundId: activeRoundId,
      holeNumber: preShotHole ?? (rawHole == null ? 1 : Math.round(rawHole) + 1),
      warnings: ['Others are playing; waiting for your first shot.'],
    })
  }
  const latestRecord = roundRecords[roundRecords.length - 1] ?? newest
  const courseKey = preShotCourseKey ?? asString(latestRecord.CourseKey)
  const rawLatestHole = asNumber(latestRecord.Hole)
  const latestRecordHole = rawLatestHole == null ? null : Math.round(rawLatestHole) + 1
  const terminalHole = latestTerminalHoleForRound(roundText, activeRoundId, isHostRecord)
  const logHole = logState.holeNumber

  const { coordinateCourseId, observedCourseId, selectedGsproKey } = coordinateCourseFor(courseKey, selectedCourseId, warnings)

  const latestShot = await buildShot(latestRecord, roundRecords, coordinateCourseId)
  if (latestShot?.positionSource === 'native-gkd') {
    warnings.push(selectedGsproKey
      ? "Ball placed from GSPro coordinates on GSPro's own course file (no map loaded)."
      : "Ball placed from GSPro's coordinates using the course's map match.")
  } else if (observedCourseId === selectedCourseId) {
    warnings.push(latestShot?.positionQuality === 'provisional'
      ? 'Imported-course ball uses provisional GSPro shot movement validated against GSPro remaining distance; OSM tee/pin alignment and exact hazard carries remain uncertain.'
      : 'Imported-course GSPro shot recognized, but no distance-consistent map registration is available; hazard/aim recommendations must stay paused.')
  }

  let holeNumber = preShotHole ?? latestRecordHole
  if (preShotHole == null && logHole != null) {
    if (latestRecordHole == null) {
      holeNumber = logHole
    } else if (logHole === latestRecordHole) {
      holeNumber = logHole
      if (logState.terminalAfterLatestHoleMarker && logHole < 18) {
        holeNumber = logHole + 1
        warnings.push(`Hole ${logHole} is complete; preloading Hole ${holeNumber} from the selected course tee.`)
      }
    } else if (logHole > latestRecordHole) {
      holeNumber = logHole
      warnings.push(`Tee transition detected from output_log: currentRound is still on H${latestRecordHole}.`)
    } else if (latestRecordHole === 18 && logHole === 1) {
      holeNumber = 1
      warnings.push('New-round Hole 1 detected while currentRound still contains the prior Hole 18.')
    } else {
      holeNumber = latestRecordHole
    }
  }

  if (
    preShotHole == null
    && latestRecordHole != null
    && latestRecordHole < 18
    && terminalHole === latestRecordHole
    && holeNumber === latestRecordHole
  ) {
    holeNumber = latestRecordHole + 1
    warnings.push(
      `Hole ${latestRecordHole} terminal state detected in currentRound; preloading Hole ${holeNumber} from the selected course tee.`,
    )
  }

  // This account's ball is in the hole while others still play it: its next shot is the next tee.
  if (multiplayer && multiplayer.hostKeys.size > 0 && holeNumber != null && holeNumber < 18
    && latestRecordHole === holeNumber && finishingRecords(roundRecords).has(latestRecord)) {
    holeNumber += 1
    warnings.push(`You're done on hole ${holeNumber - 1}; your next shot is hole ${holeNumber}'s tee.`)
  }

  if (holeNumber == null || holeNumber < 1 || holeNumber > 18) {
    return {
      courseKey,
      roundId: activeRoundId,
      holeNumber: null,
      ballLocalYds: null,
      ballSource: 'unavailable',
      surface: preShotSurface,
      surfaceSource: preShotSurface ? 'currentRound' : 'unavailable',
      distanceToPinYds: preShotDistanceYds,
      nextShotNumber: preShotNumber,
      latestShot,
      latestShotKey: latestShot?.key ?? null,
      warnings,
      observedAt: new Date().toISOString(),
    }
  }

  if (latestRecordHole !== holeNumber) {
    const cached = cachedTeeSnapshot({
      courseKey,
      roundId: activeRoundId,
      holeNumber,
      warnings,
    })
    return {
      ...cached,
      surface: preShotSurface ?? cached.surface,
      surfaceSource: preShotSurface ? 'currentRound' : cached.surfaceSource,
      distanceToPinYds: preShotDistanceYds,
      nextShotNumber: preShotNumber ?? cached.nextShotNumber,
    }
  }

  const currentHoleRecords = roundRecords.filter((record) => asNumber(record.Hole) === holeNumber - 1)
  if (currentHoleRecords.length === 0) {
    const cached = cachedTeeSnapshot({
      courseKey,
      roundId: activeRoundId,
      holeNumber,
      warnings,
    })
    return {
      ...cached,
      surface: preShotSurface ?? cached.surface,
      surfaceSource: preShotSurface ? 'currentRound' : cached.surfaceSource,
      distanceToPinYds: preShotDistanceYds,
      nextShotNumber: preShotNumber ?? cached.nextShotNumber,
    }
  }

  currentHoleRecords.sort((a, b) => recordSortValue(a) - recordSortValue(b))
  const currentRecord = currentHoleRecords[currentHoleRecords.length - 1]
  const currentShot = currentRecord === latestRecord
    ? latestShot
    : await buildShot(currentRecord, roundRecords, coordinateCourseId)
  const currentSurfaceRaw = asNumber(currentRecord.EndingSurface)
  const currentSurface = surfaceFromRaw(currentSurfaceRaw)
  const completedHoleShot = currentShot?.holeShot
  // 18 done (28 Dec: the ball in the bottom of the cup was read as a 2 ft putt, 7 in uphill).
  const strokesByHole = new Map<number, number>()
  if (holeNumber === 18 && !currentShot?.practice && finishingRecords(roundRecords).has(currentRecord)) {
    for (const record of roundRecords) {
      const [hole, stroke] = [asNumber(record.Hole), asNumber(record.HoleShot)]
      if (hole != null && stroke != null) strokesByHole.set(hole, Math.max(strokesByHole.get(hole) ?? 0, Math.round(stroke)))
    }
  }
  const fallbackNextShotNumber = completedHoleShot != null
    ? Math.max(1, Math.round(completedHoleShot) + 1)
    : currentHoleRecords.length + 1

  return {
    courseKey,
    roundId: activeRoundId,
    holeNumber,
    ballLocalYds: currentShot?.endLocalYds ?? null,
    ballSource: currentShot?.endLocalYds
      ? currentShot.positionQuality === 'provisional' ? 'world-provisional' : 'currentRound'
      : 'unavailable',
    surface: preShotSurface ?? currentSurface,
    surfaceSource: preShotSurface || currentSurface ? 'currentRound' : 'unavailable',
    distanceToPinYds: preShotDistanceYds ?? currentShot?.distanceToPinYds ?? null,
    nextShotNumber: preShotNumber ?? fallbackNextShotNumber,
    latestShot,
    latestShotKey: latestShot?.key ?? null,
    warnings,
    observedAt: new Date().toISOString(),
    ...(strokesByHole.size ? { roundFinished: {
      strokes: [...strokesByHole.values()].reduce((sum, value) => sum + value, 0), holes: strokesByHole.size } } : {}),
  }
}

export const connectToBrowserGsproCourseState = ({
  onSnapshot,
  onStatusChange,
  onError,
}: {
  onSnapshot: (snapshot: BrowserGsproCourseSnapshot) => void
  onStatusChange?: (status: BrowserGsproCourseStatus) => void
  onError?: (error: unknown) => void
}): BrowserGsproCourseConnection => {
  const handle = preparedStateHandle
  if (!handle) throw new Error('GSPro course-state access was not prepared.')

  let disconnected = false
  let busy = false
  let consecutiveFailures = 0
  let errorReported = false
  let lastRoundSignature = ''
  let lastLogSignature = ''
  let lastTurnVersion = ""
  let lastGoodLogTail = ''
  let logHoleBoundary: LogHoleBoundary | null = null

  onStatusChange?.('connecting')

  const poll = async () => {
    const roundFile = await readOptionalFile(handle, CURRENT_ROUND_FILE)
    if (!roundFile) throw new Error('currentRound.dat is unavailable in the selected GSPro state folder.')

    // GSPro 4's log is written all the time, so it is read on its own and
    // never makes the round file be read again.
    // A companion from before it was served says no; ask again once a minute.
    if (Date.now() >= playerLogAskAgainAt) {
      void readOptionalFile(handle, PLAYER_LOG_FILE).then((file) => {
        if (!file) playerLogAskAgainAt = Date.now() + PLAYER_LOG_RETRY_MS
        return readPlayerLog(file)
      })
    }
    const logFile = await readOptionalFile(handle, OUTPUT_LOG_FILE)
    const roundSignature = `${roundFile.size}:${roundFile.lastModified}`
    const logSignature = logFile ? `${logFile.size}:${logFile.lastModified}` : 'missing'
    // The turn log, a new link or a tapped player pill all change whose ball is followed.
    const turnVersion = `${turnLogVersion()}:${playerLinksVersion()}:${upPlayerHintVersion()}:${mulliganVersion()}`
    if (roundSignature === lastRoundSignature && logSignature === lastLogSignature && turnVersion === lastTurnVersion) return

    const roundTextPromise = roundFile.text()
    const logTailPromise = logFile
      ? outputLogTail(logFile).then((tail) => {
          lastGoodLogTail = tail
          return tail
        })
      : Promise.resolve(lastGoodLogTail)

    const [roundText, logTail] = await Promise.all([roundTextPromise, logTailPromise])
    const logSize = logFile?.size ?? 0
    logHoleBoundary = advanceLogHoleBoundary(logHoleBoundary, latestRecordIdentity(roundText), logSize)
    const logHoleIsFresh = logHoleMarkerIsFresh(
      logHoleBoundary,
      Math.max(0, logSize - OUTPUT_LOG_TAIL_BYTES),
      parseOutputLogHoleState(logTail).markerIndex,
    )
    const snapshot = await buildSnapshot(roundText, logTail, loadLastSelectedCourseId(), logHoleIsFresh)
    if (disconnected) return

    lastRoundSignature = roundSignature
    lastLogSignature = logSignature
    lastTurnVersion = turnVersion
    consecutiveFailures = 0
    errorReported = false
    // Stays "following": the header said "waiting for a round" all round long (Brian, 23 Dec).
    onStatusChange?.(snapshot.holeNumber == null ? 'waiting' : 'received-state')
    onSnapshot(snapshot)
  }

  const runPoll = () => {
    if (disconnected || busy) return
    busy = true
    void poll()
      .catch((error) => {
        consecutiveFailures += 1
        console.warn('[Browser GSPro course state] read failed; will retry', error)
        if (consecutiveFailures >= ERROR_REPORT_THRESHOLD && !errorReported) {
          errorReported = true
          onStatusChange?.('error')
          onError?.(error)
        }
      })
      .finally(() => {
        busy = false
      })
  }

  // "Which one is you?" answered (or claims refreshed): read the round again even if it hasn't changed.
  const onPlayersChanged = () => {
    lastRoundSignature = ''
    runPoll()
  }
  window.addEventListener(GSPRO_PLAYER_EVENT, onPlayersChanged)

  runPoll()
  const timer = window.setInterval(runPoll, POLL_INTERVAL_MS)

  return {
    disconnect: () => {
      if (disconnected) return
      disconnected = true
      window.removeEventListener(GSPRO_PLAYER_EVENT, onPlayersChanged)
      window.clearInterval(timer)
      onStatusChange?.('disconnected')
    },
  }
}
