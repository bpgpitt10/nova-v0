// Multiplayer Live Caddie, phase 1: with others in the round, follow this account's own ball and
// know whose turn it is (project doc multiplayer-plan-2026-12-02). Solo: nothing changes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { multiplayerView, currentShotPlayer, hostRecords, playerKeyOf, turnFromPlayerBox, honorsUp } = await server.ssrLoadModule('/src/liveCaddie/roundPlayers.ts')

  const BRIAN = 'a1b2c3d4-0000-4000-8000-000000000001'
  const MIKE = 'a1b2c3d4-0000-4000-8000-000000000002'
  const pos = (x, z) => ({ x, y: 0, z })
  // GSPro counts each player's own shots (GlobalShotNumber, HoleShot): seen in two shared-sim
  // rounds' putts, 18 Nov 2026. Hole is zero-based.
  const shot = (guid, name, hole, holeShot, global, start, end, extra = {}) => ({
    UserGuid: guid, PlayerName: name, Hole: hole, HoleShot: holeShot, GlobalShotNumber: global,
    StartingPOS: start, EndingPOS: end, ...extra,
  })
  const tee = pos(0, 0)
  const records = [
    shot(BRIAN, 'Brian', 0, 1, 1, tee, pos(5, 250)),
    shot(MIKE, 'Mike', 0, 1, 1, tee, pos(-8, 220)),
    shot(MIKE, 'Mike', 0, 2, 2, pos(-8, 220), pos(2, 380)),
  ]
  const mine = new Map([[BRIAN, { verdict: 'mine', name: 'Brian' }]])

  // Solo: no view, so the page and the round follow are exactly as before.
  assert.equal(multiplayerView(records.slice(0, 1), null, mine), null)
  assert.equal(multiplayerView([records[0]], { ...records[0], HoleShot: 2 }, new Map()), null)

  // Brian's turn, GSPro names him in CurrentShot.
  const brianUp = { UserGuid: BRIAN, PlayerName: 'Brian', Hole: 0, HoleShot: 2, StartingPOS: pos(5, 250) }
  let view = multiplayerView(records, brianUp, mine)
  assert.equal(view.turn, 'host')
  assert.deepEqual(view.players.map((p) => [p.name, p.host, p.up, p.shots]), [['Brian', true, true, 1], ['Mike', false, false, 2]])
  assert.equal(view.askWhichPlayer, false)
  // Only Brian's ball is followed: Mike's two shots are left out.
  assert.deepEqual(hostRecords(records, view).map((r) => r.PlayerName), ['Brian'])

  // Mike's turn.
  view = multiplayerView(records, { UserGuid: MIKE, PlayerName: 'Mike', Hole: 0, HoleShot: 3, StartingPOS: pos(2, 380) }, mine)
  assert.equal(view.turn, 'other')
  assert.equal(view.upKey, MIKE)

  // CurrentShot without a name: whoever's ball is on its starting spot.
  assert.equal(currentShotPlayer({ Hole: 0, HoleShot: 2, StartingPOS: pos(5.2, 250.1) }, records), BRIAN)
  assert.equal(currentShotPlayer({ Hole: 0, HoleShot: 3, StartingPOS: pos(2, 380) }, records), MIKE)
  // On a tee every ball starts on the same spot: unknown without a name.
  assert.equal(currentShotPlayer({ Hole: 1, HoleShot: 1, StartingPOS: pos(0, 0) }, [
    shot(BRIAN, 'Brian', 1, 1, 9, tee, tee), shot(MIKE, 'Mike', 1, 1, 9, tee, tee),
  ]), null)
  // Nobody up known: Looper keeps showing your pick (turn unknown), never waits on a guess.
  view = multiplayerView(records, { Hole: 1, HoleShot: 1, StartingPOS: pos(40, 40) }, mine)
  assert.equal(view.turn, 'unknown')

  // A fresh account (nothing claimed) in a two-player round: ask "Which one is you?", follow nobody's
  // ball in particular (all records, as before) until answered.
  view = multiplayerView(records, brianUp, new Map())
  assert.equal(view.askWhichPlayer, true)
  assert.equal(view.turn, 'unknown')
  assert.equal(hostRecords(records, view).length, 3)
  // "Not me" for both: still asking.
  view = multiplayerView(records, brianUp, new Map([[BRIAN, { verdict: 'not-mine', name: 'Brian' }], [MIKE, { verdict: 'not-mine', name: 'Mike' }]]))
  assert.equal(view.askWhichPlayer, true)
  // A claim made by name alone (older rows) still counts.
  view = multiplayerView(records, brianUp, new Map([['name:brian', { verdict: 'mine', name: 'Brian' }]]))
  assert.equal(view.turn, 'host')

  // The second player hasn't hit yet but is up: they count as in the round.
  view = multiplayerView([records[0]], { UserGuid: MIKE, PlayerName: 'Mike', Hole: 0, HoleShot: 1, StartingPOS: tee }, mine)
  assert.equal(view.players.length, 2)
  assert.equal(view.turn, 'other')

  // The player key matches saved rounds' (browserGsproCourseArchive.gsproPlayerOf).
  const { gsproPlayerOf } = await server.ssrLoadModule('/src/adapters/browserGsproCourseArchive.ts')
  for (const record of [records[0], { PlayerName: 'Guest' }, {}, { UserGuid: '00000000-0000-0000-0000-000000000000', PlayerName: 'X' }]) {
    assert.deepEqual(playerKeyOf(record), gsproPlayerOf(record))
  }

  // Whose turn reaches the Details line.
  const { summarizeGsproRoundFile, roundFileSummaryLine } = await server.ssrLoadModule('/src/lib/gsproRoundFileSummary.ts')
  const file = JSON.stringify({
    CurrentShot: { RoundID: 7, Hole: 0, HoleShot: 2, PlayerName: 'Brian', UserGuid: BRIAN },
    Shots: records.map((r, i) => ({ ...r, RoundID: 7, ShotID: `s${i}`, BallSpeed: 100 })),
  })
  const line = roundFileSummaryLine(summarizeGsproRoundFile(file), null)
  assert.match(line, /\/named/)
  assert.match(line, /r7x3g2p2/)

  // One read of the round file, as Live Caddie gets it: the ball is always this account's.
  {
    const store = new Map([
      ['looper-active-local-user-v1', 'u1'],
      ['looper.gspro-players.v1:u1', JSON.stringify([{ player_guid: 'b', player_name: 'Brian', verdict: 'mine' }])],
    ])
    globalThis.window = {
      localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    }
    try {
      const core = await server.ssrLoadModule('/src/adapters/browserGsproCourseStateCore.ts')
      const rec = (who, hole, hs, g, s, e, extra = {}) => ({
        RoundID: 9, ShotID: `${who}${hole}${hs}`, Hole: hole, HoleShot: hs, GlobalShotNumber: g, UserGuid: who,
        PlayerName: who === 'b' ? 'Brian' : 'Mike', StartingPOS: s, EndingPOS: e, BallSpeed: 100, TotalDistance: 200,
        CourseKey: 'x', DistanceToPin: 100, EndingSurface: 2, ...extra,
      })
      const read = (current, shots) => core.__buildSnapshotForTests(JSON.stringify({ CurrentShot: current, Shots: shots }), '', '__no-course-selected__', true)
      const shots = [rec('b', 0, 1, 1, pos(0, 0), pos(0, 250)), rec('m', 0, 1, 1, pos(0, 0), pos(0, 220)), rec('m', 0, 2, 2, pos(0, 220), pos(0, 380))]
      // Brian up: GSPro's next shot is his (its distance and lie are used).
      let snap = await read({ RoundID: 9, Hole: 0, HoleShot: 2, UserGuid: 'b', PlayerName: 'Brian', StartingSurface: 2, DistanceToPin: 140 }, shots)
      assert.equal(snap.multiplayer.turn, 'host')
      assert.equal(snap.latestShot.shotId, 'b01')
      assert.equal(Math.round(snap.distanceToPinYds), 153)
      // Mike up: still Brian's ball (Mike's second shot has the higher counter: before this, Looper
      // followed it), and Mike's lie and distance aren't used.
      snap = await read({ RoundID: 9, Hole: 0, HoleShot: 3, UserGuid: 'm', PlayerName: 'Mike', StartingSurface: 1, DistanceToPin: 30 }, shots)
      assert.equal(snap.multiplayer.turn, 'other')
      assert.equal(snap.latestShot.shotId, 'b01')
      assert.equal(snap.nextShotNumber, 2)
      assert.equal(Math.round(snap.distanceToPinYds), 109, "Brian's own distance, not Mike's 30")
      // Brian holed out, Mike still putting: Brian's next shot is hole 2's tee, ready while he waits.
      snap = await read({ RoundID: 9, Hole: 0, HoleShot: 5, UserGuid: 'm', PlayerName: 'Mike', StartingSurface: 5 }, [
        ...shots, rec('b', 0, 2, 2, pos(0, 250), pos(0, 395)), rec('b', 0, 3, 3, pos(0, 395), pos(0, 400), { activeShot: { sd: { isHoled: true } } }),
      ])
      assert.equal(snap.holeNumber, 2)
      assert.equal(snap.nextShotNumber, 1)
      // Mike tees off first on a hole: Brian, with no shot yet, waits on the tee (never Mike's ball).
      snap = await read({ RoundID: 9, Hole: 0, HoleShot: 2, UserGuid: 'm', PlayerName: 'Mike', StartingSurface: 2 }, [shots[1]])
      assert.equal(snap.latestShot, null)
      assert.equal(snap.holeNumber, 1)
      assert.equal(snap.nextShotNumber, 1)
      // Solo: no multiplayer field, the same snapshot as before.
      snap = await read({ RoundID: 9, Hole: 0, HoleShot: 2, UserGuid: 'b', PlayerName: 'Brian' }, [shots[0]])
      assert.equal(snap.multiplayer, undefined)
      assert.equal(snap.latestShot.shotId, 'b01')
    } finally {
      delete globalThis.window
    }
  }

  // GSPro's player box says whose turn it is when the file doesn't (Brian and Miranda, 9 Dec, Pebble 1:
  // CurrentShot named nobody). DistanceToPin is metres in the file.
  {
    const M = 'a1b2c3d4-0000-4000-8000-000000000003'
    const yd = (y) => y / 1.0936133
    const claims = new Map([[BRIAN, { verdict: 'mine', name: 'Brian' }]])
    const brianTee = shot(BRIAN, 'Brian', 0, 1, 1, tee, pos(0, 150), { DistanceToPin: yd(163.6) })
    // Before Miranda's first shot the file has Brian only: no view. The box shows Miranda on the tee at 333.7.
    assert.equal(multiplayerView([brianTee], null, claims), null)
    assert.deepEqual(turnFromPlayerBox(null, 333.7, 1, 163.6), { kind: 'not-you' })
    assert.equal(turnFromPlayerBox(null, 163.6, 1, 163.6), null, "the box shows Brian's ball: his turn as before")
    assert.equal(turnFromPlayerBox(null, 165, 1, 163.6), null, 'a read a yard or two off is still him')
    assert.equal(turnFromPlayerBox(null, 333.7, 1, null), null, 'no ball of his own to compare (his tee)')
    // After her tee shot (150.5 out): the box tells the two balls apart.
    const both = [brianTee, shot(M, 'Miranda', 0, 1, 1, tee, pos(0, 160), { DistanceToPin: yd(150.5) })]
    const v = multiplayerView(both, null, claims)
    assert.equal(v.turn, 'unknown', 'no name in CurrentShot')
    assert.deepEqual(v.players.map((p) => [p.name, p.lastHole, Math.round(p.distanceYds)]), [['Brian', 1, 164], ['Miranda', 1, 151]])
    assert.deepEqual(turnFromPlayerBox(v, 163.6, 1, 163.6), { kind: 'player', key: BRIAN })
    assert.deepEqual(turnFromPlayerBox(v, 150.5, 1, 163.6), { kind: 'player', key: M })
    // Brian chipped to 40; Miranda is up from 150.5.
    const after = [...both, shot(BRIAN, 'Brian', 0, 2, 2, pos(0, 150), pos(0, 290), { DistanceToPin: yd(40) })]
    assert.deepEqual(turnFromPlayerBox(multiplayerView(after, null, claims), 150.5, 1, 40), { kind: 'player', key: M })
    // Next hole: Brian holed out and teed off on 2; Miranda still on hole 1's green... and the box shows her tee on 2.
    const hole2 = [...after, shot(BRIAN, 'Brian', 1, 1, 5, tee, pos(0, 200), { DistanceToPin: yd(180) })]
    assert.deepEqual(turnFromPlayerBox(multiplayerView(hole2, null, claims), 402, 2, 180), { kind: 'player', key: M }, 'the one player still on the tee')
    // Two balls the same distance out: the box can't tell them apart.
    const tied = [brianTee, shot(M, 'Miranda', 0, 1, 1, tee, pos(0, 160), { DistanceToPin: yd(162.5) })]
    assert.equal(turnFromPlayerBox(multiplayerView(tied, null, claims), 163, 1, 163.6), null)

    // Honors on the next tee (Brian, 9 Dec): lowest score on the hole before goes first; a tie keeps
    // the order from that tee, back to the first tee, where it's who hit first. The file is in hit order.
    const hole = (who, name, h, strokes, holedLast = true) => Array.from({ length: strokes }, (_, i) =>
      shot(who, name, h, i + 1, 0, tee, pos(0, 100), { DistanceToPin: i === strokes - 1 && holedLast ? 0 : 50 }))
    const P = 'a1b2c3d4-0000-4000-8000-000000000004'
    // Hole 1: Brian tees first, both make 5. Hole 2 tee: Brian keeps honors.
    let file = [hole(BRIAN, 'Brian', 0, 5)[0], hole(M, 'Miranda', 0, 5)[0], ...hole(BRIAN, 'Brian', 0, 5).slice(1), ...hole(M, 'Miranda', 0, 5).slice(1)]
    assert.equal(honorsUp(multiplayerView(file, null, claims), 2), BRIAN)
    // Miranda wins hole 1 instead (4 to 5): she's first on 2.
    file = [hole(BRIAN, 'Brian', 0, 5)[0], hole(M, 'Miranda', 0, 4)[0], ...hole(BRIAN, 'Brian', 0, 5).slice(1), ...hole(M, 'Miranda', 0, 4).slice(1)]
    assert.equal(honorsUp(multiplayerView(file, null, claims), 2), M)
    // She ties hole 2 (5 each): she keeps honors on 3.
    file = [...file, hole(M, 'Miranda', 1, 5)[0], hole(BRIAN, 'Brian', 1, 5)[0], ...hole(M, 'Miranda', 1, 5).slice(1), ...hole(BRIAN, 'Brian', 1, 5).slice(1)]
    assert.equal(honorsUp(multiplayerView(file, null, claims), 3), M)
    // Someone already teed off on this hole, or someone still putting on the last: not honors' call.
    assert.equal(honorsUp(multiplayerView([...file, hole(M, 'Miranda', 2, 1, false)[0]], null, claims), 3), null)
    assert.equal(honorsUp(multiplayerView([...file.slice(0, -1)], null, claims), 3), null, 'Brian not holed out on 2')
    // Three players: two tie for lowest, the one who teed first on the hole before goes first.
    const three = [
      hole(P, 'Pat', 0, 4)[0], hole(BRIAN, 'Brian', 0, 4)[0], hole(M, 'Miranda', 0, 3)[0],
      ...hole(P, 'Pat', 0, 4).slice(1), ...hole(BRIAN, 'Brian', 0, 4).slice(1), ...hole(M, 'Miranda', 0, 3).slice(1),
    ]
    assert.equal(honorsUp(multiplayerView(three, null, claims), 2), M)
    const tie3 = three.map((r) => (r.PlayerName === 'Miranda' ? r : r))
    tie3.push(shot(M, 'Miranda', 0, 4, 0, tee, pos(0, 100), { DistanceToPin: 0 }))
    tie3.forEach((r) => { if (r.PlayerName === 'Miranda' && r.HoleShot === 3) r.DistanceToPin = 50 })
    assert.equal(honorsUp(multiplayerView(tie3, null, claims), 2), P, 'all on 4: Pat teed first on 1')
  }

  // GSPro's shot coming up can name Shot 1 of a hole you already finished (stale; one player's sim, 18
  // Dec). With others in the round only YOUR finished hole counts: Mike's ace on a par 3 must not send
  // you past a tee you haven't played.
  {
    const { staleCurrentShotHole } = await server.ssrLoadModule('/src/adapters/browserGsproCourseStateCore.ts')
    const done = { activeShot: { sd: { isHoled: true } }, EndingSurface: 5, DistanceToPin: 0, RoundID: 9, BallSpeed: 100 }
    const file = JSON.stringify({
      Shots: [
        { ...shot(BRIAN, 'Brian', 0, 4, 4, tee, tee, done), ShotID: 'b' },
        { ...shot(MIKE, 'Mike', 0, 4, 4, tee, tee, done), ShotID: 'm' },
        { ...shot(MIKE, 'Mike', 1, 1, 5, tee, tee, done), ShotID: 'ace' },
      ],
      CurrentShot: { RoundID: 9, Hole: 1, HoleShot: 1, StartingPOS: tee },
    })
    assert.equal(staleCurrentShotHole(file), 2, 'read as a solo round, hole 2 looks finished')
    assert.equal(staleCurrentShotHole(file, { hostKeys: new Set([BRIAN]) }), null, 'but Brian still has it to play')
    assert.equal(staleCurrentShotHole(file, { hostKeys: new Set([MIKE]) }), 2)
  }

  // "Every shot" and the voice wait for the turn (22 Dec): nothing is locked in, aimed or said while
  // someone else is up or before Looper knows whose turn it is.
  {
    const page = readFileSync(new URL('../src/pages/LiveCaddiePage.tsx', import.meta.url), 'utf8')
    assert.match(page, /const everyShotTrigger = autoAimSetting === 'every-shot' && !someoneElseUp && !turnUncertain/)
    assert.match(page, /const speechNow = [^\n]*!someoneElseUp && !turnUncertain/)
    // Your shot starts afresh when your turn comes, and a linked player's is not yours.
    assert.match(page, /const shotConditionsKey = liveMatchesHole\s*\n[^\n]*\$\{turnPart\}`/)
    assert.match(page, /liveSnapshot\?\.nextShotNumber, linkedTurnKey\]\)/)
  }

  // Before anyone has hit, the lineup alone says who is up (Brian, 23 Dec: the first tee named nobody).
  {
    const { saveLineup } = await server.ssrLoadModule('/src/liveCaddie/roundLineup.ts')
    const { firstTeeView } = await server.ssrLoadModule('/src/adapters/browserGsproCourseStateCore.ts')
    assert.equal(firstTeeView(), null, 'solo: nothing')
    saveLineup([{ kind: 'you', name: 'You' }, { kind: 'guest', name: 'Mike' }])
    const you = firstTeeView()
    assert.equal(you.turn, 'host')
    assert.deepEqual(you.players.map((p) => [p.host, p.up]), [[true, true], [false, false]])
    saveLineup([{ kind: 'guest', name: 'Mike' }, { kind: 'you', name: 'You' }])
    assert.equal(firstTeeView().turn, 'other', 'Mike was added first in GSPro')

    // Wrong order: tapping the other name on the first tee switches to them (their bag, their spot);
    // tapping back returns. If the tapped player hits first, the other is up next (Brian, 23 Dec).
    const links = await server.ssrLoadModule('/src/cloud/playerLinks.ts')
    const { setUpPlayerHint, withLineup } = await server.ssrLoadModule('/src/liveCaddie/roundPlayers.ts')
    const { shotStateKeyOf } = await server.ssrLoadModule('/src/adapters/browserGsproCourseState.ts')
    const before = globalThis.window
    const kept = new Map([['looper-active-local-user-v1', 'u1']])
    globalThis.window = {
      localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    }
    links.__setPlayerLinksForTests('u1', [{ id: 'l1', hostUserId: 'u1', playerUserId: 'u2', gsproPlayerId: MIKE, name: 'Mike', role: 'host' }])
    const lineup = [{ kind: 'you', name: 'You' }, { kind: 'linked', name: 'Mike', gsproPlayerId: MIKE }]
    saveLineup(lineup)
    const spotKey = () => shotStateKeyOf({ multiplayer: firstTeeView() }, 'manual-start')
    assert.equal(firstTeeView().followKey, null, 'your tee first')
    assert.equal(spotKey(), 'manual-start:1:1')
    setUpPlayerHint({ key: MIKE, shots: 0 })
    assert.equal(firstTeeView().followKey, MIKE, 'tapped: Mike is followed')
    assert.equal(spotKey(), `manual-start:1:1:${MIKE}`, 'on his own spot, not yours')
    setUpPlayerHint(null)
    assert.equal(spotKey(), 'manual-start:1:1')
    globalThis.window = before
    const mikeHit = [shot(MIKE, 'Mike', 0, 1, 1, tee, pos(-8, 220))]
    assert.equal(withLineup(null, mikeHit, lineup, mine).turn, 'host', 'Mike hit first after all: you are up')
    saveLineup([])
  }

  console.log('multiplayer turn ok')
} finally {
  await server.close()
}
