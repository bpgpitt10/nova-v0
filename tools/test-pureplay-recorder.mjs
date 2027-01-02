// The Pureplay recorder end to end, with the companion and the cloud stood in for (1 Jan 2027): shots are
// saved, what Pureplay sent is saved beside them with nobody else's data in it, and nothing twice.
// Run: node tools/test-pureplay-recorder.mjs
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const box = (globalThis.__pp = { events: [], tables: { live_course_rounds: [], live_course_shots: [], live_course_info: [], pureplay_round_events: [] }, rawFails: false })
const KEYS = { live_course_rounds: ['user_id', 'gspro_round_id'], live_course_shots: ['user_id', 'gspro_round_id', 'shot_id'], live_course_info: ['user_id', 'course_key'], pureplay_round_events: ['user_id', 'gspro_round_id', 'store_id', 'seq'] }
box.client = {
  from: (table) => {
    const rows = box.tables[table]
    const query = (kind) => {
      const tests = []
      const q = {
        select: () => q, eq: (k, v) => { tests.push((r) => r[k] === v); return q }, in: (k, v) => { tests.push((r) => v.includes(r[k])); return q }, limit: () => q,
        then: (ok) => {
          const hit = rows.filter((r) => tests.every((t) => t(r)))
          if (kind === 'delete') box.tables[table] = rows.filter((r) => !hit.includes(r))
          return Promise.resolve({ data: hit, error: null }).then(ok)
        },
      }
      return q
    }
    return {
      select: () => query('select'), delete: () => query('delete'),
      upsert: async (input, options) => {
        if (table === 'pureplay_round_events' && box.rawFails) return { data: null, error: { message: 'down' } }
        for (const row of Array.isArray(input) ? input : [input]) {
          const at = rows.findIndex((r) => KEYS[table].every((k) => r[k] === row[k]))
          if (at < 0) rows.push({ ...row })
          else if (options?.ignoreDuplicates) box.repeats = (box.repeats ?? 0) + 1
          else rows[at] = { ...rows[at], ...row }
        }
        return { data: null, error: null }
      },
    }
  },
}
const shelf = new Map()
globalThis.window = Object.assign(new EventTarget(), {
  localStorage: { getItem: (k) => shelf.get(k) ?? null, setItem: (k, v) => shelf.set(k, v), removeItem: (k) => shelf.delete(k) },
  // Waits are cut short, in order, so the test doesn't sit through them.
  setTimeout: (run, ms) => setTimeout(run, ms / 100), clearTimeout,
})

