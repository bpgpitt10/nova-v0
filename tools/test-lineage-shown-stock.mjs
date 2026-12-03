// A shot hit without locking in a club still records "Looper said X" from the
// card on screen (capturedAtArm false). The card's stock carry is for the club
// on screen, which can be an alternate the player tapped to look at. Overnight
// fix, 1 Dec 2026: 3 of 50 such picks in two weeks saved another club's stock
// carry, up to 28 yd off (Pebble Beach hole 2 tee, 30 Nov: Driver pick saved
// with the 3H's 208 yd while the Driver option showed 247 yd).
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
const COURSE = 'pebblebeach_gsp'
const base = Date.now() - 60_000
const t = (s) => new Date(base + s * 1000).toISOString()

const shot = (shotId, holeNumber, holeShot, observedAt, extra = {}) => ({
  key: `344:${holeNumber}:${shotId}`,
  roundId: 344, courseKey: COURSE, shotId, holeNumber, holeShot, globalShotNumber: holeShot,
  observedAt,
  startingSurfaceRaw: 18, endingSurfaceRaw: 2,
  distanceToPinYds: 150, ballSpeedMph: 150, carryYards: 240, totalYards: 260,
  verticalLaunchAngleDegrees: 12, horizontalLaunchAngleDegrees: 0, totalSpinRpm: 2600, spinAxisDegrees: 0,
  isHoled: false, isGimme: false,
  actualClub: null, recommendedClub: null, clubSource: null, includeInAnalysis: true, attributedAt: null,
  clubInference: { predictedClub: null, confidence: null, alternatives: [], modelVersion: 'test', evaluatedAt: observedAt, metricsUsed: [] },
  ...extra,
})
const writeArchive = (shots) => storage.setItem(ARCHIVE_KEY, JSON.stringify({
  version: 1,
  rounds: [{
    id: 'r344', roundId: 344, courseKey: COURSE, firstObservedAt: shots[0]?.observedAt ?? t(0),
    lastObservedAt: shots.at(-1)?.observedAt ?? t(0), shots, schemaVersion: 1,
  }],
}))

try {
  const { loadLiveCaddieLineageStore, startLiveCaddieShotLineage } = await load('/src/liveCaddie/shotLineageStore.ts')
  const { LIVE_CADDIE_START_ROUND_EVENT, LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT } = await load('/src/liveCaddie/roundRuntime.ts')
  const { noteShownRecommendation } = await load('/src/lib/liveClubAttribution.ts')

  writeArchive([])
  const stop = startLiveCaddieShotLineage()
  target.dispatchEvent(new CustomEvent(LIVE_CADDIE_START_ROUND_EVENT, { detail: { startedAt: t(0) } }))
  const spot = (detail) => target.dispatchEvent(new CustomEvent(LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT, {
    detail: { courseKey: COURSE, roundId: 344, surfaceSource: 'currentRound', source: 'gspro', surface: 'tee', ...detail },
  }))

  // Hole 1 tee: the card shows Looper's pick (Driver, 247 yd). The player swings
  // without locking anything in: the card's own numbers are the pick's.
  const shownOn = (stateKey, sample, shotId, holeNumber, prior) => {
    const state = loadLiveCaddieLineageStore().records.findLast((r) => r.recordType === 'state' && r.payload.shotStateKey === stateKey)
    assert.ok(state, `${stateKey} recorded`)
    noteShownRecommendation({ ...sample, seenAt: new Date(Date.parse(state.createdAt) + 500).toISOString() })
    const hit = shot(shotId, holeNumber, 1, new Date(Date.parse(state.createdAt) + 2000).toISOString())
    writeArchive([...prior, hit])
    return { state, hit }
  }
  const intent = (stockCarryYds) => ({
    variant: 'Stock', stockCarryYds, plannedCarryYds: stockCarryYds, modeledCarryYds: stockCarryYds, aimOffsetYds: 0,
    source: 'live-caddie-recommendation',
    options: [
      { club: 'Driver', rank: 1, carryYds: 247, expectedStrokes: 3.9 },
      { club: '3H', rank: 2, carryYds: 208, expectedStrokes: 3.95 },
    ],
  })

  spot({ key: '344:1:1:none', holeNumber: 1, nextShotNumber: 1, distanceToPinYds: 380, latestShotKey: null })
  await settle()
  const one = shownOn('344:1:1:none', { recommendedClub: 'Driver', intent: intent(247), shownClub: 'Driver' }, 'tee1', 1, [])
  await settle(1200)
  let records = loadLiveCaddieLineageStore().records
  const first = records.find((r) => r.recordType === 'decision' && r.stateId === one.state.id)
  assert.ok(first, '"Looper said Driver" recorded on hole 1')
  assert.equal(first.payload.capturedAtArm, false)
  assert.equal(first.payload.recommendedStockCarryYds, 247, 'the card showed the pick: its stock carry is kept')

  // Hole 2 tee: Looper picks Driver again; the player taps 3H to look at it (the
  // card now shows the 3H's 208 yd) and swings without locking anything in.
  spot({ key: '344:2:1:none', holeNumber: 2, nextShotNumber: 1, distanceToPinYds: 400, latestShotKey: null })
  await settle()
  const two = shownOn('344:2:1:none', { recommendedClub: 'Driver', intent: intent(208), shownClub: '3H' }, 'tee2', 2, [one.hit])
  await settle(1200)
  records = loadLiveCaddieLineageStore().records
  const second = records.find((r) => r.recordType === 'decision' && r.stateId === two.state.id)
  assert.ok(second, '"Looper said Driver" recorded on hole 2')
  assert.equal(second.payload.recommendedClub, 'Driver')
  assert.equal(second.payload.recommendedExpectedStrokes, 3.9, "the pick's own expected strokes")
  assert.notEqual(second.payload.recommendedStockCarryYds, 208, 'not the 3H on screen')

  // Hole 3 tee: a page from before this change (no club on the card): not trusted either.
  spot({ key: '344:3:1:none', holeNumber: 3, nextShotNumber: 1, distanceToPinYds: 420, latestShotKey: null })
  await settle()
  const three = shownOn('344:3:1:none', { recommendedClub: 'Driver', intent: intent(208) }, 'tee3', 3, [one.hit, two.hit])
  await settle(1200)
  records = loadLiveCaddieLineageStore().records
  const third = records.find((r) => r.recordType === 'decision' && r.stateId === three.state.id)
  assert.ok(third, '"Looper said Driver" recorded on hole 3')
  assert.notEqual(third.payload.recommendedStockCarryYds, 208, 'unknown card club: not the card\'s number')

  stop()
  console.warn = warn
  console.log('lineage shown pick stock carry: ok')
} finally {
  console.warn = warn
  await server?.close()
}
process.exit(0)
