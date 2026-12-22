// Manage Data's Delete (22 Dec 2026). A deleted session or shot used to come back on the next page
// load: only this browser's copy was removed, and sign-in adds every cloud session this browser
// doesn't have. This checks what a delete removes from the account, that a delete still waiting on
// the cloud can't be loaded back, and what another browser drops because the account deleted it.
import assert from 'node:assert/strict'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
try {
  const d = await load('/src/cloud/rangeDeletes.ts')
  const shot = (id) => ({ id, club: '7i', capturedAt: `2026-09-10T00:00:${id.slice(-2)}Z` })
  const session = (id, shotIds) => ({ id, startedAt: '2026-09-10T00:00:00Z', endedAt: '2026-09-10T01:00:00Z', shots: shotIds.map(shot) })
  const A = session('sess-a', ['a-01', 'a-02', 'a-03'])
  const B = session('sess-b', ['b-01', 'b-02'])
  const C = session('sess-c', ['c-01'])

  // What a delete removed: whole sessions, and shots out of sessions that stayed.
  assert.deepEqual(d.removedBetween([A, B, C], [A, C]), { sessions: ['sess-b'], shots: [] })
  assert.deepEqual(d.removedBetween([A, B], [session('sess-a', ['a-01', 'a-03']), B]), { sessions: [], shots: ['a-02'] })
  assert.deepEqual(d.removedBetween([A, B], [A, B]), { sessions: [], shots: [] }, 'an edit removes nothing')
  assert.deepEqual(d.removedBetween([A], [A, B]), { sessions: [], shots: [] }, 'adding removes nothing')

  // A delete still waiting on the cloud is kept out of what's loaded from it.
  const loaded = d.withoutDeleted([A, B, C], { sessions: ['sess-b'], shots: ['a-02'] })
  assert.deepEqual(loaded.map((s) => s.id), ['sess-a', 'sess-c'])
  assert.deepEqual(loaded[0].shots.map((s) => s.id), ['a-01', 'a-03'])
  assert.equal(d.withoutDeleted([A, B], { sessions: [], shots: [] })[0], A, 'nothing deleted: nothing touched')
  assert.deepEqual(d.mergeDeletes({ sessions: ['x'], shots: ['1'] }, { sessions: ['x', 'y'], shots: [] }), { sessions: ['x', 'y'], shots: ['1'] })

  // Another browser: in the cloud last time it loaded, gone now, so it goes here too.
  const seen = d.seenFrom([A, B, C])
  assert.deepEqual(d.deletedElsewhere([A, B, C], seen, [A, C]), { sessions: ['sess-b'], shots: [] })
  assert.deepEqual(d.deletedElsewhere([A, B, C], seen, [session('sess-a', ['a-01']), B, C]), { sessions: [], shots: ['a-02', 'a-03'] })
  assert.deepEqual(d.deletedElsewhere([A, B, C], seen, [A, B, C]), { sessions: [], shots: [] })
  // Never seen in the cloud (saved here while offline): never dropped.
  const offline = session('sess-new', ['n-01'])
  assert.deepEqual(d.deletedElsewhere([A, offline], d.seenFrom([A]), [A]), { sessions: [], shots: [] })
  const grown = session('sess-a', ['a-01', 'a-02', 'a-03', 'a-99'])
  assert.deepEqual(d.deletedElsewhere([grown], d.seenFrom([A]), [A]), { sessions: [], shots: [] }, 'a new shot not yet uploaded stays')
  // The first load with this fix has nothing to compare with: nothing is dropped.
  assert.deepEqual(d.deletedElsewhere([A, B], null, []), { sessions: [], shots: [] })
  // An account that reads back empty (a lapsed sign-in) drops nothing.
  assert.deepEqual(d.deletedElsewhere([A, B], d.seenFrom([A, B]), []), { sessions: [], shots: [] })
  // A cloud read that may have been cut short proves nothing is gone.
  const many = Array.from({ length: d.CLOUD_PAGE_ROWS }, (_, i) => shot(`m-${String(i).padStart(4, '0')}`))
  const big = { ...session('sess-big', []), shots: many }
  assert.deepEqual(d.deletedElsewhere([A, big], d.seenFrom([A, big]), [session('sess-a', ['a-01']), big]), { sessions: [], shots: [] })
  // Short ids: the same id always the same, different ids different (10,000 shot ids, no clash).
  assert.equal(d.shortId('a-01'), d.shortId('a-01'))
  const ids = new Set(Array.from({ length: 10000 }, (_, i) => d.shortId(`shot-${i}-${(i * 7919) % 9973}`)))
  assert.equal(ids.size, 10000)

  // This browser's note of a delete: written before the cloud is asked, kept when the cloud can't be reached.
  const store = new Map()
  globalThis.window = { localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
  } }
  store.set('looper-active-local-user-v1', 'user-1')
  const scope = await load('/src/lib/localUserScope.ts')
  const activeUser = scope.getActiveLocalUserId()
  assert.equal(activeUser, 'user-1')
  const result = await d.deleteRangeDataEverywhere({ sessions: ['sess-b'], shots: ['a-02', 'a-02'] })
  assert.equal(result.status, 'pending', 'no cloud in this test')
  assert.deepEqual(d.loadPendingDeletes(activeUser), { sessions: ['sess-b'], shots: ['a-02'] })
  // And it is kept out of the next load from the cloud until the cloud confirms.
  assert.deepEqual(d.withoutDeleted([A, B], d.loadPendingDeletes(activeUser)).map((s) => s.id), ['sess-a'])
  assert.deepEqual(await d.deleteRangeDataEverywhere({ sessions: [], shots: [] }), { status: 'nothing' })

  console.log('range deletes: ok')
} finally {
  await server?.close()
}
