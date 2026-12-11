// Whose turn from GSPro 4's Player.log (Brian and Miranda, Pebble 1-2, 9 Dec 2026): the lines below
// are that round's, in order (noise lines dropped). GSPro played golf's order every time.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const log = await server.ssrLoadModule('/src/adapters/gsproTurnLog.ts')
  const core = await server.ssrLoadModule('/src/adapters/browserGsproCourseStateCore.ts')
  const { multiplayerView } = await server.ssrLoadModule('/src/liveCaddie/roundPlayers.ts')

  const shot = (player, hole, prev, x, z, tdist, next, holed = false) => [
    ' * ------- Shot Fired! ------- *',
    'LaunchExt Vars: sp 100, el 20, az 0, ts 5000, sa 0, cy 100, id 1',
    ...(holed ? ['Distance to cup = 30mm, time:313.0999', 'Hole out !!!', 'Distance to cup = 30mm, time:313.1199', 'Hole out !!!'] : []),
    'ResetFriction',
    `ActivePlayer: ${player}  currentHole: ${hole}  strokes: 1  Previous Score: ${prev}`,
    ...(holed ? [] : [`Selecting shot for player: ${player}`, `Data for selected player: X ${x} Y 25 Z ${z}`, `Logging tdist: ${tdist} and ActiveGameGimmieDistance: 1.525`, 'SelectShotCopyScoreToTeammates = true']),
    ...(next ? ['Putt Out Mode', next] : []),
  ].join('\r\n')
  const hole1 = [
    shot(0, 0, 0, 1857.735, 845.3, 94.23734, 'Next Player'),
    shot(1, 0, 0, 1867.573, 864.6293, 104.0982, 'Next Player'),
    shot(1, 0, 1, 1770.313, 843.1257, 13.28613, 'Next Player'),
    shot(0, 0, 1, 1787.429, 851.6688, 23.66461, 'Next Player'),
    shot(0, 0, 2, 1765.371, 856.6821, 2.34426, 'Next Player'),
    shot(1, 0, 2, 1761.768, 858.3093, 4.15424, 'Next Player'),
    shot(1, 0, 3, 1765.06, 853.591, 1.628429, 'Same player'),
    shot(1, 0, 4, 0, 0, 0, 'Next Player', true),
    shot(0, 0, 3, 0, 0, 0, 'Next Player', true),
  ]
  const parsed = log.parseTurnLog(hole1.join('\r\n'))
  assert.equal(parsed.length, 9)
  assert.deepEqual(parsed.map((s) => [s.player, s.hole, s.previousScore, s.next, s.holed]), [
    [0, 1, 0, 'next', false], [1, 1, 0, 'next', false], [1, 1, 1, 'next', false], [0, 1, 1, 'next', false],
    [0, 1, 2, 'next', false], [1, 1, 2, 'next', false], [1, 1, 3, 'same', false], [1, 1, 4, 'next', true], [0, 1, 3, 'next', true],
  ])
  assert.equal(parsed[0].distanceM, 94.23734)
  assert.equal(parsed[7].distanceM, null, 'a holed ball has no distance')

  // golf's order, checked against who actually hit next in the round
  const honorsNone = () => null
  const upAfter = (n, honors = honorsNone) => log.logTurnUp(parsed.slice(0, n), [0, 1], honors)
  assert.equal(upAfter(1), 1, 'player 1 still on the tee')
  assert.equal(upAfter(2), 1, '104 m out is farther than 94')
  assert.equal(upAfter(3), 0, '94 against 13')
  assert.equal(upAfter(4), 0, '23.7 against 13.3: player 0 again')
  assert.equal(upAfter(5), 1, '2.3 against 13.3')
  assert.equal(upAfter(6), 1, '2.3 against 4.2')
  assert.equal(upAfter(7), 1, 'Same player: putting out')
  assert.equal(upAfter(8), 0, 'player 1 holed: player 0')
  assert.equal(upAfter(9, (hole) => (hole === 2 ? [0, 1] : null)), 0, 'all holed: honors on hole 2')
  assert.equal(upAfter(9), 0, "honors from the log itself: player 0's 4 beats 5")
  // Right after a ball stops, before "Next Player" is written: not yet.
  assert.equal(log.logTurnUp([...parsed.slice(0, 3), { ...parsed[3], next: null }], [0, 1], honorsNone), null)

  // Read in pieces with overlap, and "Next Player" arriving in the read after its shot.
  log.__resetTurnLogForTests()
  const text = hole1.slice(0, 3).join('\r\n')
  const cut = text.lastIndexOf('Putt Out Mode')
  log.noteTurnLogText(text.slice(0, cut))
  assert.equal(log.turnLogShots().at(-1).next, null)
  const v = log.turnLogVersion()
  log.noteTurnLogText(text.slice(Math.max(0, cut - 200)))      // the reader re-reads a little
  assert.equal(log.turnLogShots().length, 3, 'no shot twice')
  assert.equal(log.turnLogShots().at(-1).next, 'next')
  assert.ok(log.turnLogVersion() > v)
  log.noteTurnLogText('Putt Out Mode\r\nNext Player\r\n')     // only the tail: nothing changes, nothing breaks
  assert.equal(log.turnLogShots().length, 3)

  // Player numbers get names from the round file: DistanceToPin is the same metres as tdist.
  const B = 'a1b2c3d4-0000-4000-8000-000000000001'
  const M = 'a1b2c3d4-0000-4000-8000-000000000003'
  const rec = (guid, name, hole, holeShot, metres) => ({ UserGuid: guid, PlayerName: name, Hole: hole, HoleShot: holeShot, GlobalShotNumber: holeShot, DistanceToPin: metres, RoundID: 357 })
  const records = [rec(B, 'Brian', 0, 1, 94.2373352), rec(M, 'Miranda', 0, 1, 104.0982), rec(M, 'Miranda', 0, 2, 13.28613)]
  const claims = new Map([[B, { verdict: 'mine', name: 'Brian' }]])
  const view = multiplayerView(records, null, claims)
  assert.equal(view.turn, 'unknown', 'the file alone never knows')
  const withLog = core.withLogTurn(view, records, parsed.slice(0, 3))
  assert.equal(withLog.turnSource, 'log')
  assert.equal(withLog.upKey, B)
  assert.equal(withLog.turn, 'host', "Brian's 94 m is farther than Miranda's 13")
  assert.equal(core.withLogTurn(view, records, parsed.slice(0, 2)).upKey, M)
  assert.equal(core.withLogTurn(view, records, parsed.slice(0, 2)).turn, 'other')
  // Two balls millimetres apart in distance (Pebble 2, 9 Dec): each number still gets its own name.
  const tee2 = [rec(M, 'Miranda', 1, 1, 172.8875), rec(B, 'Brian', 1, 1, 172.8907)]
  const near = log.parseTurnLog([
    ' * ------- Shot Fired! ------- *', 'ActivePlayer: 1  currentHole: 1  strokes: 1  Previous Score: 0',
    'Selecting shot for player: 1', 'Logging tdist: 172.8875 and ActiveGameGimmieDistance: 1.525',
    ' * ------- Shot Fired! ------- *', 'ActivePlayer: 0  currentHole: 1  strokes: 1  Previous Score: 0',
    'Selecting shot for player: 0', 'Logging tdist: 172.8907 and ActiveGameGimmieDistance: 1.525', 'Next Player',
  ].join('\r\n'))
  const nearView = multiplayerView(tee2, null, claims)
  assert.equal(core.withLogTurn(nearView, tee2, near).upKey, B, 'Brian 3 mm farther: Brian, as GSPro had it')
  // A log from another round (no distance matches this round's records): the file's view stands.
  const other = parsed.slice(0, 3).map((s) => ({ ...s, distanceM: s.distanceM + 7 }))
  assert.equal(core.withLogTurn(view, records, other), view)
  // Gimmes (Pebble 1, 9 Dec, second round): inside GSPro's gimme distance the ball is in, and a
  // second ActivePlayer line with no shot fired adds the stroke. Miranda (1) had honors on 2; Looper
  // had said Brian.
  const g = (player, prev, tdist, nexts = 1) => [
    ' * ------- Shot Fired! ------- *', 'ResetFriction',
    `ActivePlayer: ${player}  currentHole: 0  strokes: 1  Previous Score: ${prev}`,
    `Selecting shot for player: ${player}`, `Logging tdist: ${tdist} and ActiveGameGimmieDistance: 1.525`,
    ...Array(nexts).fill('Next Player'),
  ].join('\r\n')
  const award = (player, prev) => `ActivePlayer: ${player}  currentHole: 0  strokes: 1  Previous Score: ${prev}`
  const round2 = [
    g(0, 0, 126.8058), g(1, 0, 136.4778, 2), g(1, 1, 17.48654), g(0, 1, 93.01562), g(0, 2, 20.07425),
    g(0, 3, 5.880898, 2), g(1, 2, 6.914068, 2), g(1, 3, 0.2190794, 0), award(1, 4), 'Next Player',
    g(0, 4, 1.363293, 0), award(0, 5),
  ]
  const gp = log.parseTurnLog(round2.join('\r\n'))
  assert.equal(gp.length, 9, 'the added strokes are not shots')
  assert.deepEqual(gp.slice(-2).map((s) => [s.player, s.holed, s.score]), [[1, true, 5], [0, true, 6]])
  const seq = [1, 1, 0, 0, 0, 1, 1, 0]
  seq.forEach((up, i) => assert.equal(log.logTurnUp(gp.slice(0, i + 1), [0, 1], honorsNone), up, `after shot ${i + 1}`))
  assert.equal(log.logTurnUp(gp, [0, 1], honorsNone), 1, 'Miranda 5, Brian 6: Miranda has honors on 2')
  assert.deepEqual(log.logHonors(gp, [0, 1], 2), [1, 0])
  // The added stroke read apart from its shot.
  log.__resetTurnLogForTests()
  const whole = round2.join('\r\n')
  const at = whole.lastIndexOf('ActivePlayer: 0  currentHole: 0  strokes: 1  Previous Score: 5')
  log.noteTurnLogText(whole.slice(0, at))
  log.noteTurnLogText(whole.slice(at))
  assert.equal(log.turnLogShots().length, 9)
  assert.equal(log.turnLogShots().at(-1).score, 6)
  // Four players (Sawgrass 1, 9 Dec): no "Next Player" while teeing off; GSPro places the next ball on
  // the tee instead, in player-number order on the round's first tee.
  const t4 = (player, tdist, placed = true) => [
    ' * ------- Shot Fired! ------- *', `ActivePlayer: ${player}  currentHole: 0  strokes: 1  Previous Score: 0`,
    `Selecting shot for player: ${player}`, `Logging tdist: ${tdist} and ActiveGameGimmieDistance: 3.05`,
    ...(placed ? ['Placement height adjust: Ball V3 (637.70, 16.84, 1199.20) Player XYZ 637.6967,16.8208,1199.198'] : []),
  ].join('\r\n')
  const four = log.parseTurnLog([t4(0, 151.4213), t4(1, 154.7164), t4(2, 113.945)].join('\r\n'))
  assert.deepEqual(four.map((s) => s.nextTee), [true, true, true])
  assert.equal(log.teeUp(four).player, 3, 'player 3 tees off next')
  assert.equal(log.teeUp(four.slice(0, 1)).player, 1)
  const T = 'a1b2c3d4-0000-4000-8000-000000000009'
  const N = 'a1b2c3d4-0000-4000-8000-00000000000a'
  const r4 = [rec(T, 'Tester', 0, 1, 151.4213), rec(M, 'Miranda', 0, 1, 154.7164), rec(B, 'Brian', 0, 1, 113.945)]
  const v4 = multiplayerView(r4, null, claims)
  const after3 = core.withLogTurn(v4, r4, four)
  assert.equal(after3.turn, 'other', 'Brian has teed off: not him (he was lit, 9 Dec)')
  assert.equal(after3.upKey, null, 'player 3 has no name yet')
  const before = core.withLogTurn(v4, r4, four.slice(0, 2))
  assert.equal(before.turn, 'unknown', "Brian hasn't hit yet: could be him")
  // The fourth tee shot: no new ball on the tee; the farthest plays.
  const all = log.parseTurnLog([t4(0, 151.4213), t4(1, 154.7164), t4(2, 113.945), t4(3, 140.2, false), 'Next Player'].join('\r\n'))
  const r4b = [...r4, rec(N, 'Nada', 0, 1, 140.2)]
  assert.equal(core.withLogTurn(multiplayerView(r4b, null, claims), r4b, all).upKey, M, 'Miranda 154.7 m, the farthest')
  // Hole 2 of that round: nothing at all between the tee shots. Honors (P1, P2, P3 on 4, ties in hole 1's
  // order, then P0 on 6) says who's next without waiting.
  const sh = (player, hole, prev, tdist, tail = []) => [' * ------- Shot Fired! ------- *',
    `ActivePlayer: ${player}  currentHole: ${hole}  strokes: 1  Previous Score: ${prev}`,
    `Selecting shot for player: ${player}`, `Logging tdist: ${tdist} and ActiveGameGimmieDistance: 3.05`, ...tail].join('\r\n')
  const aw = (player, hole, prev) => `ActivePlayer: ${player}  currentHole: ${hole}  strokes: 1  Previous Score: ${prev}`
  const P = ['Placement height adjust: Ball V3 (637.70, 16.84, 1199.20) Player XYZ 637.6967,16.8208,1199.198']
  const NP = ['Next Player', 'Next Player']
  const saw = log.parseTurnLog([
    sh(0, 0, 0, 151.4213, P), sh(1, 0, 0, 154.7164, P), sh(2, 0, 0, 113.945, P), sh(3, 0, 0, 117.2759, NP),
    sh(1, 0, 1, 13.73318, ['Next Player']), sh(0, 0, 1, 81.68874, NP), sh(3, 0, 1, 13.90703, NP), sh(2, 0, 1, 9.563102, ['Next Player']),
    sh(0, 0, 2, 12.68191, NP), sh(3, 0, 2, 0.3317889), aw(3, 0, 3), 'Next Player', sh(1, 0, 2, 1.022731), aw(1, 0, 3), 'Next Player',
    sh(0, 0, 3, 4.206194, ['Same player']), sh(0, 0, 4, 0.3322658), aw(0, 0, 5), 'Next Player',
    sh(2, 0, 2, 1.396014), aw(2, 0, 3), 'Real putt made and all players done - AllPlayersHoledOut',
    sh(1, 1, 0, 255.1779), sh(2, 1, 0, 245.6589), sh(3, 1, 0, 291.5888), sh(0, 1, 0, 274.3981, NP),
  ].join('\r\n'))
  const who = [1, 0, 3, 2, 0, 3, 1, 0, 0, 2, 1, 2, 3, 0, 3]
  assert.equal(saw.length, 18)
  ;[1, 2, 3].forEach((up, i) => assert.equal(log.teeUp(saw.slice(0, i + 1)).player, up, `first tee, after shot ${i + 1}`))
  who.forEach((up, i) => assert.equal(log.logTurnUp(saw.slice(0, i + 4), [0, 1, 2, 3], honorsNone), up, `Sawgrass, after shot ${i + 4}`))
  assert.deepEqual(log.logHonors(saw, [0, 1, 2, 3], 2), [1, 2, 3, 0])
  console.log('turn log: ok')
} finally {
  await server.close()
}
