// Amateur values for the shot left over: an estimate built from the starting bag's spread model,
// added to the tour table (2 Dec). Checks its shape, not exact numbers.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { amateurExtraStrokes, amateurExtraPutts, modeledStrokesToFinish, TOUR_LEVEL_HANDICAP } = await server.ssrLoadModule('/src/liveCaddie/amateurStrokes.ts')
  const { BROADIE_2012_OFF_GREEN_TABLE, evaluateDecisionLandingStateValue } = await server.ssrLoadModule('/src/liveCaddie/nextStateValue.ts')
  const LIES = ['fairway', 'rough', 'sand', 'recovery']
  const tour = (lie, d) => {
    let p = BROADIE_2012_OFF_GREEN_TABLE[0]
    for (const r of BROADIE_2012_OFF_GREEN_TABLE) {
      if (r.distanceYds >= d) return r === p ? r[lie] : p[lie] + (r[lie] - p[lie]) * ((d - p.distanceYds) / (r.distanceYds - p.distanceYds))
      p = r
    }
    return p[lie]
  }
  const value = (h, lie, d) => tour(lie, d) + amateurExtraStrokes(h, lie, d)

  // Tour level adds nothing; a handicap never makes a shot easier than tour; more handicap, more strokes.
  for (const lie of LIES) for (const d of [10, 60, 150, 250, 400]) {
    assert.equal(amateurExtraStrokes(TOUR_LEVEL_HANDICAP, lie, d), 0)
    assert.equal(amateurExtraStrokes(-8, lie, d), 0)
    const steps = [0, 5, 10, 15, 20, 25].map((h) => amateurExtraStrokes(h, lie, d))
    steps.forEach((extra, i) => { assert.ok(extra >= 0); if (i) assert.ok(extra > steps[i - 1] - 0.02, `${lie} ${d} yd: handicap ${i * 5} adds ${extra}, less than ${steps[i - 1]}`) })
  }
  assert.equal(amateurExtraPutts(TOUR_LEVEL_HANDICAP, 20), 0)
  assert.ok(amateurExtraPutts(15, 30) > amateurExtraPutts(15, 5) && amateurExtraPutts(20, 20) > amateurExtraPutts(10, 20))
  assert.equal(amateurExtraStrokes(Number.NaN, 'fairway', 150), 0)

  // Farther is never noticeably better: no step for the engine to chase between two clubs.
  for (const h of [0, 10, 15, 25]) for (const lie of LIES) for (let d = 10; d < 600; d += 5) {
    assert.ok(value(h, lie, d + 5) > value(h, lie, d) - 0.035, `handicap ${h} ${lie}: ${d + 5} yd (${value(h, lie, d + 5).toFixed(2)}) beats ${d} yd (${value(h, lie, d).toFixed(2)})`)
  }
  // Worse lies cost more.
  for (const h of [0, 15, 25]) for (const d of [60, 150, 220]) {
    assert.ok(value(h, 'rough', d) > value(h, 'fairway', d) && value(h, 'recovery', d) > value(h, 'rough', d))
  }

  // At tour level the plain hole comes out close to the tour table from the fairway.
  for (const d of [20, 100, 150, 200, 300, 400, 500]) {
    assert.ok(Math.abs(modeledStrokesToFinish(TOUR_LEVEL_HANDICAP, 'fairway', d) - tour('fairway', d)) < 0.25, `tour level at ${d} yd`)
  }
  // A round on a 6,640-yd course (4 × 165, 10 × 390, 4 × 520): tour about 71, and about a stroke and a bit per handicap stroke.
  const round = (h) => 4 * value(h, 'fairway', 165) + 10 * value(h, 'fairway', 390) + 4 * value(h, 'fairway', 520)
  assert.ok(Math.abs(round(TOUR_LEVEL_HANDICAP) - 71) < 0.6)
  const bands = { 0: [74, 79], 10: [85, 92], 15: [90, 98], 20: [96, 104], 25: [101, 111] }
  for (const [h, [low, high]] of Object.entries(bands)) assert.ok(round(Number(h)) > low && round(Number(h)) < high, `handicap ${h}: ${round(Number(h)).toFixed(1)}`)

  // In the engine: no handicap leaves the tour value alone; a handicap adds to it, on and off the green.
  const state = (surface, distanceToPinYds) => ({ surface, surfaceId: 's', distanceToPinYds, penaltyStrokeCount: 0, outOfBounds: false, obstruction: null, unknownGround: null })
  const fairway150 = state('fairway', 150)
  assert.equal(evaluateDecisionLandingStateValue(fairway150).expectedStrokes, evaluateDecisionLandingStateValue(fairway150, null).expectedStrokes)
  assert.ok(Math.abs(evaluateDecisionLandingStateValue(fairway150).expectedStrokes - tour('fairway', 150)) < 1e-9)
  assert.ok(Math.abs(evaluateDecisionLandingStateValue(fairway150, 15).expectedStrokes - value(15, 'fairway', 150)) < 1e-9)
  const green = state('green', 10)
  assert.ok(evaluateDecisionLandingStateValue(green, 15).expectedStrokes > evaluateDecisionLandingStateValue(green).expectedStrokes)
  console.log(`PASS: amateur values add to the tour table by handicap (round ${[0, 10, 15, 20].map((h) => `${h}: ${round(h).toFixed(0)}`).join(', ')}); none without a handicap.`)
} finally {
  await server.close()
}
