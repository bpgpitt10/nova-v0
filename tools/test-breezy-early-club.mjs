// The Breezy club check's agreement rule (breezyEarlyClub.ts): a club only when every check wind picks it.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const B = await server.ssrLoadModule('/src/liveCaddie/breezyEarlyClub.ts')
  const bag = (top) => [{ club: 'Driver', decisionRank: top === 'Driver' ? 1 : 2 }, { club: '3W', decisionRank: top === '3W' ? 1 : 2 }]
  const n = B.BREEZY_CHECK_WINDS.length
  assert.equal(B.agreedClub(Array.from({ length: n }, () => bag('Driver'))), 'Driver', 'every wind agrees')
  assert.equal(B.agreedClub(Array.from({ length: n }, (_, i) => bag(i === n - 1 ? '3W' : 'Driver'))), null, 'one wind disagrees')
  assert.equal(B.agreedClub(Array.from({ length: n - 1 }, () => bag('Driver'))), null, 'a wind is missing')
  assert.equal(B.agreedClub(Array.from({ length: n }, () => [{ club: 'Driver', decisionRank: 2 }])), null, 'no club ranked first')
  let asked = 0
  assert.equal(B.breezyEarlyClub((mph, deg) => { asked += 1; assert.equal(mph, B.BREEZY_CHECK_MPH); return bag(deg === B.BREEZY_CHECK_WINDS[1][1] ? '3W' : 'Driver') }), null)
  assert.equal(asked, 2, 'stops at the first disagreement')
  assert.ok(B.BREEZY_CHECK_WINDS.every(([mph]) => mph === 10), 'the top of the Breezy band')
  console.log('breezy early club ok')
} finally {
  await server.close()
}
