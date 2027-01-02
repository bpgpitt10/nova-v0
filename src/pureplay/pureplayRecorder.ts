/**
 * EXPERIMENTAL (12 Dec 2026): record the player's Pureplay rounds to their Looper account.
 *
 * Runs in any Looper tab on the sim PC once the player has turned it on (Rounds page: "Save my
 * Pureplay rounds to my Looper account"; Pureplay's terms need that clear OK before anything is
 * stored off the PC). It connects to Pureplay's Accessory API on this PC, listens, and after each shot
 * saves the round so far as `live_course_rounds` / `live_course_shots` rows tagged sim = 'pureplay'.
 *
 * Pureplay only sends shots while something is listening, and has no history to ask for later. So:
 *  - the round so far is kept in this browser as it arrives, and survives a reload or a lost sign-in;
 *  - one tab listens at a time (a browser lock), so two open tabs don't both pair;
 *  - when Pureplay isn't running the tab tries again quietly every 20 seconds.
 * Looper never sends Pureplay a command.
 */
import { readLooperCompanionPureplay, type LooperCompanionPureplay } from '../adapters/looperCompanion'
import {
  getAllowedUserRecord,
  getCurrentLooperUser,
  getSupabaseClient,
  isSupabaseConfigured,
  subscribeToLooperAuth,
} from '../cloud/supabaseClient'
import {
  PUREPLAY_SIM,
  emptyPureplayState,
  localPureplayPlayers,
  pureplayMe,
  pureplayRoundImport,
  reducePureplay,
  type PureplayMatch,
  type PureplayState,
} from './pureplayRound'
import { noteRawRange, pureplayRawFrame, type PureplayRawRange } from './pureplayRaw'
import type { PureplayLinkStatus } from './pureplaySession'

export const PUREPLAY_STATUS_EVENT = 'looper-pureplay-status'
const SETTINGS_KEY = 'looper-pureplay-settings-v1'
// A new key makes a browser read the companion's events again from the top. v2 (1 Jan 2027): the tee, club
// and gimme fixes. v3: what Pureplay sent is saved too, for rounds already on the PC.
const ROUNDS_KEY = 'looper-pureplay-rounds-v3'
const RETRY_MS = 60_000
const COMPANION_POLL_MS = 5_000
const COMPANION_IDLE_MS = 30_000
const COMPANION_STATES = new Set(['looking', 'pairing', 'waiting-approval', 'listening', 'refused', 'unsupported'])
const SAVE_DELAY_MS = 1_500
const SHOTS_PER_BATCH = 200
/** A round kept in this browser is dropped this long after its last shot, saved or not. */
const KEEP_ROUND_MS = 14 * 86_400_000

export type PureplaySettings = {
  /** The player's OK to store their Pureplay rounds in their Looper account, and when they gave it. */
  enabled: boolean
  consentAt: string | null
  token: string | null
  /** Which Pureplay player is this account, when several are seated on this PC. */
  playerName: string | null
  /** Every Pureplay profile name the player has said is theirs, and the ones they said aren't. */
  myNames?: string[]
  notMe?: string[]
  /** The player said no: nothing is listened to or saved until they turn it back on. */
  declinedAt?: string | null
}

export type PureplayRecorderStatus = {
  state: 'off' | 'looking' | PureplayLinkStatus | 'unsupported'
  /** Who is listening to Pureplay: the Looper Companion (any time it runs) or this tab (only while open). */
  via?: 'companion' | 'tab'
  /** A round's player isn't known to be this account yet: the names seated on this PC. */
  choosePlayer: string[] | null
  /** A Pureplay round is waiting on this PC and the player hasn't said yet whether to save them (their terms 3.5 / 4.3). */
  askToSave?: boolean
  lastSavedAt: string | null
  lastSavedCourse: string | null
  saveError: string | null
}

