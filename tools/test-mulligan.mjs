// Mulligans (Pebble 2, 9 Dec; Bandon Dunes 1, 26 Dec 2026): GSPro keeps the shot in its file until the
// replay, so a tap (or "Looper, mulligan") takes it back, for the player who hit it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const store = new Map([['looper-active-local-user-v1', 'u1'], ['looper.gspro-players.v1:u1', JSON.stringify([{ player_guid: 'b', player_name: 'Me', verdict: 'mine' }])]])
  globalThis.window = {
    location: { hostname: 'localhost', search: '' },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t }, clearTimeout,
  }
  const core = await server.ssrLoadModule('/src/adapters/browserGsproCourseStateCore.ts')
  const m = await server.ssrLoadModule('/src/adapters/gsproMulligan.ts')
  const log = await server.ssrLoadModule('/src/adapters/gsproTurnLog.ts')
  const M = 0.9144
  const pos = (x, z) => ({ x, y: 20, z })
  const shot = (id, n, from, to, leftM, surface, g, extra = {}) => ({
    ShotID: id, RoundID: 367, CourseKey: 'bandon', Hole: 0, HoleShot: n, GlobalShotNumber: g, UserGuid: 'b', PlayerName: 'Me',
    StartingPOS: from, EndingPOS: to, DistanceToPin: leftM, StartingSurface: n === 1 ? 18 : 2, EndingSurface: surface, BallSpeed: 60, TotalDistance: 50, ...extra,
  })
  const his = { UserGuid: 't', PlayerName: 'Mike' }
  const pre = (n, extra = {}) => ({ RoundID: 367, CourseKey: 'bandon', Hole: 0, HoleShot: n, ...extra })
  const file = (shots, current) => JSON.stringify({ Shots: shots, CurrentShot: current })
  const build = (text) => core.__buildSnapshotForTests(text, '', '__no-course-selected__', false)
  const near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.02, `${why}: ${a} vs ${b}`)

  // Alone.
  const s1 = shot('a', 1, pos(0, 0), pos(0, 200), 138, 2, 1)
  const s2 = shot('b', 2, pos(0, 200), pos(0, 330), 6.9047, 1, 2)
  const s3 = shot('c', 3, pos(0, 330), pos(0, 332), 5.21, 1, 3)
  const before = await build(file([s1, s2, s3], pre(4, { DistanceToPin: 5.21, StartingSurface: 1 })))
  assert.equal(before.nextShotNumber, 4)
  assert.deepEqual(before.mulligan.newest.shotIds, ['c'])
  assert.equal(before.mulligan.taken, null)

  m.takeMulligan(before.mulligan.newest)
  const back = await build(file([s1, s2, s3], pre(4, { DistanceToPin: 5.21, StartingSurface: 1 })))
  assert.equal(back.nextShotNumber, 3, "GSPro's record still says shot 4")
  assert.equal(back.latestShot.shotId, 'b')
  near(back.distanceToPinYds, 6.9047 / M, "back at 22' 7\"")
  assert.equal(back.mulligan.newest, null, 'one at a time')
  m.undoMulligan(back.mulligan.taken)
  assert.equal((await build(file([s1, s2, s3], pre(4)))).latestShot.shotId, 'c', 'undo')

  // The replay takes its place under a new ShotID, and can itself be taken back.
  m.takeMulligan(before.mulligan.newest)
  const again = shot('d', 3, pos(0, 330), pos(0, 335), 1.9, 1, 3)
  for (const shots of [[s1, s2, again], [s1, s2, s3, again]]) {
    const after = await build(file(shots, pre(4, { DistanceToPin: 1.9, StartingSurface: 1 })))
    assert.equal(after.latestShot.shotId, 'd')
    assert.equal(after.nextShotNumber, 4)
    assert.equal(after.mulligan.taken, null)
    assert.deepEqual(after.mulligan.newest.shotIds, ['d'])
  }

  // The tee shot of a round.
  m.__resetMulligansForTests()
  const tee = await build(file([s1], pre(2, { DistanceToPin: 138, StartingSurface: 2 })))
  m.takeMulligan(tee.mulligan.newest)
  const teeBack = await build(file([s1], pre(2, { DistanceToPin: 138, StartingSurface: 2 })))
  assert.equal(teeBack.holeNumber, 1)
  assert.equal(teeBack.nextShotNumber, 1)
  assert.equal(teeBack.surface, 'tee')

  // A putt GSPro gave: the added stroke goes with it, and the hole isn't over.
  m.__resetMulligansForTests()
  const done = { activeShot: { sd: { isHoled: false, isGimme: true } } }
  const g3 = shot('e', 3, pos(0, 330), pos(0, 336), 1.1, 1, 3, done)
  const g4 = shot('f', 4, pos(0, 336), pos(0, 336), 1.1, 1, 4, done)
  const given = await build(file([s1, s2, g3, g4], pre(1, { Hole: 1 })))
  assert.equal(given.holeNumber, 2)
  assert.deepEqual(given.mulligan.newest.shotIds, ['e', 'f'])
  m.takeMulligan(given.mulligan.newest)
  const givenBack = await build(file([s1, s2, g3, g4], pre(1, { Hole: 1 })))
  assert.equal(givenBack.holeNumber, 1)
  assert.equal(givenBack.nextShotNumber, 3)

  // Two players. Both on the green, the other one putts from farther out and it's then my turn: his
  // mulligan gives him the turn back, from his old spot. GSPro's log still has his first putt.
  m.__resetMulligansForTests()
  const b1 = shot('b1', 1, pos(0, 0), pos(0, 200), 138.1, 2, 1)
  const t1 = shot('t1', 1, pos(0, 0), pos(5, 205), 131.96, 2, 1, his)
  const b2 = shot('b2', 2, pos(0, 200), pos(0, 335), 6.1, 1, 2)
  const t2 = shot('t2', 2, pos(5, 205), pos(2, 330), 6.904714, 1, 2, his)
  const t3 = shot('t3', 3, pos(2, 330), pos(1, 332), 5.21, 1, 3, his)
  const line = (player, score, left) => ` * ------- Shot Fired! ------- *\nActivePlayer: ${player}  currentHole: 0  strokes: 1  Previous Score: ${score}\nSelecting shot for player: ${player}\nLogging tdist: ${left} and ActiveGameGimmieDistance: 1.83\nNext Player\n`
  log.__resetTurnLogForTests()
  log.noteTurnLogText(line(0, 0, 138.1) + line(1, 0, 131.96) + line(0, 1, 6.1) + line(1, 1, 6.904714) + line(1, 2, 5.21))
  const five = file([b1, t1, b2, t2, t3], pre(3))
  const both = await build(five)
  assert.equal(both.multiplayer.upKey, 'b', 'mine: 6.1 m against 5.21')
  assert.deepEqual([both.mulligan.newest.shotIds[0], both.mulligan.newest.playerKey, both.mulligan.newest.playerName], ['t3', 't', 'Mike'])
  m.takeMulligan(both.mulligan.newest)
  const his3 = await build(five)
  assert.equal(his3.multiplayer.upKey, 't', 'his again')
  assert.equal(his3.multiplayer.turn, 'other')
  assert.equal(his3.distanceToPinYds > 6, true, 'my own ball is untouched')
  // He hits it again.
  log.noteTurnLogText(line(1, 2, 2.4))
  const t3b = shot('t3b', 3, pos(2, 330), pos(1, 335), 2.4, 1, 3, his)
  const on = await build(file([b1, t1, b2, t2, t3b], pre(3)))
  assert.equal(on.multiplayer.upKey, 'b')
  assert.equal(on.mulligan.taken, null)
  assert.equal(on.mulligan.newest.shotIds[0], 't3b')

  // Nothing taken: GSPro's text is passed on as it is.
  m.__resetMulligansForTests()
  assert.equal(m.roundTextWithMulligan(five, JSON.parse(five).Shots, null, () => ({ key: 'b' })), five)
  // The saved round reads GSPro's file, not this.
  for (const path of ['adapters/browserGsproCourseArchive.ts', 'lib/liveGsproRoundArchive.ts', 'lib/linkedPlayerRounds.ts']) {
    assert.doesNotMatch(readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8'), /gsproMulligan/, path)
  }
  console.log('mulligan: ok')
} finally {
  await server.close()
}
