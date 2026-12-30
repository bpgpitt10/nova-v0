// The tree check flies the ball this lie sends, not the club's usual one (Sanctuary 2, 29 Dec: a 7i from
// deep rough on a steep downslope went into the trees in front; the card said Woods under 1%).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { flightBlockedAt } = await server.ssrLoadModule('/src/liveCaddie/aimOutcomeSampling.ts')
  const { modelShotContext } = await server.ssrLoadModule('/src/liveCaddie/shotContextModel.ts')
  const { simulateFlight } = await server.ssrLoadModule('/src/liveCaddie/flightPhysics.ts')
  const launch = { ballSpeedMph: 118, vlaDeg: 17.3, totalSpinRpm: 6200, hlaDeg: 0, spinAxisDeg: 0 }
  const usual = simulateFlight(launch, {})
  const from = (surface, lieUpDownDeg) => modelShotContext(
    { stockCarryYds: usual.carryYds, launchBallSpeedMph: 118, launchVlaDeg: 17.3, launchSpinRpm: 6200 },
    { surface, lieUpDownDeg, elevationDeltaFt: 0, windMph: 0 })
  assert.deepEqual(from('tee', 0).lieShape, { peakShare: 1, descentChangeDeg: 0 }, 'a clean level lie changes nothing')
  assert.deepEqual(from('fairway', 0).lieShape, { peakShare: 1, descentChangeDeg: 0 })
  const steep = from('deep-rough', -22)
  const uphill = from('rough', 10)
  assert.ok(steep.lieShape.peakShare < 0.4, `deep rough, steep downslope stays low (${steep.lieShape.peakShare})`)
  assert.ok(uphill.lieShape.peakShare > from('rough', 0).lieShape.peakShare, 'an upslope sends it higher')

  const prov = { source: 'osm', confidence: 'high' }
  // 10 yd trees from 10 to 40 yd in front.
  const hole = { holeNumber: 1, markers: { tee: [0, -200], pin: [0, 180] }, surfaces: [],
    contextLayers: [{ id: 'w', kind: 'woods', canopyYds: 6, provenance: prov, polygons: [[[-60, 10], [60, 10], [60, 40], [-60, 40]]] }] }
  const check = (model, carry) => flightBlockedAt(hole, [0, 0], [0, carry],
    Math.max(3, usual.landingAngleDeg + model.lieShape.descentChangeDeg), (usual.apexFt / 3) * model.lieShape.peakShare, false, false)
  console.log('usual peak yd', (usual.apexFt / 3).toFixed(1), 'steep', steep.lieShape, 'carry', steep.modeledCarryYds)
  assert.equal(check(steep, Math.max(55, steep.modeledCarryYds))?.tag, 'trees-early', 'the low ball goes into them')
  assert.equal(flightBlockedAt(hole, [0, 0], [0, 85], usual.landingAngleDeg, usual.apexFt / 3, false, false), null, 'the usual height hid it')
  console.log('tree check lie flight ok')
} finally { await server.close() }
