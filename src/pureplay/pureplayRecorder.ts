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
import { SITE_BUILD } from '../lib/siteBuild'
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
import {
  PUREPLAY_SUBPROTOCOL,
  PUREPLAY_URL,
  createPureplaySession,
  decodePureplayFrame,
  encodePureplayFrame,
  type PureplayLinkStatus,
} from './pureplaySession'

export const PUREPLAY_STATUS_EVENT = 'looper-pureplay-status'
const SETTINGS_KEY = 'looper-pureplay-settings-v1'
const ROUNDS_KEY = 'looper-pureplay-rounds-v1'
const RETRY_MS = 20_000
const COMPANION_POLL_MS = 5_000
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
}

export type PureplayRecorderStatus = {
  state: 'off' | 'looking' | PureplayLinkStatus | 'unsupported'
  /** Who is listening to Pureplay: the Looper Companion (any time it runs) or this tab (only while open). */
  via?: 'companion' | 'tab'
  /** Several players are seated on this PC and none is picked: their names. */
  choosePlayer: string[] | null
  lastSavedAt: string | null
  lastSavedCourse: string | null
  saveError: string | null
}

type Stored = {
  state: PureplayState
  saved: Record<string, { shotIds: string[]; signature: string }>
  /** How far this browser has read the companion's events (13 Dec: the companion listens, the tab saves). */
  companion?: { storeId: string; seq: number }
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

const DEFAULT_SETTINGS: PureplaySettings = { enabled: false, consentAt: null, token: null, playerName: null }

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
  return { state: { ...stored.state, matches }, saved, companion: stored.companion }
}

type Running = { userId: string; stop: () => void; resave: () => void }
let running: Running | null = null

