// The pop-ups (7, 14, 23, 26 Dec): the launch pop-up once per browser, on the front page or in Live Caddie,
// whichever comes first; arming for a browser that never saw it; never a "what's new" for a new player.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { whatsNewNote, markWhatsNewSeen, ARM_NOTE_ID } = await server.ssrLoadModule('/src/lib/whatsNew.ts')
  const { launchNoticeDue, markLaunchNoticeSeen } = await server.ssrLoadModule('/src/lib/launchNotice.ts')
  const store = (seen) => {
    const map = new Map(seen ? [['looper.whats-new.seen.v1', seen]] : [])
    return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)) } }
  }
  assert.equal(ARM_NOTE_ID, '2026-12-14-arm-your-club')

  // Someone who has played before, whichever older note they closed last: once, then never.
  for (const last of [ARM_NOTE_ID, '2026-12-23-every-shot', '2026-12-26-multiplayer']) {
    const front = store(last)
    assert.equal(launchNoticeDue(front), true, last)
    markLaunchNoticeSeen(front)
    assert.equal(launchNoticeDue(front), false)
    assert.equal(whatsNewNote(front), null, 'closed on the front page: not again in Live Caddie')
    const caddie = store(last)
    assert.equal(whatsNewNote(caddie), 'new', 'straight to Live Caddie: there')
    markWhatsNewSeen('new', caddie)
    assert.equal(whatsNewNote(caddie), null)
    assert.equal(launchNoticeDue(caddie), false, 'and not again on the front page')
  }
  // A browser that never saw the arming note gets it in Live Caddie, whether or not the launch was closed.
  const fresh = store()
  markLaunchNoticeSeen(fresh)
  assert.equal(whatsNewNote(fresh), 'arm')
  markWhatsNewSeen('arm', fresh)
  assert.equal(whatsNewNote(fresh), null, 'a new player is never told what is new')
  assert.equal(whatsNewNote(store('2026-01-01-something-else')), 'arm')
  // No storage, or storage that throws: never shown (it couldn't be put away), never crashes.
  const blocked = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.equal(launchNoticeDue(null), false)
  assert.equal(launchNoticeDue(blocked), false)
  assert.equal(whatsNewNote(null), null)
  assert.equal(whatsNewNote(blocked), null)
  markLaunchNoticeSeen(blocked)
  markWhatsNewSeen('new', blocked)

  const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  assert.match(read('pages/LooperLandingPage.tsx'), /launchOpen && !showWelcome \? <LaunchNotice/)
  assert.match(read('pages/BagSetupPage.tsx'), /if \(!hasSavedBagConfig\(\)\) markLaunchNoticeSeen\(\)/)
  console.log('whats new ok')
} finally {
  await server.close()
}
