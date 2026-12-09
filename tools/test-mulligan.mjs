// Mulligan (Pebble 2, 9 Dec 2026): GSPro keeps the shot until the replay, so a tap takes it back.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const core = await server.ssrLoadModule('/src/adapters/browserGsproCourseStateCore.ts')
  const m = await server.ssrLoadModule('/src/adapters/gsproMulligan.ts')
  const pos = (x, z) => ({ x, y: 20, z })
  const shot = (id, n, start, end, dtp, surface, g) => ({
    ShotID: id, RoundID: 358, CourseKey: 'pebble', Hole: 1, HoleShot: n, GlobalShotNumber: g,
    StartingPOS: start, EndingPOS: end, DistanceToPin: dtp, EndingSurface: surface, BallSpeed: 60, TotalDistance: 50,
  })
  const s1 = shot('a', 1, pos(1773, 890), pos(1574, 954), 187, 2, 6)
  const s2 = shot('b', 2, pos(1574, 954), pos(1434, 986), 48, 1, 7)
  const s3 = shot('c', 3, pos(1434, 986), pos(1376, 967), 13, 1, 8)
  const pre = (n, dtp, surface) => ({ RoundID: 358, CourseKey: 'pebble', Hole: 1, HoleShot: n, DistanceToPin: dtp, StartingSurface: surface })
  const file = (shots, current) => JSON.stringify({ Shots: shots, CurrentShot: current })
  const build = (text) => core.__buildSnapshotForTests(text, '', '__no-course-selected__', false)

  const before = await build(file([s1, s2, s3], pre(4, 13, 1)))
  assert.equal(before.nextShotNumber, 4)
  assert.equal(before.latestShot.shotId, 'c')

  m.takeMulligan({ shotId: 'c', roundId: 358, hole: 1, holeShot: 3 })
  const taken = await build(file([s1, s2, s3], pre(4, 13, 1)))
  assert.equal(taken.latestShot.shotId, 'b', 'shot 3 is taken back')
  assert.equal(taken.nextShotNumber, 3, "GSPro's pre-shot (still shot 4) is ignored")
  assert.ok(Math.abs(taken.distanceToPinYds - 48 * 1.0936133) < 0.01, 'back where shot 3 started')

  m.undoMulligan('c')
  assert.equal((await build(file([s1, s2, s3], pre(4, 13, 1)))).latestShot.shotId, 'c', 'undo puts it back')

  // The replay arrives with a new ShotID: it shows, and GSPro's pre-shot counts again.
  m.takeMulligan({ shotId: 'c', roundId: 358, hole: 1, holeShot: 3 })
  const replay = shot('d', 3, pos(1434, 986), pos(1391, 978), 7, 1, 9)
  const after = await build(file([s1, s2, s3, replay], pre(4, 7, 1)))
  assert.equal(after.latestShot.shotId, 'd')
  assert.equal(after.nextShotNumber, 4)
  console.log('mulligan: ok')
} finally {
  await server.close()
}
