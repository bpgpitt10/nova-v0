// A locked-in pick saves Looper's pick with its stock carry ("Looper said X, Y yd").
// Overnight fix, 6 Dec 2026: the stock carry came from range shots only, so a pick of a
// club the player had never hit on the range (a Quick Bag, or "starting bag", club) saved
// none: 168 of 212 such locked-in picks in 10 days (Woodhaven HD hole 2 tee, 6 Dec: Driver
// locked in with 240 yd on the card, saved with no stock carry).
import assert from 'node:assert/strict'

class MemoryStorage {
  constructor() { this.map = new Map() }
  get length() { return this.map.size }
  key(index) { return [...this.map.keys()][index] ?? null }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null }
  setItem(key, value) { this.map.set(key, String(value)) }
  removeItem(key) { this.map.delete(key) }
  clear() { this.map.clear() }
}

const target = new EventTarget()
const storage = new MemoryStorage()
globalThis.window = Object.assign(target, {
  localStorage: storage,
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t },
  clearTimeout,
  setInterval: (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return t },
  clearInterval,
  location: { href: 'http://localhost/', origin: 'http://localhost', pathname: '/' },
})
globalThis.localStorage = storage
const warn = console.warn
console.warn = () => undefined // the cloud is unreachable here; its retries warn

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})

const ARCHIVE_KEY = 'looper-live-gspro-round-archive-v1'
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))
const COURSE = 'Woodhaven_HD'
const base = Date.now() - 60_000
const t = (s) => new Date(base + s * 1000).toISOString()

storage.setItem(ARCHIVE_KEY, JSON.stringify({
  version: 1,
  rounds: [{ id: 'r186', roundId: 186, courseKey: COURSE, firstObservedAt: t(0), lastObservedAt: t(0), shots: [], schemaVersion: 1 }],
}))

const intent = (stockCarryYds, source = 'live-caddie-recommendation') => ({
  variant: 'Stock', stockCarryYds, plannedCarryYds: stockCarryYds, modeledCarryYds: stockCarryYds, aimOffsetYds: 0,
  source,
  options: [
    { club: 'Driver', rank: 1, carryYds: 239.9, expectedStrokes: 2.949 },
    { club: 'SW', rank: 2, carryYds: 66.4, expectedStrokes: 2.797 },
    { club: '7i', rank: 3, carryYds: 104.1, expectedStrokes: 3.169 },
  ],
})

try {
  const { loadLiveCaddieLineageStore, startLiveCaddieShotLineage } = await load('/src/liveCaddie/shotLineageStore.ts')
  const { LIVE_CADDIE_START_ROUND_EVENT, LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT } = await load('/src/liveCaddie/roundRuntime.ts')
  const { armLiveClub } = await load('/src/lib/liveClubAttribution.ts')
  const { QUICK_BAG_STORAGE_KEY } = await load('/src/lib/localUserScope.ts')
  const { loadQuickBagPrior } = await load('/src/lib/quickBagStore.ts')

  const stop = startLiveCaddieShotLineage()
  target.dispatchEvent(new CustomEvent(LIVE_CADDIE_START_ROUND_EVENT, { detail: { startedAt: t(0) } }))
  const spot = (detail) => target.dispatchEvent(new CustomEvent(LIVE_CADDIE_SHOT_STATE_CHANGED_EVENT, {
    detail: { courseKey: COURSE, roundId: 186, surfaceSource: 'currentRound', source: 'gspro', ...detail },
  }))
  const lastArmDecision = () => loadLiveCaddieLineageStore().records
    .findLast((r) => r.recordType === 'decision' && r.payload.capturedAtArm === true)

  // No range shots and no Quick Bag on this page yet.
  // Hole 2 tee: Looper picks Driver, the card shows 240 yd, the player locks in Driver.
  spot({ key: '186:2:1:none', holeNumber: 2, nextShotNumber: 1, distanceToPinYds: 354, surface: 'tee', latestShotKey: null })
  await settle()
  armLiveClub('Driver', 'Driver', intent(240))
  await settle(50)
  let decision = lastArmDecision()
  assert.ok(decision, 'locked-in Driver saved a decision')
  assert.equal(decision.payload.recommendedClub, 'Driver')
  assert.equal(decision.payload.recommendedStockCarryYds, 240, "the pick was locked in: the card's stock carry is the pick's")

  // The player's Quick Bag (starting-bag clubs only, as on the Woodhaven account).
  storage.setItem(QUICK_BAG_STORAGE_KEY, JSON.stringify({
    handicap: 11,
    anchors: { Driver: { carryYds: 240, shape: 'fade' }, '7i': { carryYds: 155, shape: 'neutral' }, PW: { carryYds: 120, shape: 'fade' } },
    clubs: ['Driver', '3W', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW'],
    carryOverrides: { '3W': 215, '4H': 200, '5i': 175, '6i': 165, '8i': 145, '9i': 135, LW: 70, SW: 85 },
  }))
  const prior = loadQuickBagPrior()
  assert.ok(prior, 'Quick Bag loads')
  const swPrior = prior.clubs.find((club) => club.club === 'SW')
  assert.ok(swPrior && Number.isFinite(swPrior.carryYds), 'Quick Bag has a SW')

  // Hole 2 shot 2, deep rough 158 yd: Looper picks SW, the player locks in 7i instead.
  // The card shows the 7i's 155 yd, so the pick's stock comes from the Quick Bag.
  spot({ key: '186:2:2:drive', holeNumber: 2, nextShotNumber: 2, distanceToPinYds: 158, surface: 'deep-rough', latestShotKey: '186:drive' })
  await settle()
  armLiveClub('7i', 'SW', intent(155, 'manual-club-selection'))
  await settle(50)
  decision = lastArmDecision()
  assert.equal(decision.payload.recommendedClub, 'SW')
  assert.notEqual(decision.payload.recommendedStockCarryYds, 155, "not the 7i's stock on the card")
  assert.equal(decision.payload.recommendedStockCarryYds, swPrior.carryYds, "the SW's Quick Bag stock carry")

  stop()
  console.warn = warn
  console.log('lineage locked-in pick stock carry: ok')
} finally {
  console.warn = warn
  await server?.close()
}
process.exit(0)
