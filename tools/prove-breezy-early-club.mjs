// Breezy tee shots (14 Dec 2026): before GSPro's wind is read, can Looper already know the club?
// The check (breezyEarlyClub.ts): coarse looks at the whole bag at the top of the Breezy band (10 mph)
// from 4 directions. When all 4 pick the same club, is that the club the full engine picks at the real wind, whatever
// it turns out to be (5 to 10 mph, any direction)? Fixed bag from bench-recommendation.mjs.
//
//   node tools/prove-breezy-early-club.mjs [courseId,...] [hole,...]     CHECK=1 for CI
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
  const { resolveClubLandingElevations } = await vite.ssrLoadModule('/src/pages/LiveCaddieWorker.ts')
  const { topClubOf, BREEZY_CHECK_WINDS, BREEZY_CHECK_KEEP_ONE_IN, BREEZY_CHECK_MPH } = await vite.ssrLoadModule('/src/liveCaddie/breezyEarlyClub.ts')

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
  // The real wind: the top of the band from 8 directions between the check's, the bottom from 4.
  const TRUTH = [
    ...[22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5].map((deg) => [10, deg]),
    ...[22.5, 112.5, 202.5, 292.5].map((deg) => [5, deg]),
  ]
  const want = process.argv[2] ? process.argv[2].split(',') : null
  const holes = (process.argv[3] ?? Array.from({ length: 18 }, (_, i) => i + 1).join(',')).split(',').map(Number)
  // Coarseness settings to compare (1 shot in K); the shipped one is BREEZY_CHECK_KEEP_ONE_IN.
  // The shipped directions, or 8 (every 45 degrees) with WINDS=8 to compare.
  const CHECK_DEGS = process.env.WINDS === '8' ? [0, 45, 90, 135, 180, 225, 270, 315] : BREEZY_CHECK_WINDS.map(([, deg]) => deg)
  const KEEPS = (process.env.KEEPS ?? String(BREEZY_CHECK_KEEP_ONE_IN)).split(',').map(Number)
  const courses = courseRegistry.filter((c) => !want || want.includes(c.id))
  const value = (c) => (c ? nextStateValueForAimCandidate(c)?.expectedFutureStrokes : null)
  const stats = Object.fromEntries(KEEPS.map((k) => [k, { early: 0, wrong: 0, wrongRuns: 0, costs: [], ms: 0, byPar: {} }]))
  let tees = 0, fullMs = 0, fullRuns = 0, runs = 0
  for (const course of courses) {
    for (const holeNumber of holes) {
      const hole = await loadCourseHoleGeometry(course.id, holeNumber).catch(() => null)
      const pin = hole?.markers?.pin, tee = hole?.markers?.tee
      if (!pin || !tee) continue
      const target = liveTarget(hole, tee, pin)
      const base = { surfaceOverride: 'tee', shotOrigin: 'tee', exactPinLocalYds: pin }
      const par = hole.par ?? (dist(tee, pin) < 250 ? 3 : dist(tee, pin) < 480 ? 4 : 5)
      // Warm the hole's grids (a fresh worker pays this either way).
      resolveClubLandingElevations(sessions, hole, tee, target, { ...base, windMph: 0, windRelativeDeg: 0, quickLookOnly: true }, NOW, undefined, true)
      tees += 1
      const teeLog = { course: course.id, hole: holeNumber, par }
      const early = {}
      for (const k of KEEPS) {
        // Every check wind's top club once; the 8-wind and 4-wind checks are both read from them.
        const start = performance.now()
        const tops = new Map(CHECK_DEGS.map((deg) => [deg, topClubOf(
          resolveClubLandingElevations(sessions, hole, tee, target, { ...base, windMph: BREEZY_CHECK_MPH, windRelativeDeg: deg }, NOW, undefined, true, k))]))
        stats[k].ms += performance.now() - start
        const agree = (degs) => { const c = degs.map((d) => tops.get(d)); return c[0] && c.every((x) => x === c[0]) ? c[0] : null }
        const club = agree(CHECK_DEGS)
        early[k] = club ? { club } : null
        ;(teeLog.tops ??= {})[k] = Object.fromEntries(tops)
        ;(teeLog.ms ??= {})[k] = Math.round(performance.now() - start)
        const row = (stats[k].byPar[par] ??= { tees: 0, early: 0, wrong: 0 })
        row.tees += 1
        if (early[k]) { stats[k].early += 1; row.early += 1 }
      }
      const anyTops = KEEPS.some((k) => Object.values(teeLog.tops[k]).some(Boolean) && new Set(Object.values(teeLog.tops[k])).size <= 2)
      if (!KEEPS.some((k) => early[k]) && !(process.env.TEELOG && anyTops)) { if (process.env.TEELOG) console.log('TEE ' + JSON.stringify(teeLog)); continue }
      const truth = TRUTH.map(([mph, deg]) => {
        const start = performance.now()
        const full = resolveClubLandingElevations(sessions, hole, tee, target, { ...base, windMph: mph, windRelativeDeg: deg }, NOW, undefined, true)
        fullMs += performance.now() - start; fullRuns += 1
        return { mph, deg, full }
      })
      if (process.env.TEELOG) {
        teeLog.truth = truth.map(({ mph, deg, full }) => ({ mph, deg, top: full.find((e) => e.decisionRank === 1)?.club ?? null,
          v: Object.fromEntries(full.filter((e) => e.bestCandidate).map((e) => [e.club, +value(e.bestCandidate).toFixed(4)])) }))
        console.log('TEE ' + JSON.stringify(teeLog))
      }
      for (const k of KEEPS) {
        if (!early[k]) continue
        let wrongHere = false
        for (const { mph, deg, full } of truth) {
          runs += k === KEEPS[0] ? 1 : 0
          const top = full.find((e) => e.decisionRank === 1)
          if (!top || top.club === early[k].club) continue
          stats[k].wrongRuns += 1; wrongHere = true
          const shown = full.find((e) => e.club === early[k].club)
          const cost = value(shown?.bestCandidate) - value(top.bestCandidate)
          stats[k].costs.push(cost)
          console.log(`  WRONG k${k} ${course.id} h${holeNumber} par ${par} ${mph} mph from ${deg}: early ${early[k].club}, full ${top.club}; costs ${cost.toFixed(3)}`)
        }
        if (wrongHere) { stats[k].wrong += 1; stats[k].byPar[par].wrong += 1 }
      }
    }
    console.log(`${course.id}: ${tees} tees so far; early ${KEEPS.map((k) => `k${k} ${stats[k].early}/${stats[k].wrong} wrong`).join(', ')}`)
  }
  const out = { tees, fullSecPerRun: +(fullMs / Math.max(1, fullRuns) / 1000).toFixed(2), truthWinds: TRUTH.length }
  for (const k of KEEPS) {
    const sorted = [...stats[k].costs].sort((a, b) => a - b)
    out[`keep${k}`] = { earlyClub: stats[k].early, teesWithWrongClub: stats[k].wrong, wrongRuns: stats[k].wrongRuns,
      worstCost: sorted.length ? +sorted[sorted.length - 1].toFixed(4) : 0, costs: sorted.map((c) => +c.toFixed(4)),
      checkSecPerTee: +(stats[k].ms / tees / 1000).toFixed(2), byPar: stats[k].byPar }
  }
  console.log(JSON.stringify(out))
  if (process.env.CHECK) {
    const shipped = stats[BREEZY_CHECK_KEEP_ONE_IN] ?? stats[KEEPS[0]]
    if (!tees) throw new Error('no tees were played')
    if (shipped.costs.some((c) => c > 0.03)) throw new Error('an early club cost more than 0.03 strokes')
    console.log('breezy early club ok')
  }
} finally {
  await vite.close()
  globalThis.fetch = realFetch
}