type Stored = {
  state: PureplayState
  saved: Record<string, { shotIds: string[]; signature: string }>
  /** How far this browser has read the companion's events (13 Dec: the companion listens, the tab saves). */
  companion?: { storeId: string; seq: number }
  /** Where each round's own messages are in the companion's file, and how many are in the account. */
  raw?: Record<string, PureplayRawRange>
}

const userKey = (base: string, userId: string) => `${base}:${userId}`

const readJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) as T : fallback
  } catch {
    return fallback
  }
}
const writeJson = (key: string, value: unknown) => {
  try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage full or blocked: the round still saves to the account */ }
}

const DEFAULT_SETTINGS: PureplaySettings = { enabled: false, consentAt: null, token: null, playerName: null, myNames: [], notMe: [], declinedAt: null }
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const myPureplayNames = (settings: PureplaySettings) => [...(settings.myNames ?? []), ...(settings.playerName ? [settings.playerName] : [])]

export const readPureplaySettings = (userId: string): PureplaySettings =>
  ({ ...DEFAULT_SETTINGS, ...readJson<Partial<PureplaySettings>>(userKey(SETTINGS_KEY, userId), {}) })

const writePureplaySettings = (userId: string, settings: PureplaySettings) => writeJson(userKey(SETTINGS_KEY, userId), settings)

let status: PureplayRecorderStatus = { state: 'off', choosePlayer: null, lastSavedAt: null, lastSavedCourse: null, saveError: null }
export const pureplayRecorderStatus = () => status
const setStatus = (patch: Partial<PureplayRecorderStatus>) => {
  status = { ...status, ...patch }
  window.dispatchEvent(new Event(PUREPLAY_STATUS_EVENT))
}

/** Rounds whose last shot is older than the keep window are dropped from this browser. */
export const prunePureplayRounds = (stored: Stored, nowMs: number): Stored => {
  const matches: Record<string, PureplayMatch> = {}
  Object.values(stored.state.matches).forEach((match) => {
    const age = nowMs - Date.parse(match.lastEventAt)
    if (age > KEEP_ROUND_MS) return
    matches[match.matchId] = match
  })
  const saved = Object.fromEntries(Object.entries(stored.saved).filter(([matchId]) => matches[matchId]))
  const raw = Object.fromEntries(Object.entries(stored.raw ?? {}).filter(([matchId]) => matches[matchId]))
  return { state: { ...stored.state, matches }, saved, companion: stored.companion, raw }
}

type Running = { userId: string; stop: () => void; resave: () => void }
let running: Running | null = null

