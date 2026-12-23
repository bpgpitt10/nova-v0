// Round history: real captured rounds must rebuild exactly (The Old Game = 71,
// hole by hole, every putt and gimme), and test sessions whose shots don't
// chain must never be scored.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})

const history = await load('/src/lib/roundHistory.ts')
const fixture = JSON.parse(readFileSync(new URL('./fixtures/round-history/rounds-268-269.json', import.meta.url), 'utf8'))
const index = Object.fromEntries(fixture.columns.map((name, i) => [name, i]))
const xyz = (value) => (value ? { x: value[0], y: value[1], z: value[2] } : null)
const rows = fixture.rows.map((row) => ({
  gspro_round_id: row[index.gspro_round_id],
  course_key: row[index.course_key],
  hole_number: row[index.hole_number],
  hole_shot: row[index.hole_shot],
  observed_at: row[index.observed_at],
  starting_surface_raw: row[index.starting_surface_raw],
  ending_surface_raw: row[index.ending_surface_raw],
  distance_to_pin_yards: row[index.distance_to_pin_yards],
  carry_yards: row[index.carry_yards],
  total_yards: row[index.total_yards],
  spin_axis_degrees: row[index.spin_axis_degrees],
  gspro_club_index: row[index.gspro_club_index],
  raw_metrics: {
    isHoled: row[index.isHoled],
    isGimme: row[index.isGimme],
    startingPositionMeters: xyz(row[index.startingPositionMeters]),
    endingPositionMeters: xyz(row[index.endingPositionMeters]),
  },
  actual_club: row[index.actual_club],
  club_source: row[index.club_source],
  inferred_club: row[index.inferred_club],
  inference_confidence: row[index.inference_confidence],
  recommended_club: row[index.recommended_club],
}))
const records = rows.map(history.recordFromCloudRow)

const rounds = history.buildRounds(records, { Links_v1: { name: 'The Old Game' } })
const oldGame = rounds.find((round) => round.roundId === 268)
const farmlinksTest = rounds.find((round) => round.roundId === 269)
assert.ok(oldGame && farmlinksTest)

// --- The Old Game rebuilds to the exact score -------------------------------
assert.equal(oldGame.courseName, 'The Old Game')
assert.equal(oldGame.status, 'full')
assert.equal(oldGame.completeHoles, 18)
assert.equal(oldGame.brokenHoles, 0)
assert.equal(oldGame.strokes, 71, 'The Old Game scored 71 (GSPro Portal agrees)')
assert.deepEqual(
  oldGame.holes.map((hole) => hole.strokes),
  [4, 5, 3, 5, 4, 4, 4, 4, 2, 4, 5, 4, 3, 3, 4, 4, 5, 4],
)
assert.equal(oldGame.putts, 30)
const putts = oldGame.holes.flatMap((hole) => hole.shots).filter((shot) => shot.isPutt)
assert.ok(putts.every((shot) => shot.club === 'Putter'), 'putts are never labelled SW')
assert.equal(putts.filter((shot) => shot.conceded).length, 16, '16 gimmes, counted as strokes')
assert.equal(oldGame.par, null, 'no par without a course file')

// Hole 1: tee shot measured from the pin (the holed shot's rest), ~337 yd.
const h1 = oldGame.holes[0]
assert.ok(Math.abs(h1.shots[0].startYds - 337) < 2, `H1 length ${h1.shots[0].startYds}`)
assert.equal(h1.shots[1].startYds, 106.28, 'a shot starts where the previous one left off')
assert.equal(h1.shots[1].startLie, 'fairway')

// Hole 13: the 46-ft putt holed for birdie is a big gain; 17's escape is a loss.
const h13putt = oldGame.holes[12].shots[2]
assert.equal(h13putt.holed, true)
assert.ok(h13putt.sg > 1, `H13 putt SG ${h13putt.sg}`)
const h17escape = oldGame.holes[16].shots[1]
assert.equal(h17escape.startLie, 'deep-rough')
assert.ok(h17escape.sg < -0.5, `H17 escape SG ${h17escape.sg}`)
const { best, worst } = history.keyShots(oldGame)
assert.equal(best[0], h13putt)
assert.equal(worst[0], h17escape)

