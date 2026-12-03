import assert from 'node:assert/strict'
import { createServer } from 'vite'

// Club guessing when only some bag clubs have shots (overnight fix, 30 Nov 2026).
// A 9-handicap with a 14-club Quick Bag had range shots for Driver, 6i and GW
// only. Every course swing was guessed as one of those three: 458 shots in 30
// days, GW for carries from 24 to 238 yd, nearly always at 99%+ confidence.
// On 29 Nov all 5 tagged shots disagreed (9i and 8i guessed GW, 8i guessed 6i).
const vite = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { inferClubForGsproShot } = await vite.ssrLoadModule('/src/lib/liveClubAttribution.ts')
  const { buildQuickBagPrior } = await vite.ssrLoadModule('/src/lib/quickBag.ts')
  const { activeBagClubIds } = await vite.ssrLoadModule('/src/lib/bagConfig.ts')
  const now = Date.parse('2026-11-29T18:00:00Z')

  const makeShots = (stock) => Object.entries(stock).flatMap(([club, [carry, total, bs, vla, spin]]) =>
    Array.from({ length: 12 }, (_, i) => ({
      id: `${club}-${i}`, club, included: true, enrichmentStatus: 'enriched', source: 'simread',
      capturedAt: new Date(now - (i + 1) * 1000).toISOString(),
      carryYards: carry + ((i % 3) - 1) * 3,
      totalYards: total + ((i % 3) - 1) * 3,
      offlineYards: (i % 5) - 2,
      ballSpeedMph: bs + ((i % 3) - 1),
      launchAngleDeg: vla,
      spinRpm: spin,
    })))
  const session = (stock) => [{ id: 'gaps', startedAt: new Date(now - 60000).toISOString(), endedAt: new Date(now).toISOString(), shots: makeShots(stock) }]

  // The player's measured clubs (their medians from the data): club -> [carry, total, ball speed, launch, spin].
  const partial = session({
    Driver: [221, 240, 139.5, 12, 2700],
    '6i': [157, 165, 113.6, 15, 5600],
    GW: [106, 110, 90.7, 27, 8800],
  })
  const quickBag = buildQuickBagPrior({
    version: 1, handicap: 9, handed: 'right', savedAt: new Date(now).toISOString(),
    anchors: { Driver: { carryYds: 230, shape: 'fade' }, '7i': { carryYds: 160, shape: 'fade' }, PW: { carryYds: 120, shape: 'neutral' } },
    clubs: activeBagClubIds,
  })
  assert.ok(quickBag.clubs.some((c) => c.club === '9i'), 'the Quick Bag covers the bag')

  const gsproShot = (over) => ({
    key: 'k', player: { key: 'p', name: null, guid: null }, roundId: 313, holeNumber: 5, holeShot: 2,
    globalShotNumber: 2, shotId: 's', courseKey: 'WildwoodGreen_GSP', startingSurfaceRaw: 2, endingSurfaceRaw: 2,
    distanceToPinYds: 10, isHoled: false, isGimme: false, ballSpeedMph: null, carryYards: null,
    totalYards: null, verticalLaunchAngleDegrees: null, horizontalLaunchAngleDegrees: 0, totalSpinRpm: null,
    spinAxisDegrees: 0, backSpinRpm: null, sideSpinRpm: null, gsproClubIndex: null, rawMetrics: {}, ...over,
  })

  // Wildwood Green hole 5, shot 2: a 9i tagged by the player, 94.4 mph, 126.8 yd carry. Was guessed GW at 100%.
  const nineIron = gsproShot({ ballSpeedMph: 94.4, carryYards: 126.8, totalYards: 129.3, verticalLaunchAngleDegrees: 19.8, totalSpinRpm: 6782, rawMetrics: { ballSpeedRaw: 94.4 } })
  const before = inferClubForGsproShot(partial, nineIron)
  assert.equal(before.predictedClub, 'GW', 'without the Quick Bag only the three measured clubs can be guessed')
  const after = inferClubForGsproShot(partial, nineIron, undefined, quickBag)
  assert.ok(['9i', 'PW'].includes(after.predictedClub), `9i guessed ${after.predictedClub}`)

  // Hole 6 tee: an 8i, 105.6 mph, 152.5 yd carry. Was guessed 6i at 100%.
  const eightIron = inferClubForGsproShot(partial, gsproShot({ startingSurfaceRaw: 18, ballSpeedMph: 105.6, carryYards: 152.5,
    totalYards: 148.7, verticalLaunchAngleDegrees: 15.5, totalSpinRpm: 6282, rawMetrics: { ballSpeedRaw: 105.6 } }), undefined, quickBag)
  // Its carry and launch sit close to this player's measured 6i, so it stays a
  // close call, but no longer a certain 6i (it was 100%): the 8i is in the running.
  assert.ok(eightIron.alternatives.some((a) => a.club === '8i'), '8i is one of the guesses')
  assert.ok(eightIron.confidence < 0.5, `8i shot guessed ${eightIron.predictedClub} at ${eightIron.confidence}`)

  // A 238 yd carry is not a GW: it goes to a long club.
  const long = inferClubForGsproShot(partial, gsproShot({ ballSpeedMph: 145, carryYards: 238, totalYards: 255,
    verticalLaunchAngleDegrees: 11.5, totalSpinRpm: 2600, rawMetrics: { ballSpeedRaw: 145 } }), undefined, quickBag)
  assert.ok(['Driver', '3W'].includes(long.predictedClub), `238 yd guessed ${long.predictedClub}`)

  // Measured clubs still win their own shots: a stock GW stays GW.
  const gw = inferClubForGsproShot(partial, gsproShot({ ballSpeedMph: 90.7, carryYards: 106, totalYards: 110,
    verticalLaunchAngleDegrees: 27, totalSpinRpm: 8800, rawMetrics: { ballSpeedRaw: 90.7 } }), undefined, quickBag)
  assert.equal(gw.predictedClub, 'GW')

  // A player with every club measured: the Quick Bag changes nothing.
  const full = session({
    '6i': [172, 182, 120, 15.5, 5600], '7i': [163, 172, 115, 17, 6200], '8i': [153, 161, 110, 19, 6900],
    '9i': [141, 148, 104, 22, 7600], PW: [124, 129, 95, 25, 8400], GW: [110, 114, 89, 27, 9000],
  })
  const fullBag = buildQuickBagPrior({
    version: 1, handicap: 9, handed: 'right', savedAt: new Date(now).toISOString(),
    anchors: { Driver: { carryYds: 230, shape: 'neutral' }, '7i': { carryYds: 160, shape: 'neutral' }, PW: { carryYds: 120, shape: 'neutral' } },
    clubs: ['6i', '7i', '8i', '9i', 'PW', 'GW'],
  })
  const seven = gsproShot({ ballSpeedMph: 115, carryYards: 163, totalYards: 172, verticalLaunchAngleDegrees: 17, totalSpinRpm: 6200, rawMetrics: { ballSpeedRaw: 115 } })
  const withoutBag = inferClubForGsproShot(full, seven)
  const withBag = inferClubForGsproShot(full, seven, undefined, fullBag)
  assert.equal(withoutBag.predictedClub, '7i')
  assert.equal(withBag.predictedClub, '7i')
  assert.ok(Math.abs(withBag.confidence - withoutBag.confidence) < 1e-9, 'same confidence when every club is measured')

  // No shots of their own yet: still no guess, Quick Bag or not (unchanged).
  const none = inferClubForGsproShot([], nineIron, undefined, quickBag)
  assert.equal(none.predictedClub, null)

  console.log('club inference with bag gaps: ok')
} finally {
  await vite.close()
}
