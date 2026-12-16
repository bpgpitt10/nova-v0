// One Start, one record round (overnight fix, 5 Dec 2026). Live Caddie announces an armed
// round again 0.6, 1.6 and 3 s after the page opens, and each announcement started a new
// record round. The hole 1 tee spot, saved between two of them, was left in an older round:
// the first tee shot never found it, got a rebuilt spot at the distance where the ball
// finished (Woodhaven hole 1: 98 yd on a 292 yd hole, "Looper said GW"), and a club locked
// in on the first tee was dropped. 34 of 34 first tee shots after Start in 30 days.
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

const target = new EventTarget()
const storage = new MemoryStorage()
globalThis.window = Object.assign(target, {
  localStorage: storage,
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t },
  clearTimeout,
  setInterval: (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return t },
  clearInterval,
  location: { href: 'http://localhost/', origin: 'http://localhost', pathname: '/' },
})
globalThis.localStorage = storage
const warn = console.warn
console.warn = () => undefined // the cloud is unreachable here; its retries warn

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})

const ARCHIVE_KEY = 'looper-live-gspro-round-archive-v1'
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))
// Times sit around now, so the lock-in (stamped now) comes just before its tee shot at t(27, 12).
const T0 = Date.now() - (27 * 60 + 12) * 1000 + 30000
const t = (m, s = 0) => new Date(T0 + (m * 60 + s) * 1000).toISOString()
const COURSE = 'Woodhaven_HD'

const shot = (shotId, holeNumber, holeShot, observedAt, extra = {}) => ({
  key: `61:${holeNumber}:${shotId}`,
  roundId: 61, courseKey: COURSE, shotId, holeNumber, holeShot, globalShotNumber: holeShot,
  observedAt,
  startingSurfaceRaw: 18, endingSurfaceRaw: 11,
  distanceToPinYds: 98, ballSpeedMph: 122, carryYards: 201, totalYards: 211,
  verticalLaunchAngleDegrees: 15, horizontalLaunchAngleDegrees: 0, totalSpinRpm: 4300, spinAxisDegrees: 0,
  isHoled: false, isGimme: false,
  actualClub: null, recommendedClub: null, clubSource: null, includeInAnalysis: true, attributedAt: null,
  clubInference: { predictedClub: '6i', confidence: 0.3, alternatives: [], modelVersion: 'test', evaluatedAt: observedAt, metricsUsed: [] },
  ...extra,
})
const writeArchive = (shots) => storage.setItem(ARCHIVE_KEY, JSON.stringify({
  version: 1,
  rounds: [{
    id: 'r61', roundId: 61, courseKey: COURSE, firstObservedAt: shots[0]?.observedAt ?? t(0),
    lastObservedAt: shots.at(-1)?.observedAt ?? t(0), shots, schemaVersion: 1,
  }],
}))

try {
  const { loadLiveCaddieLineageStore, startLiveCaddieShotLineage } = await load('/src/liveCaddie/shotLineageStore.ts')
  const { LIVE_CADDIE_START_ROUND_EVENT, LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT } = await load('/src/liveCaddie/roundRuntime.ts')
  const { armLiveClub } = await load('/src/lib/liveClubAttribution.ts')

  writeArchive([])
  const stop = startLiveCaddieShotLineage()
  const announce = (startedAt) => target.dispatchEvent(
    new CustomEvent(LIVE_CADDIE_START_ROUND_EVENT, { detail: { startedAt } }),
  )

  // Start, then the page announces the same armed round twice more.
  announce(t(25, 52))
  announce(t(25, 52))
  await settle(5)
  // Live Caddie places the ball on the hole 1 tee (no GSPro round yet).
  target.dispatchEvent(new CustomEvent(LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT, {
    detail: {
      key: 'manual-start:1:1', courseKey: null, roundId: null, holeNumber: 1, nextShotNumber: 1,
      surface: 'tee', surfaceSource: 'cached-tee', distanceToPinYds: 292.5, latestShotKey: null, source: 'manual-start',
    },
  }))
  await settle(5)
  // The third announcement lands after the tee spot was saved.
  announce(t(25, 52))
  await settle(5)

  let records = loadLiveCaddieLineageStore().records
  const rounds = records.filter((r) => r.recordType === 'round')
  assert.equal(rounds.length, 1, 'one Start is one record round, however often it is announced')
  const teeSpot = records.find((r) => r.recordType === 'state' && r.payload.shotStateKey === 'manual-start:1:1')
  assert.ok(teeSpot, 'hole 1 tee spot recorded')
  assert.equal(teeSpot.lineageRoundId, rounds[0].id)

  // The player locks in Driver on the first tee: it is saved on the tee spot.
  armLiveClub('Driver', 'Driver', null)
  await settle(50)
  records = loadLiveCaddieLineageStore().records
  const spec = records.findLast((r) => r.recordType === 'shot_spec')
  assert.ok(spec, 'the first tee pick is saved')
  assert.equal(spec.stateId, teeSpot.id, 'on the hole 1 tee spot')

  // The tee shot finishes 98 yd out: it links to the tee spot and the pick, with no rebuilt spot.
  writeArchive([shot('tee', 1, 1, t(27, 12), { actualClub: 'Driver', clubSource: 'user' })])
  await settle(1200)
  records = loadLiveCaddieLineageStore().records
  const attempt = records.find((r) => r.recordType === 'shot_attempt' && r.gsproShotId === 'tee')
  assert.ok(attempt, 'tee shot recorded')
  assert.equal(attempt.stateId, teeSpot.id, 'the first tee shot is hit from the hole 1 tee spot (292.5 yd), not a rebuilt one')
  assert.equal(attempt.shotSpecId, spec.id, 'and links to the pick')
  assert.equal(
    records.filter((r) => r.recordType === 'state' && r.payload.source === 'gspro-inferred-pre').length, 0,
    'no spot rebuilt at the finishing distance',
  )

  // A new Start (a new start time) is still a new record round.
  announce(t(50))
  await settle(5)
  assert.equal(loadLiveCaddieLineageStore().records.filter((r) => r.recordType === 'round').length, 2,
    'a new Start begins a new record round')

  stop()
  console.warn = warn
  console.log('lineage one round per Start: ok')
} finally {
  console.warn = warn
  await server?.close()
}
process.exit(0)