// Strokes gained is complete on a clean round and adds up by category.
const cats = oldGame.sg.categories
const catTotal = Object.values(cats).reduce((sum, entry) => sum + entry.sg, 0)
assert.ok(Math.abs(catTotal - oldGame.sg.total) < 1e-9)
assert.equal(cats.putting.shots, 30)
assert.equal(Object.values(cats).reduce((sum, entry) => sum + entry.shots, 0), 71)

// Par from a course file turns on GIR and fairways.
const withPar = history.buildRound(268, records.filter((r) => r.roundId === 268), {
  pars: { 1: 4, 2: 5, 3: 3, 4: 5, 5: 4, 6: 4, 7: 4, 8: 4, 9: 3, 10: 4, 11: 4, 12: 3, 13: 4, 14: 3, 15: 4, 16: 5, 17: 4, 18: 4 },
})
assert.equal(withPar.par, 71)
assert.equal(withPar.holes[0].gir, true)
assert.equal(withPar.holes[4].gir, false, 'H5 missed the green in regulation')
assert.equal(withPar.fir.of, 14)
assert.equal(withPar.holes[2].shots[0].category, 'approach', 'par-3 tee shots are approaches')
assert.equal(withPar.holes[0].shots[0].category, 'off-the-tee')

// Auto putt: score stays, putting drops out of strokes gained.
const autoPutt = history.buildRound(268, records.filter((r) => r.roundId === 268), {}, { autoPutt: true })
assert.equal(autoPutt.strokes, 71)
assert.equal(autoPutt.sg.categories.putting.shots, 0)
assert.ok(autoPutt.holes.every((hole) => hole.sg != null))

// Shot map: first shot at the origin, pin straight up the page.
const map = history.holeShotMap(h1)
assert.ok(Math.abs(map.tee.right) < 1e-9 && Math.abs(map.tee.forward) < 1e-9)
assert.ok(Math.abs(map.pin.right) < 1e-6)
assert.ok(Math.abs(map.pin.forward - 337) < 2)

// --- FarmLinks Live Caddie test session: scored as GSPro counted it (15 Dec) -----
// Its re-hits and re-sent records used to throw every hole out. GSPro finished three of its four
// holes; their scores are GSPro's own count. A test session is marked "doesn't count" by hand now.
assert.equal(farmlinksTest.completeHoles, 3)
assert.equal(farmlinksTest.brokenHoles, 0)
assert.equal(farmlinksTest.status, 'partial')
assert.equal(farmlinksTest.counts, true, 'every round counts until marked')
// The rules before GSPro's count are kept, to compare: there it scored nothing.
const farmlinksBefore = history.buildRounds(records, {}, {}, 'current').find((round) => round.roundId === 269)
assert.equal(farmlinksBefore.completeHoles, 0)
// Every finished hole of both rounds is GSPro's number: the holed shot's own number.
for (const round of [oldGame, farmlinksTest]) {
  for (const hole of round.holes.filter((entry) => entry.complete)) {
    const holed = records.filter((r) => r.roundId === round.roundId && r.holeNumber === hole.holeNumber && r.isHoled && r.holeShot > 0)
    assert.equal(hole.strokes, Math.max(...holed.map((r) => r.holeShot)), `round ${round.roundId} hole ${hole.holeNumber} is GSPro's count`)
  }
}

// --- Small rules --------------------------------------------------------------
assert.equal(history.lieFromSurface(12), 'fringe', "GSPro's semi-rough (code 12), kept under its first name here")
assert.equal(history.lieFromSurface(0), 'unknown')
assert.equal(history.tourExpectedStrokes('fringe', 20), history.tourExpectedStrokes('fairway', 20))
assert.equal(history.isRangeRound('multi_range_gsp', -1), true)
assert.equal(history.prettifyCourseKey('GreyWolf_gsp'), 'Grey Wolf')
assert.equal(history.prettifyCourseKey('farmlinks_al_2_7_gsp'), 'Farmlinks')
assert.ok(Math.abs(history.tourExpectedStrokes('green', 1) - 1.053) < 1e-9, '3 ft putt')
assert.ok(history.tourExpectedStrokes('tee', 400) < history.tourExpectedStrokes('fairway', 400))

