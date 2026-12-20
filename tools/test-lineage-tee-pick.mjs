// A club locked in on the next tee belongs to that tee's spot (overnight fix,
// 30 Nov 2026). When the holing putt has no recorded spot, Looper rebuilds one
// ('gspro-inferred-pre') and writes it after the next tee's spot. The pick was
// saved on that rebuilt spot: 24 tee picks in 30 days sat on the last hole's
// green under 2 yd from the pin (Wildwood Green hole 3 -> 4 on 29 Nov: a 7W
// pick on a spot 0.4 yd from the hole 3 pin, never linked to the tee shot).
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
// Shot times sit around now, so the lock-in below (stamped now) comes just before its tee shot at t(18).
const T0 = Date.now() - 18 * 60000 + 30000
const t = (m) => new Date(T0 + m * 60000).toISOString()
const COURSE = 'WildwoodGreen_GSP'

const shot = (shotId, holeNumber, holeShot, observedAt, extra = {}) => ({
  key: `313:${holeNumber}:${shotId}`,
  roundId: 313, courseKey: COURSE, shotId, holeNumber, holeShot, globalShotNumber: holeShot,
  observedAt,
  startingSurfaceRaw: 2, endingSurfaceRaw: 5,
  distanceToPinYds: 8, ballSpeedMph: 55, carryYards: 45, totalYards: 48,
  verticalLaunchAngleDegrees: 30, horizontalLaunchAngleDegrees: 0, totalSpinRpm: 7000, spinAxisDegrees: 0,
  isHoled: false, isGimme: false,
  actualClub: null, recommendedClub: null, clubSource: null, includeInAnalysis: true, attributedAt: null,
  clubInference: { predictedClub: 'GW', confidence: 0.6, alternatives: [], modelVersion: 'test', evaluatedAt: observedAt, metricsUsed: [] },
  ...extra,
})
const writeArchive = (shots) => storage.setItem(ARCHIVE_KEY, JSON.stringify({
  version: 1,
  rounds: [{
    id: 'r313', roundId: 313, courseKey: COURSE, firstObservedAt: shots[0]?.observedAt ?? t(0),
    lastObservedAt: shots.at(-1)?.observedAt ?? t(0), shots, schemaVersion: 1,
  }],
}))

try {
  const { loadLiveCaddieLineageStore, startLiveCaddieShotLineage } = await load('/src/liveCaddie/shotLineageStore.ts')
  const { LIVE_CADDIE_START_ROUND_EVENT, LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT } = await load('/src/liveCaddie/roundRuntime.ts')
  const { armLiveClub } = await load('/src/lib/liveClubAttribution.ts')

  writeArchive([])
  const stop = startLiveCaddieShotLineage()
  target.dispatchEvent(new CustomEvent(LIVE_CADDIE_START_ROUND_EVENT, { detail: { startedAt: t(0) } }))
  const spot = (detail) => target.dispatchEvent(new CustomEvent(LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT, {
    detail: { courseKey: COURSE, roundId: 313, surfaceSource: 'currentRound', source: 'gspro', ...detail },
  }))

  // Hole 3: the ball is on the green 6 yd out (third shot). The putt is holed.
  spot({ key: '313:3:3:approach', holeNumber: 3, nextShotNumber: 3, distanceToPinYds: 6.2, surface: 'green', latestShotKey: '313:3:approach' })
  await settle()
  const approach = shot('approach', 3, 2, t(15), { endingSurfaceRaw: 5, distanceToPinYds: 74 })
  // Hole 4 tee: Live Caddie sees the new spot.
  spot({ key: '313:4:1:none', holeNumber: 4, nextShotNumber: 1, distanceToPinYds: 161, surface: 'tee', surfaceSource: 'cached-tee', latestShotKey: null })
  await settle(5)
  // The holing putt arrives with no spot of its own (its hole shot is 4, the
  // green spot said 3), so Looper rebuilds one after the hole 4 tee spot.
  const holingPutt = shot('putt', 3, 4, t(16), { startingSurfaceRaw: 5, isHoled: true, distanceToPinYds: 0.4, clubInference: null })
  writeArchive([approach, holingPutt])
  await settle(1200) // one reconcile pass

  let records = loadLiveCaddieLineageStore().records
  const rebuilt = records.find((r) => r.recordType === 'state' && r.payload.source === 'gspro-inferred-pre' && r.payload.holeNumber === 3)
  const teeSpot = records.find((r) => r.recordType === 'state' && r.payload.shotStateKey === '313:4:1:none')
  assert.ok(teeSpot, 'hole 4 tee spot recorded')
  assert.ok(rebuilt, 'the holing putt got a rebuilt spot')
  assert.ok(records.indexOf(rebuilt) > records.indexOf(teeSpot), 'the rebuilt spot is written after the tee spot (the real order)')

  // The player locks in 7i (the real pick was 7W; the test bag has no 7W) on the hole 4 tee.
  armLiveClub('7i', '7i', null)
  await settle(50)
  records = loadLiveCaddieLineageStore().records
  const spec = records.findLast((r) => r.recordType === 'shot_spec')
  const decision = records.findLast((r) => r.recordType === 'decision' && r.payload.capturedAtArm === true)
  assert.ok(spec && decision, 'pick and decision saved')
  assert.equal(spec.stateId, teeSpot.id, 'the pick is on the hole 4 tee spot, not the hole 3 green')
  assert.equal(decision.stateId, teeSpot.id, 'the decision is on the hole 4 tee spot')

  // The tee shot links to the pick.
  const teeShot = shot('tee', 4, 1, t(18), { startingSurfaceRaw: 18, endingSurfaceRaw: 1, distanceToPinYds: 161, actualClub: '7i', clubSource: 'user' })
  writeArchive([approach, holingPutt, teeShot])
  await settle(1200)
  records = loadLiveCaddieLineageStore().records
  const attempt = records.find((r) => r.recordType === 'shot_attempt' && r.gsproShotId === 'tee')
  assert.ok(attempt, 'tee shot recorded')
  assert.equal(attempt.shotSpecId, spec.id, 'the tee shot links to the pick')
  assert.equal(attempt.stateId, teeSpot.id)

  stop()
  console.warn = warn
  console.log('lineage tee pick after a holed putt: ok')
} finally {
  console.warn = warn
  await server?.close()
}
process.exit(0)
