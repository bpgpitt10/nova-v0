// Changing "your GSPro player" hides the other players' saved shots (Brian, 29 Nov).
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
  const { notMinePlayerNames, isOtherPlayersShot } = await load('/src/lib/gsproPlayers.ts')
  const claims = new Map([
    ['g1', { verdict: 'not-mine', name: 'Brian' }],
    ['g2', { verdict: 'mine', name: 'Miranda' }],
    ['g3', { verdict: 'not-mine', name: 'Guest / Visitor' }],
  ])
  const others = notMinePlayerNames(claims)
  assert.equal(isOtherPlayersShot({ gsproPlayer: 'Brian' }, others), true)
  assert.equal(isOtherPlayersShot({ gsproPlayer: 'brian ' }, others), true)
  assert.equal(isOtherPlayersShot({ gsproPlayer: 'Miranda' }, others), false)
  assert.equal(isOtherPlayersShot({ gsproPlayer: 'Practice' }, others), false, 'a player never judged stays')
  assert.equal(isOtherPlayersShot({}, others), false, 'old shots with no name stay')
  assert.equal(isOtherPlayersShot(null, others), false)
  // Two GSPro players with one name, one of them mine: the name is kept.
  const same = notMinePlayerNames(new Map([['a', { verdict: 'mine', name: 'Sam' }], ['b', { verdict: 'not-mine', name: 'sam' }]]))
  assert.equal(same.size, 0)
  assert.equal(notMinePlayerNames(new Map()).size, 0)
  console.log('player change: ok')
} finally {
  await server?.close()
}
