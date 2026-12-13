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
  // Live: the companion's reading becomes the snapshot Live Caddie already takes from GSPro.
  const { snapshotFromMuni, muniLieForNextShot } = await server.ssrLoadModule('/src/muni/muniLiveState.ts')
  const live = { status: 'live', courseId: 'c1', roundId: '7e5cfb91-4569-5bbe-d5d8-d7b1281c5ae0', holeNumber: 1, shotNumber: 2,
    ball: muni(e1, n1 - 100 / YD), pins, lastShot: { id: 's1', hole_number: 1, shot_number: 1, end_surface: 'deep_rough' } }
  const snap = snapshotFromMuni(live, match)
  assert.equal(snap.holeNumber, 1)
  assert.equal(snap.nextShotNumber, 2)
  assert.equal(snap.surface, 'deep-rough')
  assert.equal(snap.ballSource, 'native-gkd')
  assert.equal(snap.pinSource, 'native-gkd')
  assert.equal(snap.teePlacement, 'mapped')
  assert.ok(snap.courseKey.startsWith('muni:'))
  assert.ok(snap.roundId > 8e15)
  // Ball to pin: Muni's own distance, and the same on the map.
  const pin1 = pins[1]
  const direct = Math.hypot(pin1[0] - live.ball[0], pin1[1] - live.ball[1]) / 100 * YD
  assert.ok(Math.abs(snap.distanceToPinYds - direct) < 0.01)
  // Heights in Muni's own world (cm, z up), for the putt and chip rise.
  assert.equal(snap.ballWorldYM, live.ball[2] / 100)
  assert.equal(snap.pinWorldYM, pin1[2] / 100)
  const onMap = Math.hypot(snap.pinLocalYds[0] - snap.ballLocalYds[0], snap.pinLocalYds[1] - snap.ballLocalYds[1])
  assert.ok(Math.abs(onMap - direct) < 1.5, `${onMap} vs ${direct}`)
  // Lies: the tee on shot 1; unknown when the last shot was on another hole.
  assert.equal(muniLieForNextShot({ ...live, shotNumber: 1 }), 'tee')
  // (The ball moved off the tee spot: back on it would be a tee shot again, 12 Dec.)
  assert.equal(muniLieForNextShot({ ...live, ball: [live.ball[0] + 5000, live.ball[1] + 5000, live.ball[2]], lastShot: { hole_number: 9, end_surface: 'green' } }), null)
  assert.equal(snapshotFromMuni(live, poor), null)
  const { resolveSim } = await server.ssrLoadModule('/src/muni/simChoice.ts')
  assert.equal(resolveSim('auto', { muniRunning: true, gsproRunning: false }), 'muni')
  assert.equal(resolveSim('auto', { muniRunning: true, gsproRunning: true }), 'gspro')
  assert.equal(resolveSim('gspro', { muniRunning: true, gsproRunning: false }), 'gspro')
  console.log('muni course match ok')
} finally {
  await server.close()
}
