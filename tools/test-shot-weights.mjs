// Every range swing counts for itself in the stock numbers; a short new session can't outvote a long old one.
// Brian, 5 Dec 2026: 3 new SW swings were 51% of his stock carry against 34 swings from September
// (each session had one vote however short, shared among its swings).
import assert from 'node:assert/strict'

class MemoryStorage {
  constructor() { this.map = new Map() }
  get length() { return this.map.size }
  key(i) { return [...this.map.keys()][i] ?? null }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null }
  setItem(k, v) { this.map.set(k, String(v)) }
  removeItem(k) { this.map.delete(k) }
}
globalThis.localStorage ??= new MemoryStorage()
globalThis.window ??= { localStorage: globalThis.localStorage, location: { hostname: 'localhost', search: '', href: 'http://localhost/', pathname: '/' }, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
try {
  const { shotHistoricalWeightForSession, sessionHistoricalWeightForClub } = await load('/src/lib/historicalModel.ts')
  const { installMishitPlanningState } = await load('/src/lib/mishitPlanningPopulation.ts')
  const book = await load('/src/lib/bagYardageBook.ts')

  const DAY = 24 * 60 * 60 * 1000
  const nowMs = Date.parse('2026-12-05T21:00:00Z')
  let n = 0
  const shot = (daysAgo, carry) => {
    n += 1
    return { id: `s${n}`, club: 'SW', included: true, capturedAt: new Date(nowMs - daysAgo * DAY + n * 1000).toISOString(),
      enrichmentStatus: 'raw_only', source: 'mock', carryYards: carry, totalYards: carry + 3, offlineYards: (n % 5) - 2,
      ballSpeedMph: 70, verticalLaunchAngleDegrees: 30, totalSpinRpm: 9000 }
  }
  const session = (id, daysAgo, shots) => ({ id, startedAt: new Date(nowMs - daysAgo * DAY - 3600e3).toISOString(), endedAt: new Date(nowMs - daysAgo * DAY).toISOString(), shots })
  const old = session('old', 89, Array.from({ length: 34 }, (_, i) => shot(89, 91 + (i % 5) - 2)))
  const fresh = session('fresh', 0, Array.from({ length: 3 }, (_, i) => shot(0, 102 + i)))
  const sessions = [fresh, old]
  installMishitPlanningState(sessions)

  // A swing's weight is its age only: 1 today, half at 75 days, none past the 180-day window.
  assert.equal(shotHistoricalWeightForSession(fresh, nowMs), 1)
  assert.ok(Math.abs(shotHistoricalWeightForSession(session('h', 75, []), nowMs) - 0.5) < 1e-9)
  assert.equal(shotHistoricalWeightForSession(session('x', 200, []), nowMs), 0)
  // A session weighs as much as its swings.
  assert.equal(sessionHistoricalWeightForClub(fresh, 'SW', nowMs), 3)
  const oldWeight = sessionHistoricalWeightForClub(old, 'SW', nowMs)
  assert.ok(oldWeight > 14 && oldWeight < 16, `34 swings at 89 days weigh ${oldWeight}`)

  // Three new swings 12 yd longer move the stock carry a couple of yards, not halfway.
  const profiles = book.buildIdentityProfiles(sessions, 'SW', 'stock', nowMs)
  const stock = profiles.mostLikely.carry
  assert.ok(stock > 92 && stock < 94.5, `stock ${stock}`)
  // Fifteen more like them and the new swings lead.
  const more = session('more', 0, Array.from({ length: 15 }, (_, i) => shot(0, 102 + (i % 3))))
  const all = [more, fresh, old]
  installMishitPlanningState(all)
  const later = book.buildIdentityProfiles(all, 'SW', 'stock', nowMs).mostLikely.carry
  assert.ok(later > 96.5 && later < 99.5, `after 18 new swings ${later}`)
  // A few swings 20 yd from the rest are still set aside as outliers (the carry guard, unchanged).
  const far = session('far', 0, Array.from({ length: 3 }, (_, i) => shot(0, 111 + i)))
  installMishitPlanningState([far, old])
  const guarded = book.buildIdentityProfiles([far, old], 'SW', 'stock', nowMs).mostLikely.carry
  assert.ok(guarded > 90 && guarded < 92, `guarded ${guarded}`)
  console.log('PASS: every swing counts for itself; 3 new swings nudge the stock number, 18 lead it.')
} finally {
  await server?.close()
}
