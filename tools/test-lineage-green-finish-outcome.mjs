// An approach that finishes on the green keeps its result when GSPro writes the
// hole's last shots together (overnight fix, 17 Dec 2026). With gimmes or
// auto-putt, the approach, its putts and the next tee arrive in the same second,
// so Live Caddie never shows a "ball on the green" spot naming the approach.
// The result (where it finished, how close) waited for that spot and was never
// saved: 9 of 10 locked-in approaches that finished on the green on 17 Dec
// (Cypress Point h10: 8i from 174 yd to 6 yd), 16 of 18 on 13-17 Dec.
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
// Shots are stamped just after now, so each lock-in (stamped now) comes before its shot.
const T0 = Date.now()
const t = (m) => new Date(T0 + m * 60000).toISOString()
const COURSE = 'cypress_point_club_v3_3_gsp'
const RID = 1721

let global = 0
const shot = (shotId, holeNumber, holeShot, observedAt, extra = {}) => ({
  key: `${RID}:${holeNumber}:${shotId}`,
  roundId: RID, courseKey: COURSE, shotId, holeNumber, holeShot, globalShotNumber: ++global,
  observedAt,
  startingSurfaceRaw: 2, endingSurfaceRaw: 5,
  distanceToPinYds: 6, ballSpeedMph: 110, carryYards: 171, totalYards: 175,
  verticalLaunchAngleDegrees: 18, horizontalLaunchAngleDegrees: 0, totalSpinRpm: 7000, spinAxisDegrees: 0,
  isHoled: false, isGimme: false,
  actualClub: null, recommendedClub: null, clubSource: null, includeInAnalysis: true, attributedAt: null,
  clubInference: { predictedClub: '8i', confidence: 0.6, alternatives: [], modelVersion: 'test', evaluatedAt: observedAt, metricsUsed: [] },
  ...extra,
})
const putt = (shotId, holeNumber, holeShot, observedAt, extra = {}) => shot(shotId, holeNumber, holeShot, observedAt, {
  startingSurfaceRaw: 5, endingSurfaceRaw: 5, ballSpeedMph: 8, carryYards: 0, totalYards: 5,
  distanceToPinYds: 1, clubInference: null, ...extra,
})
const writeArchive = (shots) => storage.setItem(ARCHIVE_KEY, JSON.stringify({
  version: 1,
  rounds: [{
    id: `r${RID}`, roundId: RID, courseKey: COURSE, firstObservedAt: shots[0]?.observedAt ?? t(0),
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
    detail: { courseKey: COURSE, roundId: RID, surfaceSource: 'currentRound', source: 'gspro', ...detail },
  }))
  const records = () => loadLiveCaddieLineageStore().records
  const outcomeFor = (attempt) => records().findLast((r) => r.recordType === 'shot_outcome' && r.attemptId === attempt.id)

  // Hole 1, putted stroke by stroke: the green spot names the approach (worked before; must not change).
  spot({ key: `${RID}:1:1:none`, holeNumber: 1, nextShotNumber: 1, distanceToPinYds: 380, surface: 'tee', latestShotKey: null })
  await settle()
  const tee1 = shot('t1', 1, 1, t(1), { startingSurfaceRaw: 18, endingSurfaceRaw: 2, distanceToPinYds: 150, carryYards: 230, actualClub: 'Driver', clubSource: 'user' })
  writeArchive([tee1])
  spot({ key: `${RID}:1:2:t1`, holeNumber: 1, nextShotNumber: 2, distanceToPinYds: 150, surface: 'fairway', latestShotKey: tee1.key })
  await settle(1200)
  armLiveClub('8i', '8i', null)
  await settle(50)
  const app1 = shot('a1', 1, 2, t(2), { distanceToPinYds: 5 })
  writeArchive([tee1, app1])
  spot({ key: `${RID}:1:3:a1`, holeNumber: 1, nextShotNumber: 3, distanceToPinYds: 5, surface: 'green', latestShotKey: app1.key })
  await settle(1200)
  const greenSpot1 = records().find((r) => r.recordType === 'state' && r.payload.latestShotKey === app1.key)
  const app1Attempt = records().find((r) => r.recordType === 'shot_attempt' && r.gsproShotId === 'a1')
  assert.ok(app1Attempt?.shotSpecId, 'hole 1 approach links to its locked-in club')
  assert.equal(outcomeFor(app1Attempt)?.stateId, greenSpot1.id, 'hole 1: the green spot that names the approach is its result')
  const p1 = putt('p1', 1, 3, t(3), { isHoled: true, distanceToPinYds: 0 })
  writeArchive([tee1, app1, p1])
  await settle(1200)

  // Hole 2, the real case: tee and second-shot spots, a locked-in 8i, then GSPro writes the
  // approach and both putts in the same second, and the next spot Live Caddie shows is hole 3's tee.
  spot({ key: `${RID}:2:1:none`, holeNumber: 2, nextShotNumber: 1, distanceToPinYds: 465, surface: 'tee', latestShotKey: null })
  await settle()
  const tee2 = shot('t2', 2, 1, t(5), { startingSurfaceRaw: 18, endingSurfaceRaw: 2, distanceToPinYds: 174, carryYards: 291, actualClub: 'Driver', clubSource: 'user' })
  writeArchive([tee1, app1, p1, tee2])
  spot({ key: `${RID}:2:2:t2`, holeNumber: 2, nextShotNumber: 2, distanceToPinYds: 174, surface: 'fairway', latestShotKey: tee2.key })
  await settle(1200)
  armLiveClub('8i', '8i', null)
  await settle(50)
  const spec = records().findLast((r) => r.recordType === 'shot_spec')
  const app2 = shot('a2', 2, 2, t(7), { distanceToPinYds: 6 })
  const p2a = putt('p2a', 2, 3, t(7), { distanceToPinYds: 1 })
  const p2b = putt('p2b', 2, 4, t(7), { isHoled: true, distanceToPinYds: 0 })
  writeArchive([tee1, app1, p1, tee2, app2, p2a, p2b])
  spot({ key: `${RID}:3:1:none`, holeNumber: 3, nextShotNumber: 1, distanceToPinYds: 160, surface: 'tee', latestShotKey: null })
  await settle(2500) // two reconcile passes: the putts' spots are rebuilt on the first

  const app2Attempt = records().find((r) => r.recordType === 'shot_attempt' && r.gsproShotId === 'a2')
  assert.ok(app2Attempt, 'hole 2 approach recorded')
  assert.equal(app2Attempt.shotSpecId, spec.id, 'hole 2 approach links to the locked-in 8i')
  assert.equal(records().some((r) => r.recordType === 'state' && r.payload.latestShotKey === app2.key), false,
    'no spot names the hole 2 approach (the case this covers)')
  const out2 = outcomeFor(app2Attempt)
  assert.ok(out2, 'hole 2 approach has its result even with no green spot naming it')
  assert.equal(out2.payload.endingSurface, 'green')
  assert.equal(out2.payload.distanceToPinYdsRaw, 6)
  assert.equal(out2.payload.carryYards, 171)
  const firstPuttSpot = records().find((r) => r.id === out2.stateId)
  assert.equal(firstPuttSpot?.payload.holeNumber, 2, 'the result is the first putt\'s spot, on hole 2')
  assert.equal(firstPuttSpot?.payload.nextShotNumber, 3)

  // The first putt (not holed) gets its result from the second putt's spot too; the holing putt from being holed.
  const p2aAttempt = records().find((r) => r.recordType === 'shot_attempt' && r.gsproShotId === 'p2a')
  const p2bAttempt = records().find((r) => r.recordType === 'shot_attempt' && r.gsproShotId === 'p2b')
  assert.equal(outcomeFor(p2aAttempt)?.payload.putting?.endDistanceToPinYds, 1, 'first putt ends where the second starts')
  assert.equal(outcomeFor(p2bAttempt)?.payload.terminal, true)

  // A shot with nothing after it yet still waits (its result isn't known).
  const tee3 = shot('t3', 3, 1, t(9), { startingSurfaceRaw: 18, endingSurfaceRaw: 1, distanceToPinYds: 40, carryYards: 120 })
  writeArchive([tee1, app1, p1, tee2, app2, p2a, p2b, tee3])
  await settle(1200)
  const tee3Attempt = records().find((r) => r.recordType === 'shot_attempt' && r.gsproShotId === 't3')
  assert.ok(tee3Attempt, 'hole 3 tee shot recorded')
  assert.equal(outcomeFor(tee3Attempt), undefined, 'no result before the ball\'s next spot is known')

  stop()
  console.warn = warn
  console.log('lineage green-finish outcome without a green spot: ok')
} finally {
  console.warn = warn
  await server?.close()
}
process.exit(0)
