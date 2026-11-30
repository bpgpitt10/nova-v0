// GSPro's height against the green map on a chip (30 Nov): the total is GSPro's, the shape is the map's.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { chipHeights, landingRiseFt, runGrade, MAX_EXTRA_TILT } = await server.ssrLoadModule('/src/liveCaddie/chipHeights.ts')
  const { chipOptions } = await server.ssrLoadModule('/src/liveCaddie/chipOptions.ts')
  const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol

  // Brian's case: 20 yd, GSPro 1.9 yd (5.7 ft) up, the map nearly flat.
  const h = chipHeights(5.7, 0.2, 20)
  assert.equal(h.riseFt, 5.7, "the total is GSPro's")
  assert.ok(near(h.gapFt, 5.5) && near(h.extraTilt, 5.5 / 60))
  assert.ok(near(runGrade(h, 0), 0.0917, 1e-3), 'a flat map now runs 9% uphill')
  // The landing spot's height: the map's, plus the share of the gap reached so far. At the pin: GSPro's total.
  assert.ok(near(landingRiseFt(h, 0.1, 10, 20), 0.1 + 2.75))
  assert.ok(near(landingRiseFt(h, 0.2, 20, 20), 5.7))
  assert.ok(near(landingRiseFt(h, 0, 0, 20), 0))

  // A ridge, then a shelf: the map already has 5 of the 5.7 ft, in the first half. Past the ridge the
  // shelf is nearly flat (the map's shape wins); short of it the ball still has the ridge to climb.
  const ridge = chipHeights(5.7, 5.0, 20)
  assert.ok(near(runGrade(ridge, 0), 0.7 / 60), 'on the shelf: only the small tilt left')
  assert.ok(runGrade(ridge, 5 / 30) > 0.17, 'short of the ridge: the ridge itself, and the tilt')

  // Agreement changes nothing; no GSPro reading leaves the map as it was; no map uses GSPro alone.
  assert.deepEqual(chipHeights(3, 3, 20), { riseFt: 3, gapFt: 0, extraTilt: 0 })
  assert.deepEqual(chipHeights(null, 2, 20), { riseFt: 2, gapFt: 0, extraTilt: 0 })
  assert.deepEqual(chipHeights(4, null, 20), { riseFt: 4, gapFt: 0, extraTilt: 0 })
  assert.equal(chipHeights(null, null, 20).riseFt, null)
  // Downhill works the same way.
  assert.ok(chipHeights(-4, 0, 15).extraTilt < -0.08)
  // A wild disagreement is a misread; a short chip's tilt is capped.
  assert.equal(chipHeights(30, 0, 20).extraTilt, 0)
  const short = chipHeights(6, 0, 8)
  assert.equal(short.extraTilt, MAX_EXTRA_TILT)
  assert.ok(near(short.gapFt, MAX_EXTRA_TILT * 24), 'the height used matches the tilt used')

  // What it does to the card: the same 20 yd chip runs much less up GSPro's hill than on the map's flat.
  const setting = { green: { courseType: 'medium', greenFirmness: 'medium', stimp: 10 }, fairway: { courseType: 'medium', fairwayFirmness: 'medium' }, fromRough: false }
  const card = (heights) => chipOptions(20, (carry) => ({ surface: carry < 4 ? 'fairway' : 'green', gradeToHole: runGrade(heights, 0), riseFt: landingRiseFt(heights, 0, carry, 20) }), setting, 16)
  const flat = card(chipHeights(null, 0, 20)).find((o) => o.type === 'chip')
  const uphill = card(h).find((o) => o.type === 'chip')
  assert.ok(uphill.flight.carryYds > flat.flight.carryYds + 1, `uphill: land it further up (${flat.flight.carryYds.toFixed(1)} -> ${uphill.flight.carryYds.toFixed(1)})`)
  assert.ok(uphill.levelCarryYds > uphill.flight.carryYds, 'and swing bigger than the carry, for the height')
  console.log('chip heights ok', flat.flight.carryYds.toFixed(1), flat.runYds.toFixed(1), '->', uphill.flight.carryYds.toFixed(1), uphill.runYds.toFixed(1))
} finally {
  await server.close()
}