// --- Uploads never erase a club another tab armed -----------------------------
// Every Looper page runs the round archiver, and thelooper.golf and a preview
// keep separate storage. A tab that never saw the arm must not send the club
// columns at all (a key missing from one row of a batch would become NULL).
{
  // Real browser storage stand-in: liveGsproRoundArchive reads localStorage on load.
  globalThis.window ??= { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true, location: { hostname: 'localhost', pathname: '/', search: '', hash: '', origin: 'http://localhost' } }
  const archive = await load('/src/lib/liveGsproRoundArchive.ts')
  const shot = (shotId, armed) => ({
    key: shotId, roundId: 279, holeNumber: 3, holeShot: 1, globalShotNumber: null, shotId, courseKey: 'royal_new_kent_gsp',
    startingSurfaceRaw: 18, endingSurfaceRaw: 3, distanceToPinYds: 36.5, isHoled: false, isGimme: false,
    ballSpeedMph: null, carryYards: 140, totalYards: 150, verticalLaunchAngleDegrees: null, horizontalLaunchAngleDegrees: null,
    totalSpinRpm: null, spinAxisDegrees: null, backSpinRpm: null, sideSpinRpm: null, gsproClubIndex: 0, rawMetrics: {},
    observedAt: '2026-11-03T20:41:29Z', actualClub: armed ? '9i' : null, recommendedClub: armed ? '8i' : null,
    clubSource: armed ? 'user' : null, includeInAnalysis: armed, attributedAt: armed ? '2026-11-03T20:41:29Z' : null, clubInference: null,
  })
  const round = { id: '279', roundId: 279, courseKey: 'royal_new_kent_gsp', firstObservedAt: '', lastObservedAt: '', schemaVersion: 1, shots: [shot('a', true), shot('b', false)] }
  const attributionKeys = ['actual_club', 'recommended_club', 'club_source', 'include_in_analysis', 'attributed_at']
  const batches = archive.shotUploadBatches(round, 'user-1')
  assert.equal(batches.length, 2, 'armed and unarmed shots go in separate requests')
  assert.equal(batches[0][0].actual_club, '9i')
  assert.equal(batches[0][0].recommended_club, '8i')
  assert.ok(batches[1].every((row) => attributionKeys.every((key) => !(key in row))), 'unarmed rows carry no club columns')
  const otherTab = archive.shotUploadBatches({ ...round, shots: [shot('a', false)] }, 'user-1')
  assert.ok(otherTab.flat().every((row) => attributionKeys.every((key) => !(key in row))), 'a tab without the arm cannot erase it')
  const backlog = archive.shotUploadBatches(round, 'user-1', true)
  assert.ok(backlog.flat().every((row) => attributionKeys.every((key) => !(key in row))), 'backlog sync never writes attribution')
  // No club armed, Live Caddie on screen: the pick goes up, with no club columns (15 Dec).
  const shownPick = { ...shot('c', false), recommendedClub: '7i', recommendedExpectedStrokes: 2.9, modelBasis: 'bag' }
  const withShown = archive.shotUploadBatches({ ...round, shots: [shot('a', true), shownPick, shot('b', false)] }, 'user-1')
  assert.equal(withShown.length, 3, 'armed, shown-only and plain rows go in separate requests')
  const shownRow = withShown[1][0]
  assert.deepEqual([shownRow.shot_id, shownRow.recommended_club, shownRow.recommended_expected_strokes], ['c', '7i', 2.9])
  assert.ok(['actual_club', 'club_source', 'include_in_analysis', 'attributed_at'].every((key) => !(key in shownRow)), 'a shown pick never touches the club hit')
  assert.ok(archive.shotUploadBatches({ ...round, shots: [shownPick] }, 'user-1', true).flat().every((row) => !('recommended_club' in row)), 'backlog sync writes no picks')
}

