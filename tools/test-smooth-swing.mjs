// A smooth swing: the same club with some taken off, between two full numbers (Brian, 29 Dec 2026).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
const load = (path) => server.ssrLoadModule(path)
try {
  const { buildQuickBagPrior } = await load('/src/lib/quickBag.ts')
  const { evaluateAimLab, evaluateClubAimLab } = await load('/src/liveCaddie/aimOptimization.ts')
  const { buildUnderRangeShotStrategy, fullClubFloorYds } = await load('/src/liveCaddie/shotStrategy.ts')
  const { shotPlaysLongerYds } = await load('/src/liveCaddie/playsLike.ts')
  const { isFullCourseSwing } = await load('/src/lib/courseClubNumbers.ts')
  const { smoothSwingOf } = await load('/src/lib/liveGsproRoundArchive.ts')
  const { recordFromArchivedShot } = await load('/src/lib/roundHistory.ts')
  const { pickSpeechLine } = await load('/src/lib/caddieSettings.ts')
  const NOW = Date.parse('2026-12-29T20:00:00Z')

  const clubs = ['Driver', '3W', '3H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW']
  const quickBag = buildQuickBagPrior({
    handicap: 5, handed: 'right', clubs, carryOverrides: { '9i': 151, GW: 120, SW: 110, LW: 101 },
    anchors: { Driver: { carryYds: 249, shape: 'neutral' }, '7i': { carryYds: 172, shape: 'neutral' }, PW: { carryYds: 138, shape: 'neutral' } },
  })
  const prov = { source: 'manual', confidence: 'high' }
  const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
  const holeAt = (pinY, par = 4) => ({
    holeNumber: 1, par, markers: { tee: [0, -250], pin: [0, pinY] }, contextLayers: [],
    surfaces: [
      { id: 'fw', kind: 'fairway', polygons: [box(-25, -40, 25, pinY - 18)], provenance: prov },
      { id: 'g', kind: 'green', polygons: [box(-15, pinY - 15, 15, pinY + 15)], provenance: prov },
    ],
  })
  const run = (pinY, extra = {}, par = 4) => evaluateAimLab([], holeAt(pinY, par), [0, 0], [0, pinY],
    { quickBag, shotOrigin: 'non-tee', surfaceOverride: 'fairway', windMph: 0, elevationDeltaFt: 0, exactPinLocalYds: [0, pinY], ...extra }, NOW)
  const pick = (evaluations) => evaluations.find((e) => e.decisionRank === 1)
  const show = (y, e) => `${y}: ${e.smooth ? 'smooth ' : ''}${e.club} carry ${e.modeledCarryYds.toFixed(0)}${e.smooth ? ` (${e.smooth.lessYds} less)` : ''} finishes ${(e.expectedTotalYds - y).toFixed(1)}`

  const lines = []
  let worst = 0
  for (let y = 82; y <= 176; y += 4) {
    const best = pick(run(y))
    lines.push(show(y, best))
    worst = Math.max(worst, Math.abs(best.expectedTotalYds - y))
    if (best.smooth) {
      assert.ok(best.smooth.lessYds >= 3, show(y, best))
      assert.ok(Math.abs(best.expectedTotalYds - y) < 3, `a smooth swing finishes at the pin: ${show(y, best)}`)
      assert.ok(Math.abs(best.smooth.fullModeledCarryYds - best.modeledCarryYds - best.smooth.lessYds) <= 1)
    }
  }
  console.log(lines.join('\n'))
  assert.ok(worst < 9, `no pick is left far from the pin: ${worst}`)

  // PW 138, GW 120: 128 is a smooth PW, not a full GW that comes up short.
  const between = pick(run(130))
  assert.equal(between.club, 'PW')
  assert.ok(between.smooth)
  assert.equal(between.stockCarryYds, 138, 'the bag number stays the full one')
  // Only one smooth club at a time: nobody is told to hit a smooth 7i 130.
  assert.deepEqual(run(130).filter((e) => e.smooth).map((e) => e.club), ['PW'])
  // The shot plays the same whichever way the club is swung: level and calm is its own yardage.
  assert.equal(shotPlaysLongerYds(run(130), 130), 0)

  // The lob wedge (101) stays a smooth lob wedge down to 80%, then the wedge cards take over.
  assert.equal(Math.round(fullClubFloorYds(101)), 81)
  const strategy = (y) => buildUnderRangeShotStrategy({ evaluations: run(y).map((e) => ({ ...e, supportShots: 5 })), hole: holeAt(y), ball: [0, 0], target: [0, y], pin: [0, y], greenDetail: null })
  assert.equal(strategy(84), null)
  assert.ok(strategy(78), 'a part wedge below 80%')
  const lob = pick(run(84))
  assert.equal(lob.club, 'LW')
  assert.ok(lob.smooth, show(84, lob))

  // Off the tee on a par 4 there is nothing to dial in to; on a par 3 there is.
  assert.equal(run(130, { shotOrigin: 'tee', surfaceOverride: 'tee' }, 4).some((e) => e.smooth), false)
  assert.equal(run(130, { shotOrigin: 'tee', surfaceOverride: 'tee' }, 3).some((e) => e.smooth), true)

  // A worker holding one club, and the landing-height pass, get the same answer as the whole bag.
  const alone = evaluateClubAimLab([], holeAt(130), [0, 0], [0, 130],
    { quickBag, shotOrigin: 'non-tee', surfaceOverride: 'fairway', windMph: 0, elevationDeltaFt: 0, exactPinLocalYds: [0, 130] }, NOW, 'PW')
  assert.equal(alone.smooth?.lessYds, between.smooth.lessYds)
  // Uphill: "less than full" is against what a full one does up this hill.
  const up = run(124, { elevationDeltaFt: 25 }).find((e) => e.club === 'PW')
  assert.ok(up.smooth && up.smooth.fullModeledCarryYds < 134, JSON.stringify(up.smooth))

  // It never reaches the bag as a full swing.
  const armed = { club: 'PW', recommendedClub: 'PW', intent: { stockCarryYds: 138, plannedCarryYds: 128 } }
  assert.equal(smoothSwingOf(armed), 128)
  assert.equal(smoothSwingOf({ ...armed, intent: { stockCarryYds: 138, plannedCarryYds: 138 } }), null)
  const shot = { roundId: 1, courseKey: 'c', holeNumber: 1, holeShot: 2, startingSurfaceRaw: 2, endingSurfaceRaw: 5, distanceToPinYds: 2,
    carryYards: 137, totalYards: 139, rawMetrics: { ballSpeedRaw: 101, lmfEL: 25, lmfBS: 8800 }, actualClub: 'PW', clubSource: 'user', recommendedClub: 'PW' }
  const previous = recordFromArchivedShot({ ...shot, holeShot: 1, distanceToPinYds: 145 })
  assert.equal(isFullCourseSwing(recordFromArchivedShot(shot), previous, 138), true)
  assert.equal(isFullCourseSwing(recordFromArchivedShot({ ...shot, smoothSwingYds: 128 }), previous, 138), false)

  // Said first, at every setting.
  const spoken = { club: 'PW', toPinYds: 130, playsLikeYds: 130, leavesYds: null, aimSideYds: null, inTrees: false, smooth: { carryYds: 128, lessYds: 10 } }
  assert.equal(pickSpeechLine(spoken, 'club', 'facts', 'k'), 'Smooth pitching wedge.')
  for (const detail of ['full', 'more', 'read']) assert.match(pickSpeechLine(spoken, detail, 'facts', 'k'), /^Smooth pitching wedge\. Carry it 128, 10 less than full/)
  console.log('smooth swing ok')
} finally { await server.close() }
