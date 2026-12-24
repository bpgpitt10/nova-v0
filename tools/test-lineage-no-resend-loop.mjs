// A long record round doesn't make its shots' records again and again (23 Dec 2026). The browser keeps
// the newest 1,200 records. Once a round had more, each old shot's record was dropped, looked missing,
// was made again and pushed out the next: hundreds a second, all sent to the cloud in overlapping sends
// of up to 48 MB. One browser took the database down for everyone for 25 minutes.
import assert from 'node:assert/strict'

class MemoryStorage {
  constructor() { this.map = new Map() }
  get length() { return this.map.size }
  key(index) { return [...this.map.keys()][index] ?? null }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null }
  setItem(key, value) { this.map.set(key, String(value)) }
  removeItem(key) { this.map.delete(key) }
  clear() { this.map.clear() }
}

process.env.VITE_SUPABASE_URL ??= 'https://example.supabase.co'
process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??= 'test'
process.env.VITE_SUPABASE_ANON_KEY ??= 'test'

const target = new EventTarget()
const storage = new MemoryStorage()

// A cloud that keeps what it is sent and allows one attempt per shot, like the real one.
const cloud = { rows: new Map(), sends: [], open: 0, mostOpen: 0, down: false, checks: [] }
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const lineageTable = () => ({
  select: () => {
    const filters = []
    const query = {
      eq: () => query,
      in: () => query,
      not: (...args) => { filters.push(args.map(String).join(' ')); return query },
      then: (resolve, reject) => {
        cloud.checks.push(filters)
        return wait(5).then(() => (cloud.down
          ? { data: null, error: { message: 'canceling statement due to statement timeout' } }
          : { data: [...cloud.rows.values()].filter((r) => r.record_type === 'shot_attempt'), error: null })).then(resolve, reject)
      },
    }
    return query
  },
  upsert: async (rows) => {
    cloud.sends.push(rows.length)
    cloud.open += 1
    cloud.mostOpen = Math.max(cloud.mostOpen, cloud.open)
    await wait(20)
    cloud.open -= 1
    if (cloud.down) return { data: null, error: { message: 'canceling statement due to statement timeout' } }
    const next = new Map(cloud.rows)
    for (const row of rows) {
      const twin = row.record_type === 'shot_attempt' && [...next.values()].find((r) => (
        r.record_type === 'shot_attempt' && r.id !== row.id
        && r.gspro_round_id === row.gspro_round_id && r.gspro_shot_id === row.gspro_shot_id))
      if (twin) return { data: null, error: { message: 'duplicate key value violates unique constraint "live_caddie_lineage_attempt_gspro_shot_unique"' } }
      next.set(row.id, row)
    }
    cloud.rows = next
    return { data: null, error: null }
  },
})
const user = { id: 'player-1', email: 'player@example.com' }
const oneRow = (data) => {
  const query = { then: (resolve, reject) => Promise.resolve({ data: [data], error: null }).then(resolve, reject) }
  for (const name of ['select', 'eq', 'is', 'in', 'not', 'limit', 'order', 'insert', 'upsert', 'update', 'delete']) query[name] = () => query
  query.maybeSingle = async () => ({ data, error: null })
  query.single = query.maybeSingle
  return query
}

globalThis.window = Object.assign(target, {
  localStorage: storage,
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t },
  clearTimeout,
  setInterval: (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return t },
  clearInterval,
  location: { href: 'http://localhost/', origin: 'http://localhost', pathname: '/' },
  supabase: {
    createClient: () => ({
      auth: {
        getUser: async () => ({ data: { user }, error: null }),
        getSession: async () => ({ data: { session: { user, access_token: 't' } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      },
      from: (table) => (table === 'live_caddie_lineage_records'
        ? lineageTable()
        : oneRow({ email: user.email, enabled: true, is_admin: false, display_name: null })),
      rpc: async () => ({ data: null, error: null }),
    }),
  },
})
globalThis.localStorage = storage
const warn = console.warn
console.warn = () => undefined

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})

