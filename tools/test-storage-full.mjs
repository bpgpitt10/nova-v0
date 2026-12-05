// Full browser storage must not blank the page or lose the range session.
// Brian, 5 Dec 2026: the GSPro round archive cache filled the site's storage,
// saving the range session threw QuotaExceededError, and the page went blank
// with 10 unsaved range shots behind a "Resume your range session?" prompt.
import assert from 'node:assert/strict'

class QuotaError extends Error {
  constructor() { super('quota'); this.name = 'QuotaExceededError'; this.code = 22 }
}

/** localStorage with a size cap, like a browser's. */
class SmallStorage {
  constructor(cap) { this.cap = cap; this.map = new Map() }
  get length() { return this.map.size }
  key(index) { return [...this.map.keys()][index] ?? null }
  used() { let n = 0; for (const [k, v] of this.map) n += k.length + v.length; return n }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null }
  setItem(key, value) {
    const next = this.used() - (this.map.get(key)?.length ?? 0) + (this.map.has(key) ? 0 : key.length) + String(value).length
    if (next > this.cap) throw new QuotaError()
    this.map.set(key, String(value))
  }
  removeItem(key) { this.map.delete(key) }
  clear() { this.map.clear() }
}

// Object.keys(localStorage) lists the stored keys in a browser; mirror that.
const storage = new SmallStorage(20_000)
const local = new Proxy(storage, {
  ownKeys: (t) => [...t.map.keys()],
  getOwnPropertyDescriptor: (t, k) => (t.map.has(k) ? { enumerable: true, configurable: true, value: t.map.get(k) } : undefined),
})
globalThis.window = { localStorage: local, location: { hostname: 'localhost', search: '', href: 'http://localhost/', pathname: '/' }, addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, setTimeout, clearTimeout }
globalThis.localStorage = local

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
const warn = console.warn
console.warn = () => {}
try {
  const scope = await load('/src/lib/localUserScope.ts')
  const { writeMakingRoom, freeRegenerableBrowserStorage, LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY } = scope

  // The archive cache (and another account's copy of it) fills the storage.
  storage.setItem(LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY, 'r'.repeat(9_000))
  storage.setItem(`${LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY}:user:someone`, 'r'.repeat(9_000))
  storage.setItem('looper-quick-bag-v1', 'bag')

  // The range session no longer fits: it is saved after the cache is cleared, without throwing.
  const session = 's'.repeat(5_000)
  const saved = writeMakingRoom(() => storage.setItem('nova-validation-active-session', session), 'range session')
  assert.equal(saved, true)
  assert.equal(storage.getItem('nova-validation-active-session'), session)
  assert.equal(storage.getItem(LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY), null)
  assert.equal(storage.getItem(`${LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY}:user:someone`), null)
  assert.equal(storage.getItem('looper-quick-bag-v1'), 'bag', 'only cloud-backed caches are cleared')

  // Still too big after clearing: returns false and never throws.
  assert.equal(writeMakingRoom(() => storage.setItem('huge', 'x'.repeat(50_000)), 'huge'), false)
  assert.equal(freeRegenerableBrowserStorage(), 0)

  // One duplicate shot attempt is recognised, so it can be dropped instead of blocking the batch.
  const { isDuplicateShotAttemptError } = await load('/src/liveCaddie/shotLineageStore.ts')
  assert.equal(isDuplicateShotAttemptError(new Error('duplicate key value violates unique constraint "live_caddie_lineage_attempt_gspro_shot_unique"')), true)
  assert.equal(isDuplicateShotAttemptError(new Error('JWT expired')), false)

  console.warn = warn
  console.log('storage-full: ok')
} finally {
  console.warn = warn
  await server?.close()
}