const run = (userId: string): Running => {
  let stopped = false
  let retryTimer: number | null = null
  let saveTimer: number | null = null
  let saving = false
  let saveAgain = false
  let stored = prunePureplayRounds(readJson<Stored>(userKey(ROUNDS_KEY, userId), { state: emptyPureplayState(), saved: {} }), Date.now())
  if (!stored.state?.matches) stored = { state: emptyPureplayState(), saved: {} }

  const persist = () => writeJson(userKey(ROUNDS_KEY, userId), stored)

  // What Pureplay sent for this round, read back from the companion and saved beside the shots. Never in
  // the way of the shots: if it fails, the next save picks up where this one stopped.
  const saveRaw = async (client: Awaited<ReturnType<typeof getSupabaseClient>>, matchId: string, gsproRoundId: number, playerId: number) => {
    for (;;) {
      const range = stored.raw?.[matchId]
      if (!range || range.sent >= range.to || stopped) return
      const data = await readLooperCompanionPureplay(range.sent, null)
      if (data.storeId !== range.storeId || data.events.length === 0) return
      const entries = data.events.filter((entry) => entry.n <= range.to)
      const rows = entries.flatMap((entry) => {
        const frame = pureplayRawFrame(entry.frame, playerId)
        return frame ? [{ user_id: userId, gspro_round_id: gsproRoundId, store_id: range.storeId, seq: entry.n, received_at: entry.at, frame }] : []
      })
      for (let start = 0; start < rows.length; start += SHOTS_PER_BATCH) {
        const result = await client.from<unknown>('pureplay_round_events')
          .upsert(rows.slice(start, start + SHOTS_PER_BATCH), { onConflict: 'user_id,gspro_round_id,store_id,seq', ignoreDuplicates: true })
        if (result.error) throw new Error(result.error.message)
      }
      const sent = entries.length < data.events.length ? range.to : entries[entries.length - 1].n
      stored.raw = { ...stored.raw, [matchId]: { ...(stored.raw?.[matchId] ?? range), sent } }
      persist()
    }
  }

  const save = async () => {
    if (saving) { saveAgain = true; return }
    saving = true
    try {
      if (!isSupabaseConfigured()) return
      const user = await getCurrentLooperUser()
      // Signed out, or another account in this browser: the round waits here for its owner.
      if (!user || user.id !== userId || !(await getAllowedUserRecord(user))) return
      let settings = readPureplaySettings(userId)
      if (settings.declinedAt) return
      if (!settings.enabled) {
        // Kept on this PC only until the player says yes (asked once, wherever they are in Looper).
        setStatus({ askToSave: Object.values(stored.state.matches).some((match) => Object.keys(match.shots ?? {}).length > 0) })
        return
      }
      const client = await getSupabaseClient()
      let choose: string[] | null = null
      const rawFor: Array<[string, number, number]> = []
      for (const match of Object.values(stored.state.matches)) {
        const mine = myPureplayNames(settings)
        const me = pureplayMe(match, mine)
        if (!me) {
          // Not known to be this account: another profile on the same PC (a guest, a family member). Ask,
          // leaving out the names already said to be someone else.
          const names = localPureplayPlayers(match).map((player) => player.name ?? `Player ${player.playerId}`)
            .filter((name) => !(settings.notMe ?? []).some((other) => sameName(other, name)))
          if (names.length > 0 && Object.keys(match.shots ?? {}).length > 0) choose = names
          continue
        }
        // The first profile seen alone on this PC is taken as the player's own, and remembered.
        if (me.name && !mine.some((name) => sameName(name, me.name as string))) {
          settings = { ...settings, myNames: [...(settings.myNames ?? []), me.name] }
          writePureplaySettings(userId, settings)
        }
        const round = pureplayRoundImport(match, me.playerId)
        if (!round) continue
        const signature = `${round.shots.length}|${round.lastObservedAt}|${match.endReason ?? ''}|${JSON.stringify(round.holeScores)}|${round.shots.map((shot) => shot.shot_id).join(',')}`
        const before = stored.saved[match.matchId]
        if (before?.signature === signature) { rawFor.push([match.matchId, round.gsproRoundId, me.playerId]); continue }

        const existing = await client.from<Array<{ count_state: string | null }>>('live_course_rounds')
          .select('count_state').eq('user_id', userId).eq('gspro_round_id', round.gsproRoundId).limit(1)
        if (existing.error) throw new Error(existing.error.message)
        // A round the player deleted in Looper stays deleted.
        if (existing.data?.[0]?.count_state === 'deleted') {
          stored.saved[match.matchId] = { shotIds: [], signature }
          if (stored.raw?.[match.matchId]) stored.raw = Object.fromEntries(Object.entries(stored.raw).filter(([id]) => id !== match.matchId))
          continue
        }
        // A club the player put right themselves stays theirs when the round is read again.
        const named = await client.from<Array<{ shot_id: string; actual_club: string | null }>>('live_course_shots')
          .select('shot_id,actual_club').eq('user_id', userId).eq('gspro_round_id', round.gsproRoundId).eq('club_source', 'user')
        if (named.error) throw new Error(named.error.message)
        const clubOf = new Map((named.data ?? []).map((row) => [row.shot_id, row.actual_club]))
        const now = new Date().toISOString()
        const roundResult = await client.from<unknown>('live_course_rounds').upsert({
          user_id: userId,
          gspro_round_id: round.gsproRoundId,
          course_key: round.courseKey,
          first_observed_at: round.firstObservedAt,
          last_observed_at: round.lastObservedAt,
          shot_count: round.shots.length,
          schema_version: 1,
          sim: PUREPLAY_SIM,
          source_round_id: round.sourceRoundId,
          round_settings: round.roundSettings,
          ...(Object.keys(round.holeScores).length > 0 ? { hole_scores: round.holeScores } : {}),
          updated_at: now,
        }, { onConflict: 'user_id,gspro_round_id' })
        if (roundResult.error) throw new Error(roundResult.error.message)
        for (let start = 0; start < round.shots.length; start += SHOTS_PER_BATCH) {
          const rows = round.shots.slice(start, start + SHOTS_PER_BATCH).map((shot) => ({
            ...shot, ...(clubOf.has(shot.shot_id) ? { actual_club: clubOf.get(shot.shot_id), club_source: 'user' } : {}), user_id: userId, updated_at: now,
          }))
          const shotResult = await client.from<unknown>('live_course_shots').upsert(rows, { onConflict: 'user_id,gspro_round_id,shot_id' })
          if (shotResult.error) throw new Error(shotResult.error.message)
        }
        // A mulligan replaced a shot that was already saved: take the old one out.
        const ids = round.shots.map((shot) => shot.shot_id)
        const gone = (before?.shotIds ?? []).filter((id) => !ids.includes(id))
        if (gone.length > 0) {
          const removed = await client.from<unknown>('live_course_shots').delete()
            .eq('user_id', userId).eq('gspro_round_id', round.gsproRoundId).in('shot_id', gone)
          if (removed.error) throw new Error(removed.error.message)
        }
        if (round.courseName || Object.keys(round.pars).length > 0) {
          const info = await client.from<unknown>('live_course_info').upsert({
            user_id: userId,
            course_key: round.courseKey,
            course_name: round.courseName,
            pars: round.pars,
            par_source: Object.keys(round.pars).length > 0 ? 'scorecard' : null,
            updated_at: now,
          }, { onConflict: 'user_id,course_key' })
          if (info.error) throw new Error(info.error.message)
        }
        stored.saved[match.matchId] = { shotIds: ids, signature }
        setStatus({ lastSavedAt: now, lastSavedCourse: round.courseName, saveError: null })
        rawFor.push([match.matchId, round.gsproRoundId, me.playerId])
      }
      setStatus({ choosePlayer: choose })
      persist()
      for (const [matchId, gsproRoundId, playerId] of rawFor) {
        await saveRaw(client, matchId, gsproRoundId, playerId)
          .catch((error) => console.warn('[Pureplay] what Pureplay sent is not saved yet; will retry.', error))
      }
    } catch (error) {
      // Kept in this browser; tried again with the next shot or the next time a tab opens.
      console.warn('[Pureplay] round not saved yet; will retry.', error)
      setStatus({ saveError: error instanceof Error ? error.message : String(error) })
    } finally {
      saving = false
      if (saveAgain && !stopped) { saveAgain = false; scheduleSave() }
    }
  }

  const scheduleSave = () => {
    if (saveTimer != null) window.clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => { saveTimer = null; void save() }, SAVE_DELAY_MS)
  }

  const retryLater = () => {
    if (stopped || retryTimer != null) return
    retryTimer = window.setTimeout(() => { retryTimer = null; start() }, RETRY_MS)
  }

  // The companion listens when it can (13 Dec): it runs whenever the player plays, so a round is kept
  // with no Looper tab open. This tab only reads what the companion kept and saves it. (The first build
  // listened from the tab itself; that is gone, so a page never opens a socket to Pureplay.)
  let companionTimer: number | null = null
  // Pureplay not running (most players, most of the time): look less often.
  let companionBusy = false
  // What the companion says about Pureplay, saved once per change (13 Dec: the first try showed
  // nothing and there was no way to tell where it stopped). No names, no shots.
  let lastLink: string | null = null
  const noteLink = (status: string, detail: string) => {
    const mark = `${status}|${detail.split('|')[0]}`
    if (mark === lastLink) return
    lastLink = mark
    void import('../cloud/cloudPersistence')
      .then((cloud) => cloud.writeDiagnosticEventToCloud({ component: 'pureplay-link', modelVersion: 'pureplay-link-v1', result: status, reason: detail }))
      .catch(() => undefined)
  }
  const readCompanion = async (): Promise<boolean> => {
    let data: LooperCompanionPureplay
    try {
      // This tab only runs where Pureplay is switched on (pureplayEnabled) and the player hasn't said no,
      // so it tells the companion to listen; the companion stays off until a tab says so.
      data = await readLooperCompanionPureplay(stored.companion?.seq ?? 0, true)
      // A new events file on the PC (or another PC): read it from the top.
      if (data.storeId && stored.companion && stored.companion.storeId !== data.storeId) {
        stored = { ...stored, companion: { storeId: data.storeId, seq: 0 } }
        data = await readLooperCompanionPureplay(0, null)
      }
    } catch (error) {
      noteLink('no-companion-listener', error instanceof Error ? error.message.slice(0, 120) : 'unreadable')
      return false
    }
    noteLink(data.status, `${data.enabled ? 'on' : 'off'}|events ${data.lastSeq}`)
    if (stopped) return true
    if (!data.enabled || !data.storeId || !COMPANION_STATES.has(data.status)) return false
    let state = stored.state
    let seq = stored.companion?.seq ?? 0
    let raw = stored.raw ?? {}
    for (const entry of data.events) {
      const matchBefore = state.currentMatchId
      state = reducePureplay(state, entry.frame, entry.at)
      raw = noteRawRange(raw, state.currentMatchId ?? matchBefore, data.storeId, entry.n)
      seq = Math.max(seq, entry.n)
    }
    const changed = state !== stored.state
    if (changed || seq !== stored.companion?.seq || stored.companion?.storeId !== data.storeId) {
      stored = { ...stored, state, raw, companion: { storeId: data.storeId, seq } }
      persist()
    }
    if (changed) scheduleSave()
    setStatus({ state: data.status as PureplayRecorderStatus['state'], via: 'companion' })
    companionBusy = data.status !== 'looking'
    return true
  }
  const followCompanion = () => {
    if (stopped) return
    companionTimer = window.setTimeout(() => {
      companionTimer = null
      void readCompanion().then((ok) => { if (ok) followCompanion(); else retryLater() })
    }, companionBusy ? COMPANION_POLL_MS : COMPANION_IDLE_MS)
  }
  const start = () => {
    void readCompanion().then((ok) => {
      if (stopped) return
      if (ok) followCompanion()
      else retryLater()
    })
  }

  // One tab reads and saves at a time.
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  let release: (() => void) | null = null
  setStatus({ state: 'looking' })
  if (locks) {
    void locks.request(`looper-pureplay:${userId}`, () => new Promise<void>((resolve) => {
      release = resolve
      if (stopped) { resolve(); return }
      start()
    })).catch(() => undefined)
  } else {
    start()
  }
  // Anything left unsaved from an earlier visit.
  scheduleSave()

  return {
    userId,
    resave: scheduleSave,
    stop: () => {
      stopped = true
      if (retryTimer != null) window.clearTimeout(retryTimer)
      if (companionTimer != null) window.clearTimeout(companionTimer)
      if (saveTimer != null) window.clearTimeout(saveTimer)
      release?.()
    },
  }
}

