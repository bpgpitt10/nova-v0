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
try {
  const catalog = await vite.ssrLoadModule('/src/courseGeometry/courseCatalog.ts')
  const runtime = await vite.ssrLoadModule('/src/courseGeometry/runtimeCourses.ts')
  const { loadCourseHoleGeometry } = await vite.ssrLoadModule('/src/courseGeometry/courseProvider.ts')
  const { evaluateAimLab } = await vite.ssrLoadModule('/src/liveCaddie/aimOptimization.ts')
  const { nextStateValueForAimCandidate } = await vite.ssrLoadModule('/src/liveCaddie/aimDecisionRanking.ts')
  const { buildQuickBagPrior } = await vite.ssrLoadModule('/src/lib/quickBag.ts')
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
    { slug: 'big-met', course_id: 'big-met-golf-course-fairview-park-ohio-usa', name: 'Big Met Golf Course', location: 'Fairview Park, Ohio, USA', gspro_aliases: ['BigMetGC_GSP'], package_url: `${store}/big-met/course-v1.json`, lidar: true, hole_headings: null },
    { slug: 'true-blue-golf-club', course_id: 'true-blue-golf-club-pawleys-island-sc', name: 'True Blue Golf Club', location: 'Pawleys Island, SC', gspro_aliases: ['trueblue_gsp'], package_url: `${store}/true-blue-golf-club/course-v1.json`, lidar: true, hole_headings: null },
  ])
  const bag = (driver, seven, wedge, clubs) => buildQuickBagPrior({ version: 1, handicap: 15, handed: 'right', savedAt: '2026-11-30T00:00:00Z',
    anchors: { Driver: { carryYds: driver, shape: 'neutral' }, '7i': { carryYds: seven, shape: 'neutral' }, PW: { carryYds: wedge, shape: 'neutral' } }, clubs })
  const bags = {
    short: bag(205, 145, 110, ['Driver', '3W', '3H', '5H', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW']),
    medium: bag(240, 165, 120, ['Driver', '3W', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW']),
  }
  const BIG = 'big-met-golf-course-fairview-park-ohio-usa', BLUE = 'true-blue-golf-club-pawleys-island-sc'
  // course, hole, surface, recorded yards to the pin, ball (hole-local yards; null = the tee), bag, what Looper picked, note
  const spots = [
    [BIG, 9, 'rough', 161, [14.9, 204.6], 'short', 'LW', 'wrong: 5H rated a stroke worse'],
    [BIG, 14, 'fairway', 196, [-69.5, 220.3], 'short', 'GW', 'wrong'],
    [BIG, 2, 'tee', 333, [-2.1, -3.8], 'short', '7i', 'wrong'],
    [BIG, 7, 'tee', 438, [-3.0, -2.1], 'short', '7i', 'wrong'],
    [BIG, 13, 'tee', 432, [-12.2, -13.5], 'short', '7i', 'wrong'],
    [BIG, 13, 'rough', 227, [79.7, 204.6], 'short', '7i', 'KEEP: the layup looked right'],
    [BLUE, 5, 'rough', 175, [3.4, 246.0], 'medium', 'LW', 'wrong'],
    [BLUE, 6, 'fairway', 198, [-97.7, 179.4], 'medium', '8i', 'wrong'],
    [BLUE, 8, 'tee', 284, [-27.2, 28.7], 'medium', '4H', 'wrong'],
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
  }
} finally {
  await vite.close()
}
