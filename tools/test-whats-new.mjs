// The pop-up notes (7 Dec, 23 Dec): arming for a browser that never saw it, then what's new, once each.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { whatsNewNote, markWhatsNewSeen, ARM_NOTE_ID } = await server.ssrLoadModule('/src/lib/whatsNew.ts')
  const store = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)) } } }
  const fresh = store()
  assert.equal(whatsNewNote(fresh), 'arm', 'a new player learns to arm first')
  markWhatsNewSeen('arm', fresh)
  assert.equal(whatsNewNote(fresh), 'new', "then what's new, next time")
  markWhatsNewSeen('new', fresh)
  assert.equal(whatsNewNote(fresh), null, 'once')
  // Everyone who closed the 14 Dec arming note before this shipped goes straight to what's new.
  const returning = store()
  returning.setItem('looper.whats-new.seen.v1', '2026-12-14-arm-your-club')
  assert.equal(ARM_NOTE_ID, '2026-12-14-arm-your-club')
  assert.equal(whatsNewNote(returning), 'new')
  // A multiplayer tester who closed the 23 Dec note gets the new one, not arming again.
  const tester = store()
  tester.setItem('looper.whats-new.seen.v1', '2026-12-23-every-shot')
  assert.equal(whatsNewNote(tester), 'new')
  tester.setItem('looper.whats-new.seen.v1', '2026-12-26-multiplayer')
  assert.equal(whatsNewNote(tester), 'new', 'and whoever closed the multiplayer note')
  // An older note seen: arming still shows.
  const older = store()
  older.setItem('looper.whats-new.seen.v1', '2026-01-01-something-else')
  assert.equal(whatsNewNote(older), 'arm')
  // No storage, or storage that throws: never shown, never crashes.
  assert.equal(whatsNewNote(null), null)
  assert.equal(whatsNewNote({ getItem: () => { throw new Error('blocked') } }), null)
  markWhatsNewSeen('new', { setItem: () => { throw new Error('blocked') } })
  console.log('whats new ok')
} finally {
  await server.close()
}
