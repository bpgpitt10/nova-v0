// Auto putt in a round (7 Dec). GSPro writes each auto putt as a record that goes nowhere, at the
// ball, so a two-putt is two identical records. The rounds code read that as a doubled shot and
// threw the hole out: a player on auto putt kept "6 random holes" of 18 (the one-putt holes).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { buildRound } = await server.ssrLoadModule('/src/lib/roundHistory.ts')
  const YD = 0.9144
  const TEE = 18, FAIRWAY = 2, GREEN = 5
  const at = (xYd, zYd) => ({ x: (xYd + 500) * YD, y: 0, z: (zYd + 500) * YD })
  const cup = at(0, 400)
  let clock = 0
  const shot = (holeNumber, holeShot, from, fromLie, to, toLie, extra = {}) => ({
    roundId: 901, courseKey: 'test_course', holeNumber, holeShot, observedAt: new Date(Date.UTC(2026, 11, 7, 12, 0, clock++)).toISOString(),
    startSurface: fromLie, endSurface: toLie,
    distanceToPinYds: Math.hypot(to.x - cup.x, to.z - cup.z) / YD,
    carryYards: 100, totalYards: 100, spinAxisDegrees: 0, gsproClubIndex: null,
    isHoled: false, isGimme: false, start: from, end: to, club: null, clubSource: null, clubConfidence: null, recommendedClub: null,
    ...extra,
  })
  const ball = at(1, 396)
  // GSPro's auto putt: the record sits on the ball, says 0 to the pin, and the last one is holed.
  const given = (hole, n, holed) => shot(hole, n, ball, GREEN, ball, GREEN, { distanceToPinYds: 0, isHoled: holed, carryYards: 0, totalYards: 0 })
  const toGreen = (hole) => [shot(hole, 1, at(0, 0), TEE, at(0, 250), FAIRWAY), shot(hole, 2, at(0, 250), FAIRWAY, ball, GREEN)]
  const stroked = (hole, n) => [shot(hole, n, ball, GREEN, at(0, 399), GREEN), shot(hole, n + 1, at(0, 399), GREEN, cup, GREEN, { isHoled: true })]
  const pars = { pars: { 1: 4, 2: 4, 3: 4 } }

  // Every hole on auto putt: one given putt, two, and three.
  const auto = buildRound(901, [
    ...toGreen(1), given(1, 3, true),
    ...toGreen(2), given(2, 3, false), given(2, 4, true),
    ...toGreen(3), given(3, 3, false), given(3, 4, false), given(3, 5, true),
  ], pars)
  assert.deepEqual(auto.holes.map((h) => [h.complete, h.broken, h.strokes]), [[true, false, 3], [true, false, 4], [true, false, 5]], 'two- and three-putt holes are kept')
  assert.equal(auto.autoPutt, true, 'the round is marked auto putt without being told')
  assert.equal(auto.holes[1].putts, 2)
  assert.ok(auto.holes.flatMap((h) => h.shots).filter((s) => s.isPutt).every((s) => s.conceded), 'given putts are not made or missed putts')
  assert.equal(buildRound(901, [...toGreen(2), given(2, 3, false), given(2, 4, true)], pars, { autoPutt: false }).autoPutt, false, "the player's own choice wins")

  // Mostly stroked putts with one hole given: still a putting round.
  const mixed = buildRound(901, [
    ...toGreen(1), ...stroked(1, 3),
    ...toGreen(2), ...stroked(2, 3),
    ...toGreen(3), given(3, 3, false), given(3, 4, true),
  ], pars)
  assert.equal(mixed.autoPutt, false)
  assert.deepEqual(mixed.holes.map((h) => h.complete), [true, true, true])
  assert.deepEqual(mixed.holes[0].shots.filter((s) => s.isPutt).map((s) => s.conceded), [false, false])

  // A real shot written twice, unchanged, under the next number is a stroke GSPro charged where the
  // ball lay (Woodbridge, 15 Dec: the player's GSPro scorecard counts it). Kept, one stroke more.
  const doubled = buildRound(901, [
    shot(1, 1, at(0, 0), TEE, at(0, 250), FAIRWAY),
    shot(1, 2, at(0, 0), TEE, at(0, 250), FAIRWAY),
    shot(1, 3, at(0, 250), FAIRWAY, ball, GREEN), given(1, 4, true),
  ], pars)
  assert.deepEqual([doubled.holes[0].complete, doubled.holes[0].broken, doubled.holes[0].strokes, doubled.holes[0].penaltyStrokes], [true, false, 4, 1])
  // Written again with its lie changed (a re-sent test record): the old rules threw the hole out. GSPro
  // counted 4; following the ball (tee, then the shot from where it stopped, then the putt) gives 4 too,
  // with GSPro's skipped number charged to the tee shot (15 Dec).
  const resentShots = [
    shot(1, 1, at(0, 0), TEE, at(0, 250), FAIRWAY),
    shot(1, 2, at(0, 0), FAIRWAY, at(0, 250), GREEN),
    shot(1, 3, at(0, 250), FAIRWAY, ball, GREEN), given(1, 4, true),
  ]
  assert.equal(buildRound(901, resentShots, pars, {}, 'current').holes[0].broken, true)
  const resent = buildRound(901, resentShots, pars)
  assert.deepEqual([resent.holes[0].complete, resent.holes[0].strokes, resent.holes[0].shots.length], [true, 4, 3])
  assert.ok(resent.holes[0].sg != null, 'followed tee to cup: strokes gained kept')
  // GSPro ends the hole itself (a concede): the last shot again, unchanged, numbered with the score
  // it gave. The hole is finished with GSPro's score and has no strokes gained (15 Dec).
  const approachOn = shot(1, 2, at(0, 250), FAIRWAY, ball, GREEN)
  const ended = buildRound(901, [shot(1, 1, at(0, 0), TEE, at(0, 250), FAIRWAY), approachOn, { ...approachOn, holeShot: 6, isHoled: true }], pars)
  assert.deepEqual([ended.holes[0].complete, ended.holes[0].broken, ended.holes[0].conceded, ended.holes[0].strokes, ended.holes[0].sg], [true, false, true, 6, null])
  assert.equal(ended.holes[0].shots.length, 2, 'the two shots played are kept for the map')
  // A hole skipped from the tee: one holed record that goes nowhere, numbered with the score.
  const skipped = buildRound(901, [shot(1, 6, at(0, 0), TEE, at(0, 0), TEE, { isHoled: true })], pars)
  assert.deepEqual([skipped.holes[0].complete, skipped.holes[0].conceded, skipped.holes[0].strokes], [true, true, 6])
  // An approach left in the gimme circle: GSPro writes it again, holed, as the next number. One stroke, given.
  const gimmeApproach = buildRound(901, [shot(1, 1, at(0, 0), TEE, at(0, 250), FAIRWAY), approachOn, { ...approachOn, holeShot: 3, isHoled: true }], pars)
  assert.deepEqual([gimmeApproach.holes[0].complete, gimmeApproach.holes[0].strokes, gimmeApproach.holes[0].conceded ?? false], [true, 3, false])
  // A gimme written from somewhere other than where the last putt stopped still finishes the hole.
  const strayGimme = buildRound(901, [
    ...toGreen(1), shot(1, 3, ball, GREEN, at(0, 399), GREEN),
    shot(1, 4, at(3, 398), GREEN, cup, GREEN, { isHoled: true, isGimme: true }),
  ], pars)
  assert.deepEqual([strayGimme.holes[0].complete, strayGimme.holes[0].strokes], [true, 4])
  // The same stray record that is not a gimme doesn't follow on: GSPro's count (4) without strokes gained.
  const stray = buildRound(901, [
    ...toGreen(1), shot(1, 3, ball, GREEN, at(0, 399), GREEN),
    shot(1, 4, at(3, 398), GREEN, cup, GREEN, { isHoled: true }),
  ], pars)
  assert.deepEqual([stray.holes[0].complete, stray.holes[0].scoredByGspro, stray.holes[0].strokes], [true, true, 4])
  // The holing putt written twice, both holed, the second as the given stroke: GSPro's score is the second number.
  const lastPutt = shot(1, 3, ball, GREEN, at(0, 399.6), GREEN, { isHoled: true, isGimme: true })
  const twice = buildRound(901, [...toGreen(1), lastPutt, { ...lastPutt, holeShot: 4 }], pars)
  assert.deepEqual([twice.holes[0].complete, twice.holes[0].strokes], [true, 4])
  // A tee shot written again as 2 beside the real shot 2 is a double write: not a stroke.
  const teeShot = shot(1, 1, at(0, 0), TEE, at(0, 250), FAIRWAY)
  const doubleWrite = buildRound(901, [teeShot, { ...teeShot, holeShot: 2 }, shot(1, 2, at(0, 250), FAIRWAY, ball, GREEN), given(1, 3, true)], pars)
  assert.deepEqual([doubleWrite.holes[0].complete, doubleWrite.holes[0].strokes, doubleWrite.holes[0].penaltyStrokes], [true, 3, 0])
  // Practice logged as a round: one hole, GSPro's number in the hundreds. Not scored.
  const practiceShots = Array.from({ length: 30 }, (_, i) => shot(1, i + 1, at(0, 0), TEE, at(i, 250), FAIRWAY))
  const practice = buildRound(901, [...practiceShots, shot(1, 206, at(0, 395), GREEN, cup, GREEN, { isHoled: true })], pars)
  assert.equal(practice.holes[0].complete, false, 'a count over 20 is practice')
  // One number on is not a concede: on the green it is a given putt (below), off it an extra stroke (above).
  const oneOn = buildRound(901, [shot(1, 1, at(0, 0), TEE, at(0, 250), FAIRWAY), approachOn, { ...approachOn, holeShot: 3, isHoled: true }], pars)
  assert.notEqual(oneOn.holes[0].conceded, true)

  // The other way GSPro gives a putt: a stroked putt, then the same record again marked holed.
  const leave = at(0, 396.5)
  const firstPutt = shot(1, 3, ball, GREEN, leave, GREEN)
  const finished = buildRound(901, [...toGreen(1), firstPutt, { ...firstPutt, holeShot: 4, isHoled: true, observedAt: new Date(Date.UTC(2026, 11, 7, 13, 0, 0)).toISOString() }], pars)
  assert.deepEqual([finished.holes[0].complete, finished.holes[0].strokes, finished.holes[0].putts], [true, 4, 2])
  assert.deepEqual(finished.holes[0].shots.filter((s) => s.isPutt).map((s) => s.conceded), [false, true], 'the stroked putt is a putt; the finish was given')
  assert.equal(finished.autoPutt, false)

  // Shot 1 from turf GSPro calls fairway (tee boxes drawn as fairway, forward tees) is still the tee shot.
  const fairwayTee = buildRound(901, [shot(1, 1, at(0, 0), FAIRWAY, at(0, 250), FAIRWAY), shot(1, 2, at(0, 250), FAIRWAY, ball, GREEN), ...stroked(1, 3)], pars)
  assert.equal(fairwayTee.holes[0].complete, true)
  assert.equal(fairwayTee.holes[0].shots[0].startLie, 'tee')
  assert.equal(fairwayTee.holes[0].shots[0].category, 'off-the-tee')
  // A "hole" that starts on the green is putting practice.
  assert.equal(buildRound(901, stroked(1, 1), pars).holes[0].complete, false)
  console.log('round auto putt ok')
} finally {
  await server.close()
}
