// Live Caddie measures in GSPro's yards on courses whose GSPro scene was built at another size than the
// ground the map is drawn from (Calusa Pines, 23 Dec: 179 yd where GSPro had 175.9).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true } })
try {
  const reg = await server.ssrLoadModule('/src/courseGeometry/nativeRegistration.ts')
  const { holeInGsproYards, greenDetailInGsproYards } = await server.ssrLoadModule('/src/courseGeometry/gsproYards.ts')
  const Y = 1.0936132983377078
  const near = (a, b, tol, note) => assert.ok(Math.abs(a - b) <= tol, `${note}: ${a} vs ${b}`)
  const base = (extra) => ({
    schemaVersion: 'looper-native-registration-v1', courseId: 'x', gsproCourseKey: 'x_gsp', layoutFingerprint: 'a'.repeat(64),
    sceneFingerprint: null, grade: 'B', reference: { latLon: [26.2616, -81.664], worldXZ: [1100, 1100] },
    worldYToElevationOffsetM: 0, holes: { 1: { anchorLatLon: [26.262, -81.665], headingDegreesTrue: 47 } }, ...extra,
  })
  const calusa = base({ rotationDeg: -8.63, scale: 1.013376 })
  const live = { ...calusa, inGsproYards: true }
  const factor = reg.gsproYardFactor(calusa, 1)
  assert.ok(factor > 1.011 && factor < 1.018, `about 1.45% there: ${factor}`)

  // Tester's second shot on hole 1: ball and pin from GSPro's own log, 160.8 m apart.
  const ball = { x: 824.9067, z: 961.6338 }, pin = { x: 942.84, z: 852.28 }
  const gspro = Math.hypot(ball.x - pin.x, ball.z - pin.z) * Y
  near(gspro, 175.9, 0.05, "GSPro's distance")
  const dist = (r) => {
    const [a, b] = [ball, pin].map((w) => reg.nativeWorldToHoleLocalYds(r, 1, w))
    return Math.hypot(a[0] - b[0], a[1] - b[1])
  }
  assert.ok(dist(calusa) > gspro + 2, `the map measured long: ${dist(calusa)}`)
  near(dist(live), gspro, 0.35, 'Live Caddie now')
  // There and back: an aim point lands where it was picked.
  const back = reg.nativeHoleLocalYdsToWorld(live, 1, reg.nativeWorldToHoleLocalYds(live, 1, ball))
  near(back.x, ball.x, 1e-3, 'x back'); near(back.z, ball.z, 1e-3, 'z back')

  // The map moves with it: a spot on the map is under the same GSPro spot before and after.
  const spot = reg.nativeWorldToHoleLocalYds(calusa, 1, ball)
  const terrain = { source: 'lidar-dem', minX: -50, minY: -20, runtimeSpacingYds: 2, width: 3, height: 3, values: new Uint16Array(9) }
  const hole = {
    holeNumber: 1, bounds: { minX: -50, maxX: 50, minY: -20, maxY: 400 }, markers: { tee: [0, 0], pin: spot },
    teeCandidates: [{ teeSet: 'red', coursePoint: spot, polygons: [[spot]] }],
    surfaces: [{ id: 'g', kind: 'green', polygons: [[spot]] }], contextLayers: [{ id: 'w', kind: 'woods', canopyYds: 20, polygons: [[spot]] }],
    mapFeatures: [{ id: 'p', kind: 'cartpath', lines: [[spot]] }], contours: [{ elevationFt: 3, points: [spot] }], terrain,
  }
  const moved = holeInGsproYards(hole, factor)
  const want = reg.nativeWorldToHoleLocalYds(live, 1, ball)
  for (const p of [moved.markers.pin, moved.teeCandidates[0].coursePoint, moved.teeCandidates[0].polygons[0][0], moved.surfaces[0].polygons[0][0],
    moved.contextLayers[0].polygons[0][0], moved.mapFeatures[0].lines[0][0], moved.contours[0].points[0]]) {
    near(p[0], want[0], 1e-9, 'x'); near(p[1], want[1], 1e-9, 'y')
  }
  assert.equal(moved.contextLayers[0].canopyYds, 20, 'heights stay')
  near(moved.terrain.minX, -50 / factor, 1e-9, 'terrain'); near(moved.terrain.runtimeSpacingYds, 2 / factor, 1e-9, 'terrain spacing')
  const green = greenDetailInGsproYards({ holeNumber: 1, greenBoundsYds: [0, 10, 300, 330], sectors: [{ boundsYds: [0, 5, 300, 310] }],
    grid: { minX: 0, minY: 300, spacingYds: 1, width: 1, height: 1, values: new Uint16Array(1) } }, factor)
  near(green.grid.minY, 300 / factor, 1e-9, 'green map'); near(green.sectors[0].boundsYds[3], 310 / factor, 1e-9, 'sector')

  // Everywhere else nothing changes: a course that agrees within 0.3%, frames already in GSPro metres.
  const same = base({ rotationDeg: 1, scale: 0.9993 })
  assert.equal(reg.gsproYardFactor(same, 1), 1)
  assert.deepEqual(reg.nativeWorldToHoleLocalYds({ ...same, inGsproYards: true }, 1, ball), reg.nativeWorldToHoleLocalYds(same, 1, ball))
  assert.equal(holeInGsproYards(hole, 1), hole)
  const metres = base({ scale: 1.013376, holes: { 1: { anchorLatLon: [26.262, -81.665], headingDegreesTrue: 47, anchorWorldXZ: [1100, 1100] } } })
  assert.equal(reg.gsproYardFactor(metres, 1), 1)
  // Never saved: a fit read back from the account or this PC is the map's own.
  assert.equal(reg.parseNativeRegistration(live).inGsproYards, undefined)
  console.log(`gspro yards ok (factor ${factor.toFixed(4)}: map ${dist(calusa).toFixed(1)}, GSPro ${gspro.toFixed(1)}, Live Caddie ${dist(live).toFixed(1)})`)
} finally {
  await server.close()
}
