import { reportStorageFull } from '../lib/storageFullReport'
import {
  getAllowedUserRecord,
  getCurrentLooperUser,
  getSupabaseClient,
  isSupabaseConfigured,
} from '../cloud/supabaseClient'
import { surfaceFromGsproRaw } from '../adapters/gsproSurfaceCodes'
import { decisionBasis, paperCostStrokes } from './decisionOptions'
import {
  loadArmedLiveClub,
  LIVE_CADDIE_ARMED_CLUB_UPDATED_EVENT,
  noteArmedLiveSpot,
  shownRecommendationBefore,
} from '../lib/liveClubAttribution'
import { loadLiveGsproRoundArchive, type ArchivedGsproCourseShot } from '../lib/liveGsproRoundArchive'
import {
  getActiveLocalUserId,
  LIVE_CADDIE_LINEAGE_STORAGE_KEY,
  persistWorkingCacheValueForActiveUser,
} from '../lib/localUserScope'
import { loadSavedSessions } from '../lib/sessions'
import { SITE_BUILD } from '../lib/siteBuild'
import { loadQuickBagPrior } from '../lib/quickBagStore'
import { buildLiveCaddieProfileSet } from './profileProvider'
import { applyQuickBagToProfileSet } from './quickBagProfiles'
import {
  LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT,
  LIVE_CADDIE_START_ROUND_EVENT,
  type LiveCaddieShotStateChangedDetail,
  type LiveCaddieStartRoundDetail,
} from './roundRuntime'
import { linkedRoundId } from '../lib/linkedRoundId'

/**
 * How long each pick took to appear (1 Dec). Live Caddie reports it when a shot's first
 * recommendation lands; the shot hit next carries it in its shot_attempt record, so the wait can be
 * measured on real rounds: `conditionsMs` is the wait for the wind and lie read, `recMs` the math.
 */
/**
 * `read` (2 Dec): what the companion's wind and lie read looked like when the pick was calculated,
 * to tell a read that fails from one that is slow. Statuses are the companion's own (READY,
 * UNAVAILABLE, ...); the times are how long its last read took, whole and by part.
 */
export type LivePickRead = {
  wind: string | null
  lie: string | null
  /** Did Live Caddie have a usable wind / lie when it calculated? */
  hadWind: boolean
  hadLie: boolean
  /** Companion reads that came back while waiting for this shot. */
  reads: number
  companionMs: number | null
  captureMs: number | null
  minimapMs: number | null
  windMs: number | null
  hudMs: number | null
  lieMs: number | null
}
export type LivePickTiming = { conditionsMs: number | null; recMs: number; totalMs: number; workers: number; read?: LivePickRead | null }
const pickTimings: (LivePickTiming & { notedAt: string })[] = []

export const noteLivePickTiming = (timing: LivePickTiming, notedAt = new Date().toISOString()) => {
  const whole = (value: number | null) => (value == null || !Number.isFinite(value) ? null : Math.round(value))
  pickTimings.push({
    conditionsMs: whole(timing.conditionsMs),
    recMs: whole(timing.recMs) ?? 0,
    totalMs: whole(timing.totalMs) ?? 0,
    workers: timing.workers,
    read: timing.read
      ? {
        ...timing.read,
        companionMs: whole(timing.read.companionMs), captureMs: whole(timing.read.captureMs), minimapMs: whole(timing.read.minimapMs),
        windMs: whole(timing.read.windMs), hudMs: whole(timing.read.hudMs), lieMs: whole(timing.read.lieMs),
      }
      : null,
    notedAt,
  })
  if (pickTimings.length > 24) pickTimings.splice(0, pickTimings.length - 24)
}

/** The pick that landed after the ball stopped (`fromIso`) and before the shot was hit (`toIso`). */
export const pickTimingBetween = (fromIso: string, toIso: string): LivePickTiming | null => {
  const from = Date.parse(fromIso), to = Date.parse(toIso)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null
  // The first one: later recalculations (another aim inspected) aren't the wait the player sat through.
  const found = pickTimings.find((timing) => {
    const at = Date.parse(timing.notedAt)
    return at >= from - 1000 && at <= to + 1000
  })
  if (!found) return null
  return { conditionsMs: found.conditionsMs, recMs: found.recMs, totalMs: found.totalMs, workers: found.workers, read: found.read ?? null }
}

/** The wind the pick used: read from GSPro, taken as calm because the round has none, or not read. */
/** `same-hole`: the pick used the last wind read on this hole (windAnchor.ts); no read for this shot agreed or differed yet. */
export type LiveShotWind = { mph: number; relativeFromDeg: number | null; basis: 'read' | 'same-hole' | 'band' | 'calm-round' | 'light-round' | 'not-read' }
const shotWinds: (LiveShotWind & { notedAt: string })[] = []

export const noteLiveShotWind = (wind: LiveShotWind, notedAt = new Date().toISOString()) => {
  const last = shotWinds[shotWinds.length - 1]
  if (last && last.mph === wind.mph && last.relativeFromDeg === wind.relativeFromDeg && last.basis === wind.basis && Date.parse(notedAt) - Date.parse(last.notedAt) < 1000) return
  shotWinds.push({
    mph: Math.round(wind.mph * 10) / 10,
    relativeFromDeg: wind.relativeFromDeg == null || !Number.isFinite(wind.relativeFromDeg) ? null : Math.round(wind.relativeFromDeg),
    basis: wind.basis,
    notedAt,
  })
  if (shotWinds.length > 48) shotWinds.splice(0, shotWinds.length - 48)
}

/** The latest wind Live Caddie had between the ball stopping (`fromIso`) and the shot (`toIso`). */
export const shotWindBetween = (fromIso: string, toIso: string): LiveShotWind | null => {
  const from = Date.parse(fromIso), to = Date.parse(toIso)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null
  for (let index = shotWinds.length - 1; index >= 0; index -= 1) {
    const at = Date.parse(shotWinds[index].notedAt)
    if (at >= from - 1000 && at <= to + 1000) {
      const { mph, relativeFromDeg, basis } = shotWinds[index]
      return { mph, relativeFromDeg, basis }
    }
  }
  return null
}

/**
 * What the pick was calculated from (7 Dec): the pin Looper used and where it came from, the
 * landing target, the heights, lie and conditions. Bluejack, 6 Dec: lob wedge off three tees, and
 * the saved round could not say which pin the engine had been given. Saved with the shot that is
 * hit next, so a bad pick can be replayed exactly. Numbers only: no screenshots, no bag.
 */
export type LivePickInputs = Record<string, unknown>
const pickInputs: { inputs: LivePickInputs; notedAt: string }[] = []

const trimNumbers = (value: unknown): unknown => {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 10) / 10 : null
  if (Array.isArray(value)) return value.map(trimNumbers)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, trimNumbers(inner)]))
  }
  return value ?? null
}

export const noteLivePickInputs = (inputs: LivePickInputs, notedAt = new Date().toISOString()) => {
  pickInputs.push({ inputs: trimNumbers(inputs) as LivePickInputs, notedAt })
  if (pickInputs.length > 24) pickInputs.splice(0, pickInputs.length - 24)
}

/** The latest one: the inputs behind the pick that was on screen when the shot was hit. */
export const pickInputsBetween = (fromIso: string, toIso: string): LivePickInputs | null => {
  const from = Date.parse(fromIso), to = Date.parse(toIso)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null
  for (let index = pickInputs.length - 1; index >= 0; index -= 1) {
    const at = Date.parse(pickInputs[index].notedAt)
    if (at >= from - 1000 && at <= to + 1000) return pickInputs[index].inputs
  }
  return null
}

/**
 * Test mode (Brian, 5 Dec): a putt's rise or fall, ball to hole, in inches, from both sources:
 * the green map (what the card shows first) and GSPro's own files. Saved with the putt so the two
 * can be compared with what GSPro's records show once the ball is holed, before the order changes.
 */
export type LivePuttRise = { mapIn: number | null; gsproIn: number | null; shown: 'green map' | 'GSPro' | 'Muni' | null; lengthFt: number | null }
const puttRises: (LivePuttRise & { notedAt: string })[] = []
const tenth = (value: number | null) => (value == null || !Number.isFinite(value) ? null : Math.round(value * 10) / 10)