const stopRunning = () => {
  running?.stop()
  running = null
  setStatus({ state: 'off', choosePlayer: null })
}

/**
 * Start (or stop) reading the companion's Pureplay rounds for the signed-in player. No box to tick
 * first (Brian, 13 Dec): it runs for every signed-in player unless they said no. Safe to call any time.
 */
export const refreshPureplayRecorder = async (): Promise<void> => {
  if (typeof window === 'undefined') return
  const user = isSupabaseConfigured() ? await getCurrentLooperUser().catch(() => null) : null
  const declined = user ? Boolean(readPureplaySettings(user.id).declinedAt) : false
  if (!user || declined) { if (running) stopRunning(); return }
  if (running?.userId === user.id) return
  if (running) stopRunning()
  running = run(user.id)
}

/** Call once when the app starts. Follows sign-in and sign-out. Returns a function that stops it. */
export const startPureplayRecorder = (): (() => void) => {
  let unsubscribe: (() => void) | null = null
  let stopped = false
  void refreshPureplayRecorder()
  if (isSupabaseConfigured()) {
    void subscribeToLooperAuth(() => { if (!stopped) void refreshPureplayRecorder() })
      .then((off) => { if (stopped) off(); else unsubscribe = off })
      .catch(() => undefined)
  }
  return () => {
    stopped = true
    unsubscribe?.()
    if (running) stopRunning()
  }
}

