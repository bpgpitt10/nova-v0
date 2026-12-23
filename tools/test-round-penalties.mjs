// Penalties in a round (7 Dec). GSPro has no penalty flag: a penalty stroke skips a shot number,
// and the next shot is a re-hit from the same spot (out of bounds) or a drop no nearer the hole
// (water). Those holes used to be thrown out, so the worst holes were missing from the stats.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { buildRound } = await server.ssrLoadModule('/src/lib/roundHistory.ts')
  const YD = 0.9144
  const TEE = 18, FAIRWAY = 2, ROUGH = 1, GREEN = 5
  // The hole runs up +z; the cup is 400 yd from the tee.
  // Offset from the world origin: a record that starts at exactly 0,0 is junk to the rounds code.
  const at = (xYd, zYd) => ({ x: (xYd + 500) * YD, y: 0, z: (zYd + 500) * YD })
  const cup = at(0, 400)
  const shot = (holeShot, from, fromLie, to, toLie, extra = {}) => ({
    roundId: 900, courseKey: 'test_course', holeNumber: 1, holeShot, observedAt: `2026-12-07T12:00:${String(holeShot).padStart(2, '0')}Z`,
    startSurface: fromLie, endSurface: toLie,
    distanceToPinYds: Math.hypot(to.x - cup.x, to.z - cup.z) / YD,
    carryYards: 100, totalYards: 100, spinAxisDegrees: 0, gsproClubIndex: null,
    isHoled: false, isGimme: false, start: from, end: to, club: null, clubSource: null, clubConfidence: null, recommendedClub: null,
    ...extra,
  })
  const hole = (records) => buildRound(900, records, { pars: { 1: 4 } }).holes[0]
  const finish = (n, from, fromLie) => [
    shot(n, from, fromLie, at(2, 395), GREEN),
    shot(n + 1, at(2, 395), GREEN, cup, GREEN, { isHoled: true }),
  ]

  // Out of bounds off the tee: shot 1, then shot 3 from the tee again.
  const ob = hole([
    shot(1, at(0, 0), TEE, at(70, 240), ROUGH),
    shot(3, at(0.5, 0), TEE, at(0, 250), FAIRWAY),
    ...finish(4, at(0, 250), FAIRWAY),
  ])
  assert.equal(ob.complete, true, 'the hole is kept')
  assert.equal(ob.strokes, 5, 'four swings and the penalty stroke')
  assert.equal(ob.penaltyStrokes, 1)
  assert.equal(ob.shots[0].penalty, 're-hit')
  assert.ok(Math.abs(ob.shots[0].sg + 2) < 0.01, `stroke and distance costs two: ${ob.shots[0].sg}`)
  assert.equal(ob.shots[0].strokesAfter, 4, 'the penalty stroke and three more swings came after it')
  assert.equal(ob.shots[3].strokesAfter, 0, 'nothing after the holed putt')
  assert.equal(ob.fir, false, 'not a fairway hit')
  assert.equal(ob.gir, false, 'on the green with the fourth stroke')
  assert.ok(Math.abs(ob.shots[1].startYds - 400) < 1, 'the next shot is from the tee again')

  // Water on the approach: the ball finishes 15 yd short, the drop is 60 yd back.
  const water = hole([
    shot(1, at(0, 0), TEE, at(0, 250), FAIRWAY),
    shot(2, at(0, 250), FAIRWAY, at(0, 385), ROUGH),
    shot(4, at(5, 340), ROUGH, at(2, 395), GREEN),
    shot(5, at(2, 395), GREEN, cup, GREEN, { isHoled: true }),
  ])
  assert.equal(water.complete, true)
  assert.equal(water.strokes, 5)
  assert.equal(water.shots[1].penalty, 'drop')
  assert.ok(Math.abs(water.shots[1].endYds - Math.hypot(5, 60)) < 0.5, 'in play from the drop')
  assert.ok(water.shots[1].sg < -1, `the shot carries the penalty: ${water.shots[1].sg}`)
  assert.ok(Math.abs(water.shots[2].startYds - water.shots[1].endYds) < 1e-6)
  const total = water.shots.reduce((sum, s) => sum + s.sg, 0)
  assert.ok(Math.abs(water.sg - total) < 1e-9)

  // A shot the companion missed also skips a number, but the next shot is nearer the hole: the ball
  // can't be followed. GSPro finished the hole (4), so that is the score, without strokes gained (15 Dec).
  const missedShots = [
    shot(1, at(0, 0), TEE, at(0, 250), FAIRWAY),
    shot(3, at(0, 330), FAIRWAY, at(2, 395), GREEN),
    shot(4, at(2, 395), GREEN, cup, GREEN, { isHoled: true }),
  ]
  const missed = hole(missedShots)
  assert.deepEqual([missed.complete, missed.scoredByGspro, missed.strokes, missed.sg], [true, true, 4, null])

  // A re-hit after a ball that finished in play: hitting again by choice. GSPro counts every swing (5).
  // Following the ball gives tee, the shot from the fairway that was played on, the putt; the strokes
  // GSPro skipped go on the shot from that spot, not the tee shot.
  const chosen = hole([
    shot(1, at(0, 0), TEE, at(0, 250), FAIRWAY),
    shot(2, at(0, 250), FAIRWAY, at(3, 392), GREEN),
    shot(4, at(0, 250), FAIRWAY, at(2, 395), GREEN),
    shot(5, at(2, 395), GREEN, cup, GREEN, { isHoled: true }),
  ])
  assert.deepEqual([chosen.complete, chosen.strokes, chosen.shots.length], [true, 5, 3])
  assert.equal(chosen.shots[0].penaltyStrokes, 0, 'the tee shot is not charged')
  assert.equal(chosen.shots[1].penaltyStrokes, 2, 'the shot hit again carries the extra strokes')
  assert.ok(Math.abs(chosen.sg - chosen.shots.reduce((sum, s) => sum + s.sg, 0)) < 1e-9)

  // A mulligan repeats the shot number: no penalty.
  const mulligan = hole([
    shot(1, at(0, 0), TEE, at(70, 240), ROUGH),
    shot(1, at(0, 0), TEE, at(0, 250), FAIRWAY, { observedAt: '2026-12-07T12:00:01.5Z' }),
    ...finish(2, at(0, 250), FAIRWAY),
  ])
  assert.equal(mulligan.complete, true)
  assert.equal(mulligan.strokes, 3)
  assert.equal(mulligan.penaltyStrokes, 0)
  assert.equal(mulligan.mulligans, 1)

  // No penalty: nothing changes.
  const plain = hole([shot(1, at(0, 0), TEE, at(0, 250), FAIRWAY), ...finish(2, at(0, 250), FAIRWAY)])
  assert.equal(plain.strokes, 3)
  assert.deepEqual(plain.shots.map((s) => s.strokesAfter), [2, 1, 0])
  assert.equal(missed.shots.every((s) => s.strokesAfter == null), true, 'an unfinished hole has no count')
  assert.equal(plain.shots.every((s) => s.penaltyStrokes === 0 && s.penalty == null), true)
  console.log('round penalties ok')
} finally {
  await server.close()
}
