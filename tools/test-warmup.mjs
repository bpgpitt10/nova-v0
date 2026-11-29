// Warm-up swings (Brian, 29 Nov): out of the bag, deleted after a week unless kept.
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
  const { asWarmup, keepWarmup, isWarmupShot, isExpiredWarmup, warmupDaysLeft, WARMUP_KEEP_DAYS } = await load('/src/lib/warmup.ts')
  const { isShotSourceIncluded } = await load('/src/lib/historicalModel.ts')
  const now = Date.parse('2026-11-29T12:00:00Z'), day = 86_400_000
  const shot = (ageDays) => ({ id: 's', club: '7i', included: true, capturedAt: new Date(now - ageDays * day).toISOString() })

  const warm = asWarmup(shot(0))
  assert.equal(isWarmupShot(warm), true)
  assert.equal(isShotSourceIncluded(warm), false, 'a warm-up is out of the bag')
  assert.equal(warmupDaysLeft(warm, now), WARMUP_KEEP_DAYS)
  assert.equal(warmupDaysLeft(asWarmup(shot(6.5)), now), 1)
  assert.equal(isExpiredWarmup(asWarmup(shot(6.9)), now), false)
  assert.equal(isExpiredWarmup(asWarmup(shot(7.1)), now), true)

  const kept = keepWarmup(asWarmup(shot(30)))
  assert.equal(isWarmupShot(kept), false)
  assert.equal(isExpiredWarmup(kept, now), false, 'a kept swing is never deleted')
  assert.equal(isShotSourceIncluded(kept), true)

  // An ordinary excluded shot is not a warm-up and is never auto-deleted.
  assert.equal(isExpiredWarmup({ ...shot(30), included: false }, now), false)
  assert.equal(warmupDaysLeft(shot(1), now), null)
  console.log('warm-up: ok')
} finally {
  await server?.close()
}
