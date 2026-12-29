// High courses: the drop off a tee and the wind are flown in the course's own thin air (29 Dec 2026).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { modelShotContext } = await server.ssrLoadModule('/src/liveCaddie/shotContextModel.ts')
  const { flatCarryFromLaunch } = await server.ssrLoadModule('/src/lib/looperLock.ts')
  const { gsproAltitudeCarryFraction } = await server.ssrLoadModule('/src/liveCaddie/airAltitudeAdjustment.ts')
  const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1]
  const { high, low } = JSON.parse(readFileSync(new URL('./fixtures/real-altitude-shots-2026-12-29.json', import.meta.url), 'utf8'))
  const miss = ([ballSpeedMph, vlaDeg, totalSpinRpm, lieUpDownDeg, rise, windMph, windRelativeDeg, altitude, carry], air = altitude) => {
    const flat = flatCarryFromLaunch(ballSpeedMph, vlaDeg, totalSpinRpm)
    return modelShotContext(
      { stockCarryYds: flat, launchBallSpeedMph: ballSpeedMph, launchVlaDeg: vlaDeg, launchSpinRpm: totalSpinRpm },
      { surface: 'fairway', windMph, windRelativeDeg, elevationDeltaFt: rise, lieUpDownDeg, airAltitudeFt: air },
    ).modeledCarryYds + flat * gsproAltitudeCarryFraction({ ballSpeedMph, vlaDeg, totalSpinRpm }, altitude) - carry
  }
  const typical = (shots, air) => median(shots.map((shot) => Math.abs(miss(shot, air))))
  const drops = high.filter((shot) => shot[4] < -80)
  assert.ok(high.length >= 35 && drops.length >= 8 && low.length >= 40)
  assert.ok(median(drops.map((shot) => miss(shot))) > -7, 'big drops up high: 12 yd short before')
  assert.ok(median(drops.map((shot) => miss(shot, 0))) < -9, 'the sea-level sum this replaces')
  assert.ok(typical(high) < typical(high, 0), `${typical(high)} vs ${typical(high, 0)}`)
  // Near sea level nothing moves.
  for (const shot of low) assert.ok(Math.abs(miss(shot) - miss(shot, 0)) < 1.5, JSON.stringify(shot))

  const seven = { club: '7i', stockCarryYds: 172, launchBallSpeedMph: 121, launchVlaDeg: 15.3, launchSpinRpm: 6150 }
  const at = (airAltitudeFt, extra = {}) => modelShotContext(seven, { surface: 'fairway', elevationDeltaFt: 0, airAltitudeFt, ...extra }).modeledCarryYds
  assert.equal(at(6801), at(0), 'level and calm: what altitude adds is added by the caller, once')
  assert.ok(at(6801, { elevationDeltaFt: -100 }) > at(0, { elevationDeltaFt: -100 }) + 2, 'a drop is worth more')
  assert.ok(at(6801, { windMph: 10 }) > at(0, { windMph: 10 }), 'a headwind takes less')
  assert.equal(at(6801, { elevationDeltaFt: -100, sim: 'muni' }), at(0, { elevationDeltaFt: -100, sim: 'muni' }), 'Muni as before')
  assert.equal(at(null, { elevationDeltaFt: -100 }), at(0, { elevationDeltaFt: -100 }), 'no altitude known: sea level')
  console.log('altitude drops ok', high.length, typical(high).toFixed(1), 'was', typical(high, 0).toFixed(1))
} finally {
  await server.close()
}