export const noteLivePuttRise = (rise: LivePuttRise, notedAt = new Date().toISOString()) => {
  const next = { mapIn: tenth(rise.mapIn), gsproIn: tenth(rise.gsproIn), shown: rise.shown, lengthFt: tenth(rise.lengthFt), notedAt }
  const last = puttRises[puttRises.length - 1]
  if (last && last.mapIn === next.mapIn && last.gsproIn === next.gsproIn && last.shown === next.shown && last.lengthFt === next.lengthFt) return
  puttRises.push(next)
  if (puttRises.length > 48) puttRises.splice(0, puttRises.length - 48)
}

/** The latest rise Live Caddie had for the putt between the ball stopping (`fromIso`) and the putt (`toIso`). */
export const puttRiseBetween = (fromIso: string, toIso: string): LivePuttRise | null => {
  const from = Date.parse(fromIso), to = Date.parse(toIso)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null
  for (let index = puttRises.length - 1; index >= 0; index -= 1) {
    const at = Date.parse(puttRises[index].notedAt)
    if (at >= from - 1000 && at <= to + 1000) {
      const { mapIn, gsproIn, shown, lengthFt } = puttRises[index]
      return { mapIn, gsproIn, shown, lengthFt }
    }
  }
  return null
}

/**
 * What happened when Looper went to aim GSPro for a shot (Arm, or a chip's Aim button): the
 * aim was seen where Looper clicked, clicked but not seen, seen somewhere else, or not sent
 * (and why). Saved with the shot so "did the player use Auto Aim?" has an answer (2 Dec 2026).
 */
export type LiveShotAutoAim = {
  outcome: 'aimed' | 'clicked-unverified' | 'clicked-mismatch' | 'not-sent'
  /** every-shot: Settings → Aim for me → Every shot aimed Looper's pick with no Arm (21 Dec). */
  kind: 'full-shot' | 'chip' | 'every-shot'
  /** The companion's or Looper's short reason when it wasn't a clean aim. */
  reason: string | null
  /** The companion's own words for a miss: which dot it couldn't find, or pixel numbers. Never a picture. */
  detail?: string
  /** How many times Looper went to aim for this shot. */
  attempts: number
}
const autoAims: (Omit<LiveShotAutoAim, 'attempts'> & { notedAt: string })[] = []

export const noteLiveAutoAim = (aim: Omit<LiveShotAutoAim, 'attempts'>, notedAt = new Date().toISOString()) => {
  autoAims.push({ outcome: aim.outcome, kind: aim.kind, reason: aim.reason ? aim.reason.slice(0, 80) : null, ...(aim.detail ? { detail: aim.detail.slice(0, 220) } : {}), notedAt })
  if (autoAims.length > 48) autoAims.splice(0, autoAims.length - 48)
}

/** The last aim Looper made between the ball stopping (`fromIso`) and the shot (`toIso`), or null when it never went to aim. */
export const autoAimBetween = (fromIso: string, toIso: string): LiveShotAutoAim | null => {
  const from = Date.parse(fromIso), to = Date.parse(toIso)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null
  const during = autoAims.filter((aim) => {
    const at = Date.parse(aim.notedAt)
    return at >= from - 1000 && at <= to + 1000
  })
  const last = during[during.length - 1]
  return last ? { outcome: last.outcome, kind: last.kind, reason: last.reason, ...(last.detail ? { detail: last.detail } : {}), attempts: during.length } : null
}

export type LiveCaddieLineageRecordType =
  | 'round'
  | 'state'
  | 'decision'
  | 'shot_spec'
  | 'shot_attempt'
  | 'shot_outcome'

export type LiveCaddieLineageRecord = {
  id: string
  lineageRoundId: string
  recordType: LiveCaddieLineageRecordType
  createdAt: string
  supersedesId: string | null
  stateId: string | null
  decisionId: string | null
  shotSpecId: string | null
  attemptId: string | null
  outcomeId: string | null
  gsproRoundId: number | null
  gsproShotId: string | null
  payload: Record<string, unknown>
  /** Multiplayer phase 2: a linked player's account, when the record is about their ball. */
  ownerUserId?: string
}

// Whose ball the records are about now (multiplayer phase 2): a linked player, or null for this account.
let lineagePlayer: { userId: string; playerKey: string } | null = null
export const setLineagePlayer = (player: { userId: string; playerKey: string } | null) => { lineagePlayer = player }
// The spot on screen now. With two players up in turn, going back to a ball already recorded adds no
// new spot, so the newest one is the other player's (23 Dec: the host's 9i saved on the guest's spot).
let currentSpotId: string | null = null

export type LiveCaddieLineageStore = {
  version: 1
  activeRoundId: string | null
  records: LiveCaddieLineageRecord[]
}

/**
 * The browser keeps only the recent records: the cloud copy is the real one.
 * 4000 records (twice: the working copy and the per-user safety copy) filled a
 * browser's storage on 14 Nov, and every record after that was lost.
 */
const MAX_LOCAL_RECORDS = 1200
/** When the browser refuses a save, keep this many and try once more. */
const TRIMMED_LOCAL_RECORDS = 300
const ARCHIVE_RECONCILE_MS = 1000
const CLOUD_FLUSH_DELAY_MS = 250
const BASELINE_FIRST_SHOT_RACE_TOLERANCE_MS = 2000

const emptyStore = (): LiveCaddieLineageStore => ({
  version: 1,
  activeRoundId: null,
  records: [],
})

const uuid = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16)
    const value = character === 'x' ? random : (random & 0x3) | 0x8
    return value.toString(16)
  })
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/**
 * GSPro's surface codes, from the confirmed table the rest of Live Caddie uses.
 * This list had its own copy that still called code 3 sand: every deep-rough
 * shot between 30 Oct and 28 Nov was recorded as a sand shot.
 */
const rawSurfaceLabel = (value: number | null | undefined) =>
  surfaceFromGsproRaw(value ?? null)

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

/**
 * When the browser's storage refuses the store, the page carries on with this
 * copy (for the same signed-in player) so records keep linking up.
 */
let storeInMemory: { userId: string | null; store: LiveCaddieLineageStore } | null = null

export const loadLiveCaddieLineageStore = (): LiveCaddieLineageStore => {
  if (typeof window === 'undefined') return emptyStore()
  if (storeInMemory && storeInMemory.userId === getActiveLocalUserId()) {
    return { ...storeInMemory.store, records: [...storeInMemory.store.records] }
  }
  try {
    const raw = window.localStorage.getItem(LIVE_CADDIE_LINEAGE_STORAGE_KEY)
    if (!raw) return emptyStore()
    const parsed = JSON.parse(raw) as Partial<LiveCaddieLineageStore>
    if (parsed.version !== 1 || !Array.isArray(parsed.records)) return emptyStore()
    const records = parsed.records.flatMap((record): LiveCaddieLineageRecord[] => {
      if (!record || typeof record !== 'object') return []
      const candidate = record as Partial<LiveCaddieLineageRecord>
      const payload = asRecord(candidate.payload)
      if (
        typeof candidate.id !== 'string'
        || typeof candidate.lineageRoundId !== 'string'
        || typeof candidate.recordType !== 'string'
        || typeof candidate.createdAt !== 'string'
        || !payload
      ) return []
      if (!['round', 'state', 'decision', 'shot_spec', 'shot_attempt', 'shot_outcome'].includes(candidate.recordType)) {
        return []
      }
      return [{
        id: candidate.id,
        lineageRoundId: candidate.lineageRoundId,
        recordType: candidate.recordType as LiveCaddieLineageRecordType,
        createdAt: candidate.createdAt,
        supersedesId: typeof candidate.supersedesId === 'string' ? candidate.supersedesId : null,
        stateId: typeof candidate.stateId === 'string' ? candidate.stateId : null,
        decisionId: typeof candidate.decisionId === 'string' ? candidate.decisionId : null,
        shotSpecId: typeof candidate.shotSpecId === 'string' ? candidate.shotSpecId : null,
        attemptId: typeof candidate.attemptId === 'string' ? candidate.attemptId : null,
        outcomeId: typeof candidate.outcomeId === 'string' ? candidate.outcomeId : null,
        gsproRoundId: finite(candidate.gsproRoundId) ? candidate.gsproRoundId : null,
        gsproShotId: typeof candidate.gsproShotId === 'string' ? candidate.gsproShotId : null,
        payload,
        // Lost here until 23 Dec: after a reload a linked player's records were sent as this account's own.
        ...(typeof candidate.ownerUserId === 'string' && candidate.ownerUserId ? { ownerUserId: candidate.ownerUserId } : {}),
      }]
    })
    return {
      version: 1,
      activeRoundId: typeof parsed.activeRoundId === 'string' ? parsed.activeRoundId : null,
      records: records.slice(-MAX_LOCAL_RECORDS),
    }
  } catch {
    return emptyStore()
  }
}

