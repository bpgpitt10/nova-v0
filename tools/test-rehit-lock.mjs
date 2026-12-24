// A re-hit of a stroke (a GSPro mulligan) takes the club locked in for that stroke (overnight fix, 24 Dec 2026).
// Pipestem, 23 Dec, two players: the lock went on the first ball and the ball the player kept had no
// club, every time (h16 tee: Driver 92.8 yd tagged, the 206.2 yd re-hit untagged). 46 of 48 tagged
// re-hits in 30 days, on 8 players, looked like that.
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

const storage = new MemoryStorage()
globalThis.window = Object.assign(new EventTarget(), {
  localStorage: storage,
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t },
  clearTimeout,
  setInterval: (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return t },
  clearInterval,
  location: { href: 'http://localhost/', origin: 'http://localhost', pathname: '/' },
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

const ROUND = 226
const COURSE = 'Pipestem_v31'
const ME = { key: 'host', name: 'Host', guid: null }
const at = (base, seconds) => new Date(Date.parse(base) + seconds * 1000).toISOString()

const gsproShot = (shotId, holeNumber, holeShot, observedAt, extra = {}) => ({
  key: `${ROUND}:${holeNumber}:${shotId}`,
  player: ME,
  roundId: ROUND, courseKey: COURSE, shotId, holeNumber, holeShot, globalShotNumber: holeShot,
  observedAt,
  startingSurfaceRaw: 18, endingSurfaceRaw: 2,
  distanceToPinYds: 338, ballSpeedMph: 140, carryYards: 206.2, totalYards: 224,
  verticalLaunchAngleDegrees: 12, horizontalLaunchAngleDegrees: 0, totalSpinRpm: 2700, spinAxisDegrees: 0,
  backSpinRpm: 2650, sideSpinRpm: 0, gsproClubIndex: 1, rawMetrics: {},
  isHoled: false, isGimme: false,
  actualClub: null, recommendedClub: null, clubSource: null, includeInAnalysis: false, attributedAt: null,
  clubInference: null,
  ...extra,
})
const round = (shots) => ({
  id: `r${ROUND}`, roundId: ROUND, courseKey: COURSE, firstObservedAt: shots[0].observedAt,
  lastObservedAt: shots.at(-1).observedAt, shots, schemaVersion: 1,
})
const mishit = { carryYards: 92.8, totalYards: 120, ballSpeedMph: 88, verticalLaunchAngleDegrees: 4, distanceToPinYds: 443 }

try {
  const { armLiveClub, noteArmedLiveSpot, loadArmedLiveClub, clearArmedLiveClub } = await load('/src/lib/liveClubAttribution.ts')
  const archive = await load('/src/lib/liveGsproRoundArchive.ts')
  const { annotateNewShots, rehitLockFrom, shotUploadBatches, REHIT_LOCK_MAX_GAP_MS } = archive

  // ---- Pipestem h16 tee: Driver locked, a 92.8 yd mishit, then the 206.2 yd re-hit he played on
  const lock = armLiveClub('Driver', 'Driver', null)
  noteArmedLiveSpot(lock.armedAt, { holeNumber: 16, nextShotNumber: 1, roundId: ROUND })
  const firstAt = at(lock.armedAt, 30)
  const first = gsproShot('h16a', 16, 1, firstAt, mishit)
  const one = annotateNewShots({ round: round([first]), newShots: [first], observedAt: firstAt })
  assert.equal(one.round.shots[0].actualClub, 'Driver', 'the first ball takes the lock, as before')
  assert.equal(loadArmedLiveClub(), null, 'and uses it up')

  const rehitAt = at(firstAt, 36)
  const rehit = gsproShot('h16b', 16, 1, rehitAt)
  const two = annotateNewShots({ round: round([one.round.shots[0], rehit]), newShots: [rehit], observedAt: rehitAt })
  const [replaced, kept] = two.round.shots
  assert.equal(kept.actualClub, 'Driver', 'the ball he kept was hit with the Driver too')
  assert.equal(kept.clubSource, 'user')
  assert.equal(kept.includeInAnalysis, true)
  assert.equal(kept.recommendedClub, 'Driver')
  assert.equal(kept.attributedAt, rehitAt)
  assert.equal(replaced.actualClub, 'Driver', 'the replaced ball keeps its club')
  assert.equal(two.changed, true)
  const [attributedRows] = shotUploadBatches(two.round, 'u1')
  assert.deepEqual(attributedRows.map((row) => [row.shot_id, row.actual_club, row.club_source]),
    [['h16a', 'Driver', 'user'], ['h16b', 'Driver', 'user']], 'both go up with their club')

  // ---- both balls in one read
  const lock2 = armLiveClub('3W', '3W', null)
  noteArmedLiveSpot(lock2.armedAt, { holeNumber: 16, nextShotNumber: 2, roundId: ROUND })
  const pairAt = at(lock2.armedAt, 50)
  const a = gsproShot('h16s2a', 16, 2, pairAt, { startingSurfaceRaw: 2, globalShotNumber: 2 })
  const b = gsproShot('h16s2b', 16, 2, pairAt, { startingSurfaceRaw: 2, globalShotNumber: 3 })
  const pair = annotateNewShots({ round: round([a, b]), newShots: [a, b], observedAt: pairAt })
  assert.deepEqual(pair.round.shots.map((shot) => shot.actualClub), ['3W', '3W'], 'one read with both balls: both 3W')

  // ---- the next stroke, with nothing locked, takes nothing
  const nextAt = at(pairAt, 60)
  const third = gsproShot('h16s3', 16, 3, nextAt, { startingSurfaceRaw: 1 })
  const three = annotateNewShots({ round: round([...pair.round.shots, third]), newShots: [third], observedAt: nextAt })
  assert.equal(three.round.shots.at(-1).actualClub ?? null, null, 'a later stroke is not a re-hit')

  // ---- a club locked for the re-hit wins
  clearArmedLiveClub()
  const lock3 = armLiveClub('5i', '5i', null)
  noteArmedLiveSpot(lock3.armedAt, { holeNumber: 13, nextShotNumber: 3, roundId: ROUND })
  const t3 = at(lock3.armedAt, 20)
  const c1 = gsproShot('h13a', 13, 3, t3, { startingSurfaceRaw: 1 })
  const c1Saved = annotateNewShots({ round: round([c1]), newShots: [c1], observedAt: t3 }).round.shots[0]
  const lock4 = armLiveClub('SW', 'SW', null)
  noteArmedLiveSpot(lock4.armedAt, { holeNumber: 13, nextShotNumber: 3, roundId: ROUND })
  const t4 = at(lock4.armedAt, 20)
  const c2 = gsproShot('h13b', 13, 3, t4, { startingSurfaceRaw: 1 })
  const c2Saved = annotateNewShots({ round: round([c1Saved, c2]), newShots: [c2], observedAt: t4 }).round.shots[1]
  assert.equal(c2Saved.actualClub, 'SW', 'he locked another club for the re-hit: that one')

  // ---- not for: putts, another lie, another player, too long after, a shot that already has a club
  const base = { ...c1Saved, attributedAt: t3 }
  const like = (extra) => gsproShot('x', 13, 3, at(t3, 30), { startingSurfaceRaw: 1, ...extra })
  assert.ok(rehitLockFrom([base], like({})), 'the same stroke, same lie, same player: yes')
  assert.equal(rehitLockFrom([{ ...base, startingSurfaceRaw: 5 }], like({ startingSurfaceRaw: 5 })), null, 'never putts')
  assert.equal(rehitLockFrom([base], like({ startingSurfaceRaw: 2 })), null, 'another lie: not the same spot')
  assert.equal(rehitLockFrom([base], like({ player: { key: 'guest', name: 'Guest', guid: null } })), null, 'another player\'s ball')
  assert.equal(rehitLockFrom([base], like({ roundId: ROUND + 1 })), null, 'another GSPro round')
  assert.equal(rehitLockFrom([base], like({ holeShot: 4 })), null)
  assert.equal(rehitLockFrom([base], gsproShot('x', 13, 3, at(t3, REHIT_LOCK_MAX_GAP_MS / 1000 + 5), { startingSurfaceRaw: 1 })), null, 'half an hour later')
  assert.equal(rehitLockFrom([base], like({ actualClub: '9i', clubSource: 'user' })), null, 'never over a club it has')
  assert.equal(rehitLockFrom([{ ...base, clubSource: null, actualClub: null }], like({})), null, 'nothing locked: nothing to copy')

  // ---- Looper's own lock ("Every shot"): the copy gets the same "does it look like the club?" check
  const looperBase = { ...base, actualClub: 'Driver', clubSource: 'looper', looperLock: { stockCarryYds: 216, fits: false } }
  const good = rehitLockFrom([looperBase], like({ startingSurfaceRaw: 1 }))
  assert.equal(good.clubSource, 'looper')
  assert.equal(good.looperLock.stockCarryYds, 216)
  assert.equal(good.looperLock.fits, true, 'a full drive fits the Driver')
  assert.equal(good.includeInAnalysis, true)
  const poor = rehitLockFrom([looperBase], like({ startingSurfaceRaw: 1, ballSpeedMph: 60, verticalLaunchAngleDegrees: 3, backSpinRpm: 1200 }))
  assert.equal(poor.looperLock.fits, false, 'a topped one does not')
  assert.equal(poor.includeInAnalysis, false, 'so it stays out of the bag')

  console.log('test-rehit-lock: ok')
} finally {
  console.warn = warn
  await server?.close()
}
