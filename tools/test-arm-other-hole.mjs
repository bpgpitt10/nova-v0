// A club locked in for one spot goes only on a shot from that spot (overnight fix, 9 Dec 2026).
// 3s Greenville, 9 Dec: Start a Round put Live Caddie on hole 1 while GSPro was on hole 9. GW
// locked in for the hole 1 tee (116 yd) was saved as the player's own club on the hole 9 tee
// shot, an 87 yd carry at 72 mph that Looper guessed LW at 98%.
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

const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))
const COURSE = '3s_Greenville'
const ROUND = 654

const gsproShot = (shotId, holeNumber, holeShot, observedAt, extra = {}) => ({
  key: `${ROUND}:${holeNumber}:${shotId}`,
  roundId: ROUND, courseKey: COURSE, shotId, holeNumber, holeShot, globalShotNumber: holeShot,
  observedAt,
  startingSurfaceRaw: 18, endingSurfaceRaw: 5,
  distanceToPinYds: 8.7, ballSpeedMph: 72.3, carryYards: 87.4, totalYards: 88.6,
  verticalLaunchAngleDegrees: 32, horizontalLaunchAngleDegrees: 0, totalSpinRpm: 8500, spinAxisDegrees: 0,
  isHoled: false, isGimme: false,
  actualClub: null, recommendedClub: null, clubSource: null, includeInAnalysis: true, attributedAt: null,
  ...extra,
})
const round = (shots) => ({
  id: `r${ROUND}`, roundId: ROUND, courseKey: COURSE, firstObservedAt: shots[0].observedAt,
  lastObservedAt: shots.at(-1).observedAt, shots, schemaVersion: 1,
})

