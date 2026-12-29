// Two players, 18 holes (24 Dec 2026): GSPro marked two putts "holed" that weren't, and Live Caddie went to
// the next tee with a putt still to hit; and after a re-hit the log kept where the first ball had stopped.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const core = await server.ssrLoadModule('/src/adapters/browserGsproCourseStateCore.ts')
  const log = await server.ssrLoadModule('/src/adapters/gsproTurnLog.ts')
  const { holedMarkIsReal } = await server.ssrLoadModule('/src/liveCaddie/holeFinished.ts')
  const { createTurnTrail } = await server.ssrLoadModule('/src/liveCaddie/turnTrail.ts')
  const { saveLineup } = await server.ssrLoadModule('/src/liveCaddie/roundLineup.ts')
  const HOST = 'host-guid', GUEST = 'guest-guid'
  const store = new Map([['looper-active-local-user-v1', 'u1'],
    ['looper.gspro-players.v1:u1', JSON.stringify([{ player_guid: HOST, player_name: 'Me', verdict: 'mine' }])]])
  globalThis.window = {
    location: { hostname: 'localhost', search: '' }, setTimeout, clearTimeout,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  }
  saveLineup([{ kind: 'you', name: 'You' }, { kind: 'linked', name: 'Guest', gsproPlayerId: GUEST }])
  const M = 0.9144
  let n = 0
  const rec = (who, hole, stroke, yds, { mark = false, from = 5, to = 5 } = {}) => ({
    RoundID: 9, ShotID: `shot-${++n}`, CourseKey: 'c', UserGuid: who, PlayerName: who === HOST ? 'Me' : 'Guest',
    Hole: hole - 1, HoleShot: stroke, GlobalShotNumber: n, DistanceToPin: yds * M, BallSpeed: 10, TotalDistance: 5,
    StartingPOS: { x: 0, y: 0, z: n }, EndingPOS: { x: 0, y: 0, z: n + 1 }, StartingSurface: from, EndingSurface: to,
    activeShot: { sd: { isHoled: mark, isGimme: mark } },
  })
  const view = (records) => core.multiplayerForRound(JSON.stringify({ CurrentShot: null, Shots: records }))
  const up = (records) => view(records).upKey

  // The rule by itself, on the round's own numbers.
  const yd = (left, before, from = 5, gimmeM = null) => holedMarkIsReal({ leftM: left * M, previousLeftM: before == null ? null : before * M, fromSurface: from, gimmeM })
  assert.equal(yd(2.4, 7.6), false, '13: 2.4 yd left')
  assert.equal(yd(5.1, 9.6), false, '15: ran 5 yd past, off the green')
  assert.equal(yd(1.1, 1.1), true, "GSPro's added gimme stroke")
  assert.equal(yd(9.7, 9.7), true, 'a long putt that dropped keeps the distance it was hit from')
  assert.equal(yd(1.5, 12), true, 'inside a 5 ft gimme')
  assert.equal(yd(2.4, 7.6, 5, 3.05), true, 'inside a 10 ft gimme, when the log says that is the setting')
  assert.equal(yd(14.5, 40, 1), true, 'a chip-in, as before')
  assert.equal(yd(150, null, 18), true, 'an ace, as before')

  // 13: your gimme is in; the guest's putt is marked holed 2.4 yd short. The guest is up, not your next tee.
  const teed = [rec(HOST, 13, 1, 20, { from: 18, to: 1 }), rec(GUEST, 13, 1, 30, { from: 18, to: 1 }), rec(GUEST, 13, 2, 7.6, { from: 1 }), rec(HOST, 13, 2, 8, { from: 1 })]
  const thirteen = [...teed, rec(HOST, 13, 3, 1.1), rec(HOST, 13, 4, 1.1, { mark: true }), rec(GUEST, 13, 3, 2.4, { mark: true })]
  assert.equal(up(thirteen), GUEST)
  assert.equal(view(thirteen).players.find((player) => player.key === GUEST).holeScores[13], undefined, 'still playing 13')
  const done = view([...thirteen, rec(GUEST, 13, 4, 2.4, { mark: true })])
  assert.equal(done.players.find((player) => player.key === GUEST).holeScores[13], 4, 'in with the next one')

  // Solo or not, a hole isn't over on a false mark (GSPro's stale next shot asks this).
  const stale = (records) => core.staleCurrentShotHole(JSON.stringify({
    CurrentShot: { RoundID: 9, Hole: 14, HoleShot: 1, CourseKey: 'c', StartingPOS: { x: 0, y: 0, z: 0 } }, Shots: records,
  }))
  const fifteen = [rec(HOST, 15, 1, 49, { from: 18, to: 2 }), rec(HOST, 15, 2, 9.6, { from: 2 }), rec(HOST, 15, 3, 5.1, { mark: true, to: 12 })]
  assert.equal(stale(fifteen), null, 'the putt that ran off the green')
  assert.equal(stale([...fifteen, rec(HOST, 15, 4, 0.8, { mark: true, from: 12 })]), 15)

  // The whole read, as Live Caddie gets it: your putt ran off 15's green with the mark on it, the guest is
  // in. You are still on 15 (it went to 16's tee and showed Driver). Solo is the same.
  const theirs = [rec(GUEST, 15, 1, 13, { from: 18, to: 12 }), rec(GUEST, 15, 2, 1.2, { from: 12 }), rec(GUEST, 15, 3, 1.2, { mark: true })]
  const read = (shots) => core.__buildSnapshotForTests(JSON.stringify({ CurrentShot: null, Shots: shots }), '', '__no-course-selected__', false)
  for (const [who, shots] of [['two players', [...theirs, ...fifteen]], ['solo', fifteen]]) {
    const still = await read(shots)
    assert.deepEqual([still.holeNumber, still.nextShotNumber], [15, 4], who)
    assert.equal((await read([...shots, rec(HOST, 15, 4, 0.8, { mark: true, from: 12 })])).holeNumber, 16, `${who}: then in`)
  }

  // A re-hit in the log: turns go by where the new ball stopped.
  const line = (player, hole, before, yds, after = 'Next Player') => [
    '* ------- Shot Fired! ------- *', `ActivePlayer: ${player}  currentHole: ${hole - 1}  strokes: 1  Previous Score: ${before}`,
    `Selecting shot for player: ${player}`, 'Data for selected player: X 1 Y 2 Z 3',
    `Logging tdist: ${(yds * M).toFixed(4)} and ActiveGameGimmieDistance: 1.525`, after, ''].join('\n')
  const before = [rec(HOST, 1, 1, 99, { from: 18, to: 1 }), rec(GUEST, 1, 1, 38, { from: 18, to: 1 }),
    rec(HOST, 1, 2, 0.8, { from: 1 }), rec(HOST, 1, 3, 0.8, { mark: true }), rec(GUEST, 1, 2, 0.9, { from: 1 }), rec(GUEST, 1, 3, 0.9, { mark: true })]
  const startLog = () => {
    log.__resetTurnLogForTests()
    log.noteTurnLogText(line(0, 1, 0, 99) + line(1, 1, 0, 38) + line(0, 1, 1, 0.8) + line(1, 1, 1, 0.9))
  }
  startLog()
  assert.ok(Math.abs(log.logGimmeDistanceM() - 1.525) < 1e-9)
  const mine = rec(HOST, 2, 1, 249, { from: 18, to: 2 })
  const tail = line(0, 2, 0, 249, 'Placement height adjust')
  log.noteTurnLogText(tail)
  log.noteTurnLogText(line(1, 2, 0, 304.4))
  assert.equal(up([...before, mine, rec(GUEST, 2, 1, 304.4, { from: 18, to: 1 })]), GUEST)
  log.noteTurnLogText(line(1, 2, 0, 304.4) + line(1, 2, 0, 180)) // the reader re-reads the end of the last piece
  const rehit = view([...before, mine, rec(GUEST, 2, 1, 180, { from: 18, to: 2 })])
  assert.equal(rehit.turnSource, 'log')
  assert.equal(rehit.upKey, HOST, 'the re-hit is closer than your ball: you are up')
  const count = log.turnLogShots().length
  log.noteTurnLogText(line(1, 2, 0, 304.4) + line(1, 2, 0, 180))
  assert.equal(log.turnLogShots().length, count, 'read twice, kept once')
  // Seen before its distance was written, then with it.
  startLog()
  log.noteTurnLogText(tail + line(1, 2, 0, 304.4))
  const cut = line(1, 2, 0, 180)
  log.noteTurnLogText(cut.slice(0, cut.indexOf('Logging')))
  log.noteTurnLogText(cut)
  assert.equal(log.turnLogShots().at(-1).distanceM, Number((180 * M).toFixed(4)))
  // A gimme taken back: the player is not in any more.
  const s = (player, previousScore, distanceM, holed = false) => ({ player, hole: 3, previousScore, distanceM, holed, next: 'next' })
  assert.equal(log.logTurnUp([s(0, 0, 20), s(1, 0, 5), s(0, 1, 1, true), s(0, 1, 9)], [0, 1], () => null), 0)
  assert.equal(log.logTurnUp([s(0, 0, 20), s(1, 0, 5), s(0, 1, 1, true), s(0, 2, 9)], [0, 1], () => null), 1, "GSPro's added stroke changes nothing")

  // The last putt drops: the round is finished, with what GSPro's own card says, and not before (28 Dec).
  const snap = (records) => core.__buildSnapshotForTests(JSON.stringify({ CurrentShot: null, Shots: records }))
  const seventeen = Array.from({ length: 17 }, (_, i) => [rec(HOST, i + 1, 1, 120, { from: 18, to: 5 }), rec(HOST, i + 1, 2, 4), rec(HOST, i + 1, 3, 1, { mark: true })]).flat()
  const last = [rec(HOST, 18, 1, 150, { from: 18, to: 2 }), rec(HOST, 18, 2, 9, { from: 2 })]
  assert.equal((await snap([...seventeen, ...last])).roundFinished, undefined, 'a putt still to hit')
  assert.deepEqual((await snap([...seventeen, ...last, rec(HOST, 18, 3, 0.7, { mark: true })])).roundFinished, { strokes: 54, holes: 18 })
  assert.equal((await snap(seventeen)).roundFinished, undefined, '17 done is not the round')

  // The trail: one row a hole, numbers for players, and what the page went by.
  const rows = []
  const trail = createTurnTrail({ write: (row) => rows.push(row), later: () => null, cancel: () => undefined })
  trail.note(view(thirteen), 'c', null)
  trail.note(view(thirteen), 'c', null)
  trail.note(view(thirteen), 'c', { key: HOST, by: 'tap' })
  assert.equal(rows.length, 0)
  trail.note(view([...thirteen, rec(GUEST, 13, 4, 2.4, { mark: true }), rec(HOST, 14, 1, 99, { from: 18, to: 1 })]), 'c', null)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].hole, 13)
  assert.equal(rows[0].entries.length, 2, 'the same look twice is one entry')
  assert.equal(rows[0].entries[1].saidBy, 'tap')
  assert.doesNotMatch(JSON.stringify(rows), /guid|Guest|"Me"/, 'no names or player ids')
  trail.note(null, 'c', null) // solo: nothing
  trail.flush()
  assert.equal(rows.length, 2)

  const page = readFileSync(new URL('../src/pages/LiveCaddiePage.tsx', import.meta.url), 'utf8')
  assert.match(page, /setUpPlayerHint\(hintKey \? \{ key: hintKey, shots: roundShotCount, by: hintBy \} : null\)/)
  console.log('holed marks and re-hits: ok')
} finally {
  await server.close()
}
process.exit(0)
