// Rounds, "Caddie vs you": the shots where the player went their own way, all of them (28 Dec 2026).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { changedClub, ownCalls } = await server.ssrLoadModule('/src/lib/caddieVsYou.ts')
  const shot = (holeNumber, recommendedClub, club, extra = {}) => ({ holeNumber, recommendedClub, club, clubSource: 'armed', ...extra })
  // The round it was found on: 20-odd picks taken, three clubs changed late.
  const taken = Array.from({ length: 13 }, (_, i) => shot(i + 1, '3W', '3W', i > 1 ? { lockedByLooper: true } : {}))
  const round = [...taken, shot(14, '6i', '7i'), shot(15, 'Driver', 'Driver'), shot(18, 'Driver', '3W'), shot(18, '7i', '5i'),
    { holeNumber: 18, recommendedClub: null, club: 'Putter', clubSource: null }]
  const mine = ownCalls(round)
  assert.deepEqual(mine.changed.map((s) => [s.holeNumber, s.club]), [[14, '7i'], [18, '3W'], [18, '5i']])
  assert.equal(mine.summary, 'You went your own way on 3 of 17 picks.')
  // A guessed club, or one Looper locked in, is never the player's own call.
  assert.equal(changedClub(shot(1, 'PW', '9i', { clubSource: 'inferred' })), false)
  assert.equal(changedClub(shot(1, 'PW', '9i', { lockedByLooper: true })), false)
  assert.match(ownCalls(taken).summary, /never locked in a different club/)
  assert.match(ownCalls([shot(1, 'PW', null, { clubSource: null })]).summary, /can’t tell/)
  // No cut-off in the list.
  const many = Array.from({ length: 15 }, (_, i) => shot(i + 1, '7i', '6i'))
  assert.equal(ownCalls(many).changed.length, 15)
  const page = readFileSync(new URL('../src/pages/RoundsPage.tsx', import.meta.url), 'utf8')
  assert.match(page, /myCalls\.changed\.map/)
  assert.doesNotMatch(page, /liveCaddieShots\.slice/)
  console.log('caddie vs you ok')
} finally {
  await server.close()
}
process.exit(0)
