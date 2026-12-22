// A Muni Golf round draws on the real hole in Rounds (22 Dec). The course is lined up from the round
// itself: where each hole was holed is that hole's pin. Checked on a real 9-hole round at Jefferson
// District (positions only, as saved with the round).
import assert from 'node:assert/strict'
import fs from 'node:fs'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
// hole, shot, start x y z, end x y z, holed
const SHOTS = [[1,1,-270.1,57.03,25.35,-248.42,52.03,235.53,false],[1,2,-248.42,52.03,235.53,-290.95,51.88,274.27,false],[1,3,-290.95,51.88,274.27,-292.28,51.86,272.4,true],[2,1,-251.82,51.62,356.5,-158.64,54.56,229.71,false],[2,2,-158.64,54.56,229.71,-86.29,58.19,147.1,false],[2,3,-86.29,58.19,147.1,-85.23,58.14,150.74,true],[3,1,-48.76,61.02,127.26,47.76,59.17,32.31,false],[3,2,47.76,59.17,32.31,39.64,59.03,32.21,false],[3,3,39.64,59.03,32.21,41.15,59.04,31.72,true],[4,1,33.79,57.21,-5.64,-164.1,54.62,92.01,false],[4,2,-164.1,54.62,92.01,-236.87,55.44,33.54,false],[4,3,-236.87,55.44,33.54,-221.23,55.09,53.04,false],[4,4,-221.23,55.09,53.04,-224.39,55.1,50.1,true],[5,1,-212.07,56.58,17.22,7.36,57.11,-45.49,false],[5,2,7.36,57.11,-45.49,106.87,58.32,-86.61,false],[5,3,106.87,58.32,-86.61,120.32,59.07,-85.87,false],[5,4,120.32,59.07,-85.87,122.71,59.07,-82.38,true],[6,1,86.31,58.86,-113.3,287.71,58.8,-184.65,false],[6,2,287.71,58.8,-184.65,273.76,59.62,-217.5,false],[6,3,273.76,59.62,-217.5,265.81,59.33,-223.07,false],[6,4,265.81,59.33,-223.07,269.55,59.45,-223.15,true],[7,1,290.6,60.86,-243.17,210.11,59.39,-320.38,false],[7,2,210.11,59.39,-320.38,224.93,59.77,-311.94,false],[7,3,224.93,59.77,-311.94,224.21,59.73,-313.27,true],[8,1,226.73,59.54,-362.68,131.88,55.97,-235.26,false],[8,2,131.88,55.97,-235.26,10.44,59.58,-124.59,false],[8,3,10.44,59.58,-124.59,15.48,58.93,-98.87,false],[8,4,15.48,58.93,-98.87,14.07,59,-94.52,true],[9,1,-28.12,59.72,-98.88,-212.41,57.97,-22.4,false],[9,2,-212.41,57.97,-22.4,-210.49,57.88,-23.31,true]]
try {
  const { muniFitPoints } = await load('/src/lib/roundHoleMap.ts')
  const { fitMuniCourse } = await load('/src/muni/muniCourseMatch.ts')
  const { nativeWorldToHoleLocalYds } = await load('/src/courseGeometry/nativeRegistration.ts')
  const pkg = JSON.parse(fs.readFileSync('public/course-geometry/jefferson-district/course-v1.json', 'utf8'))

  const pins = {}, atRest = []
  for (const [hole, , , , , ex, ey, ez, holed] of SHOTS) {
    atRest.push({ x: ex, y: ey, z: ez })
    if (holed) pins[String(hole)] = { x: ex, y: ey, z: ez }
  }
  const match = await fitMuniCourse({ courseId: pkg.courseId, muniCourseId: 'test', ...muniFitPoints({ pins, atRest }), packageJson: pkg })
  assert.equal(match.status, 'matched', match.reason)
  assert.equal(match.pinsOnGreen, 9, 'every hole was holed on its own green')
  const registration = match.registration
  let worstTee = 0
  for (const [hole, shot, sx, , sz, ex, , ez] of SHOTS) {
    const start = nativeWorldToHoleLocalYds(registration, hole, { x: sx, z: sz })
    const end = nativeWorldToHoleLocalYds(registration, hole, { x: ex, z: ez })
    assert.ok(start && end, `hole ${hole} shot ${shot} is placed`)
    if (shot === 1) {
      // The map's origin is one of the hole's tees; the round was played from another set, so near, not on.
      worstTee = Math.max(worstTee, Math.hypot(start[0], start[1]))
      assert.ok(end[1] > start[1] + 50, `hole ${hole}: the tee shot goes up the hole (${start[1].toFixed(0)} to ${end[1].toFixed(0)})`)
    }
  }
  assert.ok(worstTee < 60, `every tee shot starts by the tee (worst ${worstTee.toFixed(0)} yd from the map's tee)`)

  // Fewer than three finished holes: nothing to line up, so no drawing rather than a wrong one.
  const two = await fitMuniCourse({ courseId: pkg.courseId, muniCourseId: 'test', ...muniFitPoints({ pins: { 1: pins[1], 2: pins[2] }, atRest: [] }), packageJson: pkg })
  assert.equal(two.registration, null)
  console.log(`muni round map: ok (${match.method}, greens ${match.greenRmsM} m, worst tee ${worstTee.toFixed(0)} yd)`)
} finally {
  await server?.close()
}
