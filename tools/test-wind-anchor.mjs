// The last wind read on a hole starts the next shot's pick on that hole (2 Dec).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { nextShotWind, windsClose } = await server.ssrLoadModule('/src/liveCaddie/windAnchor.ts')
  const wind = (speedMph, directionDegrees, extra = {}) => ({ speedMph, directionDegrees, convention: 'from', referenceFrame: 'compass', status: 'READY', observedAt: '2026-12-02T20:00:00Z', source: 'test', ...extra })
  const H1 = 'r|c|1', H2 = 'r|c|2'
  let m = { shot: null, hole: null }
  const step = (shotKey, holeKey, fresh) => { m = nextShotWind(m.shot, m.hole, shotKey, holeKey, fresh); return m.shot }

  // Tee of hole 1: nothing to start from, so no wind until the read comes in.
  assert.equal(step('1-1', H1, null), null)
  assert.deepEqual(step('1-1', H1, wind(8, 200)), { key: '1-1', wind: wind(8, 200), basis: 'read' })
  // Shot 2 on the same hole: starts from the tee's wind straight away.
  assert.equal(step('1-2', H1, null).basis, 'same-hole')
  assert.equal(m.shot.wind.speedMph, 8)
  // A read that agrees (1 mph and 10 degrees off) keeps the pick as it was.
  assert.equal(step('1-2', H1, wind(9, 210)).basis, 'same-hole')
  assert.equal(m.shot.wind.speedMph, 8)
  assert.equal(m.hole.wind.speedMph, 9, 'the hole remembers the newest read')
  // A read that's really different replaces it.
  assert.deepEqual(step('1-2', H1, wind(13, 210)), { key: '1-2', wind: wind(13, 210), basis: 'read' })
  // Shot 3 starts from the newest read on the hole.
  assert.equal(step('1-3', H1, null).wind.speedMph, 13)
  // A direction swing of 40 degrees is a real change; 25 isn't.
  assert.equal(step('1-3', H1, wind(13, 235)).basis, 'same-hole')
  assert.equal(step('1-3', H1, wind(13, 255)).basis, 'read')
  // A new hole starts with nothing: the wind can have swung round.
  assert.equal(step('2-1', H2, null), null)
  // A failed read doesn't count, and doesn't wipe what the hole has.
  step('2-1', H2, wind(6, 90))
  assert.equal(step('2-2', H2, wind(null, null, { status: 'UNKNOWN' })).basis, 'same-hole')
  assert.equal(m.hole.wind.speedMph, 6)
  // Light winds: direction hardly matters.
  assert.equal(windsClose(wind(1, 0), wind(2, 180)), true)
  assert.equal(windsClose(wind(6, 0), wind(6, 180)), false)
  // "toward" and "from" are the same wind turned round.
  assert.equal(windsClose(wind(10, 0), { ...wind(10, 180), convention: 'toward' }), true)
  // No shot (not following GSPro): nothing.
  assert.equal(nextShotWind(null, null, null, null, wind(5, 5)).shot, null)
  console.log('PASS: the last wind on a hole starts the next shot; a close read keeps it, a different one replaces it; a new hole waits.')
} finally {
  await server.close()
}
