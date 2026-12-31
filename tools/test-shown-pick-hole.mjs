// "Looper said X" for a shot hit without locking in a club comes from the pick on
// screen just before GSPro's record arrived. With gimmes or auto-putt GSPro writes an
// approach and its putts in the same second, often after Live Caddie already shows the
// next tee, so the approach took the next tee's pick (overnight fix, 30 Dec 2026:
// FarmLinks HD 29 Dec h7, a GW approach from 100 yd to 6 ft saved as "Looper said 5H",
// the h8 tee's 183 yd pick; 3 such in 30 days on 3 players).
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
  const { noteShownRecommendation, shownRecommendationBefore } = await load('/src/lib/liveClubAttribution.ts')

  // The pure lookup first.
  const at = (s) => new Date(base + s * 1000).toISOString()
  const sample = (club, holeNumber, s) => ({ recommendedClub: club, intent: null, shownClub: club, holeNumber, seenAt: at(s) })
  const samples = [sample('GW', 7, 10), sample('5H', 8, 12)]
  assert.equal(shownRecommendationBefore(at(12.5), null, samples, 7)?.recommendedClub, 'GW', 'the next tee\'s pick is passed over for a hole 7 shot')
  assert.equal(shownRecommendationBefore(at(12.5), null, samples, 8)?.recommendedClub, '5H', 'a hole 8 shot takes the hole 8 pick')
  assert.equal(shownRecommendationBefore(at(12.5), null, samples)?.recommendedClub, '5H', 'no hole given: the last sample, as before')
  assert.equal(shownRecommendationBefore(at(12.5), null, [sample('5H', 8, 12)], 7), null, 'only the next hole\'s pick on screen: no "Looper said"')
  assert.equal(shownRecommendationBefore(at(12.5), null, [sample('5H', null, 12)], 7)?.recommendedClub, '5H', 'a sample with no hole is never filtered')
  assert.equal(shownRecommendationBefore(at(12.5), at(11), samples, 7), null, 'the floor still holds')

  // The lineage path: FarmLinks HD 29 Dec, hole 7. Driver to 100 yd; the approach (GW, green) and the
  // putts arrive in one second, after the page already shows hole 8's tee pick (5H, 183 yd).
  writeArchive([])
  const stop = startLiveCaddieShotLineage()
  target.dispatchEvent(new CustomEvent(LIVE_CADDIE_START_ROUND_EVENT, { detail: { startedAt: t(0) } }))
  const spot = (detail) => target.dispatchEvent(new CustomEvent(LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT, {
    detail: { courseKey: COURSE, roundId: 344, surfaceSource: 'currentRound', source: 'gspro', surface: 'fairway', ...detail },
  }))
  spot({ key: '344:7:2:tee7', holeNumber: 7, nextShotNumber: 2, distanceToPinYds: 100, latestShotKey: '344:7:tee7' })
  await settle()
  const state = loadLiveCaddieLineageStore().records.findLast((r) => r.recordType === 'state' && r.payload.shotStateKey === '344:7:2:tee7')
  assert.ok(state, 'hole 7 approach spot recorded')
  const s0 = Date.parse(state.createdAt)
  const iso = (ms) => new Date(s0 + ms).toISOString()
  noteShownRecommendation({ recommendedClub: 'GW', intent: null, shownClub: 'GW', holeNumber: 7, seenAt: iso(400) })
  noteShownRecommendation({ recommendedClub: '5H', intent: null, shownClub: '5H', holeNumber: 8, seenAt: iso(1500) })
  const approach = shot('app7', 7, 2, iso(2000), { startingSurfaceRaw: 2, endingSurfaceRaw: 5, distanceToPinYds: 6, carryYards: 104 })
  writeArchive([approach])
  await settle(1200)
  const decision = loadLiveCaddieLineageStore().records.find((r) => r.recordType === 'decision' && r.stateId === state.id)
  assert.ok(decision, '"Looper said" recorded on the hole 7 approach')
  assert.equal(decision.payload.recommendedClub, 'GW', 'the hole 7 pick, not hole 8\'s 5H')

  stop()
  console.warn = warn
  console.log('shown pick for another hole: ok')
} finally {
  console.warn = warn
  await server?.close()
}
process.exit(0)