const saveStore = (store: LiveCaddieLineageStore) => {
  if (typeof window === 'undefined') return
  if (store.records.length > MAX_LOCAL_RECORDS) {
    store.records = store.records.slice(-MAX_LOCAL_RECORDS)
  }
  const write = (records: LiveCaddieLineageRecord[]) => {
    const serialized = JSON.stringify({ ...store, records })
    window.localStorage.setItem(LIVE_CADDIE_LINEAGE_STORAGE_KEY, serialized)
    persistWorkingCacheValueForActiveUser(LIVE_CADDIE_LINEAGE_STORAGE_KEY, serialized)
  }
  try {
    write(store.records)
    storeInMemory = null
    return
  } catch {
    // Full: drop the old records (they are in the cloud) and try once more.
  }
  try {
    window.localStorage.removeItem(LIVE_CADDIE_LINEAGE_STORAGE_KEY)
    persistWorkingCacheValueForActiveUser(LIVE_CADDIE_LINEAGE_STORAGE_KEY, null)
    store.records = store.records.slice(-TRIMMED_LOCAL_RECORDS)
    write(store.records)
    storeInMemory = null
    return
  } catch (error) {
    if (!storeInMemory) {
      console.warn('[Live Caddie lineage] browser storage is full; records go to the cloud and are kept in this page.', error)
      reportStorageFull('lineage')
    }
  }
  storeInMemory = { userId: getActiveLocalUserId(), store: { ...store, records: [...store.records] } }
}

const newestRecord = (
  store: LiveCaddieLineageStore,
  predicate: (record: LiveCaddieLineageRecord) => boolean,
) => {
  for (let index = store.records.length - 1; index >= 0; index -= 1) {
    const record = store.records[index]
    if (predicate(record)) return record
  }
  return null
}

const activeRecords = (store: LiveCaddieLineageStore) =>
  store.activeRoundId
    ? store.records.filter((record) => record.lineageRoundId === store.activeRoundId)
    : []

const archivePhysicalKeys = () => loadLiveGsproRoundArchive().rounds.flatMap(
  (round) => round.shots.map((shot) => shot.key),
)

const pendingCloud = new Map<string, LiveCaddieLineageRecord>()
let cloudTimer: number | null = null

type CloudAttemptRow = Readonly<{ id: string; gspro_round_id: number | null; gspro_shot_id: string | number | null }>

/**
 * Shot attempts the cloud already has for the same GSPro shot under another id: a page reload that
 * couldn't keep the local records (browser storage full) makes them again with new ids. Sending
 * them failed with 409 and then retried every record one at a time, on every page load (Brian's
 * console, 8 Dec). They are dropped before sending; the cloud keeps its own.
 */
export const dropCloudDuplicateAttempts = (
  records: readonly LiveCaddieLineageRecord[],
  cloud: readonly CloudAttemptRow[],
): LiveCaddieLineageRecord[] => {
  const cloudIdFor = new Map(cloud.map((row) => [`${row.gspro_round_id}:${row.gspro_shot_id}`, row.id]))
  return records.filter((record) => {
    if (record.recordType !== 'shot_attempt' || record.gsproRoundId == null || record.gsproShotId == null) return true
    const cloudId = cloudIdFor.get(`${record.gsproRoundId}:${record.gsproShotId}`)
    return cloudId == null || cloudId === record.id
  })
}

/**
 * One attempt per GSPro shot in what is sent: the cloud allows one, and a second one in the same send
 * refused the whole lot (23 Dec). The first is the real one.
 */
