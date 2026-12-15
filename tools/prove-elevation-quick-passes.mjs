// Proof for the quick landing-elevation passes (14 Dec 2026): the old run (every pass in full)
// against the new one (quick looks find the landing, one full pass gives the numbers), on the
// built-in courses with the fixed bag from bench-recommendation.mjs.
//
//   node tools/prove-elevation-quick-passes.mjs [courseId,courseId,...] [hole,hole,...]
globalThis.self = globalThis
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'

const vite = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
  const path = new URL(String(url), 'http://local').pathname
  try {
    return new Response(await readFile(`public${path}`), { status: 200, headers: { 'content-type': 'application/json' } })
  } catch {
    return new Response('missing', { status: 404 })
  }
}

// ---- Fixed amateur bag (about a 12 handicap), 24 shots per club over 3 sessions.
const NOW = Date.parse('2026-10-31T12:00:00Z')
const BAG = [
  // club, carry, total, carrySd, offlineSd, ballSpeed, launch, spin
  ['Driver', 235, 255, 12, 18, 150, 12, 2700],
  ['3W', 215, 232, 10, 15, 140, 12, 3500],
  ['4H', 195, 207, 9, 13, 130, 14, 4200],
  ['5i', 180, 190, 8, 11, 122, 15, 5000],
  ['6i', 170, 179, 7, 10, 117, 16.5, 5600],
  ['7i', 158, 166, 7, 9, 111, 18, 6300],
  ['8i', 146, 152, 6, 8, 105, 20, 7200],
  ['9i', 134, 139, 6, 7, 99, 23, 8000],
  ['PW', 122, 126, 5, 6, 92, 26, 8800],
  ['GW', 108, 111, 5, 6, 84, 29, 9300],
  ['SW', 92, 94, 5, 5, 76, 32, 9800],
]
// Deterministic standard-normal quantiles for 22 good shots, plus 2 mishits per club.
const Z = Array.from({ length: 22 }, (_, i) => {
  const p = (i + 0.5) / 22
  // Acklam-lite: good enough for a fixture.
  const t = Math.sqrt(-2 * Math.log(p < 0.5 ? p : 1 - p))
  const z = t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t)
  return p < 0.5 ? -z : z
})
const PERM = [5, 17, 2, 11, 20, 8, 14, 0, 19, 6, 12, 3, 16, 9, 21, 1, 13, 7, 18, 4, 10, 15]
const sessions = [0, 1, 2].map((sessionIndex) => ({
  id: `snapshot-bag-${sessionIndex}`,
  startedAt: new Date(NOW - (3 - sessionIndex) * 86400000).toISOString(),
  endedAt: new Date(NOW - (3 - sessionIndex) * 86400000 + 3600000).toISOString(),
  shots: [],
}))
BAG.forEach(([club, carry, total, carrySd, offSd, speed, launch, spin], clubIndex) => {
  const shots = Z.map((zc, i) => {
    const zo = Z[PERM[i]]
    return { carry: carry + zc * carrySd, total: total + zc * carrySd, off: zo * offSd, speed: speed + zc * 1.5 }
  })
  shots.push({ carry: carry * 0.78, total: total * 0.82, off: -offSd * 2.2, speed: speed * 0.9 })
  shots.push({ carry: carry * 0.9, total: total * 0.9, off: offSd * 2.6, speed: speed * 0.95 })
  shots.forEach((shot, i) => {
    sessions[i % 3].shots.push({
      id: `${club}-${i}`, club, included: true, enrichmentStatus: 'enriched', source: 'simread',
      capturedAt: new Date(NOW - (3 - (i % 3)) * 86400000 + clubIndex * 60000 + i * 1000).toISOString(),
      carryYards: Math.round(shot.carry * 10) / 10,
      totalYards: Math.round(shot.total * 10) / 10,
      offlineYards: Math.round(shot.off * 10) / 10,
      ballSpeedMph: Math.round(shot.speed * 10) / 10,
      launchAngleDeg: launch,
      spinRpm: spin,
    })
  })
})


