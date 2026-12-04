// One-off (2 Dec): why does Live Caddie rate the long club so far behind a wedge on these spots?
// Runs the real recommender on course spots from claude/layup-bias-handoff-2026-12-01.md with a
// starting bag, with and without the tree check, and prints where each club's shots end up.
// Bags are round-number stand-ins (short, medium, long hitter): no player data.
import { createServer } from 'vite'

const vite = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const text = String(url)
  if (/^https?:/.test(text)) return realFetch(url, init)
  const { readFile } = await import('node:fs/promises')
  try { return new Response(await readFile(`public${new URL(text, 'http://local').pathname}`), { status: 200, headers: { 'content-type': 'application/json' } }) }
  catch { return new Response('missing', { status: 404 }) }
}
globalThis.self = { postMessage: () => {} }
const workerReady = vite.ssrLoadModule('/src/pages/LiveCaddieWorker.ts')
try {
  await workerReady
  const catalog = await vite.ssrLoadModule('/src/courseGeometry/courseCatalog.ts')
  const runtime = await vite.ssrLoadModule('/src/courseGeometry/runtimeCourses.ts')
  const { loadCourseHoleGeometry } = await vite.ssrLoadModule('/src/courseGeometry/courseProvider.ts')
  const { evaluateAimLab } = await vite.ssrLoadModule('/src/liveCaddie/aimOptimization.ts')
  const { nextStateValueForAimCandidate } = await vite.ssrLoadModule('/src/liveCaddie/aimDecisionRanking.ts')
  const { buildQuickBagPrior } = await vite.ssrLoadModule('/src/lib/quickBag.ts')
  const runtimeTerrainHeight = null
  const { fairwayCorridorAtForwardY } = await vite.ssrLoadModule('/src/courseGeometry/geometry.ts')
  // Mirrors LiveCaddiePage chooseLiveLandingTarget (as tools/snapshot-live-recommendations.mjs does).
  const liveTarget = (hole, ball, pin) => {
    const d = Math.hypot(pin[0] - ball[0], pin[1] - ball[1])
    if (d <= 260) return pin
    const landing = Math.min(220, d * 0.65)
    const f = [(pin[0] - ball[0]) / d, (pin[1] - ball[1]) / d]
    const raw = [ball[0] + f[0] * landing, ball[1] + f[1] * landing]
    const corridor = fairwayCorridorAtForwardY(hole, raw[1])
    return corridor ? [corridor.centerRightYds, raw[1]] : raw
  }
  const store = 'https://kdjfdchzfemjpmaqpobn.supabase.co/storage/v1/object/public/course-packages'
  runtime.applyLoadedCourseRows([
    { slug: 'sea-island-seaside', course_id: 'sea-island-seaside-course-st-simons-island-ga', name: 'Sea Island Seaside Course', location: 'St. Simons Island, GA', gspro_aliases: ['Sea Island Seaside Course', 'Seaside Course', 'seaside_gsp'], package_url: `${store}/sea-island-seaside/course-v1.json`, lidar: true, hole_headings: null },
  ])
  const bag = (driver, seven, wedge, clubs) => buildQuickBagPrior({ version: 1, handicap: 15, handed: 'right', savedAt: '2026-11-30T00:00:00Z',
    anchors: { Driver: { carryYds: driver, shape: 'neutral' }, '7i': { carryYds: seven, shape: 'neutral' }, PW: { carryYds: wedge, shape: 'neutral' } }, clubs })
  const bags = {
    neil: bag(250, 165, 140, ['Driver', '3W', '3H', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'AW', 'GW', 'SW', 'LW']),
  }
  const SEA = 'sea-island-seaside-course-st-simons-island-ga'
  const spots = [
    [SEA, 6, 'tee', 166, [-4.9, 14.1], 'neil', 'LW', '3.41 strokes'],
    [SEA, 3, 'tee', 200, [-0.65, -10.4], 'neil', 'PW', ''],
    [SEA, 17, 'tee', 174, [-2.3, 16.7], 'neil', 'GW', ''],
    [SEA, 12, 'tee', 208, [-0.6, -1.3], 'neil', '9i', ''],
    [SEA, 7, 'tee', 526, [-1.5, 49.6], 'neil', 'PW', ''],
    [SEA, 13, 'tee', 392, [-2.07, -9.85], 'neil', '6i aim +97', ''],
    [SEA, 9, 'tee', 416, [0.78, -7.38], 'neil', 'GW', ''],
    [SEA, 18, 'tee', 441, [-3.0, 30.8], 'neil', '3W', ''],
  ]
  const NOW = Date.parse('2026-12-01T12:00:00Z')
  const pct = (n, of) => `${Math.round((n / Math.max(1, of)) * 100)}%`.padStart(4)
  for (const [courseId, holeNumber, surface, recordedPin, ball, bagName, picked, note] of spots) {
    const hole = await loadCourseHoleGeometry(courseId, holeNumber)
    const pin = hole.markers.pin
    const toPin = Math.hypot(pin[0] - ball[0], pin[1] - ball[1])
    const kinds = {}
    for (const s of hole.surfaces) kinds[s.kind] = (kinds[s.kind] ?? 0) + s.polygons.length
    const contexts = {}
    for (const c of hole.contextLayers ?? []) contexts[c.kind ?? c.type ?? '?'] = (contexts[c.kind ?? c.type ?? '?'] ?? 0) + (c.polygons?.length ?? 1)
    const feats = {}
    for (const f of hole.mapFeatures ?? []) feats[f.kind ?? f.type ?? '?'] = (feats[f.kind ?? f.type ?? '?'] ?? 0) + 1
    console.log(`\n=== ${catalog.getCourseCatalogEntry(courseId).name} hole ${holeNumber}, ${surface}, ${recordedPin} yd recorded (${Math.round(toPin)} yd to the map's pin). Looper picked ${picked}. ${note}`)
    const z = (pt) => { try { return hole.terrain ? (runtimeTerrainHeight ? runtimeTerrainHeight(hole.terrain, pt) : null) : null } catch { return null } }
    console.log(`    map pin ${JSON.stringify(pin.map((v) => Math.round(v * 10) / 10))} terrainKeys ${Object.keys(hole.terrain ?? {}).slice(0, 8)}`)
    console.log(`    surfaces ${JSON.stringify(kinds)} context ${JSON.stringify(contexts)} features ${JSON.stringify(feats)} availability ${JSON.stringify(hole.availability)}`)
    const run = (skipFlightCheck) => evaluateAimLab([], hole, ball, liveTarget(hole, ball, pin), {
      windMph: 0, windRelativeDeg: 0, surfaceOverride: surface, shotOrigin: surface === 'tee' ? 'tee' : 'non-tee', exactPinLocalYds: pin,
      quickBag: bags[bagName],
    }, NOW)
    const withTrees = run(false), noTrees = withTrees
    const row = (e) => {
      const best = e.bestCandidate
      if (!best) return null
      const samples = best.modeledSamples ?? []
      const tags = { early: 0, mid: 0, late: 0 }
      const lands = {}
      for (const s of samples) {
        if (s.flightTag) tags[s.flightTag.replace('trees-', '')] += 1
        const k = s.kind?.kind ?? s.kind ?? '?'
        lands[k] = (lands[k] ?? 0) + 1
      }
      const carry = samples.reduce((sum, s) => sum + Math.hypot(s.carryLanding[0] - ball[0], s.carryLanding[1] - ball[1]), 0) / Math.max(1, samples.length)
      return { club: e.club, rank: e.decisionRank, strokes: nextStateValueForAimCandidate(best)?.expectedFutureStrokes, aim: best.aimOffsetYds, carry, n: samples.length, tags, lands }
    }
    const off = new Map(noTrees.map((e) => [e.club, row(e)]))
    for (const e of [...withTrees].sort((a, b) => (a.decisionRank ?? 99) - (b.decisionRank ?? 99))) {
      const r = row(e); if (!r) continue
      const o = off.get(e.club)
      const land = Object.entries(r.lands).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${pct(n, r.n).trim()}`).join(', ')
      console.log(`    #${String(r.rank ?? '-').padStart(2)} ${r.club.padEnd(6)} ${r.strokes?.toFixed(2)} strokes  carry ${Math.round(r.carry)}  aim ${r.aim}  trees: early${pct(r.tags.early, r.n)} mid${pct(r.tags.mid, r.n)} late${pct(r.tags.late, r.n)}  lands: ${land}`)
    }
    const top = (list) => list.find((e) => e.decisionRank === 1)?.club
    console.log(`    NEW PICK: ${top(withTrees)}   (live pick was ${picked})`)
    // The live worker path: landing elevation re-solve, with and without the green's 1-yd heights.
    const { loadCourseGreenDetail, sampleCourseGreenElevation } = await vite.ssrLoadModule('/src/courseGeometry/courseGreenDetail.ts')
    const { estimateGreywolfTerrain } = await vite.ssrLoadModule('/src/courseGeometry/lidar.ts')
    const gd = await loadCourseGreenDetail('sea-island-seaside', holeNumber)
    const tz = estimateGreywolfTerrain(hole, ball), pz = estimateGreywolfTerrain(hole, pin)
    const gpz = gd ? sampleCourseGreenElevation(gd, pin) : null
    console.log(`    heights: ball ${tz?.elevationFt?.toFixed(1)} (${tz?.source})  pin terrain ${pz?.elevationFt?.toFixed(1)}  pin green-detail ${gpz?.toFixed(1)}  green-detail loaded ${Boolean(gd)}`)
    for (const [label, withGreen] of [['worker, no green heights', false], ['worker, green heights', true]]) {
      const out = await new Promise((resolve) => {
        globalThis.self.postMessage = resolve
        globalThis.self.onmessage({ data: { sessions: [], hole, ball, target: liveTarget(hole, ball, pin), nowMs: NOW,
          environment: { quickBag: bags[bagName], windMph: 0, windRelativeDeg: 0, elevationDeltaFt: pz && tz ? pz.elevationFt - tz.elevationFt : null,
            elevationSource: 'target terrain', airAltitudeFt: 0, surfaceOverride: surface, shotOrigin: surface === 'tee' ? 'tee' : 'non-tee',
            exactPinLocalYds: pin, greenDetail: withGreen ? gd : null } } })
      })
      const ev = (out.evaluations ?? []).slice().sort((a, b) => (a.decisionRank ?? 99) - (b.decisionRank ?? 99)).slice(0, 5)
      console.log(`    ${label}: ` + ev.map((e) => `${e.club} ${nextStateValueForAimCandidate(e.bestCandidate)?.expectedFutureStrokes?.toFixed(2)} aim ${e.bestCandidate?.aimOffsetYds} dz ${e.landingElevation?.deltaFt?.toFixed?.(1) ?? e.bestCandidate?.environment?.elevationDeltaFt ?? '?'}`).join(' | ') + (out.error ? ' ERROR ' + out.error : ''))
    }
  }
} finally {
  await vite.close()
}