try {
  const {
    armLiveClub, loadArmedLiveClub, noteArmedLiveSpot, armedClubFitsShot,
  } = await load('/src/lib/liveClubAttribution.ts')
  const { annotateNewShots } = await load('/src/lib/liveGsproRoundArchive.ts')

  // ---- the rule
  const hole1Start = { holeNumber: 1, nextShotNumber: 1, roundId: null }
  assert.equal(armedClubFitsShot(hole1Start, { roundId: ROUND, holeNumber: 9, holeShot: 1 }), 'stale', 'a later hole: not this lock')
  assert.equal(armedClubFitsShot(hole1Start, { roundId: ROUND, holeNumber: 1, holeShot: 1 }), 'apply', 'Start a Round on the right hole still works')
  const hole11Tee = { holeNumber: 11, nextShotNumber: 1, roundId: 317 }
  assert.equal(armedClubFitsShot(hole11Tee, { roundId: 317, holeNumber: 10, holeShot: 4 }), 'wait', 'a late record from the hole before waits')
  assert.equal(armedClubFitsShot(hole11Tee, { roundId: 317, holeNumber: 11, holeShot: 1 }), 'apply')
  assert.equal(armedClubFitsShot(hole11Tee, { roundId: 318, holeNumber: 11, holeShot: 1 }), 'stale', 'another GSPro round')
  const approach = { holeNumber: 5, nextShotNumber: 3, roundId: 317 }
  assert.equal(armedClubFitsShot(approach, { roundId: 317, holeNumber: 5, holeShot: 2 }), 'wait', 'an earlier stroke on the hole waits')
  assert.equal(armedClubFitsShot(approach, { roundId: 317, holeNumber: 5, holeShot: 3 }), 'apply')
  assert.equal(armedClubFitsShot(approach, { roundId: 317, holeNumber: 5, holeShot: 4 }), 'apply', 'a retake from the spot still takes the club')
  assert.equal(armedClubFitsShot(null, { roundId: 317, holeNumber: 9, holeShot: 1 }), 'apply', 'no spot known: as before')
  assert.equal(armedClubFitsShot({ holeNumber: null, nextShotNumber: null, roundId: 317 }, { roundId: 317, holeNumber: 9, holeShot: 1 }), 'apply')

  // ---- noting the spot is quiet and only onto the same lock
  let events = 0
  target.addEventListener('looper-live-caddie-armed-club-updated', () => { events += 1 })
  const armed = armLiveClub('GW', 'GW', null)
  await settle()
  const before = events
  noteArmedLiveSpot(armed.armedAt, hole1Start)
  assert.equal(events, before, 'noting the spot fires no "armed club changed" event')
  assert.deepEqual(loadArmedLiveClub().spot, hole1Start)
  noteArmedLiveSpot('2020-01-01T00:00:00.000Z', { holeNumber: 7, nextShotNumber: 1, roundId: 1 })
  assert.deepEqual(loadArmedLiveClub().spot, hole1Start, 'an older lock never overwrites the spot')

  // ---- 3s Greenville: the hole 9 tee shot doesn't take the hole 1 lock
  const observedAt = new Date(Date.parse(armed.armedAt) + 40_000).toISOString()
  const hole9Tee = gsproShot('h9tee', 9, 1, observedAt)
  const result = annotateNewShots({ round: round([hole9Tee]), newShots: [hole9Tee], observedAt })
  const saved = result.round.shots[0]
  assert.equal(result.consumedArmedClub, false)
  assert.equal(saved.actualClub ?? null, null, 'not saved as the player\'s own club')
  assert.notEqual(saved.clubSource, 'user')
  assert.equal(saved.recommendedClub ?? null, null, 'and no "Looper said GW" from the hole 1 card')
  assert.equal(loadArmedLiveClub(), null, 'the hole 1 lock is cleared')

  // ---- a late record from the hole before leaves the lock for the next tee
  const tee = armLiveClub('Driver', 'Driver', null)
  noteArmedLiveSpot(tee.armedAt, { holeNumber: 11, nextShotNumber: 1, roundId: ROUND })
  const later = new Date(Date.parse(tee.armedAt) + 5_000).toISOString()
  const lateChip = gsproShot('h10chip', 10, 4, later, { startingSurfaceRaw: 2, carryYards: 20, ballSpeedMph: 35 })
  const teeShot = gsproShot('h11tee', 11, 1, later, { carryYards: 231, ballSpeedMph: 140, totalSpinRpm: 2600, verticalLaunchAngleDegrees: 12 })
  const both = annotateNewShots({ round: round([lateChip, teeShot]), newShots: [lateChip, teeShot], observedAt: later })
  const [chipSaved, teeSaved] = both.round.shots
  assert.equal(chipSaved.actualClub ?? null, null, 'the late chip from hole 10 is not tagged Driver')
  assert.equal(teeSaved.actualClub, 'Driver', 'the hole 11 tee shot takes the Driver')
  assert.equal(teeSaved.clubSource, 'user')
  assert.equal(both.consumedArmedClub, true)
  assert.equal(loadArmedLiveClub(), null)

  // ---- a lock with no spot noted works as before
  const plain = armLiveClub('7i', '7i', null)
  const plainAt = new Date(Date.parse(plain.armedAt) + 5_000).toISOString()
  const any = gsproShot('h3', 3, 2, plainAt, { startingSurfaceRaw: 2 })
  const third = annotateNewShots({ round: round([any]), newShots: [any], observedAt: plainAt })
  assert.equal(third.round.shots[0].actualClub, '7i')

  // ---- Live Caddie notes the spot when a club is locked in
  const { startLiveCaddieShotLineage } = await load('/src/liveCaddie/shotLineageStore.ts')
  const { LIVE_CADDIE_START_ROUND_EVENT, LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT } = await load('/src/liveCaddie/roundRuntime.ts')
  const stop = startLiveCaddieShotLineage()
  target.dispatchEvent(new CustomEvent(LIVE_CADDIE_START_ROUND_EVENT, { detail: { startedAt: new Date().toISOString() } }))
  const spotAt = (detail) => target.dispatchEvent(new CustomEvent(LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT, {
    detail: { courseKey: COURSE, surfaceSource: 'cached-tee', source: 'manual-start', roundId: null, latestShotKey: null, ...detail },
  }))
  spotAt({ key: 'manual:1:1', holeNumber: 1, nextShotNumber: 1, distanceToPinYds: 116.1, surface: 'tee' })
  await settle()
  armLiveClub('GW', 'GW', null)
  await settle(50)
  assert.deepEqual(loadArmedLiveClub().spot, { holeNumber: 1, nextShotNumber: 1, roundId: null }, 'the lock knows it is for the hole 1 tee')
  // On a green spot nothing is noted (Live Caddie may still be on the last putt).
  spotAt({ key: `${ROUND}:2:3:x`, holeNumber: 2, nextShotNumber: 3, distanceToPinYds: 5, surface: 'green', source: 'gspro', roundId: ROUND, surfaceSource: 'currentRound' })
  await settle()
  armLiveClub('9i', '9i', null)
  await settle(50)
  assert.equal(loadArmedLiveClub().spot, null, 'no spot noted for a lock on a green spot')
  stop()

  console.warn = warn
  console.log('armed club only on a shot from its own spot: ok')
} finally {
  console.warn = warn
  await server?.close()
}
process.exit(0)