export const oneAttemptPerShot = (records: readonly LiveCaddieLineageRecord[]): LiveCaddieLineageRecord[] => {
  const seen = new Set<string>()
  return records.filter((record) => {
    if (record.recordType !== 'shot_attempt' || record.gsproRoundId == null || record.gsproShotId == null) return true
    const key = `${record.ownerUserId ?? ''}:${record.gsproRoundId}:${record.gsproShotId}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const syncRecordsToCloud = async (records: readonly LiveCaddieLineageRecord[]) => {
  if (!isSupabaseConfigured() || records.length === 0) return
  const user = await getCurrentLooperUser()
  if (!user) return
  const allowed = await getAllowedUserRecord(user)
  if (!allowed) return
  const client = await getSupabaseClient()
  const row = (record: LiveCaddieLineageRecord) => ({
    id: record.id,
    user_id: record.ownerUserId ?? user.id,
    lineage_round_id: record.lineageRoundId,
    record_type: record.recordType,
    created_at: record.createdAt,
    supersedes_id: record.supersedesId,
    state_id: record.stateId,
    decision_id: record.decisionId,
    shot_spec_id: record.shotSpecId,
    attempt_id: record.attemptId,
    outcome_id: record.outcomeId,
    // A linked player's records carry their account's number for the round, as their shots do.
    gspro_round_id: record.ownerUserId && record.ownerUserId !== user.id && typeof record.gsproRoundId === 'number'
      ? linkedRoundId(user.id, record.gsproRoundId)
      : record.gsproRoundId,
    gspro_shot_id: record.gsproShotId,
    payload: record.payload,
  })
  let own = oneAttemptPerShot(records.filter((record) => !record.ownerUserId || record.ownerUserId === user.id))
  // A linked player's records (multiplayer phase 2): this account may add them, not read them back,
  // so a record sent twice is skipped, not rewritten.
  const linked = records.filter((record) => record.ownerUserId && record.ownerUserId !== user.id)
  const attemptRounds = [...new Set(own
    .filter((record) => record.recordType === 'shot_attempt' && record.gsproRoundId != null && record.gsproShotId != null)
    .map((record) => record.gsproRoundId as number))]
  if (attemptRounds.length > 0) {
    const existing = await client.from<CloudAttemptRow>('live_caddie_lineage_records')
      .select('id,gspro_round_id,gspro_shot_id')
      .eq('user_id', user.id)
      .eq('record_type', 'shot_attempt')
      .in('gspro_round_id', attemptRounds)
      // Changes nothing in the answer (every attempt has a shot), but without it Postgres can't use the
      // one-attempt-per-shot index and reads every record the player has (23 Dec: 1.4 s a time).
      .not('gspro_shot_id', 'is', null)
    // If the check fails, send everything: the 409 path below still drops duplicates.
    if (!existing.error && Array.isArray(existing.data)) {
      own = dropCloudDuplicateAttempts(own, existing.data)
    }
  }
  if (own.length) {
    const result = await client.from<unknown>('live_caddie_lineage_records').upsert(own.map(row), { onConflict: 'id' })
    if (result.error) throw new Error(result.error.message)
  }
  if (linked.length) {
    // A plain insert, never an upsert: "on conflict" makes Postgres ask for read access to the row, which
    // this account doesn't have, and every linked record was refused (23 Dec, 27 of 27 tries).
    const result = await client.from<unknown>('live_caddie_lineage_records').insert(linked.map(row))
    if (result.error && !isAlreadySavedError(result.error.message)) throw new Error(result.error.message)
    if (result.error && linked.length > 1) {
      for (const record of linked) {
        const single = await client.from<unknown>('live_caddie_lineage_records').insert([row(record)])
        if (single.error && !isAlreadySavedError(single.error.message)) throw new Error(single.error.message)
      }
    }
  }
}

/** This very record (its id) is in the cloud already: it was sent before. */
export const isAlreadySavedError = (message: string) => /live_caddie_lineage_records_pkey/.test(message)

/** The cloud already has an attempt for this GSPro shot (saved under another id, e.g. before a reload). */
export const isDuplicateShotAttemptError = (error: unknown) =>
  /live_caddie_lineage_attempt_gspro_shot_unique/.test(error instanceof Error ? error.message : String(error))

/** Records in one send, so a backlog goes up in small pieces. */
export const CLOUD_BATCH_RECORDS = 200
const CLOUD_RETRY_MS = 5000
const CLOUD_RETRY_MAX_MS = 5 * 60 * 1000
/** Wait longer after each failure in a row, so a database in trouble isn't pushed further down. */
export const cloudRetryDelayMs = (failures: number) =>
  Math.min(CLOUD_RETRY_MAX_MS, CLOUD_RETRY_MS * 2 ** Math.max(0, failures - 1))

let cloudBusy = false
let cloudFailures = 0

const scheduleCloudFlush = () => {
  if (cloudTimer != null || cloudBusy || pendingCloud.size === 0 || typeof window === 'undefined') return
  cloudTimer = window.setTimeout(() => void flushCloud(), cloudFailures > 0 ? cloudRetryDelayMs(cloudFailures) : CLOUD_FLUSH_DELAY_MS)
}

/**
 * One send at a time. Until 23 Dec each new record could start another while the last was still going,
 * every one with the whole backlog in it: one browser took the database down for everyone.
 */
const flushCloud = async () => {
  cloudTimer = null
  if (cloudBusy) return
  const batch = [...pendingCloud.values()].slice(0, CLOUD_BATCH_RECORDS)
  if (batch.length === 0) return
  cloudBusy = true
  try {
    await syncRecordsToCloud(batch)
    batch.forEach((record) => pendingCloud.delete(record.id))
    cloudFailures = 0
  } catch (error) {
    // One duplicate shot attempt used to fail the whole batch, every 5 s, for the
    // rest of the page: nothing else reached the cloud (Brian, 5 Dec). Send the
    // batch one record at a time and drop only the duplicates, which the cloud has.
    let failed = !isDuplicateShotAttemptError(error)
    if (failed) {
      console.warn('[Live Caddie lineage] cloud sync failed; local lineage retained.', error)
    } else {
      for (const record of batch) {
        try {
          await syncRecordsToCloud([record])
          pendingCloud.delete(record.id)
        } catch (single) {
          if (isDuplicateShotAttemptError(single)) pendingCloud.delete(record.id)
          else { failed = true; break } // the cloud itself is in trouble: wait, don't go through the rest
        }
      }
    }
    cloudFailures = failed ? cloudFailures + 1 : 0
  } finally {
    cloudBusy = false
    scheduleCloudFlush()
  }
}

const queueCloudRecord = (record: LiveCaddieLineageRecord) => {
  pendingCloud.set(record.id, record)
  scheduleCloudFlush()
}

const STAMPED_RECORDS = new Set<string>(['decision', 'shot_spec', 'shot_attempt'])

// The sim Live Caddie is beside, stamped on every record (Brian, 8 Dec: save and tag everything,
// filter by sim later). Muni records don't always carry a round id to join to its tagged round.
let lineageSim: 'gspro' | 'muni' | 'other' = 'gspro'
export const setLineageSim = (sim: 'gspro' | 'muni' | 'other') => { lineageSim = sim }

const appendRecord = (
  store: LiveCaddieLineageStore,
  input: Omit<LiveCaddieLineageRecord, 'id'> & { id?: string },
) => {
  const record: LiveCaddieLineageRecord = {
    ...input,
    // Picks and locked-in shots carry the site build that made them, so a change to the
    // caddie can be judged by the shots hit before and after it.
    payload: {
      sim: lineageSim,
      ...input.payload,
      ...(STAMPED_RECORDS.has(input.recordType) ? { siteBuild: SITE_BUILD } : {}),
    },
    id: input.id ?? uuid(),
    ...(lineagePlayer && !input.ownerUserId ? {
      ownerUserId: lineagePlayer.userId,
      payload: { ...(STAMPED_RECORDS.has(input.recordType) ? { ...input.payload, siteBuild: SITE_BUILD } : input.payload), linkedPlayerKey: lineagePlayer.playerKey },
    } : {}),
  }
  store.records.push(record)
  // Cloud first: a browser that refuses the local save must not lose the record.
  queueCloudRecord(record)
  saveStore(store)
  return record
}

const createRound = (
  store: LiveCaddieLineageStore,
  createdAt: string,
  source: 'manual-start' | 'implicit-resume',
  baselinePhysicalKeys = archivePhysicalKeys(),
) => {
  const lineageRoundId = uuid()
  store.activeRoundId = lineageRoundId
  appendRecord(store, {
    id: lineageRoundId,
    lineageRoundId,
    recordType: 'round',
    createdAt,
    supersedesId: null,
    stateId: null,
    decisionId: null,
    shotSpecId: null,
    attemptId: null,
    outcomeId: null,
    gsproRoundId: null,
    gsproShotId: null,
    payload: {
      source,
      startedAt: createdAt,
      baselinePhysicalKeys,
    },
  })
  return lineageRoundId
}

/** The active record round is the manual start begun at `startedAt`. */
const isActiveManualStart = (store: LiveCaddieLineageStore, startedAt: string) => {
  if (!store.activeRoundId) return false
  const round = store.records.find((record) => (
    record.id === store.activeRoundId && record.recordType === 'round'
  ))
  return round?.payload.source === 'manual-start' && round.payload.startedAt === startedAt
}

const ensureActiveRound = (store: LiveCaddieLineageStore, createdAt = new Date().toISOString()) =>
  store.activeRoundId ?? createRound(store, createdAt, 'implicit-resume')

const readUiSurface = () => {
  if (typeof document === 'undefined') return null
  const spans = document.querySelectorAll<HTMLElement>('.live-caddie-secondary-context span')
  for (const span of spans) {
    const match = span.textContent?.trim().match(/^Shot\s+\d+\s*[·-]\s*(.+)$/i)
    if (match?.[1]) return match[1].trim().toLowerCase()
  }
  return null
}

const readUiExpectedCarry = () => {
  if (typeof document === 'undefined') return null
  const rows = document.querySelectorAll<HTMLElement>('.live-shot-stat-grid > div')
  for (const row of rows) {
    const label = row.querySelector('span')?.textContent?.trim().toLowerCase()
    if (label !== 'carry') continue
    const value = row.querySelector('strong')?.textContent?.match(/-?\d+(?:\.\d+)?/)
    if (!value) return null
    const parsed = Number(value[0])
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

const readUiAimOffset = () => {
  if (typeof document === 'undefined') return null
  const text = document.querySelector<HTMLElement>('.live-aim-hero')?.textContent?.trim() ?? ''
  if (/center line/i.test(text)) return 0
  const match = text.match(/(\d+(?:\.\d+)?)\s*yd\s*(left|right)/i)
  if (!match) return null
  const yards = Number(match[1])
  if (!Number.isFinite(yards)) return null
  return match[2].toLowerCase() === 'left' ? -yards : yards
}

/**
 * The club's stock carry as Live Caddie's engine sees it: range shots with the Quick Bag
 * underneath (aimOptimization does the same). Overnight fix, 6 Dec 2026: without the Quick Bag,
 * clubs the player hasn't hit on the range had no stock carry, so 168 of 212 locked-in picks of
 * starting-bag clubs in 10 days saved none (Woodhaven HD hole 2 tee, 6 Dec: Driver locked in
 * with 240 yd on the card, saved with no stock carry).
 */
const profileStockCarry = (club: string | null) => {
  if (!club) return null
  const nowMs = Date.now()
  const profile = applyQuickBagToProfileSet(
    buildLiveCaddieProfileSet(loadSavedSessions(), nowMs),
    loadQuickBagPrior(),
  ).clubs.find((candidate) => candidate.club === club)
  return profile && finite(profile.stock_carry_yds) ? profile.stock_carry_yds : null
}

const decisionFingerprint = (payload: Record<string, unknown>) => JSON.stringify({
  stateId: payload.stateId,
  recommendedClub: payload.recommendedClub,
  recommendedStockCarryYds: payload.recommendedStockCarryYds,
  recommendedExpectedStrokes: payload.recommendedExpectedStrokes ?? null,
  modeledSurface: payload.modeledSurface,
})

const handleArmedClubChanged = () => {
  window.setTimeout(() => {
    const armed = loadArmedLiveClub()
    if (!armed) return
    const store = loadLiveCaddieLineageStore()
    const lineageRoundId = ensureActiveRound(store, armed.armedAt)
    // A spot rebuilt for a shot already hit ('gspro-inferred-pre', usually the
    // holing putt) is written after the next tee's spot, so it is the newest
    // record but never where the ball is now. Picks on the next tee were saved
    // on it: 24 tee picks in 30 days sat on the last hole's green, under 2 yd out.
    const currentState = newestRecord(store, (record) => (
      record.id === currentSpotId && record.lineageRoundId === lineageRoundId
    )) ?? newestRecord(
      store,
      (record) => record.lineageRoundId === lineageRoundId
        && record.recordType === 'state'
        && record.payload.source !== 'gspro-inferred-pre',
    )
    if (!currentState) return

    const modeledSurface = readUiSurface()
    if (modeledSurface === 'green') return
    // Which spot the club is for, so the round archive puts it only on a shot from that hole
    // (overnight fix, 9 Dec). Not for a spot on a green: Live Caddie may still be showing the last
    // putt while the player locks in a club for the next tee.
    if (currentState.payload.surface !== 'green') {
      noteArmedLiveSpot(armed.armedAt, {
        holeNumber: finite(currentState.payload.holeNumber) ? currentState.payload.holeNumber : null,
        nextShotNumber: finite(currentState.payload.nextShotNumber) ? currentState.payload.nextShotNumber : null,
        roundId: finite(currentState.payload.roundId) ? currentState.payload.roundId : null,
      })
    }
    // The card's numbers are for the club locked in (#301); when that is Looper's pick, its
    // stock carry is the pick's, exactly as shown.
    const recommendedStockCarryYds = armed.recommendedClub != null
      && armed.club === armed.recommendedClub
      && finite(armed.intent?.stockCarryYds)
      ? armed.intent.stockCarryYds
      : profileStockCarry(armed.recommendedClub)
    // Caddie vs you: the engine's expected strokes for its pick and the
    // alternatives, so a club change can be priced later, not just named.
    const options = armed.intent?.options ?? null
    const recommendedOption = options?.find((option) => option.club === armed.recommendedClub) ?? null
    const decisionPayload: Record<string, unknown> = {
      stateId: currentState.id,
      recommendedClub: armed.recommendedClub,
      recommendedStockCarryYds,
      recommendedExpectedStrokes: recommendedOption?.expectedStrokes ?? null,
      recommendedCatastrophe: recommendedOption?.catastrophe ?? null,
      recommendedConfidence: recommendedOption?.confidence ?? null,
      decisionStrength: recommendedOption?.strength ?? null,
      modelBasis: decisionBasis(options),
      options,
      modeledSurface,
      capturedAtArm: true,
    }
    const fingerprint = decisionFingerprint(decisionPayload)
    const existingDecision = newestRecord(store, (record) => (
      record.lineageRoundId === lineageRoundId
      && record.recordType === 'decision'
      && record.stateId === currentState.id
      && record.payload.fingerprint === fingerprint
    ))
    const decision = existingDecision ?? appendRecord(store, {
      lineageRoundId,
      recordType: 'decision',
      createdAt: armed.armedAt,
      supersedesId: null,
      stateId: currentState.id,
      decisionId: null,
      shotSpecId: null,
      attemptId: null,
      outcomeId: null,
      gsproRoundId: stateGsproRoundId(currentState),
      gsproShotId: null,
      payload: {
        ...decisionPayload,
        fingerprint,
      },
    })

    const priorSpec = newestRecord(store, (record) => (
      record.lineageRoundId === lineageRoundId
      && record.recordType === 'shot_spec'
      && record.stateId === currentState.id
    ))
    const intent = armed.intent
    const modeledCarryYds = finite(intent?.modeledCarryYds)
      ? intent.modeledCarryYds
      : readUiExpectedCarry()
    const aimOffsetYds = finite(intent?.aimOffsetYds)
      ? intent.aimOffsetYds
      : readUiAimOffset()
    const stockCarryYds = finite(intent?.stockCarryYds)
      ? intent.stockCarryYds
      : profileStockCarry(armed.club)
    const variant = typeof intent?.variant === 'string' && intent.variant.trim()
      ? intent.variant.trim()
      : null
    const plannedCarryYds = finite(intent?.plannedCarryYds)
      ? intent.plannedCarryYds
      : intent == null && finite(stockCarryYds)
        ? stockCarryYds
        : null
    const carryAdjustmentFromStockYds = finite(stockCarryYds) && finite(plannedCarryYds)
      ? plannedCarryYds - stockCarryYds
      : null
    const armedOption = options?.find((option) => option.club === armed.club) ?? null
    const paperCost = paperCostStrokes(options, armed.club, armed.recommendedClub)
    appendRecord(store, {
      lineageRoundId,
      recordType: 'shot_spec',
      createdAt: armed.armedAt,
      supersedesId: priorSpec?.id ?? null,
      stateId: currentState.id,
      decisionId: decision.id,
      shotSpecId: null,
      attemptId: null,
      outcomeId: null,
      gsproRoundId: stateGsproRoundId(currentState),
      gsproShotId: null,
      payload: {
        stateId: currentState.id,
        decisionId: decision.id,
        club: armed.club,
        recommendedClub: armed.recommendedClub,
        variant,
        stockCarryYds,
        stockCarrySnapshotYds: stockCarryYds,
        plannedCarryYds,
        requestedCarryYds: plannedCarryYds,
        modeledCarryYds,
        /** Carry plus roll Looper modeled; the outcome's totalYards is what GSPro measured. */
        modeledTotalYds: finite(intent?.modeledTotalYds) ? intent.modeledTotalYds : null,
        carryAdjustmentFromStockYds,
        armedExpectedStrokes: armedOption?.expectedStrokes ?? null,
        armedCatastrophe: armedOption?.catastrophe ?? null,
        recommendedExpectedStrokes: recommendedOption?.expectedStrokes ?? null,
        /** Positive: the engine expected its own pick to do better by this much. */
        paperCostStrokes: paperCost,
        modelBasis: decisionBasis(options),
        yardageAdjustmentYds: carryAdjustmentFromStockYds,
        shotMode: variant,
        aimOffsetYds,
        // No intent: the club was armed before Looper had a pick on screen (the player's own choice,
        // nothing recommended). Saved as 'legacy-ui-fallback' until 1 Dec.
        intentSource: intent?.source ?? 'armed-before-pick',
        modeledSurface,
        modeledSurfaceSource: currentState.payload.surfaceSource ?? 'live-caddie',
        armedAt: armed.armedAt,
        status: 'armed',
      },
    })
  }, 0)
}

/**
 * One Live Caddie session can run across several GSPro rounds and the range
 * (27 Nov: Wildwood Green, Arcadia Bluffs, Cabot Cliffs, then the range, all in
 * one). Hole and shot numbers repeat in every round, so a record from another
 * round must never stand in for this shot's. A record with no round or course
 * (made before GSPro said which) is still allowed.
 */
const fromSameGsproRound = (
  record: LiveCaddieLineageRecord,
  shot: ArchivedGsproCourseShot,
) => {
  const recordRoundId = finite(record.gsproRoundId)
    ? record.gsproRoundId
    : finite(record.payload.roundId) ? record.payload.roundId : null
  if (recordRoundId != null && finite(shot.roundId) && recordRoundId !== shot.roundId) return false
  const recordCourseKey = typeof record.payload.courseKey === 'string' ? record.payload.courseKey : null
  if (recordCourseKey && shot.courseKey && recordCourseKey !== shot.courseKey) return false
  return true
}

const stateForPhysicalPreShot = (
  store: LiveCaddieLineageStore,
  shot: ArchivedGsproCourseShot,
  postState: LiveCaddieLineageRecord | null,
) => {
  const active = activeRecords(store)
  for (let index = active.length - 1; index >= 0; index -= 1) {
    const record = active[index]
    if (record.recordType !== 'state' || record.id === postState?.id) continue
    if (record.ownerUserId) continue // a linked player's ball, never this account's shot
    if (record.payload.holeNumber !== shot.holeNumber) continue
    if (!fromSameGsproRound(record, shot)) continue
    if (shot.holeShot != null && record.payload.nextShotNumber !== shot.holeShot) continue
    if (postState && record.createdAt > postState.createdAt) continue
    return record
  }
  return null
}

/**
 * No club armed: the recommendation Live Caddie had on screen when the shot was
 * hit, as a decision (capturedAtArm false), so the round still says "Looper said X".
 */
const shownDecisionForState = (
  store: LiveCaddieLineageStore,
  preState: LiveCaddieLineageRecord,
  observedAt: string,
): LiveCaddieLineageRecord | null => {
  if (!store.activeRoundId || preState.payload.surface === 'green') return null
  const existing = newestRecord(store, (record) => (
    record.lineageRoundId === store.activeRoundId
    && record.recordType === 'decision'
    && record.stateId === preState.id
    && madeForShot(record.createdAt, observedAt)
  ))
  if (existing) return existing
  // Only what was shown after the ball came to rest here, not the previous spot's pick.
  const preHole = preState.payload.holeNumber
  const shown = shownRecommendationBefore(
    observedAt, preState.createdAt, undefined, typeof preHole === 'number' ? preHole : null,
  )
  if (!shown) return null
  const options = shown.intent?.options ?? null
  const recommendedOption = options?.find((option) => option.club === shown.recommendedClub) ?? null
  const payload: Record<string, unknown> = {
    stateId: preState.id,
    recommendedClub: shown.recommendedClub,
    // The card's stock carry is for the club on screen, which can be an alternate the
    // player tapped to look at (30 Nov: a Driver pick saved with the 3H's 208 yd).
    // Use it only when the card showed the pick; otherwise the pick's own profile carry.
    recommendedStockCarryYds: shown.shownClub === shown.recommendedClub
      ? shown.intent?.stockCarryYds ?? null
      : profileStockCarry(shown.recommendedClub),
    recommendedExpectedStrokes: recommendedOption?.expectedStrokes ?? null,
    recommendedCatastrophe: recommendedOption?.catastrophe ?? null,
    recommendedConfidence: recommendedOption?.confidence ?? null,
    decisionStrength: recommendedOption?.strength ?? null,
    modelBasis: decisionBasis(options),
    options,
    modeledSurface: preState.payload.surface ?? null,
    capturedAtArm: false,
    shownAt: shown.seenAt,
  }
  return appendRecord(store, {
    lineageRoundId: store.activeRoundId,
    recordType: 'decision',
    createdAt: shown.seenAt,
    supersedesId: null,
    stateId: preState.id,
    decisionId: null,
    shotSpecId: null,
    attemptId: null,
    outcomeId: null,
    gsproRoundId: stateGsproRoundId(preState),
    gsproShotId: null,
    payload: { ...payload, fingerprint: decisionFingerprint(payload) },
  })
}

/**
 * An arm or a pick belongs to a shot only when it was made shortly before it: the same 30 minutes an
 * armed club lasts (liveGsproRoundArchive). A record round only ends at the next Start Round, and
 * its opening state ("manual-start:1:1") has no GSPro round, so without this an arm made there was
 * attached to every later first tee shot, range swings included (15 Dec: 37 shots in 8 days marked
 * armed from an arm 34 hours old on average, 6.5 days at most).
 */
const DECISION_MAX_AGE_MS = 30 * 60 * 1000
export const madeForShot = (createdAt: string, shotObservedAt: string) => {
  const made = Date.parse(createdAt)
  const hit = Date.parse(shotObservedAt)
  if (!Number.isFinite(made) || !Number.isFinite(hit)) return false
  return made <= hit + 1000 && hit - made <= DECISION_MAX_AGE_MS
}

const latestArmedSpecForState = (
  store: LiveCaddieLineageStore,
  stateId: string,
  shotObservedAt: string,
) => newestRecord(store, (record) => (
  record.lineageRoundId === store.activeRoundId
  && record.recordType === 'shot_spec'
  && record.stateId === stateId
  && record.payload.status === 'armed'
  && madeForShot(record.createdAt, shotObservedAt)
))

/** The GSPro round a state belongs to, for the picks and arms made on it (null before GSPro says). */
const stateGsproRoundId = (state: LiveCaddieLineageRecord | null): number | null => {
  if (!state) return null
  if (finite(state.gsproRoundId)) return state.gsproRoundId
  return finite(state.payload.roundId) ? state.payload.roundId : null
}

const stateDistanceYds = (state: LiveCaddieLineageRecord | null) => {
  const value = state?.payload.distanceToPinYds
  return finite(value) ? value : null
}

const orderedRoundShots = (shot: ArchivedGsproCourseShot) => {
  const round = loadLiveGsproRoundArchive().rounds.find((candidate) => candidate.roundId === shot.roundId)
  if (!round) return []
  return [...round.shots].sort((left, right) => {
    const globalDelta = (left.globalShotNumber ?? Number.MAX_SAFE_INTEGER)
      - (right.globalShotNumber ?? Number.MAX_SAFE_INTEGER)
    if (globalDelta !== 0) return globalDelta
    const holeDelta = left.holeNumber - right.holeNumber
    if (holeDelta !== 0) return holeDelta
    return (left.holeShot ?? Number.MAX_SAFE_INTEGER) - (right.holeShot ?? Number.MAX_SAFE_INTEGER)
  })
}

const puttingFactsForShot = (
  store: LiveCaddieLineageStore,
  shot: ArchivedGsproCourseShot,
  preState: LiveCaddieLineageRecord,
  postState: LiveCaddieLineageRecord | null,
) => {
  if (rawSurfaceLabel(shot.startingSurfaceRaw) !== 'green') return null

  const ordered = orderedRoundShots(shot)
  const shotIndex = ordered.findIndex((candidate) => candidate.key === shot.key)
  const priorPhysical = shotIndex > 0 ? ordered[shotIndex - 1] : null
  const holePutts = ordered.filter((candidate) => (
    candidate.holeNumber === shot.holeNumber
    && rawSurfaceLabel(candidate.startingSurfaceRaw) === 'green'
    && (candidate.globalShotNumber ?? Number.MAX_SAFE_INTEGER) <= (shot.globalShotNumber ?? Number.MAX_SAFE_INTEGER)
  ))
  const puttNumberOnHole = Math.max(1, holePutts.findIndex((candidate) => candidate.key === shot.key) + 1)
  const terminal = shot.isHoled || shot.isGimme
  const startDistanceToPinYds = stateDistanceYds(preState)
    ?? (priorPhysical?.distanceToPinYds ?? null)
    ?? shot.distanceToPinYds
  const endDistanceToPinYds = terminal
    ? 0
    : stateDistanceYds(postState) ?? shot.distanceToPinYds

  const firstPriorPuttingOutcome = activeRecords(store).find((record) => (
    record.recordType === 'shot_outcome'
    && record.payload.holeNumber === shot.holeNumber
    && record.gsproRoundId === shot.roundId
    && asRecord(record.payload.putting) != null
  ))
  const priorPutting = firstPriorPuttingOutcome ? asRecord(firstPriorPuttingOutcome.payload.putting) : null
  const greenEntryDistanceYds = finite(priorPutting?.greenEntryDistanceYds)
    ? priorPutting.greenEntryDistanceYds
    : startDistanceToPinYds

  return {
    puttNumberOnHole,
    greenEntryDistanceYds,
    startDistanceToPinYds,
    endDistanceToPinYds,
    holed: shot.isHoled,
    gimme: shot.isGimme,
    terminal,
    puttsTakenFromGreenEntry: terminal ? puttNumberOnHole : null,
    expectedStrokesBenchmark: null,
    expectedStrokesFromStart: null,
    expectedStrokesFromEnd: null,
    strokesGained: null,
  }
}

const createOutcome = (
  store: LiveCaddieLineageStore,
  attempt: LiveCaddieLineageRecord,
  shot: ArchivedGsproCourseShot,
  preState: LiveCaddieLineageRecord,
  postState: LiveCaddieLineageRecord | null,
) => {
  const terminal = shot.isHoled || shot.isGimme
  if (!postState && !terminal) return null

  const putting = puttingFactsForShot(store, shot, preState, postState)
  const latestExisting = newestRecord(store, (record) => (
    record.lineageRoundId === attempt.lineageRoundId
    && record.recordType === 'shot_outcome'
    && record.attemptId === attempt.id
  ))
  const outcomeFingerprint = JSON.stringify({
    postStateId: postState?.id ?? null,
    isHoled: shot.isHoled,
    isGimme: shot.isGimme,
    putting,
  })
  if (latestExisting?.payload.outcomeFingerprint === outcomeFingerprint) return latestExisting

  const outcomeId = uuid()
  return appendRecord(store, {
    id: outcomeId,
    lineageRoundId: attempt.lineageRoundId,
    recordType: 'shot_outcome',
    createdAt: postState?.createdAt ?? shot.observedAt,
    supersedesId: latestExisting?.id ?? null,
    stateId: postState?.id ?? null,
    decisionId: attempt.decisionId,
    shotSpecId: attempt.shotSpecId,
    attemptId: attempt.id,
    outcomeId,
    gsproRoundId: shot.roundId,
    gsproShotId: shot.shotId,
    payload: {
      outcomeFingerprint,
      attemptId: attempt.id,
      preStateId: attempt.stateId,
      postStateId: postState?.id ?? null,
      holeNumber: shot.holeNumber,
      holeShot: shot.holeShot,
      carryYards: shot.carryYards,
      totalYards: shot.totalYards,
      ballSpeedMph: shot.ballSpeedMph,
      verticalLaunchAngleDegrees: shot.verticalLaunchAngleDegrees,
      horizontalLaunchAngleDegrees: shot.horizontalLaunchAngleDegrees,
      totalSpinRpm: shot.totalSpinRpm,
      spinAxisDegrees: shot.spinAxisDegrees,
      startingSurfaceRaw: shot.startingSurfaceRaw,
      startingSurface: rawSurfaceLabel(shot.startingSurfaceRaw),
      endingSurfaceRaw: shot.endingSurfaceRaw,
      endingSurface: rawSurfaceLabel(shot.endingSurfaceRaw),
      distanceToPinYdsRaw: shot.distanceToPinYds,
      isHoled: shot.isHoled,
      isGimme: shot.isGimme,
      terminal,
      putting,
      completedAt: postState?.createdAt ?? shot.observedAt,
    },
  })
}

/**
 * Where the ball came to rest when no spot names this shot: the spot the next shot on the same hole
 * was played from (live or rebuilt). GSPro writes a hole's last shots together when the player
 * doesn't putt it out stroke by stroke (gimmes, auto-putt), so the approach, its putts and the next
 * tee arrive in the same second and Live Caddie never shows a "ball on the green" spot for the
 * approach. Its result was then never saved (overnight fix, 17 Dec 2026: 9 of 10 locked-in
 * approaches that finished on the green that day, 16 of 18 on 13-17 Dec, vs 2 of 26 elsewhere).
 */
const nextShotPreState = (
  store: LiveCaddieLineageStore,
  shot: ArchivedGsproCourseShot,
) => {
  if (shot.holeShot == null) return null
  const next = orderedRoundShots(shot).find((candidate) => (
    candidate.holeNumber === shot.holeNumber
    && candidate.holeShot != null
    && candidate.holeShot > shot.holeShot!
  ))
  if (!next) return null
  const state = stateForPhysicalPreShot(store, next, null)
  return state && state.lineageRoundId === store.activeRoundId ? state : null
}

/**
 * Shots this page has already made an attempt for. The browser keeps only the newest records, so in a
 * long record round (it ends only at the next Start Round) an old shot's attempt is dropped. It then
 * looked new, was made again, and pushed out the next one: every shot, every second, for as long as the
 * page was open, all of it sent to the cloud (23 Dec: up to 48 MB a send, the database down 25 minutes).
 */
const attemptedShots = new Set<string>()

const processPhysicalShot = (store: LiveCaddieLineageStore, shot: ArchivedGsproCourseShot) => {
  if (!store.activeRoundId) return
  const shotKey = `${store.activeRoundId}:${shot.roundId}:${shot.shotId}`
  const existingAttempt = newestRecord(store, (record) => (
    record.lineageRoundId === store.activeRoundId
    && record.recordType === 'shot_attempt'
    && record.gsproRoundId === shot.roundId
    && record.gsproShotId === shot.shotId
  ))
  const keyedPostState = newestRecord(store, (record) => (
    record.lineageRoundId === store.activeRoundId
    && record.recordType === 'state'
    && record.payload.latestShotKey === shot.key
  ))
  const postState = keyedPostState ?? (existingAttempt ? nextShotPreState(store, shot) : null)

  if (existingAttempt) {
    attemptedShots.add(shotKey)
    const preState = existingAttempt.stateId
      ? store.records.find((record) => record.id === existingAttempt.stateId) ?? null
      : null
    if (preState) createOutcome(store, existingAttempt, shot, preState, postState)
    return
  }

  if (attemptedShots.has(shotKey)) return

  const isPutt = rawSurfaceLabel(shot.startingSurfaceRaw) === 'green'
  // The archive writes inference synchronously after first seeing a physical shot.
  // For an unarmed non-putt, wait for that evaluation before creating the one
  // canonical attempt so the append-only record is never born without its
  // inference evidence. A classifier result with predictedClub=null is still
  // a completed evaluation and is persisted as such.
  if (!isPutt && shot.actualClub == null && shot.clubInference == null) return

  let preState = stateForPhysicalPreShot(store, shot, postState)
  if (!preState) {
    const ordered = orderedRoundShots(shot)
    const index = ordered.findIndex((candidate) => candidate.key === shot.key)
    const priorPhysical = index > 0 ? ordered[index - 1] : null
    const inferredStateId = uuid()
    preState = appendRecord(store, {
      id: inferredStateId,
      lineageRoundId: store.activeRoundId,
      recordType: 'state',
      createdAt: shot.observedAt,
      supersedesId: null,
      stateId: inferredStateId,
      decisionId: null,
      shotSpecId: null,
      attemptId: null,
      outcomeId: null,
      gsproRoundId: shot.roundId,
      gsproShotId: null,
      payload: {
        shotStateKey: `inferred-pre:${shot.key}`,
        courseKey: shot.courseKey,
        roundId: shot.roundId,
        holeNumber: shot.holeNumber,
        nextShotNumber: shot.holeShot,
        surface: rawSurfaceLabel(shot.startingSurfaceRaw),
        surfaceSource: 'gspro-archive-starting-surface',
        distanceToPinYds: priorPhysical?.distanceToPinYds ?? shot.distanceToPinYds,
        source: 'gspro-inferred-pre',
        latestShotKey: null,
      },
    })
  }

  const spec = isPutt ? null : latestArmedSpecForState(store, preState.id, shot.observedAt)
  const decision = spec?.decisionId
    ? store.records.find((record) => record.id === spec.decisionId) ?? null
    : isPutt ? null : shownDecisionForState(store, preState, shot.observedAt)
  const priorSameSlot = newestRecord(store, (record) => (
    record.lineageRoundId === store.activeRoundId
    && record.recordType === 'shot_attempt'
    && record.gsproRoundId === shot.roundId
    && record.payload.holeNumber === shot.holeNumber
    && record.payload.holeShot === shot.holeShot
  ))
  const attemptId = uuid()
  const actualClub = isPutt
    ? null
    : shot.actualClub
      ?? (typeof spec?.payload.club === 'string' ? spec.payload.club : null)
  const recommendedClub = isPutt
    ? null
    : shot.recommendedClub
      ?? (typeof spec?.payload.recommendedClub === 'string' ? spec.payload.recommendedClub : null)
      ?? (typeof decision?.payload.recommendedClub === 'string' ? decision.payload.recommendedClub : null)
  const inference = isPutt ? null : shot.clubInference
  const inferredClub = inference?.predictedClub ?? null
  const inferenceConfidence = finite(inference?.confidence) ? inference.confidence : null
  const clubAttributionSource = isPutt
    ? 'putt'
    : shot.actualClub != null
      ? shot.clubSource ?? 'user'
      : spec != null
        ? 'armed-spec'
        : inference != null
          ? 'inferred'
          : 'unknown'

  const attempt = appendRecord(store, {
    id: attemptId,
    lineageRoundId: store.activeRoundId,
    recordType: 'shot_attempt',
    createdAt: shot.observedAt,
    supersedesId: priorSameSlot?.id ?? null,
    stateId: preState.id,
    decisionId: decision?.id ?? null,
    shotSpecId: spec?.id ?? null,
    attemptId,
    outcomeId: null,
    gsproRoundId: shot.roundId,
    gsproShotId: shot.shotId,
    payload: {
      preStateId: preState.id,
      decisionId: decision?.id ?? null,
      shotSpecId: spec?.id ?? null,
      physicalShotKey: shot.key,
      courseKey: shot.courseKey,
      holeNumber: shot.holeNumber,
      holeShot: shot.holeShot,
      globalShotNumber: shot.globalShotNumber,
      isPutt,
      actualClub,
      recommendedClub,
      clubAttributionSource,
      inferredClub,
      inferenceConfidence,
      inferenceAlternatives: inference?.alternatives ?? [],
      inferenceModelVersion: inference?.modelVersion ?? null,
      inferenceEvaluatedAt: inference?.evaluatedAt ?? null,
      inferenceMetricsUsed: inference?.metricsUsed ?? [],
      // How long the pick for this shot took to appear, split into the wait for wind and lie and the
      // math (1 Dec). Null: no pick was ready before the shot (or the shot wasn't played beside Live Caddie).
      pickTiming: isPutt ? null : pickTimingBetween(preState.createdAt, shot.observedAt),
      // What that pick was calculated from: pin and its source, target, heights, lie (7 Dec).
      pickInputs: isPutt ? null : pickInputsBetween(preState.createdAt, shot.observedAt),
      wind: isPutt ? null : shotWindBetween(preState.createdAt, shot.observedAt),
      autoAim: isPutt ? null : autoAimBetween(preState.createdAt, shot.observedAt),
      puttRise: isPutt ? puttRiseBetween(preState.createdAt, shot.observedAt) : null,
      modeledSurface: isPutt ? 'green' : spec?.payload.modeledSurface ?? preState.payload.surface ?? null,
      modeledSurfaceSource: isPutt
        ? 'gspro-starting-surface'
        : spec?.payload.modeledSurfaceSource ?? preState.payload.surfaceSource ?? null,
      gsproStartingSurfaceRaw: shot.startingSurfaceRaw,
      gsproStartingSurface: rawSurfaceLabel(shot.startingSurfaceRaw),
      gsproEndingSurfaceRaw: shot.endingSurfaceRaw,
      gsproEndingSurface: rawSurfaceLabel(shot.endingSurfaceRaw),
      isHoled: shot.isHoled,
      isGimme: shot.isGimme,
      capturedAt: shot.observedAt,
    },
  })

  attemptedShots.add(shotKey)
  createOutcome(store, attempt, shot, preState, postState)
}

const activeRoundStartedAt = (store: LiveCaddieLineageStore) => {
  if (!store.activeRoundId) return null
  const roundRecord = store.records.find((record) => (
    record.id === store.activeRoundId && record.recordType === 'round'
  ))
  const value = roundRecord?.payload.startedAt
  return typeof value === 'string' ? value : null
}

const activeStateReferencesShot = (
  store: LiveCaddieLineageStore,
  shotKey: string,
) => activeRecords(store).some((record) => (
  record.recordType === 'state' && record.payload.latestShotKey === shotKey
))

const baselineShotBelongsToActiveRound = (
  store: LiveCaddieLineageStore,
  shot: ArchivedGsproCourseShot,
) => {
  if (!activeStateReferencesShot(store, shot.key)) return false
  const startedAt = activeRoundStartedAt(store)
  if (!startedAt) return true
  const startedMs = Date.parse(startedAt)
  const observedMs = Date.parse(shot.observedAt)
  if (!Number.isFinite(startedMs) || !Number.isFinite(observedMs)) return true
  return observedMs >= startedMs - BASELINE_FIRST_SHOT_RACE_TOLERANCE_MS
}

/** This account's own shots only, whoever is up now: nothing made here belongs to a linked player. */
const reconcileArchive = (baselinePhysicalKeys: Set<string>) => {
  const up = lineagePlayer
  lineagePlayer = null
  try {
    reconcileOwnShots(baselinePhysicalKeys)
  } finally {
    lineagePlayer = up
  }
}

const reconcileOwnShots = (baselinePhysicalKeys: Set<string>) => {
  const store = loadLiveCaddieLineageStore()
  if (!store.activeRoundId) return
  const archive = loadLiveGsproRoundArchive()
  for (const round of archive.rounds) {
    for (const shot of round.shots) {
      if (baselinePhysicalKeys.has(shot.key)) {
        if (!baselineShotBelongsToActiveRound(store, shot)) continue
        // A startup race can archive shot 1 just before the manual baseline is
        // frozen. Once the active LiveShotState explicitly references that key,
        // admit it exactly once instead of silently losing the first shot.
        baselinePhysicalKeys.delete(shot.key)
      }
      processPhysicalShot(store, shot)
    }
  }
}

const baselineForActiveRound = (store: LiveCaddieLineageStore) => {
  if (!store.activeRoundId) return archivePhysicalKeys()
  const roundRecord = store.records.find((record) => (
    record.id === store.activeRoundId && record.recordType === 'round'
  ))
  const stored = roundRecord?.payload.baselinePhysicalKeys
  return Array.isArray(stored)
    ? stored.filter((value): value is string => typeof value === 'string')
    : archivePhysicalKeys()
}

export const startLiveCaddieShotLineage = () => {
  if (typeof window === 'undefined') return () => undefined
  let stopped = false
  const initialStore = loadLiveCaddieLineageStore()
  const baselinePhysicalKeys = new Set<string>(baselineForActiveRound(initialStore))

  initialStore.records.slice(-500).forEach(queueCloudRecord)

  const onStartRound = (event: Event) => {
    const detail = (event as CustomEvent<LiveCaddieStartRoundDetail>).detail
    const store = loadLiveCaddieLineageStore()
    // The same round announced again: Live Caddie re-announces an armed round 0.6, 1.6 and 3 s
    // after it opens (main.tsx, LiveCaddieRoundBootstrap). Each announcement used to start a new
    // record round, so the hole 1 tee spot, saved in between, was left in an earlier one: the first
    // tee shot never found it, got a rebuilt spot at the distance where the ball finished, and lost
    // its pick (overnight fix, 5 Dec 2026: 34 of 34 first tee shots after Start in 30 days).
    if (detail?.startedAt && isActiveManualStart(store, detail.startedAt)) return
    const baseline = archivePhysicalKeys()
    baselinePhysicalKeys.clear()
    baseline.forEach((key) => baselinePhysicalKeys.add(key))
    createRound(store, detail?.startedAt ?? new Date().toISOString(), 'manual-start', baseline)
  }

  const onShotStateChanged = (event: Event) => {
    const detail = (event as CustomEvent<LiveCaddieShotStateChangedDetail>).detail
    if (!detail?.key) return
    const store = loadLiveCaddieLineageStore()
    const lineageRoundId = ensureActiveRound(store)
    // Whose ball it is comes with the spot; Live Caddie's own note of it lands a render later.
    if (detail.player !== undefined) setLineagePlayer(detail.player)
    const existingState = newestRecord(store, (record) => (
      record.lineageRoundId === lineageRoundId
      && record.recordType === 'state'
      && record.payload.shotStateKey === detail.key
    ))
    if (existingState) currentSpotId = existingState.id
    else {
      const stateId = uuid()
      currentSpotId = stateId
      appendRecord(store, {
        id: stateId,
        lineageRoundId,
        recordType: 'state',
        createdAt: new Date().toISOString(),
        supersedesId: null,
        stateId,
        decisionId: null,
        shotSpecId: null,
        attemptId: null,
        outcomeId: null,
        gsproRoundId: finite(detail.roundId) ? detail.roundId : null,
        gsproShotId: null,
        payload: {
          shotStateKey: detail.key,
          courseKey: detail.courseKey ?? null,
          roundId: detail.roundId ?? null,
          holeNumber: detail.holeNumber,
          nextShotNumber: detail.nextShotNumber,
          surface: detail.surface ?? (detail.nextShotNumber === 1 ? 'tee' : null),
          surfaceSource: detail.surfaceSource ?? (detail.nextShotNumber === 1 ? 'tee-invariant' : null),
          distanceToPinYds: detail.distanceToPinYds ?? null,
          ballLocalYds: detail.ballLocalYds ?? null,
          source: detail.source,
          latestShotKey: detail.latestShotKey ?? null,
          // On-course practice only: this spot is where the last shot was hit from ('same-spot'), a
          // drop the sim named ('sim-current-shot') or a hole not hit on yet. Absent in a round.
          ...(detail.practice ? { practice: detail.practice } : {}),
        },
      })
    }
    window.setTimeout(() => reconcileArchive(baselinePhysicalKeys), 0)
  }

  window.addEventListener(LIVE_CADDIE_START_ROUND_EVENT, onStartRound)
  window.addEventListener(LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT, onShotStateChanged)
  window.addEventListener(LIVE_CADDIE_ARMED_CLUB_UPDATED_EVENT, handleArmedClubChanged)

  const timer = window.setInterval(() => {
    if (!stopped) reconcileArchive(baselinePhysicalKeys)
  }, ARCHIVE_RECONCILE_MS)

  return () => {
    if (stopped) return
    stopped = true
    window.clearInterval(timer)
    window.removeEventListener(LIVE_CADDIE_START_ROUND_EVENT, onStartRound)
    window.removeEventListener(LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT, onShotStateChanged)
    window.removeEventListener(LIVE_CADDIE_ARMED_CLUB_UPDATED_EVENT, handleArmedClubChanged)
  }
}
