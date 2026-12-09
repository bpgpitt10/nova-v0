// The "what's new" note (7 Dec): once per browser, and only for one that has played a round before.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { shouldShowWhatsNew, markWhatsNewSeen, WHATS_NEW_ID } = await server.ssrLoadModule('/src/lib/whatsNew.ts')
  const store = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)) }, map } }
  const fresh = store()
  assert.equal(shouldShowWhatsNew(false, fresh), false, 'a new player is not told what changed')
  assert.equal(shouldShowWhatsNew(true, fresh), true, 'a returning player sees it')
  markWhatsNewSeen(fresh)
  assert.equal(shouldShowWhatsNew(true, fresh), false, 'once')
  // An older note already seen: the new one still shows.
  const older = store()
  older.setItem('looper.whats-new.seen.v1', '2026-01-01-something-else')
  assert.notEqual(WHATS_NEW_ID, '2026-01-01-something-else')
  assert.equal(shouldShowWhatsNew(true, older), true)
  // No storage, or storage that throws: never shown, never crashes.
  assert.equal(shouldShowWhatsNew(true, null), false)
  assert.equal(shouldShowWhatsNew(true, { getItem: () => { throw new Error('blocked') } }), false)
  markWhatsNewSeen({ setItem: () => { throw new Error('blocked') } })
  console.log('whats new ok')
} finally {
  await server.close()
}
