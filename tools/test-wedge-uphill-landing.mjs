// A partial wedge to a green above the ball comes in flatter and runs more (Bandon Dunes 1, 26 Dec 2026).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { landingAtRise, chipOptions } = await server.ssrLoadModule('/src/liveCaddie/chipOptions.ts')
  const level = { speedMph: 42.6, descentDeg: 46, spinRpm: 6600 }
  const up = landingAtRise(level, 13)
  // His 60.8 mph, 29.8 deg shot off an 11 deg upslope landed at 39.9 deg.
  assert.ok(Math.abs(up.descentDeg - 41) < 1.5, `${up.descentDeg}`)
  assert.ok(up.speedMph < level.speedMph)
  assert.equal(up.spinRpm, 6600)
  for (const rise of [null, undefined, NaN, 0, -13]) assert.equal(landingAtRise(level, rise), level, `${rise}: as before`)
  assert.ok(landingAtRise({ speedMph: 45, descentDeg: 20, spinRpm: 3000 }, 60).descentDeg > 5, 'never flat')

  const setting = { green: { courseType: 'firm', greenFirmness: 'firm', stimp: 11 }, fairway: { courseType: 'firm', fairwayFirmness: 'firm' }, fromRough: false, lieUpDownDeg: 11.2 }
  const card = (riseFt, family = 'wedge') => Object.fromEntries(chipOptions(family === 'wedge' ? 64.5 : 25, () => ({ surface: 'green', gradeToHole: 0.005, riseFt }), setting, 24, family).map((o) => [o.type, o]))
  assert.ok(card(12.8).standard.runYds > card(0).standard.runYds + 1, 'runs more')
  assert.ok(card(12.8).standard.flight.carryYds < card(0).standard.flight.carryYds - 1, 'so it is flown shorter')
  assert.equal(card(-12.8).standard.runYds, card(0).standard.runYds, 'below the ball: unchanged')
  // Chips weren't part of the measurement.
  assert.equal(card(6, 'chip').pitch.runYds, card(0, 'chip').pitch.runYds)
  console.log('wedge uphill landing: ok')
} finally {
  await server.close()
}
