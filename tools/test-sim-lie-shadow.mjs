// Shadow pick with GSPro lie costs (17 Dec 2026): saved beside the real pick, never used.
// Also checks the modeled total rides along on each option.
import assert from 'node:assert/strict'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
try {
  const { simValueOfLanding, SIM_LIE_COST_SHARE, BROADIE_2012_OFF_GREEN_TABLE } = await load('/src/liveCaddie/nextStateValue.ts')
  const { decisionOptions, parseDecisionOptions, decisionBasis, simShadowRanking } = await load('/src/liveCaddie/decisionOptions.ts')

  // 1. One landing. Rough at 160: only 35% of the tour's rough cost over the fairway.
  const row160 = BROADIE_2012_OFF_GREEN_TABLE.find((row) => row.distanceYds === 160)
  assert.ok(row160, 'table has a 160 yd row')
  const landing = (condition, distanceToPinYds, base, penalty = 0) => ({
    modelId: 'broadie-2012-next-state-v1', expectedStrokes: base + penalty, baseExpectedStrokes: base, penaltyStrokes: penalty,
    condition, source: 'broadie-2012-table-b1', distanceToPinYds, lowerKnot: null, upperKnot: null, assumption: 'surface', note: null,
  })
  const rough = simValueOfLanding(landing('rough', 160, row160.rough))
  assert.ok(Math.abs(rough - (row160.fairway + SIM_LIE_COST_SHARE.rough * (row160.rough - row160.fairway))) < 1e-9)
  assert.ok(rough < row160.rough && rough > row160.fairway)
  // Water: rough lie plus the stroke; the stroke stays, only the lie part shrinks.
  const water = simValueOfLanding(landing('rough', 160, row160.rough, 1))
  assert.ok(Math.abs(water - rough - 1) < 1e-9)
  // Fairway bunker at 160 shrinks; greenside sand (under 60) costs a bit more than tour.
  const sand160 = simValueOfLanding(landing('sand', 160, row160.sand))
  assert.ok(sand160 < row160.sand)
  const row20 = BROADIE_2012_OFF_GREEN_TABLE.find((row) => row.distanceYds === 20)
  const sand20 = simValueOfLanding(landing('sand', 20, row20.sand))
  assert.ok(sand20 > row20.sand, 'greenside sand costs GSPro players more than tour')
  // Fairway, recovery and green keep the tour value.
  for (const condition of ['fairway', 'recovery']) {
    assert.equal(simValueOfLanding(landing(condition, 160, row160[condition])), row160[condition])
  }
  assert.equal(simValueOfLanding(landing('green', 10, 1.9)), 1.9)
  assert.equal(simValueOfLanding({ ...landing('rough', 160, 3), expectedStrokes: null }), null)

  // 2. Whole decision. The 3W is fifth on tour values but its misses are mostly rough, so with
  // GSPro lie costs it comes out best. The real pick must stay the 7i.
  const candidate = (aim, tour, sim) => ({
    aimOffsetYds: aim, score: null, riskProfile: { catastrophe: 0.01, unknown: 0 },
    stateValue: { modelId: 'broadie-2012-next-state-v1', expectedFutureStrokes: tour, simExpectedFutureStrokes: sim,
      valuedProbability: 1, unresolvedProbability: 0, provisionalProbability: 0, meanDistanceToPinYds: 40,
      coreContribution: tour, tailContribution: 0, byCondition: {} },
  })
  const club = (name, rank, lines, ev, extra = {}) => {
    const best = lines[0]
    return {
      club: name, decisionRank: rank, modeledCarryYds: 180, modeledTotalYds: 195.44, targetDistanceYds: 200,
      supportShots: 40, supportingSessions: 6, recommendable: true,
      candidates: lines, bestCandidate: best,
      decisionValue: { expectedFutureStrokes: ev, confidenceAdjustedStrokes: ev, catastropheProbability: 0.01,
        modelConfidence: 0.9, evDeltaToRawBest: 0, decisionStrength: 'clear' },
      ...extra,
    }
  }
  const evaluations = [
    club('7i', 1, [candidate(0, 3.0, 2.98), candidate(5, 3.05, 3.0)], 3.0),
    club('4H', 2, [candidate(-4, 3.08, 2.85), candidate(0, 3.1, 2.9)], 3.08),
    club('6i', 3, [candidate(0, 3.12, 3.1)], 3.12),
    club('8i', 4, [candidate(0, 3.2, 3.19)], 3.2),
    // Not in the real top four, but best with GSPro lie costs.
    club('3W', 5, [candidate(0, 3.25, 2.7), { ...candidate(9, 2.0, 2.0), screenedOnly: true }], 3.25),
  ]
  const shadow = simShadowRanking(evaluations)
  assert.equal(shadow.get('3W').rank, 1, 'shadow picks the club whose misses are mostly rough')
  assert.equal(shadow.get('4H').rank, 2)
  assert.equal(shadow.get('4H').aimOffsetYds, -4)
  assert.ok(Math.abs(shadow.get('3W').expectedStrokes - 2.7) < 1e-9, 'screened-only lines are ignored')

  const options = decisionOptions(evaluations, null)
  assert.deepEqual(options.map((o) => o.club), ['7i', '4H', '6i', '8i', '3W'], 'the shadow pick is always saved')
  assert.equal(options[0].rank, 1, 'the real pick is unchanged')
  assert.equal(options[0].simRank, 3)
  assert.equal(options[4].simOnly, true)
  assert.equal(options[0].simOnly, undefined)
  assert.equal(options[0].totalYds, 195.4)
  assert.equal(options[0].simExpectedStrokes, 2.98)

  // Round trip through the arm card's dataset string.
  const parsed = parseDecisionOptions(JSON.stringify(options))
  assert.equal(parsed[4].simRank, 1)
  assert.equal(parsed[4].simOnly, true)
  assert.equal(parsed[0].totalYds, 195.4)
  assert.equal(parsed[0].simAimOffsetYds, 0)
  assert.equal(JSON.stringify(options).length < 1500, true, `stays small: ${JSON.stringify(options).length} bytes`)

  // A shadow-only club doesn't change the decision's footing.
  const withStartingBagShadow = options.map((o) => (o.simOnly ? { ...o, basis: 'starting-bag' } : o))
  assert.equal(decisionBasis(withStartingBagShadow), 'measured')

  // No sim values (old candidates): no shadow fields, nothing added.
  const oldStyle = evaluations.map((e) => ({ ...e, candidates: e.candidates.map((c) => ({ ...c, stateValue: { ...c.stateValue, simExpectedFutureStrokes: undefined } })) }))
  const plain = decisionOptions(oldStyle, null)
  assert.deepEqual(plain.map((o) => o.club), ['7i', '4H', '6i', '8i'])
  assert.equal(plain[0].simRank, undefined)
  assert.equal(simShadowRanking([]).size, 0)

  console.log('sim lie shadow: ok')
} finally {
  await server?.close()
}