// --- GSPro course keys find the loaded Looper course for the real hole map ----
{
  const holeMap = await load('/src/lib/roundHoleMap.ts')
  assert.equal(holeMap.loadedCourseIdFor('royal_new_kent_gsp', 'Royal New Kent'), 'royal-new-kent-golf-club-providence-forge-va')
  assert.equal(holeMap.loadedCourseIdFor('valhalla_v3_gsp', 'Valhalla'), 'valhalla-golf-club-louisville-ky')
  assert.equal(holeMap.loadedCourseIdFor('farmlinks_al_2_7_gsp', null), 'farmlinks-pursell-farms-sylacauga-al')
  assert.equal(holeMap.loadedCourseIdFor('Links_v1', 'The Old Game'), null, 'not a loaded course: plain lines')
  assert.equal(holeMap.loadedCourseIdFor('GreyWolf_gsp', 'Greywolf Golf Course'), null, 'no package to draw from')
}

// --- Backdrop follows the course designer's tags, then altitude, then override ---
{
  const { pickBackdrop } = await load('/src/lib/roundBackdrop.ts')
  assert.equal(pickBackdrop({ keywords: ['parkland'] }).backdrop, 'parkland', 'FarmLinks is tagged parkland')
  assert.equal(pickBackdrop({ keywords: ['links', 'mountain'] }).backdrop, 'mountain', 'most distinctive tag wins')
  assert.equal(pickBackdrop({ keywords: [], altitudeFt: 3700 }).backdrop, 'mountain', 'high altitude without tags')
  assert.equal(pickBackdrop({ keywords: ['majorvenue'], altitudeFt: 545 }).backdrop, 'links', 'nothing to go on: links')
  assert.deepEqual(pickBackdrop({ override: 'desert', keywords: ['links'] }), { backdrop: 'desert', reason: 'override' })
  assert.equal(pickBackdrop({ override: 'nonsense', keywords: ['heathland'] }).backdrop, 'heathland')
}

// Landing window (Club Detail): middle 80% box and the left / on line / right split.
{
  const { buildLandingWindow } = await load('/src/lib/landingWindow.ts')
  assert.equal(buildLandingWindow([{ carry: 240, offline: 0 }]), null, 'needs 8 swings')
  const offlines = [-30, -20, -12, -8, -2, 0, 4, 9, 11, 25]
  const window = buildLandingWindow(offlines.map((offline, i) => ({ carry: 220 + i * 4, offline })))
  assert.equal(window.swings, 10)
  assert.equal(window.onLineBand, 10, '±4% of a ~238 median carry')
  assert.deepEqual([window.leftPct, window.onLinePct, window.rightPct], [30, 50, 20])
  assert.ok(Math.abs(window.offlineLow - -21) < 0.01 && Math.abs(window.offlineHigh - 12.4) < 0.01)
  assert.ok(Math.abs(window.depth - 28.8) < 0.01)
  assert.equal(window.leftPct + window.onLinePct + window.rightPct, 100)
}

// GSPro's scorecard par (companion courses.10): the newest round per course
// wins, and it ranks above the course file (Old Game hole 7: 5, not 4).
{
  const { scorecardParsByCourse } = await load('/src/lib/roundHistoryData.ts')
  const card = Object.fromEntries([4, 5, 3, 5, 4, 4, 5, 4, 3, 4, 5, 3, 4, 3, 4, 5, 4, 4].map((par, i) => [String(i + 1), par]))
  const byCourse = scorecardParsByCourse([
    { roundId: 1, courseKey: 'Links_v1', pars: { ...card, 7: 4 }, checkedHoles: [1], observedAt: '2026-10-01T00:00:00Z' },
    { roundId: 2, courseKey: 'Links_v1', pars: card, checkedHoles: [1, 2], observedAt: '2026-11-04T00:00:00Z' },
    { roundId: 3, courseKey: 'short', pars: { 1: 3, 2: 3 }, checkedHoles: [1], observedAt: '2026-11-04T00:00:00Z' },
  ])
  assert.equal(byCourse.get('links_v1')[7], 5, 'the newer round wins')
  assert.equal(Object.values(byCourse.get('links_v1')).reduce((a, b) => a + b, 0), 73)
  assert.equal(byCourse.has('short'), false, 'fewer than 9 holes is not a scorecard')
  const scored = history.buildRounds(records, { Links_v1: { name: 'The Old Game', pars: byCourse.get('links_v1') } })
    .find((round) => round.roundId === 268)
  assert.equal(scored.par, 73)
  assert.equal(scored.strokes - scored.par, -2, 'The Old Game: 71 on a par 73')
}

