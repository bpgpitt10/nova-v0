// When Live Caddie stops waiting for the wind, and the wind saved with each shot (1 Dec).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { noteRoundWindRead, roundPlaysCalm, windReadFailed, resetWindWaitForTests } = await server.ssrLoadModule('/src/liveCaddie/windWait.ts')
  const zero = { status: 'READY', speedMph: 0 }
  // One zero isn't enough (Royal New Kent once read 0 for about 10 mph); the same shot read twice is still one.
  noteRoundWindRead('r1', 'h1s1', zero)
  noteRoundWindRead('r1', 'h1s1', zero)
  assert.equal(roundPlaysCalm('r1'), false)
  // A second shot at zero: the wind is off this round.
  noteRoundWindRead('r1', 'h1s2', zero)
  assert.equal(roundPlaysCalm('r1'), true)
  // Reads with no speed in them say nothing either way.
  noteRoundWindRead('r1', 'h2s1', { status: 'UNKNOWN', speedMph: null })
  noteRoundWindRead('r1', 'h2s1', { status: 'UNAVAILABLE', speedMph: 0 })
  assert.equal(roundPlaysCalm('r1'), true)
  // Wind shows up once: the round isn't calm again, however many zeros follow.
  noteRoundWindRead('r1', 'h3s1', { status: 'READY', speedMph: 6 })
  noteRoundWindRead('r1', 'h3s2', zero)
  assert.equal(roundPlaysCalm('r1'), false)
  // The next round starts from nothing.
  assert.equal(roundPlaysCalm('r2'), false)
  noteRoundWindRead('r2', 'h1s1', zero)
  assert.equal(roundPlaysCalm('r2'), false)
  noteRoundWindRead('r2', 'h1s2', zero)
  assert.equal(roundPlaysCalm('r2'), true)
  assert.equal(roundPlaysCalm('r1'), false)
  assert.equal(roundPlaysCalm(null), false)
  resetWindWaitForTests()
  assert.equal(roundPlaysCalm('r2'), false)

  assert.equal(windReadFailed(null), true)
  assert.equal(windReadFailed({ status: 'UNKNOWN', speedMph: null }), true)
  assert.equal(windReadFailed({ status: 'READY', speedMph: null }), true)
  assert.equal(windReadFailed(zero), false)
  assert.equal(windReadFailed({ status: 'READY', speedMph: 12 }), false)

  const { noteLiveShotWind, shotWindBetween } = await server.ssrLoadModule('/src/liveCaddie/shotLineageStore.ts')
  const at = (s) => new Date(Date.UTC(2026, 11, 2, 3, 0, s)).toISOString()
  // Ball stops at :10. The pick goes calm at :14, the wind arrives at :20, the shot is hit at :30.
  noteLiveShotWind({ mph: 0, relativeFromDeg: null, basis: 'not-read' }, at(14))
  noteLiveShotWind({ mph: 8.04, relativeFromDeg: 135.4, basis: 'read' }, at(20))
  assert.deepEqual(shotWindBetween(at(10), at(30)), { mph: 8, relativeFromDeg: 135, basis: 'read' })
  // Hit at :17, before the wind arrived: the calm pick is what he had.
  assert.deepEqual(shotWindBetween(at(10), at(17)), { mph: 0, relativeFromDeg: null, basis: 'not-read' })
  assert.equal(shotWindBetween(at(40), at(50)), null)
  assert.equal(shotWindBetween('nonsense', at(30)), null)
  console.log('PASS: two calm shots end the wind wait for the round, one windy read brings it back; the wind a pick had is saved with the shot.')
} finally {
  await server.close()
}
