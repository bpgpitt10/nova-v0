// The last wind read on a hole starts the next shot's pick on that hole (2 Dec).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { nextWindMemory, ANCHOR_MAX_AGE_MS } = await server.ssrLoadModule('/src/liveCaddie/windAnchor.ts')
  const T0 = Date.parse('2026-12-02T20:00:00Z')
  const wind = (speedMph, directionDegrees, extra = {}) => ({ speedMph, directionDegrees, convention: 'from', referenceFrame: 'compass', status: 'READY', observedAt: new Date(T0).toISOString(), source: 'test', ...extra })
  const stale = (w) => ({ ...w, status: 'STALE' })
  const H1 = 'r|c|1', H2 = 'r|c|2'
  let m = { shot: null, hole: null }
  const step = (shotKey, holeKey, fresh, { isTee = false, canAnchor = true, nowMs = T0, shotBearingDegTrue = null } = {}) => {
    const before = m
    m = nextWindMemory(m, { shotKey, holeKey, fresh, isTee, canAnchor, nowMs, shotBearingDegTrue })
    // The same input twice changes nothing (no render loop).
    assert.equal(nextWindMemory(m, { shotKey, holeKey, fresh, isTee, canAnchor, nowMs, shotBearingDegTrue }), m)
    void before
    return m.shot
  }

  // Tee of hole 1: nothing until the read; the read is used.
  assert.equal(step('1-1', H1, null, { isTee: true }).wind, null)
  const w8 = wind(8, 200)
  assert.equal(step('1-1', H1, w8, { isTee: true }).wind, w8)
  assert.equal(m.shot.basis, 'read')
  // The shot changes: the connection marks the read STALE. Shot 2 starts from the tee's wind.
  assert.equal(step('1-2', H1, stale(w8)).wind, w8)
  assert.equal(m.shot.basis, 'same-hole')
  // This shot's own read replaces it, whatever it says.
  const w9 = wind(9, 210)
  assert.equal(step('1-2', H1, w9).wind, w9)
  assert.equal(m.shot.basis, 'read')
  // Shot 3 starts from the newest read on the hole.
  assert.equal(step('1-3', H1, stale(w9)).wind, w9)
  // A failed read doesn't count and doesn't wipe it.
  assert.equal(step('1-3', H1, wind(null, null, { status: 'UNKNOWN' })).wind, w9)
  // A new hole: the tee waits for its own read, even though hole 1 had wind.
  assert.equal(step('2-1', H2, stale(w9), { isTee: true }).wind, null)
  // A new hole's second shot with no read on that hole yet: nothing to start from.
  assert.equal(step('2-2', H2, stale(w9)).wind, null)
  // Without the course matched to GSPro, no anchor is kept (the bearing isn't known).
  const w5 = wind(5, 90)
  step('3-1', 'r|c|3', w5, { isTee: true, canAnchor: false })
  assert.equal(step('3-2', 'r|c|3', stale(w5), { canAnchor: false }).wind, null)
  // A tee never anchors, even on a hole that has wind (a new round on the same hole number).
  step('1-4', H1, null)
  assert.equal(step('x-1', H1, null, { isTee: true }).wind, null)
  // An anchor older than 15 minutes is dropped.
  m = { shot: null, hole: null }
  step('4-1', 'r|c|4', w8, { isTee: true })
  assert.equal(step('4-2', 'r|c|4', stale(w8), { nowMs: T0 + ANCHOR_MAX_AGE_MS - 1000 }).wind, w8)
  assert.equal(step('4-3', 'r|c|4', stale(w8), { nowMs: T0 + ANCHOR_MAX_AGE_MS + 1000 }).wind, null)
  // Not following GSPro: nothing kept.
  assert.equal(nextWindMemory({ shot: null, hole: null }, { shotKey: null, holeKey: null, fresh: w8, isTee: false, canAnchor: true, nowMs: T0 }).shot, null)
  // A shot-relative read (GSPro 4's arrow, from the aim line) is used for its own shot
  // (dropped from 2 to 5 Dec: no GSPro 4 wind reached a pick). With no true bearing for the aim
  // line it can't be kept as a hole's wind.
  m = { shot: null, hole: null }
  const rel = wind(7, 0, { referenceFrame: 'shot-relative' })
  assert.equal(step('5-1', 'r|c|5', rel, { isTee: true }).wind, rel)
  assert.equal(step('5-1', 'r|c|5', rel, { isTee: true }).basis, 'read')
  assert.equal(step('5-2', 'r|c|5', null).wind, null)
  // With the aim line's true bearing (11 Dec), the arrow becomes a compass wind for the hole:
  // 30 deg right of an aim line pointing 100 deg true = from 130 deg true. No scene match needed.
  m = { shot: null, hole: null }
  const arrow = wind(8, 30, { referenceFrame: 'shot-relative' })
  assert.equal(step('6-1', 'r|c|6', arrow, { isTee: true, canAnchor: false, shotBearingDegTrue: 100 }).wind, arrow, 'the shot itself uses its own read')
  // The aim moving during the shot doesn't move the kept wind.
  step('6-1', 'r|c|6', arrow, { isTee: true, canAnchor: false, shotBearingDegTrue: 140 })
  // Next shot, wind box not read (the dogleg turns the line to 160 deg true): the hole's wind is used.
  let kept = step('6-2', 'r|c|6', wind(null, null, { status: 'UNKNOWN' }), { canAnchor: false, shotBearingDegTrue: 160 })
  assert.equal(kept.basis, 'same-hole')
  assert.equal(kept.wind.referenceFrame, 'compass')
  assert.equal(kept.wind.directionDegrees, 130)
  assert.equal(kept.wind.speedMph, 8)
  const { projectWindObservation } = await server.ssrLoadModule('/src/liveState/windProjection.ts')
  assert.equal(Math.round(projectWindObservation(kept.wind, 0, 160).projection.relativeFromDegrees), 330, 'from 30 deg left of the new line')
  // This shot's own read still replaces it.
  const arrow2 = wind(6, 350, { referenceFrame: 'shot-relative' })
  kept = step('6-2', 'r|c|6', arrow2, { canAnchor: false, shotBearingDegTrue: 160 })
  assert.equal(kept.wind, arrow2); assert.equal(kept.basis, 'read')
  // A 'toward' arrow is turned round first; without this shot's bearing the kept wind can't be used.
  m = { shot: null, hole: null }
  step('7-1', 'r|c|7', wind(5, 10, { referenceFrame: 'shot-relative', convention: 'toward' }), { isTee: true, canAnchor: false, shotBearingDegTrue: 350 })
  assert.equal(step('7-2', 'r|c|7', null, { canAnchor: false, shotBearingDegTrue: 20 }).wind.directionDegrees, 180)
  assert.equal(step('7-3', 'r|c|7', null, { canAnchor: false, shotBearingDegTrue: null }).wind, null)
  // Still never on a tee.
  assert.equal(step('7-x', 'r|c|7', null, { isTee: true, canAnchor: false, shotBearingDegTrue: 20 }).wind, null)
  console.log('PASS: the last wind on a hole starts the next shot until its own read; tees, new holes, old or unmatched winds never carry over.')
} finally {
  await server.close()
}
