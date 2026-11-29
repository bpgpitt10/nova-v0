// EXPERIMENTAL Muni Golf (29 Nov): a Muni course placed on Looper's map of the same course from
// the round's pins, trusted only when every pin lands on its own green.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { fitMuniCourse, muniPointOnMap } = await server.ssrLoadModule('/src/muni/muniCourseMatch.ts')
  const R = 6_371_008.8, DEG = Math.PI / 180, YD = 1.0936133
  const lat0 = 38.88, lon0 = -77.21
  const toLatLon = (east, north) => [lat0 + north / R / DEG, lon0 + east / (R * Math.cos(lat0 * DEG)) / DEG]
  // Four holes; each green 30 x 24 yd round its centre, hole frames pointing north from the tee.
  const greensEN = [[0, 300], [180, 420], [400, 250], [250, -60]]
  const holes = {}
  greensEN.forEach(([e, n], i) => {
    const tee = [e - 10, n - 300]
    const sq = [[-15, -12], [15, -12], [15, 12], [-15, 12]].map(([x, y]) => [x + 10 * YD, y + 300 * YD])
    holes[String(i + 1)] = {
      coordinateFrame: { anchorLatLon: toLatLon(tee[0], tee[1]), headingDegreesTrue: 0, origin: 'selected-tee', targetGreenLatLon: toLatLon(e, n) },
      surfaces: { green: [sq] },
    }
  })
  // Muni's world as Jefferson District has it: X runs west, Y north (cm), plus an offset.
  const muni = (e, n, offE = 0, offN = 0) => [-(e + offE) * 100 + 63600, (n + offN) * 100 - 64200, 900]
  const pins = Object.fromEntries(greensEN.map(([e, n], i) => [String(i + 1), muni(e, n, (i % 2 ? 3 : -2), (i % 2 ? -2 : 4))]))

  const match = await fitMuniCourse({ courseId: 'test', muniCourseId: 'c1', pins, packageJson: { holes } })
  assert.equal(match.status, 'matched', match.reason)
  assert.equal(match.pinsOnGreen, 4)
  assert.ok(match.registration)
  assert.equal(match.method, 'greens')
  // A ball 100 yd short of green 1, on the hole's centre line, lands there on the map.
  const [e1, n1] = greensEN[0]
  const ball = muniPointOnMap(match, 1, muni(e1, n1 - 100 / YD))
  assert.ok(Math.abs(ball.local[0] - 10 * YD) < 4, JSON.stringify(ball.local))
  assert.ok(Math.abs(ball.local[1] - (300 * YD - 100)) < 4, JSON.stringify(ball.local))

  // One pin 40 m from its green: not trusted, and the hole is named.
  const moved = { ...pins, 3: muni(greensEN[2][0] + 40, greensEN[2][1]) }
  const poor = await fitMuniCourse({ courseId: 'test', muniCourseId: 'c1', pins: moved, packageJson: { holes } })
  assert.equal(poor.registration, null)
  assert.notEqual(poor.status, 'matched')

  // Too few holes to place anything.
  const few = await fitMuniCourse({ courseId: 'test', muniCourseId: 'c1', pins: { 1: pins[1], 2: pins[2] }, packageJson: { holes } })
  assert.equal(few.status, 'no-greens')
  console.log('muni course match ok')
} finally {
  await server.close()
}