// Whether a round counts: yes unless marked as not counting (Brian, 15 Dec: no guessing at tests).
{
  const oldGame = records.filter((r) => r.roundId === 268)
  const auto = history.buildRound(268, oldGame)
  assert.equal(auto.countState, null)
  assert.equal(auto.counts, true, 'a full round counts by default')
  const excluded = history.buildRound(268, oldGame, {}, { countState: 'excluded' })
  assert.equal(excluded.status, 'full', 'not counting does not change what the round is')
  assert.equal(excluded.counts, false)
  assert.equal(excluded.strokes, auto.strokes, 'still scored shot by shot')

  // Most holes unfinished still counts until marked. Holes 1-4 played, 2-4 without their holing strokes.
  const conceded = oldGame.filter((r) => r.holeNumber <= 4 && (r.holeNumber === 1 || (!r.isHoled && !r.isGimme)))
  const quit = history.buildRound(268, conceded)
  assert.equal(quit.holesPlayed, 4)
  assert.equal(quit.completeHoles, 1, `one finished hole (${quit.completeHoles})`)
  assert.equal(quit.counts, true)
  assert.equal(history.buildRound(268, conceded, {}, { countState: 'excluded' }).counts, false, 'marked: out')
  assert.equal(history.roundCounts({ status: 'fragment' }, null), true)
  assert.equal(history.roundCounts({ status: 'range' }, 'counts'), false, 'range is never a round')
  assert.equal(history.roundCounts({ status: 'full' }, 'excluded'), false)
}

// --- Mulligans: re-hits from the same spot don't break the hole ---------------
{
  const P = (x, z) => ({ x, y: 0, z })
  const rec = (holeShot, start, end, extra = {}) => ({
    roundId: 900, courseKey: 'test_gsp', holeNumber: 1, holeShot, observedAt: null,
    startSurface: holeShot === 1 ? 18 : 2, endSurface: 2, distanceToPinYds: 100, carryYards: 100, totalYards: 100,
    spinAxisDegrees: 0, gsproClubIndex: 1, isHoled: false, isGimme: false, start, end, ...extra,
  })
  const tee = P(3, 2) // not the origin: a start at exactly (0, 0) is treated as a junk record
  // Drive, drive again (mulligan), approach played from the SECOND drive, approach again, then a holed putt from the first approach.
  const hole = [
    rec(1, tee, P(5, 200)),
    rec(1, tee, P(-8, 230)),
    rec(2, P(-8, 230), P(0, 395), { endSurface: 5 }),
    rec(2, P(-8, 230), P(20, 380), { endSurface: 1 }),
    rec(3, P(0, 395), P(0, 400), { startSurface: 5, endSurface: 5, isHoled: true }),
  ]
  const resolved = history.resolveMulligans(hole)
  assert.equal(resolved.mulligans, 2)
  assert.deepEqual(resolved.shots.map((r) => [r.holeShot, r.end.z]), [[1, 230], [2, 395], [3, 400]], 'the shots the hole carried on from')
  const round = history.buildRound(900, hole, {}, {})
  assert.equal(round.holes[0].broken, false, 'a mulligan is not a broken hole')
  assert.equal(round.holes[0].complete, true)
  assert.equal(round.holes[0].strokes, 3, 'scored as GSPro scores it')
  assert.equal(round.mulligans, 2)
  // A re-hit of the last shot: the one that holed out is kept.
  const lastTwice = history.resolveMulligans([rec(1, tee, P(0, 398), { endSurface: 5 }), rec(2, P(0, 398), P(1, 399), { startSurface: 5 }), rec(2, P(0, 398), P(0, 400), { startSurface: 5, isHoled: true })])
  assert.equal(lastTwice.shots[1].isHoled, true)
  // Two "shot 2" records from different places are not a mulligan: left for the chain check.
  const odd = history.resolveMulligans([rec(1, tee, P(0, 200)), rec(2, P(0, 200), P(0, 390)), rec(2, P(50, 50), P(0, 380))])
  assert.equal(odd.mulligans, 0)
  assert.equal(odd.shots.length, 3)
}