const fakes = {
  'cloud/supabaseClient': `export const isSupabaseConfigured = () => true
    export const getCurrentLooperUser = async () => ({ id: 'u1' })
    export const getAllowedUserRecord = async () => ({})
    export const getSupabaseClient = async () => globalThis.__pp.client
    export const subscribeToLooperAuth = async () => () => undefined`,
  'cloud/cloudPersistence': 'export const writeDiagnosticEventToCloud = async () => undefined',
  'adapters/looperCompanion': `export const readLooperCompanionPureplay = async (after) => {
    const all = globalThis.__pp.events
    return { status: 'listening', enabled: true, storeId: 'pc1', lastSeq: all.length, events: all.filter((e) => e.n > after).slice(0, 7) }
  }`,
}
const server = await createServer({
  appType: 'custom', logLevel: 'silent', server: { middlewareMode: true },
  plugins: [{
    name: 'stand-ins', enforce: 'pre',
    resolveId: (id) => { const hit = Object.keys(fakes).find((key) => id.endsWith(key)); return hit ? `\0${hit}` : null },
    load: (id) => fakes[id.slice(1)] ?? null,
  }],
})
try {
  const Recorder = await server.ssrLoadModule('/src/pureplay/pureplayRecorder.ts')
  const Raw = await server.ssrLoadModule('/src/pureplay/pureplayRaw.ts')
  const say = (event, data) => box.events.push({ n: box.events.length + 1, at: new Date().toISOString(), frame: { type: 'event', event, time: new Date().toISOString(), data } })
  const until = async (what, test) => {
    for (let i = 0; i < 400; i += 1) { if (test()) return; await new Promise((ok) => setTimeout(ok, 10)) }
    assert.fail(`never happened: ${what}`)
  }
  const swing = (id, playerId, hole, stroke, extra = {}) => {
    say('shot.initialized', { shotId: id, matchId: 'm1', playerId, holeNumber: hole, strokeNumber: stroke, club: 'Iron7', distanceToHoleM: 130 })
    say('lie.changed', { shotId: id, playerId, surface: stroke === 1 ? 'Tee' : 'Green' })
    say('shot.ready_changed', { shotId: id, playerId, ready: true })
    say('shot.launched', { shotId: id, playerId, ballSpeedMs: 45 })
    say('shot.completed', { shotId: id, matchId: 'm1', playerId, holeNumber: hole, strokeNumber: stroke, outcome: 'Green', isPutt: stroke > 1, penaltyStrokes: 0, startDistToHoleM: 130, endDistToHoleM: 3, lie: 'Green', holeStrokes: stroke, concededStrokes: 0, ...extra })
  }
  say('launch_monitor.connected', { name: 'x' })
  say('state.snapshot', {
    session: { matchId: 'm1', matchActive: true, mode: 'Round' }, course: { courseId: 'c', displayName: 'C' }, launchMonitor: { name: 'x' }, readiness: {},
    settings: { teams: [{ name: 'Secret' }], pinSet: 'A' }, turn: { activeShooterId: 1 }, shot: { playerId: 2, shotId: 'q' },
    players: [{ playerId: 1, name: 'Me', isLocal: true, lie: 'Tee' }, { playerId: 2, name: 'Secret', isLocal: false }], scorecard: [{ playerId: 1, holes: [] }, { playerId: 2, holes: [] }],
  })
  swing('s1', 1, 3, 1)
  swing('o1', 2, 3, 1)

  // Nothing leaves the PC before the player says yes.
  const stop = Recorder.startPureplayRecorder()
  await until('asked', () => Recorder.pureplayRecorderStatus().askToSave)
  assert.ok(Object.values(box.tables).every((rows) => rows.length === 0))
  box.rawFails = true
  await Recorder.setPureplayRecording(true)
  await until('shot saved', () => box.tables.live_course_shots.length === 1)
  assert.equal(box.tables.pureplay_round_events.length, 0, 'a raw save that fails never stops the shots')
  // The player put the club right; then the putt and its gimme arrive.
  Object.assign(box.tables.live_course_shots[0], { actual_club: '6i', club_source: 'user' })
  box.rawFails = false
  swing('s2', 1, 3, 2)
  say('hole.completed', { matchId: 'm1', holeNumber: 3, results: [{ playerId: 1, holeStrokes: 3, holedOut: true, gimme: true }, { playerId: 2, name: 'Secret', holeStrokes: 4, holedOut: true }] })
  await until('gimme saved', () => box.tables.live_course_shots.length === 3)
  const last = box.events.length
  await until('raw caught up', () => box.tables.pureplay_round_events.some((row) => row.seq === last))
  assert.equal(box.tables.live_course_shots.find((row) => row.shot_id === 's1').actual_club, '6i', "the player's own club stands")
  const raw = box.tables.pureplay_round_events
  assert.ok(!/Secret|"o1"|launch_monitor|launchMonitor|ready_changed/.test(JSON.stringify(raw)), 'nobody else, and no device noise')
  assert.equal(new Set(raw.map((row) => row.seq)).size, raw.length)
  assert.ok(raw.every((row) => row.gspro_round_id === box.tables.live_course_rounds[0].gspro_round_id))

  // The point of it: the same round comes back out of what was saved.
  const R = await server.ssrLoadModule('/src/pureplay/pureplayRound.ts')
  const again = [...raw].sort((a, b) => a.seq - b.seq).reduce((state, row) => R.reducePureplay(state, row.frame, row.received_at), R.emptyPureplayState())
  const rebuilt = R.pureplayRoundImport(again.matches.m1, 1)
  assert.deepEqual(rebuilt.shots.map((shot) => [shot.shot_id, shot.hole_shot, shot.distance_to_pin_yards]),
    box.tables.live_course_shots.map((shot) => [shot.shot_id, shot.hole_shot, shot.distance_to_pin_yards]))
  stop()

  assert.equal(Raw.pureplayRawFrame({ type: 'paired', data: { token: 't' } }, 1), null, 'never the connection key')
  assert.equal(Raw.pureplayRawFrame({ type: 'event', event: 'player.joined', data: { playerId: 2, name: 'Secret' } }, 1), null)
  console.log('pureplay recorder: ok')
} finally {
  await server.close()
}
process.exit(0)
