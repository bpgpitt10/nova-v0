// How long a pick took is saved with the shot hit next (1 Dec).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { noteLivePickTiming, pickTimingBetween } = await server.ssrLoadModule('/src/liveCaddie/shotLineageStore.ts')
  const at = (s) => new Date(Date.UTC(2026, 11, 1, 3, 25, s)).toISOString()
  // Ball stops at :37. The pick lands at :55 (11.2 s for wind and lie, 6.4 s of math). Shot at :59.
  noteLivePickTiming({ conditionsMs: 11200.4, recMs: 6400.2, totalMs: 17600.6, workers: 3 }, at(55))
  // Another aim inspected at :57 recalculates: not the wait the player sat through.
  noteLivePickTiming({ conditionsMs: null, recMs: 900, totalMs: 900, workers: 3 }, at(57))
  assert.deepEqual(pickTimingBetween(at(37), at(59)), { conditionsMs: 11200, recMs: 6400, totalMs: 17601, workers: 3 })
  // He hit at :50, before the pick was ready: nothing to save for that shot.
  assert.equal(pickTimingBetween(at(37), at(50)), null)
  // The next shot doesn't inherit the last one's timing.
  assert.equal(pickTimingBetween(new Date(Date.UTC(2026, 11, 1, 3, 26, 30)).toISOString(), new Date(Date.UTC(2026, 11, 1, 3, 26, 50)).toISOString()), null)
  assert.equal(pickTimingBetween('nonsense', at(59)), null)
  console.log('pick timing ok')
} finally {
  await server.close()
}