const ARCHIVE_KEY = 'looper-live-gspro-round-archive-v1'
const T0 = Date.now()
const at = (s) => new Date(T0 + s * 1000).toISOString()
const SHOTS = 500
const RID = 81
const shot = (n) => ({
  key: `${RID}:${n}`, roundId: RID, courseKey: 'range', shotId: String(n), holeNumber: 1, holeShot: n, globalShotNumber: n,
  observedAt: at(n), startingSurfaceRaw: 2, endingSurfaceRaw: 2, distanceToPinYds: 100, ballSpeedMph: 110,
  carryYards: 150, totalYards: 155, verticalLaunchAngleDegrees: 18, horizontalLaunchAngleDegrees: 0,
  totalSpinRpm: 7000, spinAxisDegrees: 0, isHoled: false, isGimme: false, actualClub: null, recommendedClub: null,
  clubSource: null, includeInAnalysis: true, attributedAt: null,
  clubInference: { predictedClub: '8i', confidence: 0.6, alternatives: [], modelVersion: 'test', evaluatedAt: at(n), metricsUsed: [] },
})
const writeArchive = (count) => storage.setItem(ARCHIVE_KEY, JSON.stringify({
  version: 1,
  rounds: [{
    id: `r${RID}`, roundId: RID, courseKey: 'range', firstObservedAt: at(1), lastObservedAt: at(count),
    shots: Array.from({ length: count }, (_, i) => shot(i + 1)), schemaVersion: 1,
  }],
}))

try {
  const store = await load('/src/liveCaddie/shotLineageStore.ts')
  const { LIVE_CADDIE_START_ROUND_EVENT } = await load('/src/liveCaddie/roundRuntime.ts')

  const stop = store.startLiveCaddieShotLineage()
  target.dispatchEvent(new CustomEvent(LIVE_CADDIE_START_ROUND_EVENT, { detail: { startedAt: at(0) } }))

  // Every attempt ever made, by shot.
  const made = new Map()
  const setItem = storage.setItem.bind(storage)
  storage.setItem = (key, value) => {
    setItem(key, value)
    if (key !== 'looper-live-caddie-lineage-v1') return
    const last = JSON.parse(value).records.slice(-1).filter((r) => r.recordType === 'shot_attempt')
    for (const r of last) made.set(r.gsproShotId, (made.get(r.gsproShotId) ?? new Set()).add(r.id))
  }
  writeArchive(SHOTS)
  await wait(Number(process.env.LOOP_MS ?? 12000))
  const attempts = [...made.values()].reduce((n, ids) => n + ids.size, 0)
  const most = Math.max(...cloud.sends)
  if (process.env.SHOW) console.log({ shots: made.size, attempts, sends: cloud.sends.length, most, mostOpen: cloud.mostOpen, saved: cloud.rows.size })
  assert.equal(made.size, SHOTS, 'every shot has an attempt')
  assert.ok(store.loadLiveCaddieLineageStore().records.length <= 1200)
  assert.equal(attempts, SHOTS, 'one attempt per shot, however often the round is looked at')
  assert.ok(most <= store.CLOUD_BATCH_RECORDS, `sent in pieces, not ${most} at once`)
  assert.equal(cloud.mostOpen, 1, 'one send at a time')
  assert.equal([...cloud.rows.values()].filter((r) => r.record_type === 'shot_attempt').length, SHOTS, 'all of them reached the cloud')
  assert.ok(cloud.checks.length > 0 && cloud.checks.every((f) => f.includes('gspro_shot_id is null')), 'the check can use its index')

  // The cloud in trouble: it is asked less and less often, not once per record.
  cloud.down = true
  const before = cloud.sends.length
  writeArchive(SHOTS + 3)
  await wait(8500)
  assert.ok(cloud.sends.length - before <= 3, `${cloud.sends.length - before} sends in 8 s while it is down`)
  cloud.down = false
  await wait(12000)
  assert.equal([...cloud.rows.values()].filter((r) => r.record_type === 'shot_attempt').length, SHOTS + 3, 'nothing was lost')
  assert.deepEqual([1, 2, 3, 4, 20].map(store.cloudRetryDelayMs), [5000, 10000, 20000, 40000, 300000])

  // Two attempts for one shot in the same send: the first goes, everything else too.
  const rec = (id, recordType, gsproShotId) => ({ id, recordType, gsproRoundId: RID, gsproShotId })
  assert.deepEqual(store.oneAttemptPerShot([
    rec('a', 'shot_attempt', '7'), rec('b', 'shot_attempt', '7'), rec('c', 'shot_attempt', '8'), rec('o', 'shot_outcome', '7'),
  ]).map((r) => r.id), ['a', 'c', 'o'])

  stop()
  console.warn = warn
  console.log('lineage resend loop: ok')
} finally {
  console.warn = warn
  await server?.close()
}
process.exit(0)
