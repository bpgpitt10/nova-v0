// Partial-wedge flights (40 yd to the shortest full club): sizing and the verdict rules (Brian, 23 Nov).
// Run: node tools/test-wedge-options.mjs
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { chipOptions, chipFlight, defaultChip, WEDGE_TYPES } = await server.ssrLoadModule('/src/liveCaddie/chipOptions.ts')
  const setting = (courseType, firmness) => ({
    green: { courseType, greenFirmness: firmness, stimp: 11 }, fairway: { courseType, fairwayFirmness: firmness }, fromRough: false,
  })
  const line = (greenStarts) => (carry) => ({ surface: carry < greenStarts ? 'fairway' : 'green', gradeToHole: 0 })
  const byType = (options) => Object.fromEntries(options.map((o) => [o.type, o]))
  const wedges = (distance, pinOn, courseType = 'medium', firmness = 'medium') =>
    chipOptions(distance, line(distance - pinOn), setting(courseType, firmness), pinOn, 'wedge')

  // The measured flights come back at the measured carries; past the last one they carry on.
  assert.ok(Math.abs(chipFlight('standard', 54.58).ballSpeedMph - 55.3) < 0.05)
  assert.ok(chipFlight('high', 65).landing.descentDeg > chipFlight('standard', 65).landing.descentDeg + 5)
  assert.ok(chipFlight('standard', 95).ballSpeedMph > chipFlight('standard', 88).ballSpeedMph)

  // Four flights, low to high, each sized to finish at the hole.
  const open = wedges(65, 12)
  assert.deepEqual(open.map((o) => o.type), [...WEDGE_TYPES])
  for (const o of open) assert.ok(Math.abs(o.flight.carryYds + o.runYds - 65) < 0.3, `${o.type} sized to 65`)
  const o65 = byType(open)
  // The lower the flight, the more it runs.
  assert.ok(o65.runner.runYds > o65.flighted.runYds && o65.flighted.runYds > o65.standard.runYds && o65.standard.runYds > o65.high.runYds)
  // Room on the green: the stock flight is the pick, and the runner isn't needed.
  assert.equal(o65.standard.verdict, 'good')
  assert.equal(o65.runner.verdict, 'not-needed')
  assert.equal(defaultChip(open, 65).type, 'standard')

  // Pin 4 yd on, medium Bermuda: nothing lands on the green and stops. Best guess is the highest flight.
  const front = wedges(65, 4)
  assert.ok(front.every((o) => o.verdict === 'short'))
  assert.equal(defaultChip(front, 65).type, 'high')
  // Soft Bentgrass holds it: the standard flight is fine to a front pin.
  assert.equal(byType(wedges(65, 4, 'soft', 'soft')).standard.verdict, 'good')
  // Firm links: everything runs more.
  assert.ok(byType(wedges(65, 22, 'firm', 'firm')).standard.runYds > o65.standard.runYds + 3)

  // Trouble is judged exactly as for chips. A bunker from 45 to 59 yd, green from 59, pin at 65:
  // a flight that would have to land in the sand, or within 2.5 yd past it, is Avoid and says why.
  const bunkerLine = (carry) => ({ surface: carry < 45 ? 'fairway' : carry < 59 ? 'bunker' : 'green', gradeToHole: 0 })
  const guarded = byType(chipOptions(65, bunkerLine, setting('medium', 'medium'), 6, 'wedge'))
  assert.equal(guarded.runner.verdict, 'avoid')
  assert.match(guarded.runner.reason, /runs about \d+ yd past/)
  // Whatever is offered clears the sand by the same margin a chip must, and says it carries it.
  for (const o of Object.values(guarded)) {
    if (o.verdict === 'avoid') continue
    assert.ok(o.flight.carryYds >= 61, `${o.type} clears the bunker`)
    assert.equal(o.carries.surface, 'bunker')
  }
  assert.ok(Object.values(guarded).some((o) => o.verdict !== 'avoid'), 'something still gets there')
  // Rough short of the green, or water beside a landing short of it: Avoid too.
  const roughLine = (carry) => ({ surface: carry < 61 ? 'rough' : 'green', gradeToHole: 0 })
  assert.equal(byType(chipOptions(65, roughLine, setting('medium', 'medium'), 4, 'wedge')).runner.verdict, 'avoid')
  const waterBeside = (carry) => ({ surface: carry < 61 ? 'fairway' : 'green', gradeToHole: 0, sideTrouble: carry < 61 ? 'water' : null })
  const beside = byType(chipOptions(65, waterBeside, setting('medium', 'medium'), 4, 'wedge'))
  assert.equal(beside.flighted.verdict, 'avoid')
  assert.match(beside.flighted.reason, /water right beside/)

  // Every shot ruled out only for running past (a bunker to carry, the pin just over it): the one that
  // finishes nearest is the shot there is, so it is the best guess and not Avoid (Brian, 23 Nov).
  const overSand = (carry) => ({ surface: carry < 4 ? 'fairway' : carry < 14 ? 'bunker' : 'green', gradeToHole: -0.09 })
  const tight = chipOptions(25, overSand, setting('medium', 'medium'), 11)
  assert.equal(tight.filter((o) => o.verdict !== 'avoid').length, 1)
  assert.equal(byType(tight).flop.verdict, 'fine')
  assert.match(byType(tight).flop.reason, /finishes nearest/)
  assert.equal(defaultChip(tight, 25).type, 'flop')
  assert.match(byType(tight).bump.reason, /run through the bunker|yd past/)

  // Trees (Brian, 23 Nov). A flight the mapped trees block is Avoid and the pick moves to one that clears;
  // trees only close to the line are a note, not a verdict. Chips are never checked.
  const lowOnesBlocked = { ...setting('medium', 'medium'), flightTrees: (f) => (f.launchDeg < 30 ? 'blocked' : 'close-right') }
  const treed = byType(chipOptions(65, line(53), lowOnesBlocked, 12, 'wedge'))
  assert.equal(treed.standard.verdict, 'avoid')
  assert.match(treed.standard.reason, /trees/)
  assert.equal(treed.high.verdict, 'good')
  assert.equal(treed.high.treesClose, 'right')
  assert.equal(treed.standard.treesClose, null)
  assert.ok(chipOptions(18, line(4), lowOnesBlocked, 14).every((o) => o.treesClose == null && !/trees/.test(o.reason ?? '')))

  const { flightTreesFor, wedgePeakYds } = await server.ssrLoadModule('/src/liveCaddie/labTrees.ts')
  assert.ok(Math.abs(wedgePeakYds(55, 29, 38) - 9.8) < 0.6, 'GSPro: 55 yd at 29° peaks about 29 ft')
  const prov = { source: 'osm', confidence: 'high' }
  const rough = { id: 'r', kind: 'rough', polygons: [[[-80, -10], [80, -10], [80, 120], [-80, 120]]], provenance: prov }
  const holeWith = (woods) => ({ holeNumber: 1, markers: { tee: [0, -300], pin: [0, 65] }, surfaces: [rough],
    contextLayers: [{ id: 'w', kind: 'woods', polygons: woods, provenance: prov }] })
  const flight = { carryYds: 60, launchDeg: 29, descentDeg: 39 }
  // A stand of trees across the line 20 to 40 yd out: a 60 yd wedge is under their tops there.
  assert.equal(flightTreesFor(holeWith([[[-30, 20], [30, 20], [30, 40], [-30, 40]]]), [0, 0], [0, 65])(flight), 'blocked')
  // The same stand well off to the side: nothing to say.
  assert.equal(flightTreesFor(holeWith([[[40, 20], [70, 20], [70, 40], [40, 40]]]), [0, 0], [0, 65])(flight), null)
  // No trees mapped: nothing.
  assert.equal(flightTreesFor(holeWith([]), [0, 0], [0, 65])(flight), null)

  // Every distance in the zone gets a pick when there is green to land on.
  for (const d of [45, 55, 65, 75, 85, 95]) {
    const pick = defaultChip(wedges(d, 22), d)
    assert.ok(pick && pick.verdict === 'good', `a pick at ${d}`)
  }
  // From the rough (19 Dec): the swing is a little bigger than the carry; off the rough, no change.
  {
    const rough = { ...setting('medium', 'medium'), fromRough: true }
    const fromRough = byType(chipOptions(78, line(70), rough, 8, 'wedge')).standard
    const clean = byType(wedges(78, 8)).standard
    assert.ok(fromRough.roughSwingRatio > 1.02 && fromRough.roughSwingRatio < 1.08, `rough swing ratio ${fromRough.roughSwingRatio}`)
    const adds = fromRough.levelCarryYds * (fromRough.roughSwingRatio - 1)
    assert.ok(adds >= 2 && adds <= 5, `the rough adds ${adds.toFixed(1)} yd of swing at 78`)
    assert.equal(clean.roughSwingRatio, null)
  }
  // The chips are untouched by the wedge family.
  assert.deepEqual(chipOptions(18, line(4), setting('medium', 'medium'), 14).map((o) => o.type), ['bump', 'chip', 'pitch', 'flop'])
  console.log('wedge options ok')
} finally {
  await server.close()
}
