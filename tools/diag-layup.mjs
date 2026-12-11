// One-off (11 Dec): why do long clubs carry so much "disaster" on Calusa Pines?
// Runs the real recommender on coach's tee spots (round 193) with a stand-in bag sized to his
// carries, and prints where each club's shots end up, and where the disaster shots land.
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
  const runtime = await vite.ssrLoadModule('/src/courseGeometry/runtimeCourses.ts')
  const { loadCourseHoleGeometry } = await vite.ssrLoadModule('/src/courseGeometry/courseProvider.ts')
  const { evaluateAimLab } = await vite.ssrLoadModule('/src/liveCaddie/aimOptimization.ts')
  const { nextStateValueForAimCandidate } = await vite.ssrLoadModule('/src/liveCaddie/aimDecisionRanking.ts')
  const { buildQuickBagPrior } = await vite.ssrLoadModule('/src/lib/quickBag.ts')
  const { fairwayCorridorAtForwardY } = await vite.ssrLoadModule('/src/courseGeometry/geometry.ts')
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
    { slug: 'calusa-pines', course_id: 'calusa-pines-golf-club-naples-florida-usa', name: 'Calusa Pines Golf Club', location: 'Naples, Florida, USA',
      gspro_aliases: ['Calusa_Pines_GSP'], package_url: `${store}/calusa-pines/course-v1.json`, lidar: true,
      hole_headings: [161.8, 339.66, 275.86, 187.1, 112, 63.65, 358.84, 6.62, 267.86, 87.2, 110.06, 193.44, 234.96, 67.38, 3.98, 234.54, 201.8, 328.57] },
  ])
  const bag = buildQuickBagPrior({ version: 1, handicap: 12, handed: 'right', savedAt: '2026-12-10T00:00:00Z',
    anchors: { Driver: { carryYds: 219, shape: 'neutral' }, '7i': { carryYds: 166, shape: 'neutral' }, PW: { carryYds: 112, shape: 'neutral' } },
    clubs: ['Driver', '3W', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW'] })
  const C = 'calusa-pines-golf-club-naples-florida-usa'
  // hole, ball (hole-local yards from the decision's state), live pick
  const bag2 = buildQuickBagPrior({ version: 1, handicap: 12, handed: 'right', savedAt: '2026-12-10T00:00:00Z',
    anchors: { Driver: { carryYds: 219, shape: 'neutral' }, '7i': { carryYds: 172, shape: 'neutral' }, PW: { carryYds: 117, shape: 'neutral' } },
    clubs: ['Driver', '3W', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW'] })
  const spots = [
    [16, [-4.67, -0.81], 'GW (6i/7i/8i at 50-73% disaster)', 165, bag2],
    [16, [-4.67, -0.81], 'pin 165, 40 ft downhill', 165, bag, { elevationDeltaFt: -40 }],
    [16, [-4.67, -0.81], 'pin 165, 10 mph behind', 165, bag, { windMph: 10, windRelativeDeg: 0 }],
    [16, [-4.67, -0.81], 'pin 165, 10 mph into', 165, bag, { windMph: 10, windRelativeDeg: 180 }],
    [16, [-4.67, -0.81], 'map pin'],
    [4, [-3.77, 8.55], '5i (Driver 17% disaster)'],
    [10, [6.36, 36.20], '5i (Driver 16%)'],
    [17, [2.66, 20.25], '5i (Driver 10%)'],
    [1, [5.46, 25.17], '5i'],
    [13, [-20.95, 39.83], '8i on a 465'],
  ]
  const NOW = Date.parse('2026-12-11T12:00:00Z')
  const pct = (n, of) => `${Math.round((n / Math.max(1, of)) * 100)}%`
  for (const [holeNumber, ball, picked, pinYds, bagOverride, envExtra] of spots) {
    const hole = await loadCourseHoleGeometry(C, holeNumber)
    const mapPin = hole.markers.pin
    const md = Math.hypot(mapPin[0] - ball[0], mapPin[1] - ball[1])
    const pin = pinYds ? [ball[0] + (mapPin[0] - ball[0]) * pinYds / md, ball[1] + (mapPin[1] - ball[1]) * pinYds / md] : mapPin
    const useBag = bagOverride ?? bag
    if (pinYds) {
      // what lies along the line, every 3 yd from 140 to 200
      const { classifyPoint: classifyCoursePoint } = await vite.ssrLoadModule("/src/courseGeometry/geometry.ts")
      const line = []
      for (let y = 140; y <= 200; y += 3) {
        const pt = [ball[0] + (mapPin[0] - ball[0]) * y / md, ball[1] + (mapPin[1] - ball[1]) * y / md]
        const k = classifyCoursePoint ? classifyCoursePoint(hole, pt) : null
        line.push(`${y}:${k?.kind ?? k ?? '?'}`)
      }
      console.log(`    along the line: ${line.join(' ')}`)
    }
    const fwd = [(pin[0] - ball[0]), (pin[1] - ball[1])]
    const toPin = Math.hypot(...fwd)
    const u = [fwd[0] / toPin, fwd[1] / toPin]
    const kinds = {}
    for (const s of hole.surfaces) kinds[s.kind] = (kinds[s.kind] ?? 0) + s.polygons.length
    console.log(`\n=== Calusa ${holeNumber}, tee, ${Math.round(toPin)} yd to the map's pin. Live pick ${picked}`)
    console.log(`    surfaces ${JSON.stringify(kinds)} availability ${JSON.stringify(hole.availability)}`)
    const evals = evaluateAimLab([], hole, ball, liveTarget(hole, ball, pin), {
      windMph: 0, windRelativeDeg: 0, surfaceOverride: 'tee', shotOrigin: 'tee', exactPinLocalYds: pin, quickBag: useBag, ...(envExtra ?? {}),
    }, NOW)
    for (const e of [...evals].sort((a, b) => (a.decisionRank ?? 99) - (b.decisionRank ?? 99))) {
      const best = e.bestCandidate
      if (!best) continue
      const samples = best.modeledSamples ?? []
      const lands = {}
      const bad = { n: 0, along: 0, side: 0, w: 0 }
      for (const s of samples) {
        const k = s.kind?.kind ?? s.kind ?? '?'
        const w = s.weight ?? 1
        lands[k] = (lands[k] ?? 0) + w
        if (k === 'water' || k === 'penalty') {
          const v = [s.landing[0] - ball[0], s.landing[1] - ball[1]]
          bad.n += 1; bad.w += w; bad.along += (v[0] * u[0] + v[1] * u[1]) * w; bad.side += (v[0] * u[1] - v[1] * u[0]) * w
        }
      }
      const total = Object.values(lands).reduce((a, b) => a + b, 0)
      const land = Object.entries(lands).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${pct(n, total)}`).join(', ')
      const risk = best.riskProfile
      const badText = bad.w > 0 ? `  disaster lands avg ${Math.round(bad.along / bad.w)} yd out, ${Math.round(bad.side / bad.w)} yd ${bad.side > 0 ? 'right' : 'left'}` : ''
      console.log(`    #${String(e.decisionRank ?? '-').padStart(2)} ${e.club.padEnd(6)} ${nextStateValueForAimCandidate(best)?.expectedFutureStrokes?.toFixed(3)} carry ${Math.round(e.modeledCarryYds)} total ${Math.round(e.expectedTotalYds ?? NaN)} rel ${e.greenRelease ? JSON.stringify(e.greenRelease).slice(0,80) : '-'} side-sigma ${e.lateralSigmaYds?.toFixed(1)} carry-sigma ${e.carrySigmaYds?.toFixed(1)} aim ${best.aimOffsetYds} disaster ${risk ? pct(risk.catastrophe, 1) : '?'} | ${land}${badText}`)
    }
  }
} finally {
  await vite.close()
}