try {
  const { courseRegistry } = await vite.ssrLoadModule('/src/courseGeometry/courseCatalog.ts')
  const { loadCourseHoleGeometry } = await vite.ssrLoadModule('/src/courseGeometry/courseProvider.ts')
  const { fairwayCorridorAtForwardY } = await vite.ssrLoadModule('/src/courseGeometry/geometry.ts')
  const { nextStateValueForAimCandidate } = await vite.ssrLoadModule('/src/liveCaddie/aimDecisionRanking.ts')
  const { evaluateAimLab } = await vite.ssrLoadModule('/src/liveCaddie/aimOptimization.ts')
  const { resolveClubLandingElevations, resolveLandingElevation } = await vite.ssrLoadModule('/src/pages/LiveCaddieWorker.ts')

  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const liveTarget = (hole, ball, pin) => {
    const d = dist(ball, pin)
    if (d <= 260) return pin
    const landing = Math.min(220, d * 0.65)
    const f = [(pin[0] - ball[0]) / d, (pin[1] - ball[1]) / d]
    const raw = [ball[0] + f[0] * landing, ball[1] + f[1] * landing]
    const corridor = fairwayCorridorAtForwardY(hole, raw[1])
    return corridor ? [corridor.centerRightYds, raw[1]] : raw
  }
  const spotAt = (hole, pin, yards) => {
    let best = null
    for (let y = pin[1] - yards - 50; y <= pin[1] - yards + 70; y += 1) {
      const corridor = fairwayCorridorAtForwardY(hole, y)
      if (!corridor) continue
      const p = [corridor.centerRightYds, y]
      const error = Math.abs(dist(p, pin) - yards)
      if (!best || error < best.error) best = { p, error }
    }
    return best && best.error < 6 ? best.p : null
  }

  const want = process.argv[2] ? process.argv[2].split(',') : null
  const holes = (process.argv[3] ?? '1,3,5,7,9,11,13,15,17').split(',').map(Number)
  const courses = courseRegistry.filter((c) => !want || want.includes(c.id))
  const tally = { spots: 0, terrainSpots: 0, clubDiffers: 0, lineDiffers: 0, costs: [], elevDiffs: [], elevOver1: 0, clubs: 0, oldMs: 0, newMs: 0, strokeDiffs: [] }
  const top = (list) => list.find((e) => e.decisionRank === 1) ?? null
  const value = (c) => (c ? nextStateValueForAimCandidate(c)?.expectedFutureStrokes : null)
  for (const course of courses) {
    const row = { spots: 0, oldMs: 0, newMs: 0, differs: 0 }
    for (const holeNumber of holes) {
      const hole = await loadCourseHoleGeometry(course.id, holeNumber).catch(() => null)
      const pin = hole?.markers?.pin, tee = hole?.markers?.tee
      if (!pin || !tee) continue
      const spots = [['tee', tee, 'tee'], ['150', spotAt(hole, pin, 150), 'fairway'], ['210', spotAt(hole, pin, 210), 'rough']].filter((s) => s[1])
      for (const [label, ball, surface] of spots) {
        const target = liveTarget(hole, ball, pin)
        const env = { windMph: 6, windRelativeDeg: 40, surfaceOverride: surface, shotOrigin: surface === 'tee' ? 'tee' : 'non-tee', exactPinLocalYds: pin }
        const time = (fn) => { const t = performance.now(); const out = fn(); return [performance.now() - t, out] }
        // The hole's lookup grids are built on first use; neither run is charged for them.
        evaluateAimLab(sessions, hole, ball, target, { ...env, quickLookOnly: true }, NOW)
        if (process.env.PARTS) { const [q] = time(() => evaluateAimLab(sessions, hole, ball, target, { ...env, quickLookOnly: true }, NOW)); const [f] = time(() => evaluateAimLab(sessions, hole, ball, target, env, NOW)); const [u] = time(() => evaluateAimLab(sessions, hole, ball, target, { ...env, aimScreening: false }, NOW)); console.log(`  parts ${label}: quick ${q.toFixed(0)} ms, screened full ${f.toFixed(0)} ms, unscreened ${u.toFixed(0)} ms`) }
        const [newMs, fresh] = time(() => resolveClubLandingElevations(sessions, hole, ball, target, env, NOW, undefined, true))
        const [oldMs, old] = time(() => resolveClubLandingElevations(sessions, hole, ball, target, env, NOW, undefined, false))
        tally.spots += 1; row.spots += 1; tally.oldMs += oldMs; tally.newMs += newMs; row.oldMs += oldMs; row.newMs += newMs
        if (old.some((e) => /LiDAR|heights|terrain/.test(e.landingElevationSource ?? '') && /modeled carry/.test(e.landingElevationSource ?? ''))) tally.terrainSpots += 1
        // How far each run's landing height is from the ground its own final shot comes down on.
        for (const [list, key] of [[old, 'oldOff'], [fresh, 'newOff']]) for (const e of list) {
          if (e.landingElevationDeltaFt == null || !/modeled carry/.test(e.landingElevationSource ?? '')) continue
          const at = resolveLandingElevation(hole, ball, e, env)
          if (at.deltaFt != null) (tally[key] ??= []).push(Math.abs(at.deltaFt - e.landingElevationDeltaFt))
          if (process.env.WHY && at.deltaFt != null && Math.abs(at.deltaFt - e.landingElevationDeltaFt) > 5) console.log(`  off ${key} ${course.id} h${holeNumber} ${label} ${e.club} rank ${e.decisionRank}: applied ${e.landingElevationDeltaFt.toFixed(1)} ft, its landing is at ${at.deltaFt.toFixed(1)} ft, carry ${e.modeledCarryYds.toFixed(0)}, aim ${e.bestCandidate?.aimOffsetYds}`)
        }
        tally.quickAnswers = (tally.quickAnswers ?? 0) + fresh.filter((e) => e.bestCandidate && (e.bestCandidate.screenedOnly || (e.bestCandidate.modeledSamples?.length ?? 0) < 1024)).length
        for (const o of old) {
          const n = fresh.find((e) => e.club === o.club)
          if (!n || o.landingElevationDeltaFt == null || n.landingElevationDeltaFt == null) continue
          tally.clubs += 1
          const d = Math.abs(o.landingElevationDeltaFt - n.landingElevationDeltaFt)
          tally.elevDiffs.push(d); if (d >= 1) tally.elevOver1 += 1
        }
        const a = top(old), b = top(fresh)
        if (!a || !b) continue
        const va = value(a.bestCandidate), vb = value(b.bestCandidate)
        if (va != null && vb != null) tally.strokeDiffs.push(Math.abs(va - vb))
        if (process.env.WHY && va != null && vb != null && (Math.abs(va - vb) > 0.02 || Math.abs((a.landingElevationDeltaFt ?? 0) - (old.find((e) => e.club === a.club) && fresh.find((e) => e.club === a.club)?.landingElevationDeltaFt || 0)) > 2)) console.log(`  why ${course.id} h${holeNumber} ${label}: ${a.club} old aim ${a.bestCandidate?.aimOffsetYds} elev ${a.landingElevationDeltaFt?.toFixed(1)} carry ${a.modeledCarryYds.toFixed(1)} v ${va.toFixed(3)} | new ${b.club} aim ${b.bestCandidate?.aimOffsetYds} elev ${b.landingElevationDeltaFt?.toFixed(1)} carry ${b.modeledCarryYds.toFixed(1)} v ${vb.toFixed(3)}`)
        if (a.club !== b.club) {
          tally.clubDiffers += 1; row.differs += 1
          // What the old run thought of the club the new run picked.
          const same = old.find((e) => e.club === b.club)
          const cost = value(same?.bestCandidate) - va
          tally.costs.push(cost)
          console.log(`  CLUB ${course.id} h${holeNumber} ${label}: old ${a.club} ${a.bestCandidate?.aimOffsetYds} (${va?.toFixed(3)}) new ${b.club} ${b.bestCandidate?.aimOffsetYds}; by the old run's numbers the new club costs ${cost?.toFixed(3)}; elev old ${a.landingElevationDeltaFt?.toFixed(1)} new ${b.landingElevationDeltaFt?.toFixed(1)}`)
        } else if (a.bestCandidate?.aimOffsetYds !== b.bestCandidate?.aimOffsetYds) {
          tally.lineDiffers += 1
          const sameLine = a.candidates?.find((c) => c.aimOffsetYds === b.bestCandidate?.aimOffsetYds)
          const cost = sameLine ? value(sameLine) - va : null
          if (cost != null && Number.isFinite(cost)) tally.costs.push(cost)
          console.log(`  line ${course.id} h${holeNumber} ${label}: ${a.club} old ${a.bestCandidate?.aimOffsetYds} new ${b.bestCandidate?.aimOffsetYds} cost ${cost?.toFixed(3)}`)
        }
      }
    }
    if (row.spots) console.log(`${course.id}: ${row.spots} spots, old ${(row.oldMs / row.spots / 1000).toFixed(2)} s, new ${(row.newMs / row.spots / 1000).toFixed(2)} s (${(row.oldMs / row.newMs).toFixed(2)}x), club differs ${row.differs}`)
  }
  const sorted = (list) => [...list].sort((x, y) => x - y)
  const q = (list, p) => (list.length ? sorted(list)[Math.min(list.length - 1, Math.floor(p * list.length))] : null)
  console.log(JSON.stringify({
    spots: tally.spots, terrainSpots: tally.terrainSpots, clubDiffers: tally.clubDiffers, lineDiffers: tally.lineDiffers,
    worstCost: tally.costs.length ? Math.max(...tally.costs) : 0, costs: sorted(tally.costs).map((c) => +c.toFixed(4)),
    clubs: tally.clubs, landingHeightOver1ft: tally.elevOver1, landingHeightP95Ft: q(tally.elevDiffs, 0.95), landingHeightMaxFt: q(tally.elevDiffs, 1),
    oldOwnHeightOffFt: { p50: q(tally.oldOff ?? [], 0.5), p95: q(tally.oldOff ?? [], 0.95), max: q(tally.oldOff ?? [], 1), over1: (tally.oldOff ?? []).filter((v) => v >= 1).length },
    newOwnHeightOffFt: { p50: q(tally.newOff ?? [], 0.5), p95: q(tally.newOff ?? [], 0.95), max: q(tally.newOff ?? [], 1), over1: (tally.newOff ?? []).filter((v) => v >= 1).length },
    pickStrokesDiffP95: q(tally.strokeDiffs, 0.95), pickStrokesDiffMax: q(tally.strokeDiffs, 1),
    oldSecPerSpot: +(tally.oldMs / tally.spots / 1000).toFixed(2), newSecPerSpot: +(tally.newMs / tally.spots / 1000).toFixed(2), speedup: +(tally.oldMs / tally.newMs).toFixed(2),
  }))
  // CI: a short run must agree on every club and never give a quick look as the answer.
  if (process.env.CHECK) {
    if (!tally.spots) throw new Error('no spots were played')
    if (tally.clubDiffers) throw new Error(`the club changed at ${tally.clubDiffers} spots`)
    if (tally.costs.some((cost) => cost > 0.03)) throw new Error('an aim line moved by more than 0.03 strokes')
    if (tally.quickAnswers) throw new Error('a quick look was returned as a club\'s answer')
    console.log('elevation quick passes ok')
  }
} finally {
  await vite.close()
  globalThis.fetch = realFetch
}