/**
 * The player's answer to "Save your Pureplay rounds to your Looper account?". Yes saves what is
 * waiting and everything after. No stops the companion listening and forgets its pairing with
 * Pureplay; yes later turns it back on.
 */
export const setPureplayRecording = async (enabled: boolean): Promise<void> => {
  const user = await getCurrentLooperUser()
  if (!user) return
  const before = readPureplaySettings(user.id)
  writePureplaySettings(user.id, enabled
    ? { ...before, enabled: true, consentAt: before.consentAt ?? new Date().toISOString(), declinedAt: null }
    : { ...before, enabled: false, consentAt: null, token: null, declinedAt: new Date().toISOString() })
  setStatus({ askToSave: false })
  await readLooperCompanionPureplay(0, enabled).catch(() => undefined)   // no companion: nothing to tell
  await refreshPureplayRecorder()
  if (enabled) running?.resave()
}

/** "Which one is you?" when several players are seated on the sim PC. */
export const choosePureplayPlayer = async (name: string): Promise<void> => {
  const user = await getCurrentLooperUser()
  if (!user) return
  const before = readPureplaySettings(user.id)
  writePureplaySettings(user.id, { ...before, myNames: [...(before.myNames ?? []).filter((mine) => !sameName(mine, name)), name], notMe: (before.notMe ?? []).filter((other) => !sameName(other, name)) })
  setStatus({ choosePlayer: null })
  running?.resave()
}

