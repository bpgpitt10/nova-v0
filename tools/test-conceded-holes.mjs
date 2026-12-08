// Conceded holes (7 Dec). A conceded hole has no shots to count, so it showed as "not finished" and
// an 18-hole round with one concede never counted as a full round. GSPro's log gives the score it
// awarded; these check the log reading, which round a concede belongs to, and the round's score.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { parseGsproConcededHoles, noteGsproConcededHoles, seenGsproConcededHoles, forgetGsproConcededHoles } = await server.ssrLoadModule('/src/adapters/gsproHoleScoreLog.ts')
  const { concedesForRound } = await server.ssrLoadModule('/src/lib/concededHoles.ts')
  const { buildRound, roundCounts } = await server.ssrLoadModule('/src/lib/roundHistory.ts')

  // The lines GSPro wrote on the sim PC (Greywolf, 7 Dec): hole 2 played out for a 5, hole 3 conceded for a 7.
  const log = [
    'ActivePlayer: 0  currentHole: 1  strokes: 1  Previous Score: 3',
    'Selecting shot for player: 0',
    'Hole out !!! ',
    'ActivePlayer: 0  currentHole: 1  strokes: 1  Previous Score: 4',
    'ResetFriction',
    'ActivePlayer: 0  currentHole: 2  strokes: 1  Previous Score: 0',
    'ActivePlayer: 0  currentHole: 2  strokes: 1  Previous Score: 1',
    'SelectShotCopyScoreToTeammates = true',
    'Putt Out Mode = false or only one player',
    'ActivePlayer: 0  currentHole: 2  strokes: -2  Previous Score: 2',
    'ActivePlayer: 0  currentHole: 2  strokes: 6  Previous Score: 0',
    'ActivePlayer: 0  currentHole: 2  strokes: 1  Previous Score: 6',
    'Selecting shot for player: 0',
    'Real putt made and all players done - AllPlayersHoledOut',
    'SCM_ShotWPPos0: (930.12, 118.10, 314.53) pinPos: (878.62, 103.47, 459.39)',
    'Concede New Active Player',
    '0',
  ].join('\r\n')
  const found = parseGsproConcededHoles(log)
  assert.equal(found.length, 1, 'a hole played out is not a concede')
  assert.deepEqual([found[0].holeNumber, found[0].score, found[0].player], [3, 7, 0], "GSPro's own score for the hole, holes counted from 1")
  assert.equal(found[0].logOffset, log.indexOf('Concede New Active Player'), 'placed by where the concede line starts')
  assert.equal(parseGsproConcededHoles(log, 5000)[0].logOffset, 5000 + log.indexOf('Concede New Active Player'), 'the same place however much of the log was read')
  // GSPro 3's log puts a blank line and a file line between entries.
  const spaced = log.split('\r\n').flatMap((line) => [line, ' ', '(Filename: C:\\buildslave\\unity\\build\\Runtime/Export/Debug.bindings.h Line: 43)', '']).join('\n')
  assert.deepEqual(parseGsproConcededHoles(spaced).map((hole) => [hole.holeNumber, hole.score]), [[3, 7]])
  assert.deepEqual(parseGsproConcededHoles('Concede New Active Player\n'), [], 'a concede with no score line near it is left for the next read')
  assert.deepEqual(parseGsproConcededHoles('ActivePlayer: 0  currentHole: 40  strokes: 1  Previous Score: 6\nConcede New Active Player'), [], 'not a hole')

  // Read twice (the overlap repeats lines): one concede.
  forgetGsproConcededHoles()
  const T = Date.parse('2026-12-08T00:58:00Z')
  assert.equal(noteGsproConcededHoles(found, T), 1)
  assert.equal(noteGsproConcededHoles(found, T + 5000), 0, 'the same line again')
  assert.equal(noteGsproConcededHoles([{ ...found[0], logOffset: found[0].logOffset + 3 }], T + 9000), 0, 'the same hole a moment later, offsets shifted')
  assert.equal(seenGsproConcededHoles().length, 1)

  // Which round it belongs to.
  const seen = seenGsproConcededHoles()
  const round = { firstObservedAt: '2026-12-08T00:42:00Z', lastObservedAt: '2026-12-08T00:57:00Z', holes: [1, 2, 3] }
  assert.deepEqual(Object.entries(concedesForRound(seen, round)).map(([hole, value]) => [hole, value.score, value.conceded]), [['3', 7, true]])
  assert.deepEqual(concedesForRound(seen, { ...round, holes: [1, 2] }), concedesForRound(seen, round), 'conceded from the tee: the hole after the last one played')
  assert.deepEqual(concedesForRound(seen, { ...round, holes: [10, 11] }), {}, 'not near any hole this round has played')
  assert.deepEqual(concedesForRound(seen, { ...round, lastObservedAt: '2026-12-08T00:10:00Z' }), {}, 'a round that stopped long before the concede')
  assert.deepEqual(concedesForRound(seen, { ...round, firstObservedAt: '2026-12-08T01:30:00Z', lastObservedAt: '2026-12-08T01:40:00Z' }), {}, 'a round started after it')
  assert.deepEqual(concedesForRound([{ ...seen[0], player: 1 }], round), {}, "another player's concede on a shared sim")
  forgetGsproConcededHoles()

  // The round's score.
  const YD = 0.9144
  const TEE = 18, FAIRWAY = 2, GREEN = 5
  const at = (xYd, zYd) => ({ x: (xYd + 500) * YD, y: 0, z: (zYd + 500) * YD })
  const cup = at(0, 400)
  let clock = 0
  const shot = (holeNumber, holeShot, from, fromLie, to, toLie, extra = {}) => ({
    roundId: 902, courseKey: 'test_course', holeNumber, holeShot, observedAt: new Date(Date.UTC(2026, 11, 7, 12, 0, clock++)).toISOString(),
    startSurface: fromLie, endSurface: toLie,
    distanceToPinYds: Math.hypot(to.x - cup.x, to.z - cup.z) / YD,
    carryYards: 100, totalYards: 100, spinAxisDegrees: 0, gsproClubIndex: null,
    isHoled: false, isGimme: false, start: from, end: to, club: null, clubSource: null, clubConfidence: null, recommendedClub: null,
    ...extra,
  })
  const played = (hole) => [
    shot(hole, 1, at(0, 0), TEE, at(0, 250), FAIRWAY), shot(hole, 2, at(0, 250), FAIRWAY, at(1, 396), GREEN),
    shot(hole, 3, at(1, 396), GREEN, at(0, 399), GREEN), shot(hole, 4, at(0, 399), GREEN, cup, GREEN, { isHoled: true }),
  ]
  const started = (hole) => [shot(hole, 1, at(0, 0), TEE, at(0, 250), FAIRWAY), shot(hole, 2, at(0, 250), FAIRWAY, at(30, 380), 1)]
  const pars = { pars: Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, 4])) }
  const records = [...played(1), ...played(2), ...started(3)]

  const before = buildRound(902, records, pars)
  assert.deepEqual(before.holes.map((h) => [h.complete, h.strokes]), [[true, 4], [true, 4], [false, 2]], 'without the log the conceded hole is unfinished')
  const after = buildRound(902, records, pars, { holeScores: { 3: { score: 6, conceded: true } } })
  assert.deepEqual(after.holes.map((h) => [h.complete, h.strokes, h.conceded === true]), [[true, 4, false], [true, 4, false], [true, 6, true]])
  assert.equal(after.strokes, 14, "GSPro's score for the hole is in the round's score")
  assert.equal(after.par, 12)
  assert.equal(after.completeHoles, 3)
  assert.equal(after.holes[2].sg, null, 'no strokes gained for strokes that were never played')
  assert.equal(after.holes[2].shots.length, 2, 'the shots really played stay')
  assert.equal(after.holes[2].gir, null)

  // Conceded from the tee: no shots at all.
  const fromTee = buildRound(902, [...played(1), ...played(2)], pars, { holeScores: { 3: { score: 6, conceded: true } } })
  assert.deepEqual(fromTee.holes.map((h) => [h.holeNumber, h.strokes, h.shots.length]), [[1, 4, 4], [2, 4, 4], [3, 6, 0]])
  assert.equal(fromTee.strokes, 14)
  // Left alone: a hole played out, a score below the strokes already taken, a hole nowhere near the round.
  assert.equal(buildRound(902, records, pars, { holeScores: { 2: { score: 9, conceded: true } } }).holes[1].strokes, 4)
  assert.equal(buildRound(902, records, pars, { holeScores: { 3: { score: 1, conceded: true } } }).holes[2].complete, false)
  assert.equal(buildRound(902, records, pars, { holeScores: { 12: { score: 6, conceded: true } } }).holes.length, 3)

  // An 18-hole round with one concede is a full round and counts.
  const eighteen = Array.from({ length: 18 }, (_, i) => (i === 8 ? started(i + 1) : played(i + 1))).flat()
  assert.equal(buildRound(902, eighteen, pars).status, 'partial')
  const full = buildRound(902, eighteen, pars, { holeScores: { 9: { score: 6, conceded: true } } })
  assert.equal(full.status, 'full')
  assert.equal(full.strokes, 17 * 4 + 6)
  assert.equal(roundCounts(full, null), true)
  console.log('conceded holes ok')
} finally {
  await server.close()
}
