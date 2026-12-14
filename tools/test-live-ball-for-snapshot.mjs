import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { liveBallForSnapshot } = await server.ssrLoadModule('/src/courseGeometry/liveFirstUseTeeState.ts')
  const tee = [0.4, -1.2]
  // Old Town, 13 Dec, hole 10 tee: GSPro's files named no ball (shot 1, 'unavailable').
  // The page kept hole 9's drive spot [-34.7, 284.7] and picked PW for a 403 yd hole.
  const noBallOnTee = { nextShotNumber: 1, ballLocalYds: null, ballSource: 'unavailable' }
  assert.deepEqual(liveBallForSnapshot(noBallOnTee, null, tee), tee, 'a tee with no ball named is the tee')
  // Unchanged: a measured first-tee ball wins; a cached tee is the tee marker.
  assert.deepEqual(liveBallForSnapshot(noBallOnTee, [3, 27], tee), [3, 27])
  assert.deepEqual(liveBallForSnapshot({ nextShotNumber: 1, ballLocalYds: null, ballSource: 'cached-tee' }, null, tee), tee)
  // Unchanged: after shot 1 with no ball yet, keep what the page has (null), never the tee.
  assert.equal(liveBallForSnapshot({ nextShotNumber: 2, ballLocalYds: null, ballSource: 'unavailable' }, null, tee), null)
  // Unchanged: a native or GSPro tee ball reaches the page through firstTeeBall (the snapshot's own ball).
  assert.deepEqual(liveBallForSnapshot({ nextShotNumber: 1, ballLocalYds: [1, 2], ballSource: 'native-gkd' }, [1, 2], tee), [1, 2])
  // No shot number known and no ball: keep what the page has.
  assert.equal(liveBallForSnapshot({ nextShotNumber: null, ballLocalYds: null, ballSource: 'unavailable' }, null, tee), null)
  console.log('PASS: a tee with no ball named uses the tee, not the last hole\'s ball; other cases unchanged.')
} finally { await server.close() }