// --- Drops: GSPro writes the drop as the next shot (Danny, Calusa Pines, 8 Dec) -----------
{
  const P = (x, z) => ({ x, y: 0, z })
  const rec = (holeShot, start, end, extra = {}) => ({
    roundId: 901, courseKey: 'test_gsp', holeNumber: 1, holeShot, observedAt: null,
    startSurface: holeShot === 1 ? 18 : 2, endSurface: 2, distanceToPinYds: 100, carryYards: 100, totalYards: 100,
    spinAxisDegrees: 0, gsproClubIndex: 1, isHoled: false, isGimme: false, start, end, ...extra,
  })
  const tee = P(3, 2)
  // Tee shot into a hazard at z 200; GSPro writes "shot 2": the same flight from the tee, finishing at
  // the drop (a little farther back). Shot 3 is played from the drop, then two putts.
  const hole = [
    rec(1, tee, P(10, 200), { carryYards: 179, endSurface: 16 }),
    rec(2, tee, P(14, 194), { carryYards: 179 }),
    rec(3, P(14, 194), P(0, 395), { endSurface: 5 }),
    rec(4, P(0, 395), P(0, 399), { startSurface: 5, endSurface: 5 }),
    rec(5, P(0, 399), P(0, 400), { startSurface: 5, endSurface: 5, isHoled: true }),
  ]
  const round = history.buildRound(901, hole, {}, {})
  const dropped = round.holes[0]
  assert.equal(dropped.complete, true, 'a drop no longer stops the hole')
  assert.equal(dropped.strokes, 5, "GSPro's score: four shots and the penalty")
  assert.equal(dropped.penaltyStrokes, 1)
  assert.equal(dropped.shots[0].penalty, 'drop')
  assert.equal(dropped.shots.length, 4, "GSPro's drop record isn't a shot")
  // A real second swing from the same spot carries a different distance, and a "drop" nearer the hole
  // is not a drop: the shots can't be followed to the cup. GSPro finished the hole, so its count is the
  // score (5), shown without strokes gained (15 Dec); the rules before kept it unfinished.
  const reSwingHole = [hole[0], { ...hole[1], carryYards: 210 }, ...hole.slice(2)]
  const nearerHole = [hole[0], { ...hole[1], end: P(14, 260) }, { ...hole[2], start: P(14, 260) }, ...hole.slice(3)]
  for (const shots of [reSwingHole, nearerHole]) {
    const scored = history.buildRound(901, shots, {}, {}).holes[0]
    assert.deepEqual([scored.complete, scored.scoredByGspro, scored.strokes, scored.sg], [true, true, 5, null])
    assert.ok(scored.shots.every((shot) => shot.sg == null), 'no strokes gained on a hole that can\'t be followed')
    assert.equal(history.buildRound(901, shots, {}, {}, 'current').holes[0].complete, false, 'the rules before')
  }
}

