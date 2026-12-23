// A 9-hole course has hole headings (22 Dec). The index of built-in headings used to need all 18
// holes, so Jefferson District had none; with no heading a compass wind can't be turned onto the
// shot, and no pick there used the wind (beside Muni: 11 picks, wind used on 0).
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
  const { getRouteHoleHeadingDegreesTrue, routeHoleHeadingDegreesTrue } = await load('/src/courseGeometry/generatedRouteHoleHeadings.ts')
  const { projectWindObservation } = await load('/src/liveState/windProjection.ts')
  const { shotCompassBearingDegrees } = await load('/src/liveState/courseHeading.ts')
  const jefferson = 'jefferson-district-golf-course-falls-church-va'
  assert.equal(routeHoleHeadingDegreesTrue[jefferson]?.length, 9, 'nine holes, nine headings')
  for (let hole = 1; hole <= 9; hole += 1) assert.equal(typeof getRouteHoleHeadingDegreesTrue(jefferson, hole), 'number', `hole ${hole}`)
  assert.equal(getRouteHoleHeadingDegreesTrue(jefferson, 10), null, 'no tenth hole')

  // The shot from the report: hole 5 plays about 18 degrees east of north, wind 10 mph from the north.
  const bearing = shotCompassBearingDegrees(getRouteHoleHeadingDegreesTrue(jefferson, 5), 0)
  const wind = { status: 'READY', speedMph: 10, directionDegrees: 0, convention: 'from', referenceFrame: 'compass', observedAt: new Date().toISOString(), source: 'test' }
  const { projection } = projectWindObservation(wind, 0, bearing)
  assert.ok(projection, 'the wind reaches the pick')
  assert.ok(projection.helpingHurtingMph < -9, `mostly into the wind (${projection.helpingHurtingMph.toFixed(1)})`)
  assert.equal(projectWindObservation(wind, 0, shotCompassBearingDegrees(null, 0)).projection, null, 'and with no heading it does not (the bug)')

  // 18-hole courses are as they were.
  const full = Object.entries(routeHoleHeadingDegreesTrue).filter(([id]) => id !== jefferson)
  assert.ok(full.length >= 14)
  for (const [id, headings] of full) assert.equal(headings.length, 18, id)
  console.log('nine-hole headings: ok')
} finally {
  await server?.close()
}
