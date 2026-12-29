// A full shot off an upslope to higher ground: the ball the stance sends is the one that climbs
// (Brian, 28 Dec 2026, Sanctuary 18: "why such low shots for the lower clubs? I'm in regular rough").
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { modelShotContext } = await server.ssrLoadModule('/src/liveCaddie/shotContextModel.ts')
  const { predictGsproCarry } = await server.ssrLoadModule('/src/liveCaddie/gsproCarryModel.ts')
  const { gsproAltitudeCarryFraction } = await server.ssrLoadModule('/src/liveCaddie/airAltitudeAdjustment.ts')
  const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1]

  // Real shots, launch as it left the lie.
  const { shots } = JSON.parse(readFileSync(new URL('./fixtures/real-upslope-shots-2026-12-28.json', import.meta.url), 'utf8'))
  const misses = shots.map(([ballSpeedMph, vlaDeg, totalSpinRpm, up, rise, wind, from, altitude, carry]) => {
    const flat = predictGsproCarry({ ballSpeedMph, vlaDeg, totalSpinRpm })
    const modeled = modelShotContext(
      { stockCarryYds: flat, launchBallSpeedMph: ballSpeedMph, launchVlaDeg: vlaDeg, launchSpinRpm: totalSpinRpm },
      { surface: 'fairway', windMph: wind, windRelativeDeg: from, elevationDeltaFt: rise, lieUpDownDeg: up },
    ).modeledCarryYds + flat * gsproAltitudeCarryFraction({ ballSpeedMph, vlaDeg, totalSpinRpm }, altitude)
    return { low: vlaDeg < 16, miss: modeled - carry }
  })
  const typical = (list) => median(list.map((s) => Math.abs(s.miss)))
  const low = misses.filter((s) => s.low)
  assert.ok(shots.length >= 25 && low.length >= 10)
  assert.ok(typical(misses) < 2.5, `all ${typical(misses)}`)
  assert.ok(typical(low) < 5, `low launches ${typical(low)} (12.9 before)`)
  assert.ok(Math.abs(median(misses.map((s) => s.miss))) < 2, 'no lean')

  const fiveIron = { club: '5i', stockCarryYds: 196, launchBallSpeedMph: 131.3, launchVlaDeg: 11.9, launchSpinRpm: 4414 }
  const at = (lieUpDownDeg, elevationDeltaFt, surface = 'rough') => modelShotContext(fiveIron, { surface, elevationDeltaFt, lieUpDownDeg })
  const up = at(4.8, 60)
  assert.ok(up.modeledCarryYds > at(0, 60).modeledCarryYds + 20, 'an upslope helps a low club climb')
  assert.ok(up.upslopeLandedDeg > 0)
  // The parts still add up to the carry.
  const parts = up.appliedAdjustments
  assert.ok(Math.abs(196 + parts.combinedAirborneCarryYds + parts.surfaceCarryYds + parts.lieCarryYds - up.modeledCarryYds) < 1e-9)
  // No jump as the slope goes to nothing, and nothing new on level or downhill lies, or level ground in calm air.
  assert.ok(Math.abs(at(0.01, 60).modeledCarryYds - at(0, 60).modeledCarryYds) < 0.5)
  for (const [lie, rise] of [[0, 60], [-4, 30], [-4, -30], [4.8, 0]]) assert.equal(at(lie, rise).upslopeLandedDeg, null)
  const muni = modelShotContext(fiveIron, { surface: 'rough', elevationDeltaFt: 60, lieUpDownDeg: 4.8, sim: 'muni' })
  assert.ok(muni.upslopeLandedDeg === null && muni.modeledCarryYds < up.modeledCarryYds - 15, 'Muni as before')
  console.log('upslope full shots ok', shots.length, typical(misses).toFixed(1), typical(low).toFixed(1), up.modeledCarryYds.toFixed(0))
} finally {
  await server.close()
}