// SG per 18 holes: every finished hole in rounds that count, partial rounds too (Brian, 8 Dec).
{
  const per18 = history.sgPer18Holes([oldGame])
  assert.equal(per18.holes, 18)
  assert.ok(Math.abs(per18.perRound - oldGame.sg.total) < 1e-9, 'one full round: its own total')
  const nine = { ...oldGame, roundId: 1, status: 'partial', holes: oldGame.holes.slice(0, 9) }
  const nineSg = nine.holes.flatMap((h) => h.shots).filter((s) => s.sg != null && s.category != null).reduce((a, s) => a + s.sg, 0)
  const both = history.sgPer18Holes([oldGame, nine])
  assert.equal(both.holes, 27)
  assert.equal(both.rounds, 2)
  assert.ok(Math.abs(both.perRound - (oldGame.sg.total + nineSg) / 27 * 18) < 1e-9, 'nine holes count as half a round')
  assert.equal(history.sgPer18Holes([{ ...nine, counts: false }]).perRound, null, "a round that doesn't count is left out")
  // How far each shot went.
  const drive = oldGame.holes[0].shots[0]
  const length = history.shotLengthYds(drive)
  assert.ok(length > 150 && length < 350, `first drive ${length}`)
  assert.ok(Math.abs(length - (drive.startYds - drive.endYds)) < 40, 'about the yards it took off')
  const holed = oldGame.holes.flatMap((h) => h.shots).find((s) => s.holed)
  assert.equal(history.shotLengthYds(holed), holed.startYds, 'a holed putt: its length')
  assert.equal(history.shotLengthYds({ ...drive, penalty: 'drop' }), null)
}

// Range swings logged under a round as hole 1, shot 0 (Woodbridge, 15 Dec) are not strokes: the
// hole still scores, and they aren't mulligans.
{
  const firstTee = records.find((r) => r.roundId === 268 && r.holeNumber === 1 && r.holeShot === 1)
  const rangeSpot = { x: firstTee.start.x - 98, y: firstTee.start.y, z: firstTee.start.z - 88 }
  const rangeSwings = Array.from({ length: 22 }, (_, i) => ({
    ...firstTee, holeShot: 0, isHoled: false, isGimme: false,
    observedAt: new Date(Date.parse(firstTee.observedAt) - (23 - i) * 20000).toISOString(),
    start: rangeSpot, end: { x: rangeSpot.x + 60 + i * 3, y: rangeSpot.y, z: rangeSpot.z - 40 },
  }))
  const withRange = history.buildRounds([...rangeSwings, ...records], { Links_v1: { name: 'The Old Game' } })
    .find((round) => round.roundId === 268)
  assert.equal(withRange.strokes, 71, 'shot 0 range swings change nothing')
  assert.equal(withRange.completeHoles, 18)
  assert.equal(withRange.mulligans, oldGame.mulligans, 'shot 0 swings are not mulligans')
}

// GSPro writing a shot again, unchanged, under the next number is a stroke it charged where the ball
// lay (Woodbridge, 15 Dec: par-3 tee shots written twice; the player's scorecard has both as bogeys).
{
  const hole = oldGame.holes.find((h) => h.complete && h.shots.length >= 3 && !h.shots[0].isPutt)
  const original = records.filter((r) => r.roundId === 268 && r.holeNumber === hole.holeNumber)
  const tee = original.find((r) => r.holeShot === 1)
  const shifted = original.map((r) => (r.holeShot >= 2 ? { ...r, holeShot: r.holeShot + 1 } : r))
  const copy = { ...tee, holeShot: 2, observedAt: new Date(Date.parse(tee.observedAt) + 12000).toISOString() }
  const others = records.filter((r) => !(r.roundId === 268 && r.holeNumber === hole.holeNumber))
  const rebuilt = history.buildRounds([...others, ...shifted, copy], { Links_v1: { name: 'The Old Game' } })
    .find((round) => round.roundId === 268)
  const charged = rebuilt.holes.find((h) => h.holeNumber === hole.holeNumber)
  assert.ok(charged.complete && !charged.broken, 'a copied shot no longer throws the hole out')
  assert.equal(charged.strokes, hole.strokes + 1, 'the copy is a stroke, as on GSPro\'s scorecard')
  assert.equal(charged.penaltyStrokes, (hole.penaltyStrokes ?? 0) + 1)
  assert.equal(charged.shots.length, hole.shots.length, 'not a shot of its own')
  assert.equal(charged.shots[0].penalty, 'stroke')
  assert.equal(rebuilt.strokes, 72)
  assert.ok(Math.abs(charged.shots[0].sg - (hole.shots[0].sg - 1)) < 1e-9, 'its shot is charged the stroke in strokes gained')
  assert.equal(charged.shots[1].penalty ?? null, hole.shots[1].penalty ?? null, 'the next shot is not charged a second time')
}

