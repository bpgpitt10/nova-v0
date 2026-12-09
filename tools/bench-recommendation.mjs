// How long one recommendation takes, and where the time goes. Same bag and spots as
// snapshot-live-recommendations.mjs. Node is roughly as fast as the browser's worker here.
//
//   node tools/bench-recommendation.mjs [courseId] [hole,hole,...]
//   node --cpu-prof --cpu-prof-dir=/tmp/prof tools/bench-recommendation.mjs   (for the breakdown)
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
  const { evaluateAimLab } = await vite.ssrLoadModule('/src/liveCaddie/aimOptimization.ts')
  const { nextStateValueForAimCandidate } = await vite.ssrLoadModule('/src/liveCaddie/aimDecisionRanking.ts')

  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
  // Mirrors LiveCaddiePage chooseLiveLandingTarget.
  const liveTarget = (hole, ball, pin) => {
    const d = dist(ball, pin)
    if (d <= 260) return pin
    const landing = Math.min(220, d * 0.65)
    const f = [(pin[0] - ball[0]) / d, (pin[1] - ball[1]) / d]
    const raw = [ball[0] + f[0] * landing, ball[1] + f[1] * landing]
    const corridor = fairwayCorridorAtForwardY(hole, raw[1])
    return corridor ? [corridor.centerRightYds, raw[1]] : raw
  }
  const approachSpot = (hole, pin) => {
    let best = null
    for (let y = pin[1] - 200; y <= pin[1] - 80; y += 1) {
      const corridor = fairwayCorridorAtForwardY(hole, y)
      if (!corridor) continue
      const p = [corridor.centerRightYds, y]
      const error = Math.abs(dist(p, pin) - 150)
      if (!best || error < best.error) best = { p, error }
    }
    return best && best.error < 6 ? best.p : null
  }

  const want = process.argv[2] ?? null
  const holes = (process.argv[3] ?? '1,2,3,4,5,6').split(',').map(Number)
  const course = courseRegistry.find((c) => c.id === want) ?? courseRegistry[0]
  const rows = []
  const tally = { spots: 0, topDiffers: 0, topClubDiffers: 0, clubs: 0, clubLineDiffers: 0, costs: [], topCosts: [], fullMs: 0, fastMs: 0 }
  for (const holeNumber of holes) {
    const hole = await loadCourseHoleGeometry(course.id, holeNumber).catch(() => null)
    const pin = hole?.markers?.pin, tee = hole?.markers?.tee
    if (!pin || !tee) continue
    const spots = [['tee', tee, 'tee'], ['approach', approachSpot(hole, pin), 'fairway']].filter((s) => s[1])
    for (const [label, ball, surface] of spots) {
      const target = liveTarget(hole, ball, pin)
      const env = { windMph: 6, windRelativeDeg: 40, surfaceOverride: surface, shotOrigin: surface === 'tee' ? 'tee' : 'non-tee', exactPinLocalYds: pin }
      const time = (fn) => { const t = performance.now(); const out = fn(); return [performance.now() - t, out] }
      // First call on this hole: includes building its lookup grids (and, on the first row, a cold JIT), as a fresh worker pays every time.
      evaluateAimLab(sessions, hole, ball, target, env, NOW)
      const [fullMs, evaluations] = time(() => evaluateAimLab(sessions, hole, ball, target, { ...env, aimScreening: false }, NOW))
      const [fastMs, fast] = time(() => evaluateAimLab(sessions, hole, ball, target, env, NOW))
      const pick = (list) => { const top = list.find((e) => e.decisionRank === 1); return top ? `${top.club} ${top.bestCandidate?.aimOffsetYds}` : '-' }
      const clubs = evaluations.filter((e) => (e.candidates?.length ?? 0) > 0)
      const lines = clubs.reduce((n, e) => n + e.candidates.length, 0)
      const one = clubs[Math.floor(clubs.length / 2)]?.club
      const [oneMs] = one ? time(() => evaluateAimLab(sessions.map((s) => ({ ...s, shots: s.shots.filter((x) => x.club === one) })), hole, ball, target, env, NOW)) : [0]
      // Per club: does the two-pass run choose the same line as the full run, and if not, what does it cost?
      for (const full of evaluations) {
        const quick = fast.find((e) => e.club === full.club)
        if (!full.bestCandidate || !quick?.bestCandidate) continue
        tally.clubs += 1
        if (full.bestCandidate.aimOffsetYds !== quick.bestCandidate.aimOffsetYds) {
          tally.clubLineDiffers += 1
          // What the full run thought of the line the two-pass run chose.
          const same = full.candidates.find((c) => c.aimOffsetYds === quick.bestCandidate.aimOffsetYds)
          const v = (c) => nextStateValueForAimCandidate(c)?.expectedFutureStrokes
          const cost = same ? v(same) - v(full.bestCandidate) : null
          if (cost != null && Number.isFinite(cost)) { tally.costs.push(cost); if (full.decisionRank === 1) tally.topCosts.push(cost) }
        }
      }
      tally.spots += 1
      if (pick(evaluations) !== pick(fast)) tally.topDiffers += 1
      if (evaluations.find((e) => e.decisionRank === 1)?.club !== fast.find((e) => e.decisionRank === 1)?.club) tally.topClubDiffers += 1
      tally.fullMs += fullMs; tally.fastMs += fastMs
      rows.push({ hole: holeNumber, from: label, yds: Math.round(dist(ball, pin)), clubs: clubs.length, lines, shots: lines * 2048, fullMs: Math.round(fullMs), fastMs: Math.round(fastMs), pick: pick(evaluations), fastPick: pick(fast), same: pick(evaluations) === pick(fast) })
    }
  }
  console.log(course.id)
  if (!process.env.QUIET) console.table(rows)
  const worst = (list) => (list.length ? Math.max(...list).toFixed(3) : '0')
  console.log(JSON.stringify({ course: course.id, spots: tally.spots, topPickDiffers: tally.topDiffers, topClubDiffers: tally.topClubDiffers, clubs: tally.clubs, clubLineDiffers: tally.clubLineDiffers,
    worstCostStrokes: worst(tally.costs), worstTopCostStrokes: worst(tally.topCosts), fullMs: Math.round(tally.fullMs), fastMs: Math.round(tally.fastMs) }))
  // The two passes must agree with the full run: same club, and a different line only inside the
  // caddie's own toss-up band (0.015 strokes, aimDecisionRanking).
  if (tally.topClubDiffers > 0 || Math.max(0, ...tally.topCosts) >= 0.015) { console.error('two-pass pick differs from the full run'); process.exitCode = 1 }
} finally {
  await vite.close()
}
