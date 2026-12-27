// What happened when Looper went to aim GSPro is saved with the shot hit next (2 Dec).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { noteLiveAutoAim, autoAimBetween } = await server.ssrLoadModule('/src/liveCaddie/shotLineageStore.ts')
  const at = (s) => new Date(Date.UTC(2026, 11, 2, 5, 0, s)).toISOString()
  // Ball stops at :10. First Arm at :20: clicked, aim not seen. Armed again at :26: aimed. Shot at :40.
  noteLiveAutoAim({ outcome: 'clicked-unverified', kind: 'full-shot', reason: 'reticle not found' }, at(20))
  noteLiveAutoAim({ outcome: 'aimed', kind: 'full-shot', reason: null }, at(26))
  assert.deepEqual(autoAimBetween(at(10), at(40)), { outcome: 'aimed', kind: 'full-shot', reason: null, attempts: 2 })
  // Hit at :23, before the second Arm: the first one is what he had.
  assert.deepEqual(autoAimBetween(at(10), at(23)), { outcome: 'clicked-unverified', kind: 'full-shot', reason: 'reticle not found', attempts: 1 })
  // The next shot was never armed: nothing saved, which is different from "not sent".
  const later = (s) => new Date(Date.UTC(2026, 11, 2, 5, 2, s)).toISOString()
  assert.equal(autoAimBetween(later(0), later(30)), null)
  // Not sent, with why; a long companion message is cut to 80 characters.
  noteLiveAutoAim({ outcome: 'not-sent', kind: 'chip', reason: 'pin-not-reported' }, later(40))
  assert.deepEqual(autoAimBetween(later(35), later(50)), { outcome: 'not-sent', kind: 'chip', reason: 'pin-not-reported', attempts: 1 })
  noteLiveAutoAim({ outcome: 'not-sent', kind: 'full-shot', reason: 'x'.repeat(200) }, later(55))
  assert.equal(autoAimBetween(later(52), later(58)).reason.length, 80)
  assert.equal(autoAimBetween('nonsense', at(40)), null)
  // The companion's own words for a miss go with it (27 Dec), cut to 220 characters.
  const next = (s) => new Date(Date.UTC(2026, 11, 2, 5, 6, s)).toISOString()
  noteLiveAutoAim({ outcome: 'not-sent', kind: 'full-shot', reason: 'minimap-not-read', detail: 'right: Could not detect white pin marker.' }, next(5))
  assert.equal(autoAimBetween(next(0), next(9)).detail, 'right: Could not detect white pin marker.')
  noteLiveAutoAim({ outcome: 'not-sent', kind: 'full-shot', reason: 'minimap-not-read', detail: 'x'.repeat(400) }, next(20))
  assert.equal(autoAimBetween(next(15), next(25)).detail.length, 220)

  // A window that can't be captured is not a minimap that can't be read, and the player is told which.
  const { aimInMuni } = await server.ssrLoadModule('/src/liveCaddie/gsproAimClick.ts')
  assert.equal(typeof aimInMuni, 'function')
  const { readFileSync } = await import('node:fs')
  assert.match(readFileSync(new URL('../src/liveCaddie/gsproAimClick.ts', import.meta.url), 'utf8'), /windowNotSeen\(result\.detail\) \? "Looper can't see GSPro's window"/)
  console.log('PASS: the last Auto Aim result for a shot, how many tries it took and why it failed are saved with the shot.')
} finally {
  await server.close()
}
