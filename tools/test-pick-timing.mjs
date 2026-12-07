// How long a pick took is saved with the shot hit next (1 Dec).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { noteLivePickTiming, pickTimingBetween, noteLivePickInputs, pickInputsBetween } = await server.ssrLoadModule('/src/liveCaddie/shotLineageStore.ts')
  const at = (s) => new Date(Date.UTC(2026, 11, 1, 3, 25, s)).toISOString()
  // Ball stops at :37. The pick lands at :55 (11.2 s for wind and lie, 6.4 s of math). Shot at :59.
  noteLivePickTiming({ conditionsMs: 11200.4, recMs: 6400.2, totalMs: 17600.6, workers: 3 }, at(55))
  // Another aim inspected at :57 recalculates: not the wait the player sat through.
  noteLivePickTiming({ conditionsMs: null, recMs: 900, totalMs: 900, workers: 3 }, at(57))
  assert.deepEqual(pickTimingBetween(at(37), at(59)), { conditionsMs: 11200, recMs: 6400, totalMs: 17601, workers: 3, read: null })
  // He hit at :50, before the pick was ready: nothing to save for that shot.
  assert.equal(pickTimingBetween(at(37), at(50)), null)
  // The next shot doesn't inherit the last one's timing.
  assert.equal(pickTimingBetween(new Date(Date.UTC(2026, 11, 1, 3, 26, 30)).toISOString(), new Date(Date.UTC(2026, 11, 1, 3, 26, 50)).toISOString()), null)
  assert.equal(pickTimingBetween('nonsense', at(59)), null)
  // What the companion's read looked like comes along (2 Dec): a failed wind read, 6.2 s for the whole read.
  const read = { wind: 'UNAVAILABLE', lie: 'READY', hadWind: false, hadLie: true, reads: 3, companionMs: 6200.4, captureMs: 110.2, minimapMs: 900, windMs: 2100.6, hudMs: 800, lieMs: 2200 }
  noteLivePickTiming({ conditionsMs: 12003, recMs: 800, totalMs: 12803, workers: 4, read }, new Date(Date.UTC(2026, 11, 1, 4, 0, 20)).toISOString())
  const saved = pickTimingBetween(new Date(Date.UTC(2026, 11, 1, 4, 0, 5)).toISOString(), new Date(Date.UTC(2026, 11, 1, 4, 0, 40)).toISOString())
  assert.deepEqual(saved.read, { ...read, companionMs: 6200, captureMs: 110, windMs: 2101 })
  assert.equal(pickTimingBetween(at(37), at(59)).read, null, 'an older record without it')
  // What the pick was calculated from is saved the same way (7 Dec), the latest one before the shot.
  const day = (s) => new Date(Date.UTC(2026, 11, 7, 3, 0, s)).toISOString()
  noteLivePickInputs({ hole: 8, pinUsed: [1.234, 313.456], pin: { source: 'native-gkd', gsproDistanceYds: 313.48 }, topClub: 'LW' }, day(12))
  noteLivePickInputs({ hole: 8, pinUsed: null, heightFt: Number.NaN, pin: { source: 'unavailable', note: undefined }, topClub: 'Driver' }, day(30))
  assert.deepEqual(pickInputsBetween(day(1), day(50)), { hole: 8, pinUsed: null, heightFt: null, pin: { source: 'unavailable', note: null }, topClub: 'Driver' })
  assert.deepEqual(pickInputsBetween(day(1), day(20)).pinUsed, [1.2, 313.5], 'rounded to a tenth')
  assert.equal(pickInputsBetween(day(1), day(20)).pin.gsproDistanceYds, 313.5)
  assert.equal(pickInputsBetween(day(40), day(59)), null, "the next shot doesn't inherit them")
  console.log('pick timing ok')
} finally {
  await server.close()
}
