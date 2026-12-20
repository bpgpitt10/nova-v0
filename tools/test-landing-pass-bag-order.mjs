// The Live Caddie worker's landing-height pass runs each club again. It must run it
// with the whole bag's shots, so a starting-bag club stays fitted around the measured
// ones (#288). Chambers Bay, 14 Dec: PW measured 99 yd, LW 38; the starting-bag GW
// (gapped at 110 from a typed 130 PW) showed 110.5 over the PW at 116 yd from the tee,
// while the same bag fitted it to 95.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})

try {
  const { evaluateAimLab, evaluateClubAimLab } = await load('/src/liveCaddie/aimOptimization.ts')
  const qb = await load('/src/lib/quickBag.ts')
  const { greywolfHole01Geometry: hole } = await load('/src/courseGeometry/greywolfHole01.ts')

  const now = Date.parse('2026-12-15T01:00:00Z')
  const bag = ['Driver', '3W', '3H', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW']
  const quickBag = qb.buildQuickBagPrior({ version: 1, handicap: 8.7, handed: 'right', savedAt: '2026-12-15T00:40:41Z', clubs: bag,
    anchors: { Driver: { carryYds: 240, shape: 'neutral' }, '7i': { carryYds: 165, shape: 'neutral' }, PW: { carryYds: 130, shape: 'neutral' } },
    rescale: { at: '2026-12-15T00:40:41Z', clubs: ['LW', 'PW'], choice: 'leave' } })
  assert.equal(quickBag.clubs.find((c) => c.club === 'GW').carryYds, 110, 'fixture: GW gapped at 110')

  const range = [['PW', 99, 98, 27, 9000], ['LW', 38, 52, 40, 9800]]
  const shots = range.flatMap(([club, carry, speed, vla, spin]) => Array.from({ length: 13 }, (_, i) => ({
    id: `${club}-${i}`, club, included: true, enrichmentStatus: 'enriched', source: 'simread',
    capturedAt: new Date(now - 3600000 + i * 1000).toISOString(),
    carryYards: carry + ((i % 3) - 1) * 2, totalYards: carry + 4 + ((i % 3) - 1) * 2, offlineYards: (i % 5) - 2,
    ballSpeedMph: speed, launchAngleDeg: vla, spinRpm: spin,
  })))
  const sessions = [{ id: 'range', startedAt: new Date(now - 3700000).toISOString(), endedAt: new Date(now - 3500000).toISOString(), shots }]
  const tee = hole.markers.tee
  const target = [tee[0], tee[1] + 116]
  const environment = { quickBag, shotOrigin: 'tee', surfaceOverride: 'tee', elevationDeltaFt: 6 }

  const whole = Object.fromEntries(evaluateAimLab(sessions, hole, tee, target, environment, now).map((e) => [e.club, e]))
  assert.ok(whole.GW.stockCarryYds < whole.PW.stockCarryYds - 3, `whole bag: GW ${whole.GW.stockCarryYds} under PW ${whole.PW.stockCarryYds}`)

  // The landing-height pass: one club at a time, same numbers as the whole-bag run.
  for (const club of ['GW', 'SW', 'PW', '9i']) {
    const alone = evaluateClubAimLab(sessions, hole, tee, target, environment, now, club)
    assert.ok(alone, club)
    assert.equal(alone.stockCarryYds, whole[club].stockCarryYds, `${club} stock`)
    assert.ok(Math.abs(alone.modeledCarryYds - whole[club].modeledCarryYds) < 1e-9, `${club} modeled ${alone.modeledCarryYds} vs ${whole[club].modeledCarryYds}`)
  }
  const gw = evaluateClubAimLab(sessions, hole, tee, target, environment, now, 'GW')
  const pw = evaluateClubAimLab(sessions, hole, tee, target, environment, now, 'PW')
  assert.ok(gw.modeledCarryYds < pw.modeledCarryYds, `GW ${gw.modeledCarryYds} carries less than PW ${pw.modeledCarryYds}`)

  // What the worker used to do: only GW's own shots (none), so the fit was lost.
  const gwOnly = sessions.map((s) => ({ ...s, shots: s.shots.filter((shot) => shot.club === 'GW') }))
  const old = evaluateAimLab(gwOnly, hole, tee, target, environment, now).find((e) => e.club === 'GW')
  assert.equal(old.stockCarryYds, 110, 'the old pass ran GW on its typed gap')

  // The worker runs the pass through evaluateClubAimLab with the full sessions.
  const worker = await readFile(new URL('../src/pages/LiveCaddieWorker.ts', import.meta.url), 'utf8')
  assert.ok(!/sessionsForClub/.test(worker), 'no per-club session filter in the worker')
  assert.ok(/evaluateClubAimLab\(\s*sessions,/.test(worker), 'landing pass gets every session')

  console.log('landing-height pass: starting-bag clubs keep their fit around measured clubs')
} finally {
  if (server) await server.close()
}