const run = (userId: string): Running => {
  let stopped = false
  let socket: WebSocket | null = null
  let retryTimer: number | null = null
  let saveTimer: number | null = null
  let saving = false
  let saveAgain = false
  let stored = prunePureplayRounds(readJson<Stored>(userKey(ROUNDS_KEY, userId), { state: emptyPureplayState(), saved: {} }), Date.now())
  if (!stored.state?.matches) stored = { state: emptyPureplayState(), saved: {} }

  const persist = () => writeJson(userKey(ROUNDS_KEY, userId), stored)

  const save = async () => {
    if (saving) { saveAgain = true; return }
    saving = true
    try {
      if (!isSupabaseConfigured()) return
      const user = await getCurrentLooperUser()
      // Signed out, or another account in this browser: the round waits here for its owner.
      if (!user || user.id !== userId || !(await getAllowedUserRecord(user))) return
      const settings = readPureplaySettings(userId)
      if (!settings.enabled) return
      const client = await getSupabaseClient()
      let choose: string[] | null = null
      for (const match of Object.values(stored.state.matches)) {
        const me = pureplayMe(match, settings.playerName)
        if (!me) {
          const names = localPureplayPlayers(match).map((player) => player.name ?? `Player ${player.playerId}`)
          if (names.length > 1 && match.matchId === stored.state.currentMatchId) choose = names
          continue
        }
        const round = pureplayRoundImport(match, me.playerId)
        if (!round) continue
        const signature = `${round.shots.length}|${round.lastObservedAt}|${match.endReason ?? ''}|${JSON.stringify(round.holeScores)}|${round.shots.map((shot) => shot.shot_id).join(',')}`
        const before = stored.saved[match.matchId]
        if (before?.signature === signature) continue

        const existing = await client.from<Array<{ count_state: string | null }>>('live_course_rounds')
          .select('count_state').eq('user_id', userId).eq('gspro_round_id', round.gsproRoundId).limit(1)
        if (existing.error) throw new Error(existing.error.message)
        // A round the player deleted in Looper stays deleted.
        if (existing.data?.[0]?.count_state === 'deleted') {
          stored.saved[match.matchId] = { shotIds: [], signature }
          continue
        }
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
          const rows = round.shots.slice(start, start + SHOTS_PER_BATCH).map((shot) => ({ ...shot, user_id: userId, updated_at: now }))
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
      }
      setStatus({ choosePlayer: choose })
      persist()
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
  // with no Looper tab open. This tab then only reads what the companion kept and saves it. With no
  // companion, or one that can't listen, this tab listens itself as before.
  let companionTimer: number | null = null
  const readCompanion = async (): Promise<boolean> => {
    let data: LooperCompanionPureplay
    try {
      data = await readLooperCompanionPureplay(stored.companion?.seq ?? 0, true)
      // A new events file on the PC (or another PC): read it from the top.
      if (data.storeId && stored.companion && stored.companion.storeId !== data.storeId) {
        stored = { ...stored, companion: { storeId: data.storeId, seq: 0 } }
        data = await readLooperCompanionPureplay(0, true)
      }
    } catch {
      return false
    }
    if (stopped) return true
    if (!data.enabled || !data.storeId || !COMPANION_STATES.has(data.status)) return false
    let state = stored.state
    let seq = stored.companion?.seq ?? 0
    for (const entry of data.events) {
      state = reducePureplay(state, entry.frame, entry.at)
      seq = Math.max(seq, entry.n)
    }
    const changed = state !== stored.state
    if (changed || seq !== stored.companion?.seq || stored.companion?.storeId !== data.storeId) {
      stored = { ...stored, state, companion: { storeId: data.storeId, seq } }
      persist()
    }
    if (changed) scheduleSave()
    setStatus({ state: data.status as PureplayRecorderStatus['state'], via: 'companion' })
    return true
  }
  const followCompanion = () => {
    if (stopped) return
    companionTimer = window.setTimeout(() => {
      companionTimer = null
      void readCompanion().then((ok) => { if (ok) followCompanion(); else connect() })
    }, COMPANION_POLL_MS)
  }
  const start = () => {
    void readCompanion().then((ok) => {
      if (stopped) return
      if (ok) followCompanion()
      else connect()
    })
  }

  const connect = () => {
    if (stopped) return
    setStatus({ via: 'tab' })
    const session = createPureplaySession({ token: readPureplaySettings(userId).token, version: SITE_BUILD })
    let ws: WebSocket
    try {
      ws = new WebSocket(PUREPLAY_URL, PUREPLAY_SUBPROTOCOL)
    } catch {
      setStatus({ state: 'looking' })
      retryLater()
      return
    }
    socket = ws
    ws.binaryType = 'arraybuffer'
    let closedFor: PureplayRecorderStatus['state'] | null = null
    ws.onmessage = (message) => {
      const frame = decodePureplayFrame(message.data)
      if (frame == null) return
      const step = session.onMessage(frame)
      if (step.unsupported) {
        closedFor = 'unsupported'
        ws.close()
        return
      }
      if (step.token !== undefined) writePureplaySettings(userId, { ...readPureplaySettings(userId), token: step.token })
      if (step.status) setStatus({ state: step.status })
      step.send.forEach((out) => { if (ws.readyState === WebSocket.OPEN) ws.send(encodePureplayFrame(out)) })
      if (step.status === 'token-refused' || step.status === 'refused') { closedFor = step.status; ws.close() }
      if (step.event) {
        const next = reducePureplay(stored.state, step.event, new Date().toISOString())
        if (next !== stored.state) {
          stored = { ...stored, state: next }
          persist()
          scheduleSave()
        }
      }
    }
    ws.onclose = (event) => {
      if (socket === ws) socket = null
      if (stopped) return
      const reason = closedFor ?? session.onClose(event.code)
      if (reason === 'token-refused') {
        // Forget the token and ask the player to approve again, straight away.
        writePureplaySettings(userId, { ...readPureplaySettings(userId), token: null })
        connect()
        return
      }
      // Not running, or closed: look again quietly. A refusal or an unreadable version stays on screen.
      setStatus({ state: reason ?? 'looking' })
      if (reason !== 'unsupported') retryLater()
    }
    ws.onerror = () => { /* onclose follows */ }
  }

  // One tab listens at a time. Without browser locks (older browsers) every tab listens, which only
  // costs a second approval prompt.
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
      socket?.close()
      release?.()
    },
  }
}

const stopRunning = () => {
  running?.stop()
  running = null
  setStatus({ state: 'off', choosePlayer: null })
}

/** Start (or stop) listening to match the signed-in player's choice. Safe to call any time. */
export const refreshPureplayRecorder = async (): Promise<void> => {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return
  const user = isSupabaseConfigured() ? await getCurrentLooperUser().catch(() => null) : null
  const enabled = user ? readPureplaySettings(user.id).enabled : false
  if (!user || !enabled) { if (running) stopRunning(); return }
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

/** The player's choice on the Rounds page. Turning it off forgets the pairing with Pureplay too. */
export const setPureplayRecording = async (enabled: boolean): Promise<void> => {
  const user = await getCurrentLooperUser()
  if (!user) return
  const before = readPureplaySettings(user.id)
  writePureplaySettings(user.id, enabled
    ? { ...before, enabled: true, consentAt: before.consentAt ?? new Date().toISOString() }
    : { ...before, enabled: false, consentAt: null, token: null })
  // The companion stops listening and forgets its pairing too (no companion: nothing to tell).
  if (!enabled) await readLooperCompanionPureplay(0, false).catch(() => undefined)
  await refreshPureplayRecorder()
}

/** "Which one is you?" when several players are seated on the sim PC. */
export const choosePureplayPlayer = async (name: string): Promise<void> => {
  const user = await getCurrentLooperUser()
  if (!user) return
  writePureplaySettings(user.id, { ...readPureplaySettings(user.id), playerName: name })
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
    case 'looking': return 'Looking for Pureplay on this PC. In Pureplay, turn on Settings > Accessories > This PC.'
    default: return ''
  }
}