// --- Rounds GSPro sent with no round id (16 Dec) -------------------------------------
{
  const oldGameRecords = records.filter((record) => record.roundId === 268)
  const loose = oldGameRecords.map((record) => ({ ...record, roundId: -1 }))
  const firstAt = loose.map((record) => record.observedAt).sort()[0]
  const sessionId = -Math.floor(Date.parse(firstAt) / 1000)
  assert.ok(history.isSessionRoundId(sessionId))
  assert.equal(history.isRangeRound(oldGame.courseKey, sessionId), false, 'a numbered sitting on a real course is a round')
  assert.equal(history.isRangeRound(oldGame.courseKey, -1), true, 'GSPro\'s -1 itself is still the range')
  const [rebuilt] = history.buildRounds(loose)
  assert.equal(rebuilt.roundId, sessionId, 'numbered from its first shot')
  assert.equal(rebuilt.status, 'full')
  assert.equal(rebuilt.strokes, oldGame.strokes, 'scored exactly as when GSPro gave it a round id')
  assert.deepEqual(rebuilt.holes.map((hole) => hole.strokes), oldGame.holes.map((hole) => hole.strokes))
  assert.equal(rebuilt.sg.total, oldGame.sg.total)
  assert.equal(rebuilt.counts, true)
  // Numbering twice changes nothing.
  const once = history.splitSessionsWithoutRoundId(loose)
  assert.deepEqual(history.splitSessionsWithoutRoundId(once).map((record) => record.roundId), once.map((record) => record.roundId))
  // Range swings with no round id stay range swings.
  const range = loose.map((record) => ({ ...record, courseKey: 'multi_range_gsp' }))
  assert.ok(history.splitSessionsWithoutRoundId(range).every((record) => record.roundId === -1))
  assert.equal(history.buildRounds(range)[0].status, 'range')
  // Fewer than 3 holes (a long-drive course, one-hole practice) stays as it was.
  const twoHoles = loose.filter((record) => record.holeNumber <= 2)
  assert.ok(history.splitSessionsWithoutRoundId(twoHoles).every((record) => record.roundId === -1))
  // A gap over 2 hours, or another course, starts another round.
  const shift = (record, hours) => ({ ...record, observedAt: new Date(Date.parse(record.observedAt) + hours * 3600000).toISOString() })
  const front = loose.filter((record) => record.holeNumber <= 9)
  const back = loose.filter((record) => record.holeNumber > 9).map((record) => shift(record, 5))
  const gapIds = new Set(history.splitSessionsWithoutRoundId([...front, ...back]).map((record) => record.roundId))
  assert.equal(gapIds.size, 2, '5 hours apart: two rounds')
  const otherCourse = loose.filter((record) => record.holeNumber > 9).map((record) => ({ ...record, courseKey: 'Skyglass_GSP' }))
  assert.equal(new Set(history.splitSessionsWithoutRoundId([...front, ...otherCourse]).map((record) => record.roundId)).size, 2, 'another course: another round')
  // Rounds GSPro numbered are never touched.
  assert.ok(history.splitSessionsWithoutRoundId(oldGameRecords).every((record) => record.roundId === 268))
  // Muni and Pureplay never come as -1 rounds to number.
  assert.ok(history.splitSessionsWithoutRoundId(loose.map((record) => ({ ...record, sim: 'muni' }))).every((record) => record.roundId === -1))
}

console.log(`round history ok: Old Game ${oldGame.strokes} (${oldGame.putts} putts, SG ${oldGame.sg.total.toFixed(2)}), FarmLinks test session scored as GSPro counted it`)
await server?.close()
