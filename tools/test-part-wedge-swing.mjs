// Part wedges and the shot's one "plays like" (Brian's Sanctuary round, 28 Dec 2026).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { partialSwing } = await server.ssrLoadModule('/src/liveCaddie/partialSwing.ts')
  const { shotPlaysLongerYds } = await server.ssrLoadModule('/src/liveCaddie/playsLike.ts')
  const { chipOptions, swingBall, wedgeSwingYds } = await server.ssrLoadModule('/src/liveCaddie/chipOptions.ts')
  const { buildShortGameSpeech } = await server.ssrLoadModule('/src/lib/caddieSettings.ts')
  const { buildUnderRangeShotStrategy } = await server.ssrLoadModule('/src/liveCaddie/shotStrategy.ts')
  const { greywolfHole01Geometry } = await server.ssrLoadModule('/src/courseGeometry/greywolfHole01.ts')
  const swing = (input) => partialSwing({ surface: 'fairway', ...input }).swingYds

  // Nothing to allow for: the swing is the distance.
  for (const yds of [40, 65, 90, 110]) assert.ok(Math.abs(swing({ carryYds: yds }) - yds) < 0.2, `${yds}`)
  assert.equal(partialSwing({ carryYds: 30 }), null, 'chips have their own card')
  // 16: 69 yd from sand to a green 17 ft up at 6,801 ft, into 5 mph. The old card said 73.
  const sand = partialSwing({ carryYds: 69.4, riseFt: 16.8, altitudeFt: 6801, windMph: 5, windRelativeDeg: 2, surface: 'sand' })
  assert.ok(sand.swingYds > 81 && sand.swingYds < 89, `16: ${sand.swingYds}`)
  assert.ok(sand.heightYds > 5 && sand.surfaceYds > 6 && sand.altitudeYds < -3)
  assert.ok(Math.abs(sand.altitudeYds + sand.windYds + sand.heightYds + sand.surfaceYds - (sand.swingYds - 69.4)) < 1e-9, 'the rows add up')
  // What he really hit there: 65 mph, about a 70 yd swing, carried 54.5 to a spot 15 ft up.
  assert.ok(Math.abs(swing({ carryYds: 54.5, riseFt: 15.4, altitudeFt: 6801, surface: 'sand' }) - 70) < 4)
  // A green above you costs a short wedge at least as much as a long one, not a share of it.
  const rise = (yds) => swing({ carryYds: yds, riseFt: 15 }) - yds
  assert.ok(rise(50) >= rise(90) - 0.5, `${rise(50)} vs ${rise(90)}`)
  assert.ok(partialSwing({ carryYds: 80, windMph: 10, windRelativeDeg: 90, surface: 'fairway' }).windDriftYds < -1, 'wind from the right moves it left')

  // The strategy card aims against what moves the ball: a stance falling right sends it right, so aim left.
  const evaluation = { club: 'LW', supportShots: 12, stockCarryYds: 105, modeledCarryYds: 100, lateralBiasYds: 0, modeledLateralBiasYds: 0 }
  const strategy = (conditions) => buildUnderRangeShotStrategy({ evaluations: [evaluation], hole: greywolfHole01Geometry, ball: [0, 0], target: [0, 69.4], pin: [0, 69.4], greenDetail: null, conditions })
  const side = strategy({ surface: 'sand', lieLeftRightDeg: -6.1 })
  assert.ok(side.effectiveLateralChangeYds > 3 && side.effectiveLateralChangeYds < 4.5, `${side.effectiveLateralChangeYds}`)
  assert.match(side.aimInstruction, /^3\.\d yd left of the pin$|^4\.\d yd left of the pin$/)
  assert.equal(strategy(null).partial, null, 'Muni: a share of the full club, as before')
  assert.equal(strategy(null).aimInstruction, 'target line')

  // The voice gives the card's big number first, then the flight.
  const line = (shot) => buildShortGameSpeech({ type: 'standard', toPinYds: 99, carryYds: 99, runYds: 0.2, fromSand: false, ...shot }, 'full').line
  assert.equal(line({ swingYds: 84 }), 'Standard wedge. Swing it like 84. It flies 99 and stops.')
  assert.equal(line({ swingYds: 98.6 }), 'Standard wedge. Carry 99, and it stops.')
  assert.equal(line({}), 'Standard wedge. Carry 99, and it stops.')
  // Ball data goes with the swing: 84 yd is about 75 mph, not the 87 a level 99 takes.
  const setting = { green: { courseType: 'medium', greenFirmness: 'medium', stimp: 11 }, fairway: { courseType: 'medium', fairwayFirmness: 'medium' }, fromRough: false }
  const standard = chipOptions(99, () => ({ surface: 'green', gradeToHole: 0 }), setting, 20, 'wedge').find((o) => o.type === 'standard')
  assert.ok(Math.abs(swingBall(standard, 84).ballSpeedMph - 75) < 1.5, `${swingBall(standard, 84).ballSpeedMph}`)
  const rough = { levelCarryYds: 60, roughSwingRatio: 1.05 }
  assert.equal(wedgeSwingYds(rough, 1.1, true), 66, 'the rough is counted once')
  assert.equal(wedgeSwingYds(rough, 1, false), 63)

  // 18: one "plays like" whatever club is tapped; only a club that reaches sets it.
  const club = (rank, stock, today) => ({ decisionRank: rank, stockCarryYds: stock, modeledCarryYds: today, modeledTotalYds: today + 1 })
  const bag = [club(11, 196, 132), club(1, 172, 159), club(10, 186, 140)]
  assert.equal(shotPlaysLongerYds(bag, 169), 13)
  assert.equal(shotPlaysLongerYds([...bag].reverse(), 169), 13)
  assert.equal(shotPlaysLongerYds([club(1, 100, 95), club(2, 210, 200)], 220), 10, 'a lay-up pick: the best ranked club that reaches')
  assert.equal(shotPlaysLongerYds(bag, 480), null)

  // The last hole done: the page says so, and never reads the ball in the cup as a putt.
  const page = readFileSync(new URL('../src/pages/LiveCaddiePage.tsx', import.meta.url), 'utf8')
  assert.ok(page.indexOf(') : roundFinished ? (') > 0 && page.indexOf(') : roundFinished ? (') < page.indexOf(') : isGreenSurface ? ('))
  console.log('part wedge swing ok', Object.fromEntries(Object.entries(sand).map(([k, v]) => [k, Math.round(v * 10) / 10])))
} finally {
  await server.close()
}
