// Signing in while the database is in trouble (23 Dec 2026): the check gives up on no answer, says so,
// and tries again by itself; a real answer (expired link, wrong password) is shown at once.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
const withStatus = (message, status) => Object.assign(new Error(message), { status })

try {
  const { isServiceTrouble, checkRetryDelayMs, withTimeout, keepTrying, CheckSuperseded } = await load('/src/lib/accountCheck.ts')

  // What the night of 23 Dec answered with.
  for (const error of [
    withStatus('canceling statement due to statement timeout', 500), withStatus('{}', 503), withStatus('', 521),
    withStatus('TypeError: Failed to fetch', 0), new Error('Failed to fetch'), new Error('Load failed'),
    new Error('<!DOCTYPE html><title>Web server is down</title>'), new Error('error code: 525'),
    new Error('Could not query the database for the schema cache. Retrying.'),
    new Error('Timed out acquiring connection from connection pool.'), new Error('upstream request timeout'),
    new Error('Database error querying schema'),
  ]) assert.equal(isServiceTrouble(error), true, error.message)

  // Real answers: never retried, never called an outage.
  for (const error of [
    withStatus('Invalid login credentials', 400), withStatus('JWT expired', 401), new Error('Email not confirmed'),
    new Error('Email link is invalid or has expired'), withStatus('Email rate limit exceeded', 429),
    new Error('User already registered'), new Error('permission denied for table allowed_users'),
  ]) assert.equal(isServiceTrouble(error), false, error.message)

  assert.deepEqual([1, 2, 3, 4, 5, 50].map(checkRetryDelayMs), [5000, 10000, 20000, 40000, 60000, 60000])
  await assert.rejects(withTimeout(new Promise(() => undefined), 20), (error) => isServiceTrouble(error))
  assert.equal(await withTimeout(Promise.resolve(7), 20), 7)

  // Down three times, then back.
  let tries = 0
  let told = 0
  const waits = []
  const wait = async (ms) => { waits.push(ms) }
  const answer = await keepTrying(async () => {
    tries += 1
    if (tries <= 3) throw withStatus('', 503)
    return 'in'
  }, { isCurrent: () => true, onTrouble: () => { told += 1 }, wait })
  assert.deepEqual([answer, tries, told, waits], ['in', 4, 3, [5000, 10000, 20000]])

  // A real answer is thrown at once.
  tries = 0
  await assert.rejects(keepTrying(async () => { tries += 1; throw new Error('Email link is invalid or has expired') },
    { isCurrent: () => true, onTrouble: () => assert.fail('not trouble'), wait }), /expired/)
  assert.equal(tries, 1)

  // Another sign-in took over: this one stops, and its late answer is dropped.
  let current = true
  await assert.rejects(keepTrying(async () => { throw withStatus('', 503) },
    { isCurrent: () => current, onTrouble: () => { current = false }, wait }), CheckSuperseded)
  await assert.rejects(keepTrying(async () => 'late', { isCurrent: () => false, onTrouble: () => undefined, wait }), CheckSuperseded)

  const gate = readFileSync('src/components/LooperAuthGate.tsx', 'utf8')
  assert.match(gate, /keepTrying\(\(\) => withTimeout\(getAllowedUserRecord\(nextUser\)\), attempts\)/)
  assert.match(gate, /keepTrying\(\(\) => withTimeout\(getCurrentLooperUser\(\)\)/)
  assert.match(gate, /bootstrapRef\.current = null\s+throw bootstrapError/)
  console.log('account check: ok')
} finally {
  await server?.close()
}
process.exit(0)
