// Pureplay rounds as Looper rounds (12 Dec 2026). No Pureplay install here, so this plays a scripted
// round through the same messages Pureplay's Accessory API documents (docs/protocol.md 1.1).
// Run: node tools/test-pureplay-rounds.mjs
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const R = await server.ssrLoadModule('/src/pureplay/pureplayRound.ts')
  const S = await server.ssrLoadModule('/src/pureplay/pureplaySession.ts')
  const H = await server.ssrLoadModule('/src/lib/roundHistory.ts')
  const C = await server.ssrLoadModule('/src/lib/courseClubNumbers.ts')

  // ---- the conversation: hello, pair, approve, subscribe ----
  const first = S.createPureplaySession({ token: null, version: 'test' })
  let step = first.onMessage({ type: 'hello', data: { protocol: 'ppaccessory', version: 1, minorVersion: 1, paired: false } })
  assert.deepEqual(step.send, [{ type: 'pair', data: { client: 'The Looper', version: 'test', token: null } }])
  assert.equal(first.onMessage({ type: 'pairing.pending', data: { expiresInSec: 60 } }).status, 'waiting-approval')
  step = first.onMessage({ type: 'paired', data: { token: 'tok-1', clientId: 'c1', scopes: ['read'] } })
  assert.equal(step.token, 'tok-1')
  assert.equal(step.status, 'listening')
  assert.equal(step.send[0].type, 'subscribe')
  assert.equal(step.send[0].data.snapshot, true)
  assert.ok(!step.send.some((m) => m.type === 'command'), 'Looper never sends a command')
  // A saved token goes with the pair; one Pureplay no longer knows is forgotten.
  const again = S.createPureplaySession({ token: 'tok-1', version: 'test' })
  assert.equal(again.onMessage({ type: 'hello', data: { version: 1 } }).send[0].data.token, 'tok-1')
  const refused = again.onMessage({ type: 'response', id: null, ok: false, error: { code: 'unauthorised' } })
  assert.equal(refused.status, 'token-refused')
  assert.equal(refused.token, null)
  assert.equal(S.createPureplaySession({ token: null, version: 't' }).onClose(4403), 'refused')
  assert.equal(S.createPureplaySession({ token: null, version: 't' }).onMessage({ type: 'hello', data: { version: 2 } }).unsupported, true)
  // A new round asks for the full state again.
  assert.equal(first.onMessage({ type: 'event', event: 'match.started', data: { matchId: 'm' } }).send[0].type, 'state.get')
  // Frames are binary UTF-8 JSON both ways.
  assert.deepEqual(S.decodePureplayFrame(S.encodePureplayFrame({ type: 'pair' }).buffer), { type: 'pair' })
  assert.equal(S.decodePureplayFrame(new Uint8Array([1, 2, 3]).buffer), null)

  // ---- a scripted round: 3 holes, a mulligan, a water ball, a gimme, an auto-putt, a second player ----
  let seq = 0
  let clock = Date.parse('2026-12-12T20:00:00Z')
  let state = R.emptyPureplayState()
  const send = (event, data) => {
    clock += 20_000
    state = R.reducePureplay(state, { type: 'event', event, seq: ++seq, time: new Date(clock).toISOString(), data }, new Date(clock).toISOString())
  }
  const M = 'match-abc'
  const yd = (y) => y / 1.0936132983377078
  const holes = [
    { number: 1, par: 4, strokeIndex: 5, inPlay: true, yardages: [{ tee: 'Standard', yards: 400 }] },
    { number: 2, par: 3, strokeIndex: 17, inPlay: true, yardages: [{ tee: 'Standard', yards: 165 }] },
    { number: 3, par: 5, strokeIndex: 1, inPlay: true, yardages: [{ tee: 'Standard', yards: 520 }] },
  ]
  const settings = { pinSet: 'Sunday', conditions: { windSpeedMs: 4, windTowardDeg: 90, greenSpeedStimp: 11, greenFirmness: 'Normal', fairwayFirmness: 'Normal', elevationM: 300 }, putting: { mode: 'SimPutting', gimme: true, gimmeRadiusM: 1.2 } }
  send('match.started', { matchId: M, courseId: 'pp-pinehills', courseName: 'Pine Hills', holeCount: 18, totalPar: 72, holes, scoringModel: 'Stroke', isTeamGame: false, playerIds: [1, 2], settings })
  send('state.snapshot', {
    session: { apiVersion: 1, apiMinorVersion: 1, matchId: M, phase: 'AwaitShot', matchActive: true, mode: 'Round', scoringModel: 'Stroke' },
    course: { courseId: 'pp-pinehills', displayName: 'Pine Hills', holeCount: 18, holes },
    settings,
    players: [
      { playerId: 1, profileId: 'local-1', name: 'Brian', isLocal: true, tee: 'Standard', handedness: 'RH', lie: 'Tee', ball: null, aim: null },
      { playerId: 2, profileId: null, name: 'Guest', isLocal: false, tee: 'Standard', handedness: 'Unknown', lie: 'Tee', ball: null },
    ],
    turn: { activeShooterId: 1 }, lie: { surface: 'Tee', slopeUpDownDeg: 0, slopeLeftRightDeg: 0, elevationToPinM: -3 }, shot: null,
  })
  let shotNo = 0
  let strokes = {}
  const shot = (o) => {
    const id = o.id ?? `s${++shotNo}`
    const pid = o.player ?? 1
    const key = `${pid}:${o.hole}`
    send('lie.changed', { playerId: pid, surface: o.from, slopeUpDownDeg: 1.5, slopeLeftRightDeg: -0.5, elevationToPinM: 2 })
    send('shot.initialized', { shotId: id, matchId: M, playerId: pid, holeNumber: o.hole, strokeNumber: o.stroke, ballLocation: null, club: o.club, clubId: 'x', distanceToHoleM: yd(o.start), replacesShotId: o.replaces ?? null })
    if (o.replaces) send('shot.replayed', { shotId: id, replacesShotId: o.replaces, playerId: pid, reason: 'mulligan' })
    if (!o.given) send('shot.launched', { shotId: id, playerId: pid, ballSpeedMs: o.speed ?? 60, launchAngleDeg: 14, directionDeg: 1.2, backSpinRpm: 3000, sideSpinRpm: -200, powerPct: 100, spinPct: 100, projected: { carryM: 200 } })
    strokes[key] = (o.replaces ? (strokes[key] ?? 0) - 1 : strokes[key] ?? 0) + 1 + (o.penalty ?? 0) + (o.given && !o.realToo ? o.conceded - 1 : o.conceded ?? 0)
    send('shot.completed', {
      shotId: id, matchId: M, playerId: pid, holeNumber: o.hole, strokeNumber: o.stroke, outcome: o.outcome ?? 'InPlay', penaltyStrokes: o.penalty ?? 0,
      isPutt: o.from === 'Green', carryM: yd(o.carry ?? 0), totalM: yd(o.total ?? 0), apexM: 25, startDistToHoleM: yd(o.start), endDistToHoleM: yd(o.end),
      start: null, end: null, lie: o.to, holeStrokes: strokes[key], offlineM: 3, descentAngleDeg: 42, concededStrokes: o.conceded ?? 0,
      measured: o.given ? null : { ballSpeedMs: (o.speed ?? 60) + 2, launchAngleDeg: 14.5, directionDeg: 1.2, totalSpinRpm: 3010, spinAxisDeg: -3.8, backSpinRpm: 3000, sideSpinRpm: -200 },
      club: o.given ? null : { headSpeedMs: 42, smashFactor: 1.45, attackAngleDeg: -2, pathDeg: 1, faceAngleDeg: 0.5, dynamicLoftDeg: 15, impactPointXMm: 0, impactPointYMm: 0 },
    })
    return id
  }
  // Hole 1 (par 4): a drive that's replayed (mulligan), fairway, green, one putt, then a gimme on its own record.
  const duffed = shot({ hole: 1, stroke: 1, from: 'Tee', club: 'Driver', start: 400, end: 330, to: 'Rough', carry: 60, total: 70 })
  shot({ hole: 1, stroke: 1, from: 'Tee', club: 'Driver', start: 400, end: 150, to: 'Fairway', carry: 240, total: 250, replaces: duffed })
  shot({ hole: 1, stroke: 2, from: 'Fairway', club: 'Iron7', start: 150, end: 8, to: 'Green', outcome: 'Green', carry: 148, total: 151 })
  shot({ hole: 1, stroke: 3, from: 'Green', club: 'Putter', start: 8, end: 0.8, to: 'Green', outcome: 'Green', speed: 3 })
  shot({ hole: 1, stroke: 4, from: 'Green', club: 'Putter', start: 0.8, end: 0, to: 'Green', outcome: 'Gimme', conceded: 1, given: true })
  send('hole.completed', { matchId: M, holeNumber: 1, results: [{ playerId: 1, holeStrokes: 4, holedOut: true }, { playerId: 2, holeStrokes: 5, holedOut: true }] })
  // The other player's shot, on another machine: never part of this account's round.
  shot({ hole: 1, stroke: 1, from: 'Tee', club: null, start: 400, end: 180, to: 'Fairway', player: 2 })
  // Hole 2 (par 3): in the water (1 penalty), a drop, on the green, an auto-putt of 2 on one record.
  shot({ hole: 2, stroke: 1, from: 'Tee', club: 'Iron6', start: 165, end: 20, to: 'Water', outcome: 'Water', penalty: 1, carry: 150, total: 150 })
  shot({ hole: 2, stroke: 3, from: 'Rough', club: 'SandWedge', start: 60, end: 9, to: 'Green', outcome: 'Green', carry: 55, total: 58 })
  shot({ hole: 2, stroke: 4, from: 'Green', club: 'Putter', start: 9, end: 0, to: 'Green', outcome: 'AutoPutt', conceded: 2, given: true })
  // Hole 3 (par 5): driver, 3 wood, wedge to 5 yd, a putt that stops in the gimme radius: one record, a real stroke plus the given one.
  shot({ hole: 3, stroke: 1, from: 'Tee', club: 'Driver', start: 520, end: 270, to: 'Fairway', carry: 240, total: 250 })
  shot({ hole: 3, stroke: 2, from: 'Fairway', club: 'Wood3', start: 270, end: 55, to: 'Semi', carry: 205, total: 215 })
  shot({ hole: 3, stroke: 3, from: 'Semi', club: 'LobWedge', start: 55, end: 5, to: 'Green', outcome: 'Green', carry: 50, total: 52 })
  shot({ hole: 3, stroke: 4, from: 'Green', club: 'Putter', start: 5, end: 0.5, to: 'Green', outcome: 'Gimme', conceded: 1, speed: 2.5, realToo: true })
  send('match.ended', { matchId: M, reason: 'abandoned', standings: [] })
  send('context.invalidated', { reason: 'ended', matchId: M })
  // Unknown events and non-events change nothing.
  const before = state
  send('something.new', { a: 1 })
  assert.equal(state, before)
  assert.equal(R.reducePureplay(state, { type: 'paired', data: {} }, 'x'), state)

  const match = state.matches[M]
  assert.equal(state.currentMatchId, null)
  assert.equal(match.mode, 'Round')
  assert.equal(match.endReason, 'abandoned')
  const me = R.pureplayMe(match, null)
  assert.equal(me.name, 'Brian', 'the only player seated on this PC')
  const round = R.pureplayRoundImport(match, me.playerId)
  assert.ok(round.gsproRoundId > R.PUREPLAY_ROUND_ID_BASE && Number.isSafeInteger(round.gsproRoundId))
  assert.equal(round.gsproRoundId, R.pureplayRoundNumber(M), 'the same number every time')
  assert.ok(round.gsproRoundId > 8_000_000_000_000_000 + 2 ** 48, "above Muni's range")
  assert.equal(round.courseKey, 'pureplay:pp-pinehills')
  assert.equal(round.courseName, 'Pine Hills')
  assert.deepEqual(round.pars, { 1: 4, 2: 3, 3: 5 })
  assert.equal(round.roundSettings.sim, 'pureplay')
  assert.equal(round.roundSettings.teeSet, 'Standard')
  assert.equal(round.roundSettings.stimp, 11)
  assert.equal(Math.round(round.roundSettings.altitudeFt), 984)
  const rows = round.shots
  assert.ok(rows.every((r) => r.include_in_analysis === false && r.raw_metrics.sim === 'pureplay' && r.gspro_club_index === null))
  assert.ok(rows.every((r) => r.raw_metrics.startingPositionMeters === null), 'no positions are made up')
  assert.ok(!rows.some((r) => r.shot_id === duffed), 'the replaced drive is left out')
  assert.equal(new Set(rows.map((r) => r.shot_id)).size, rows.length, 'shot ids are unique')
  const h = (n) => rows.filter((r) => r.hole_number === n)
  // Hole 1: drive, 7 iron, putt, gimme = 4.
  assert.deepEqual(h(1).map((r) => [r.hole_shot, r.actual_club, r.raw_metrics.isGimme, r.raw_metrics.isHoled]),
    [[1, 'Driver', false, false], [2, '7i', false, false], [3, 'Putter', false, false], [4, 'Putter', true, true]])
  assert.equal(h(1)[0].starting_surface_raw, 18)
  assert.equal(h(1)[0].ending_surface_raw, 2)
  assert.ok(Math.abs(h(1)[0].carry_yards - 240) < 0.01 && Math.abs(h(1)[0].distance_to_pin_yards - 150) < 0.01, 'metres to yards')
  assert.ok(Math.abs(h(1)[0].ball_speed_mph - 60 * 2.2369362920544025) < 0.01, 'm/s to mph, as flown')
  assert.ok(Math.abs(h(1)[0].raw_metrics.ballSpeedRaw - 62 * 2.2369362920544025) < 0.01, 'as measured kept beside it')
  assert.equal(h(1)[3].ball_speed_mph, null, 'a given putt has no ball data')
  // Hole 2: tee shot with a penalty, shot 3 from the drop, two given putts = 5.
  assert.deepEqual(h(2).map((r) => [r.hole_shot, r.actual_club, r.raw_metrics.penaltyStrokes, r.raw_metrics.isGimme, r.raw_metrics.isHoled]),
    [[1, '6i', 1, false, false], [3, 'SW', 0, false, false], [4, 'Putter', 0, true, false], [5, 'Putter', 0, true, true]])
  assert.equal(h(2)[1].starting_surface_raw, 1, 'after a penalty: the lie Pureplay reported for the drop')
  // Hole 3: a putt and its gimme from one record.
  assert.deepEqual(h(3).map((r) => [r.hole_shot, r.actual_club, r.raw_metrics.isGimme, r.raw_metrics.isHoled]),
    [[1, 'Driver', false, false], [2, '3W', false, false], [3, 'LW', false, false], [4, 'Putter', false, false], [5, 'Putter', true, true]])
  assert.equal(h(3)[2].starting_surface_raw, 12)
  assert.ok(h(3)[3].ball_speed_mph > 0 && h(3)[4].shot_id.endsWith(':given1'))
  assert.deepEqual(rows.map((r) => r.global_shot_number), rows.map((_, i) => i + 1))

  // ---- the Rounds page reads it: no positions, so by distance ----
  const records = rows.map((r) => H.recordFromCloudRow({ ...r, inferred_club: null, inference_confidence: null, recommended_club: null }))
  assert.ok(records.every((r) => r.sim === 'pureplay' && r.start === null))
  const summary = H.buildRound(round.gsproRoundId, records, { name: round.courseName, pars: round.pars })
  assert.equal(summary.courseName, 'Pine Hills')
  assert.equal(summary.completeHoles, 3)
  assert.equal(summary.brokenHoles, 0)
  assert.deepEqual(summary.holes.map((x) => x.strokes), [4, 5, 5])
  assert.equal(summary.strokes, 14)
  assert.equal(summary.par, 12)
  assert.deepEqual(summary.holes.map((x) => x.putts), [2, 2, 2])
  assert.deepEqual(summary.holes.map((x) => x.penaltyStrokes), [0, 1, 0])
  assert.deepEqual(summary.holes.map((x) => x.gir), [true, false, true])
  assert.deepEqual(summary.holes.map((x) => x.fir), [true, null, true])
  assert.equal(summary.status, 'partial')
  assert.equal(summary.unknownLieShots, 0)
  const tee1 = summary.holes[0].shots[0]
  assert.equal(tee1.startLie, 'tee')
  assert.ok(Math.abs(tee1.startYds - 400) < 0.01 && Math.abs(tee1.endYds - 150) < 0.01)
  assert.ok(Math.abs(tee1.sg - (H.tourExpectedStrokes('tee', 400) - H.tourExpectedStrokes('fairway', 150) - 1)) < 1e-9)
  const water = summary.holes[1].shots[0]
  assert.equal(water.penalty, 'drop')
  assert.equal(water.endLie, 'rough')
  assert.ok(Math.abs(water.endYds - 60) < 0.01, 'in play where the next shot is hit from')
  assert.ok(Math.abs(water.sg - (H.tourExpectedStrokes('tee', 165) - H.tourExpectedStrokes('rough', 60) - 2)) < 1e-9)
  assert.ok(summary.holes.every((x) => x.sg != null), 'every hole has strokes gained')
  assert.ok(Math.abs(summary.sg.total - summary.holes.reduce((t, x) => t + x.sg, 0)) < 1e-9)
  assert.equal(summary.holes[0].shots[3].conceded, true)
  assert.equal(summary.holes[0].shots[0].strokesAfter, 3)
  // GSPro rounds are untouched by the new path: a record with no start is still junk there.
  const gsproJunk = { ...records[0], sim: 'gspro', roundId: 5 }
  assert.equal(H.buildRound(5, [gsproJunk]).holes.length, 0)

  // ---- never the bag ----
  const armed = { ...records[0], clubSource: 'armed', club: 'Driver', startSurface: 18, holeShot: 1 }
  assert.equal(C.isFullCourseSwing(armed, undefined, 240), false, 'a Pureplay swing never counts for a club')
  assert.equal(C.isFullCourseSwing({ ...armed, sim: 'gspro', rawBallSpeedMph: armed.ballSpeedMph }, undefined, 240), true, 'the same swing in GSPro would')
  assert.equal(C.isFullCourseSwing({ ...armed, rawBallSpeedMph: armed.ballSpeedMph }, undefined, 240), false)

  // ---- who is "me", practice modes, part-way rounds ----
  const two = { ...match, players: { ...match.players, 2: { ...match.players[2], isLocal: true } } }
  assert.equal(R.pureplayMe(two, null), null, 'two players on this PC: ask')
  assert.equal(R.pureplayMe(two, 'guest').playerId, 2)
  // 13 Dec: once the account's profile names are known, another profile's solo round on the same PC
  // (a guest, a family member) isn't taken as the account's.
  assert.equal(R.pureplayMe(match, ['Brian']).name, 'Brian')
  assert.equal(R.pureplayMe(match, ['brian ', 'B. Pitt']).name, 'Brian')
  assert.equal(R.pureplayMe(match, ['Miranda']), null, 'a solo round under another profile: ask')
  assert.equal(R.pureplayMe(two, ['Brian', 'Guest']), null, 'two of the account\'s names in one round: ask')
  assert.equal(R.pureplayRoundImport({ ...match, mode: 'DrivingRange' }, 1), null)
  assert.equal(R.pureplayRoundImport({ ...match, mode: 'CoursePractice' }, 1), null)
  assert.ok(R.pureplayRoundImport({ ...match, mode: null }, 1), 'older Pureplay (no mode): still a round')
  assert.equal(R.pureplayRoundImport(match, 2).shots.length, 1)
  // A hole Pureplay finished for the player without a holed ball is conceded at its score.
  let s2 = R.reducePureplay(state, { type: 'event', event: 'hole.completed', data: { matchId: M, holeNumber: 2, results: [{ playerId: 1, holeStrokes: 7, holedOut: false }] } }, 'x')
  assert.deepEqual(R.pureplayRoundImport(s2.matches[M], 1).holeScores, { 2: { score: 7, conceded: true } })
  // ---- the order a real Pureplay sends things in (1 Jan 2027): set-up, then the club taken, then the lie ----
  {
    let real = R.emptyPureplayState()
    let t = Date.parse('2027-01-01T02:26:00Z')
    const say = (event, data) => { t += 5000; real = R.reducePureplay(real, { type: 'event', event, time: new Date(t).toISOString(), data }, '') }
    const play = (id, hole, stroke, suggested, taken, from, start, end, to, more = {}) => {
      say('shot.initialized', { shotId: id, matchId: 'r', playerId: 1, holeNumber: hole, strokeNumber: stroke, club: suggested, distanceToHoleM: yd(start), replacesShotId: null })
      if (taken !== suggested) say('player.club_changed', { playerId: 1, shotId: id, previous: suggested, current: taken, reason: 'user_selected' })
      say('lie.changed', { shotId: id, playerId: 1, surface: from, slopeUpDownDeg: stroke, reason: stroke === 1 ? 'teed' : 'aim_changed' })
      say('shot.launched', { shotId: id, playerId: 1, ballSpeedMs: 40, launchAngleDeg: 15, directionDeg: 0, backSpinRpm: 5000, sideSpinRpm: 0 })
      say('shot.completed', { shotId: id, matchId: 'r', playerId: 1, holeNumber: hole, strokeNumber: stroke, outcome: to === 'Green' ? 'Green' : 'InPlay', penaltyStrokes: 0,
        isPutt: from === 'Green', carryM: 1, totalM: 1, startDistToHoleM: yd(start), endDistToHoleM: yd(end), lie: to, holeStrokes: stroke, concededStrokes: 0, ...more })
    }
    // Connected with the tee shot already set up: only the snapshot names the club.
    say('state.snapshot', { session: { matchId: 'r', matchActive: true, mode: 'Round' }, course: { courseId: 'k', displayName: 'K' },
      players: [{ playerId: 1, name: 'A', isLocal: true, lie: 'Tee', club: 'Driver' }], turn: { activeShooterId: 1 }, lie: { surface: 'Tee' } })
    say('shot.launched', { shotId: 'a1', playerId: 1, ballSpeedMs: 57, launchAngleDeg: 9, directionDeg: 0, backSpinRpm: 3000, sideSpinRpm: 0 })
    say('shot.completed', { shotId: 'a1', matchId: 'r', playerId: 1, holeNumber: 2, strokeNumber: 1, outcome: 'InPlay', penaltyStrokes: 0, isPutt: false, carryM: 150, totalM: 160, startDistToHoleM: yd(400), endDistToHoleM: yd(150), lie: 'Fairway', holeStrokes: 1 })
    play('a2', 2, 2, 'Iron7', 'Iron8', 'Fairway', 150, 9, 'Green')
    play('a3', 2, 3, 'Putter', 'Putter', 'Green', 9, 3, 'Green')
    // The gimme arrives only with the finished hole.
    say('hole.completed', { matchId: 'r', holeNumber: 2, results: [{ playerId: 1, holeStrokes: 4, holedOut: true, gimme: true }] })
    play('b1', 3, 1, 'Iron7', 'Iron7', 'Tee', 140, 2, 'Green')
    // ...or on the putt itself, whatever its outcome says.
    play('b2', 3, 2, 'Putter', 'Putter', 'Green', 2, 0.5, 'Green', { concededStrokes: 1 })
    say('hole.completed', { matchId: 'r', holeNumber: 3, results: [{ playerId: 1, holeStrokes: 3, holedOut: true, gimme: true }] })
    const made = R.pureplayRoundImport(real.matches.r, 1)
    assert.deepEqual(made.shots.map((x) => [x.hole_number, x.hole_shot, x.actual_club, x.starting_surface_raw, x.raw_metrics.isGimme, x.raw_metrics.isHoled]), [
      [2, 1, 'Driver', 18, false, false], [2, 2, '8i', 2, false, false], [2, 3, 'Putter', 5, false, false], [2, 4, 'Putter', 5, true, true],
      [3, 1, '7i', 18, false, false], [3, 2, 'Putter', 5, false, false], [3, 3, 'Putter', 5, true, true],
    ])
    assert.deepEqual(made.holeScores, {})
    assert.equal(made.shots[1].raw_metrics.slopeUpDownDeg, 2, "the lie is this shot's, not the last one's")
    const read = H.buildRound(made.gsproRoundId, made.shots.map((x) => H.recordFromCloudRow({ ...x, inferred_club: null, inference_confidence: null, recommended_club: null })), { name: 'K', pars: { 2: 4, 3: 3 } })
    assert.deepEqual([read.holes.map((x) => x.strokes), read.completeHoles, read.brokenHoles], [[4, 3], 2, 0])
    // Connected part-way through a hole: the strokes not seen aren't filled in as gimmes.
    let late = R.emptyPureplayState()
    real = late
    say('state.snapshot', { session: { matchId: 'q', matchActive: true, mode: 'Round' }, players: [{ playerId: 1, name: 'A', isLocal: true }], turn: { activeShooterId: 1 } })
    say('shot.completed', { shotId: 'z', matchId: 'q', playerId: 1, holeNumber: 1, strokeNumber: 4, outcome: 'Holed', penaltyStrokes: 0, isPutt: true, startDistToHoleM: 2, endDistToHoleM: 0, lie: 'Green', holeStrokes: 4 })
    say('hole.completed', { matchId: 'q', holeNumber: 1, results: [{ playerId: 1, holeStrokes: 4, holedOut: true }] })
    late = R.pureplayRoundImport(real.matches.q, 1)
    assert.deepEqual([late.shots.map((x) => x.hole_shot), late.holeScores], [[4], { 1: { score: 4, conceded: true } }])
  }
  // Names and surfaces.
  assert.deepEqual(['Driver', 'Wood5', 'Hybrid4', 'Iron9', 'PitchingWedge', 'GapWedge', 'Putter', 'Chipper'].map(R.pureplayClub), ['Driver', '5W', '4H', '9i', 'PW', 'GW', 'Putter', null])
  assert.deepEqual(['Tee', 'Fairway', 'Fringe', 'Semi', 'Rough', 'DeepRough', 'Deep Rough', 'Bunker', 'Green', 'Water', null].map(R.pureplaySurfaceCode), [18, 2, 12, 12, 1, 3, 3, 11, 5, null, null])
  console.log('pureplay rounds: ok')
} finally {
  await server.close()
}