/** "None of these are me": those profiles' rounds are left on the sim PC and not asked about again. */
export const dismissPureplayPlayers = async (names: readonly string[]): Promise<void> => {
  const user = await getCurrentLooperUser()
  if (!user) return
  const before = readPureplaySettings(user.id)
  writePureplaySettings(user.id, { ...before, notMe: [...(before.notMe ?? []), ...names.filter((name) => !(before.notMe ?? []).some((other) => sameName(other, name)))] })
  setStatus({ choosePlayer: null })
  running?.resave()
}

/** What the player reads for each state of the connection. */
export const pureplayStatusLine = (status: PureplayRecorderStatus): string => {
  switch (status.state) {
    case 'pairing': return 'Connecting to Pureplay…'
    case 'waiting-approval': return 'Pureplay is asking you to approve The Looper. Say yes on the Pureplay screen.'
    case 'listening': return status.via === 'companion'
      ? 'Connected through the Looper Companion. Rounds are kept even with The Looper closed, and saved here the next time you open it.'
      : 'Connected. Your shots are saved as you play.'
    case 'refused': return "Pureplay didn't let The Looper connect. In Pureplay, check that Settings > Accessories > This PC is on, then approve The Looper when it asks."
    case 'unsupported': return "This Pureplay is newer than The Looper can read yet. Rounds can't be saved until The Looper is updated."
    case 'token-refused':
    case 'looking': return 'Pureplay isn\'t running, or its Settings > Accessories > This PC is off.'
    default: return ''
  }
}
