// Sim golf vs real golf: where do GSPro players lose strokes, and how does that compare with the
// PGA Tour numbers Looper's strokes gained and pick engine use? (Brian, 17 Dec 2026.)
//
// Read-only. Reads every player's course shots, rounds, course pars, quick bags and range shots with
// the service key, scores them with the Rounds code (tools/study/simStudyBundle.mjs, bundled from
// src/lib/roundHistory.ts and src/lib/quickBag.ts), and prints TOTALS ONLY: this repo's Actions
// logs are public, so no player, round, course or date is ever printed. Brian's accounts are left out.
//
//   SUPABASE_SECRET_KEY=... node tools/study/sim-strokes-study.mjs
import { buildQuickBagPrior, buildRounds, normalizeHandicap, recordFromCloudRow, tourExpectedStrokes } from './simStudyBundle.mjs'

const URL_BASE = process.env.SUPABASE_URL || 'https://kdjfdchzfemjpmaqpobn.supabase.co'
const KEY = process.env.SUPABASE_SECRET_KEY
if (!KEY) { console.log('SUPABASE_SECRET_KEY not set: nothing studied.'); process.exit(0) }
const BRIAN = new Set(['ec98aec7-bdb9-4cc4-9a67-21b3f361dce6', '5567a24a-039d-48fd-9091-4287be80ad53', 'a83f32c0-b53f-4833-88fc-c5e701a20000'])

const get = async (path) => {
  const rows = []
  for (let offset = 0; ; offset += 1000) {
    const response = await fetch(`${URL_BASE}/rest/v1/${path}&limit=1000&offset=${offset}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } })
    if (!response.ok) throw new Error(`read failed (${response.status})`)
    const page = await response.json()
    rows.push(...page)
    if (page.length < 1000) return rows
  }
}
const mine = (rows) => rows.filter((row) => !BRIAN.has(row.user_id))

// ------------------------------------------------------------------------------------- load
const SHOT_COLUMNS = 'user_id,gspro_round_id,course_key,hole_number,hole_shot,observed_at,global_shot_number,starting_surface_raw,ending_surface_raw,distance_to_pin_yards,carry_yards,total_yards,spin_axis_degrees,gspro_club_index,raw_metrics,actual_club,club_source,inferred_club,inference_confidence,recommended_club'
const shotRows = mine(await get(`live_course_shots?select=${SHOT_COLUMNS}&order=user_id,gspro_round_id,observed_at,global_shot_number`))
const roundRows = mine(await get('live_course_rounds?select=user_id,gspro_round_id,course_key,hole_scores,count_state&order=user_id'))
const infoRows = mine(await get('live_course_info?select=user_id,course_key,course_name,pars&order=user_id'))
const bagRows = mine(await get('quick_bags?select=user_id,handicap,anchors,clubs,carry_overrides,handed,saved_at&order=user_id'))
const rangeRows = mine(await get('shots?select=user_id,session_id,club,carry_yards,offline_yards,ball_speed_mph,included,warmup&carry_yards=not.is.null&order=user_id'))

// ------------------------------------------------------------------------------------ helpers
const groupBy = (rows, key) => {
  const map = new Map()
  for (const row of rows) { const k = key(row); const list = map.get(k) ?? []; list.push(row); map.set(k, list) }
  return map
}
const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN
const median = (xs) => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const quantile = (xs, q) => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); const i = (s.length - 1) * q; const lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo) }
const f = (x, digits = 2) => Number.isFinite(x) ? (x >= 0 ? ' ' : '') + x.toFixed(digits) : '   -'
const pct = (x) => Number.isFinite(x) ? `${Math.round(x * 100)}%` : '-'
let seed = 17
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const robustSd = (xs) => { const m = median(xs); return 1.4826 * median(xs.map((x) => Math.abs(x - m))) }
const spearman = (pairs) => {
  if (pairs.length < 5) return NaN
  const rank = (values) => { const order = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]); const r = []; order.forEach(([, i], k) => { r[i] = k }); return r }
  const rx = rank(pairs.map((p) => p[0])); const ry = rank(pairs.map((p) => p[1]))
  const mx = mean(rx); const my = mean(ry)
  let num = 0; let dx = 0; let dy = 0
  for (let i = 0; i < rx.length; i += 1) { num += (rx[i] - mx) * (ry[i] - my); dx += (rx[i] - mx) ** 2; dy += (ry[i] - my) ** 2 }
  return num / Math.sqrt(dx * dy)
}
const handicapBand = (h) => h == null ? 'no handicap' : h < 10 ? '0-9' : h < 18 ? '10-17' : '18+'

// ------------------------------------------------------------------------------------ players
const handicapOf = new Map(bagRows.map((row) => [row.user_id, row.handicap == null ? null : normalizeHandicap(row.handicap)]))
const playerIds = [...new Set(shotRows.map((row) => row.user_id))]

/** One row per stroke played on a hole the Rounds code could follow from tee to cup. */
const shots = []
/** One row per counted round. */
const rounds = []
const allFinished = []
let skipped = { holes: 0, scoredByGspro: 0, conceded: 0, broken: 0, incomplete: 0, unknownLie: 0, checkFailed: 0 }

for (const userId of playerIds) {
  const records = shotRows.filter((row) => row.user_id === userId && (row.raw_metrics?.sim ?? 'gspro') === 'gspro').map(recordFromCloudRow)
  const flags = {}
  for (const row of roundRows.filter((r) => r.user_id === userId)) {
    if (row.count_state === 'deleted') flags[row.gspro_round_id] = { deleted: true }
    else flags[row.gspro_round_id] = { countState: row.count_state === 'counts' || row.count_state === 'excluded' ? row.count_state : null, holeScores: row.hole_scores ?? undefined }
  }
  const deleted = new Set(Object.entries(flags).filter(([, v]) => v.deleted).map(([k]) => Number(k)))
  const courses = {}
  for (const row of infoRows.filter((r) => r.user_id === userId)) {
    const pars = {}
    for (const [hole, par] of Object.entries(row.pars ?? {})) if (Number(par) >= 3 && Number(par) <= 6) pars[Number(hole)] = Number(par)
    courses[row.course_key] = { name: row.course_name, pars }
  }
  const handicap = handicapOf.has(userId) ? handicapOf.get(userId) : null
  for (const round of buildRounds(records.filter((r) => !deleted.has(r.roundId)), courses, flags)) {
    if (round.status === 'range' || !round.counts) continue
    let roundPenalties = 0
    for (const hole of round.holes) {
      skipped.holes += 1
      roundPenalties += hole.penaltyStrokes ?? 0
      if (hole.par != null && (hole.complete || hole.scoredByGspro) && hole.strokes > 0) allFinished.push({ toPar: hole.strokes - hole.par, studied: false, key: `${userId}|${round.roundId}|${hole.holeNumber}` })
      if (hole.scoredByGspro) { skipped.scoredByGspro += 1; continue }
      if (hole.conceded) { skipped.conceded += 1; continue }
      if (hole.broken) { skipped.broken += 1; continue }
      if (!hole.complete || hole.shots.some((s) => s.sg == null)) { skipped.incomplete += 1; continue }
      if (hole.shots.some((s) => s.startLie === 'unknown' || s.provisional)) { skipped.unknownLie += 1; continue }
      // Strokes to hole out from each shot: strokes gained telescopes, so tour(start) - sum of sg from here on.
      let after = 0
      const lefts = []
      for (let i = hole.shots.length - 1; i >= 0; i -= 1) {
        after += hole.shots[i].sg
        lefts[i] = tourExpectedStrokes(hole.shots[i].startLie, hole.shots[i].startYds) - after
      }
      if (Math.abs(lefts[0] - hole.strokes) > 0.01) { skipped.checkFailed += 1; continue }
      hole.shots.forEach((s, i) => {
        shots.push({
          player: userId, handicap, course: round.courseKey, roundId: round.roundId, autoPutt: round.autoPutt, hole: hole.holeNumber, par: hole.par,
          index: i, lie: s.startLie, endLie: s.endLie, d: s.startYds, endYds: s.endYds, left: Math.round(lefts[i]),
          tour: tourExpectedStrokes(s.startLie, s.startYds), sg: s.sg, isPutt: s.isPutt, conceded: s.conceded, category: s.category,
          penalty: s.penaltyStrokes ?? 0, club: s.club, carry: s.carryYards,
        })
      })
    }
    if (round.status === 'full') {
      rounds.push({
        player: userId, handicap, holes: round.holes.length, complete: round.completeHoles, strokes: round.strokes, par: round.par,
        sg: round.sg, autoPutt: round.autoPutt, putts: round.putts, gir: round.gir, fir: round.fir, mulligans: round.mulligans, penalties: roundPenalties,
      })
    }
  }
}

const out = []
const say = (line = '') => { out.push(line); console.log(line) }
say('SIM STUDY ' + JSON.stringify({ when: new Date().toISOString().slice(0, 10) }))
say(`Players with course shots: ${playerIds.length} (Brian's accounts left out)`)
say(`Holes in counted rounds: ${skipped.holes}. Followed tee to cup: ${new Set(shots.map((s) => `${s.player}|${s.roundId}|${s.hole}`)).size}`)
say(`Left out: GSPro-scored ${skipped.scoredByGspro}, conceded ${skipped.conceded}, broken ${skipped.broken}, unfinished ${skipped.incomplete}, unknown lie ${skipped.unknownLie}, check failed ${skipped.checkFailed}`)
say(`Strokes studied: ${shots.length} from ${new Set(shots.map((s) => s.player)).size} players on ${new Set(shots.map((s) => s.course)).size} courses`)
const lieCounts = groupBy(shots.filter((s) => !s.isPutt), (s) => s.lie)
{
  const studiedKeys = new Set(shots.map((s) => `${s.player}|${s.roundId}|${s.hole}`))
  const studied = allFinished.filter((h) => studiedKeys.has(h.key)); const rest = allFinished.filter((h) => !studiedKeys.has(h.key))
  say(`Selection check, finished holes with a par: studied ${studied.length} avg to par ${f(mean(studied.map((h) => h.toPar)))}; not studied ${rest.length} avg to par ${f(mean(rest.map((h) => h.toPar)))}`)
}
say('Non-putt strokes by lie: ' + [...lieCounts].map(([k, v]) => `${k} ${v.length}`).join(', '))
const hbPlayers = groupBy([...new Set(shots.map((s) => s.player))].map((p) => ({ p, b: handicapBand(handicapOf.get(p) ?? null) })), (x) => x.b)
say('Players by stated handicap: ' + [...hbPlayers].map(([k, v]) => `${k} ${v.length}`).join(', '))

// ------------------------------------------------------------------- 1. what a lie costs
// For a band of starting distances, z = strokes to hole out - tour fairway expectation at that distance.
// Fit z = player + lie (player fixed effects, so a good player's rough shots are compared with the
// same player's fairway shots), then the lie's cost over fairway = beta(lie) - beta(fairway).
// Tour cost of the same lie at the same distances: mean of tour(lie, d) - tour(fairway, d).
// 90% intervals: resample players 400 times.
const fairwayTour = (d) => tourExpectedStrokes('fairway', d)
const fitLieEffects = (rows, lies) => {
  const players = [...new Set(rows.map((r) => r.player))]
  const alpha = new Map(players.map((p) => [p, 0]))
  const beta = new Map(lies.map((l) => [l, 0]))
  for (let iter = 0; iter < 60; iter += 1) {
    for (const l of lies) { const xs = rows.filter((r) => r.lie2 === l).map((r) => r.z - alpha.get(r.player)); if (xs.length) beta.set(l, mean(xs)) }
    for (const p of players) { const xs = rows.filter((r) => r.player === p).map((r) => r.z - beta.get(r.lie2)); alpha.set(p, mean(xs)) }
  }
  return beta
}
const lieOf = (s) => s.lie === 'fringe' ? 'semi-rough' : s.lie
const BANDS = [[10, 30], [30, 60], [60, 100], [100, 150], [150, 200], [200, 260]]
const LIES = ['fairway', 'semi-rough', 'rough', 'deep-rough', 'sand']
say('')
say('1. WHAT EACH LIE COSTS OVER THE FAIRWAY, SAME DISTANCE (strokes; sim with player fixed effects vs PGA Tour)')
say('   band     lie          shots players  sim cost  [90% range]     tour cost   raw sim avg  tour avg')
const lieResults = []
for (const [lo, hi] of BANDS) {
  const rows = shots.filter((s) => !s.isPutt && s.d >= lo && s.d < hi && LIES.includes(lieOf(s)))
    .map((s) => ({ ...s, lie2: lieOf(s), z: s.left - fairwayTour(s.d) }))
  if (rows.length < 30) continue
  const lies = LIES.filter((l) => rows.some((r) => r.lie2 === l))
  const beta = fitLieEffects(rows, lies)
  const byPlayer = groupBy(rows, (r) => r.player)
  const playerList = [...byPlayer.keys()]
  const boots = new Map(lies.map((l) => [l, []]))
  for (let b = 0; b < 400; b += 1) {
    const sample = []
    for (let k = 0; k < playerList.length; k += 1) {
      const p = playerList[Math.floor(random() * playerList.length)]
      for (const r of byPlayer.get(p)) sample.push({ ...r, player: `${p}#${k}` })
    }
    const bb = fitLieEffects(sample, lies)
    for (const l of lies) if (sample.some((r) => r.lie2 === l) && sample.some((r) => r.lie2 === 'fairway')) boots.get(l).push(bb.get(l) - bb.get('fairway'))
  }
  for (const l of lies) {
    const lr = rows.filter((r) => r.lie2 === l)
    const players = new Set(lr.map((r) => r.player)).size
    const sim = l === 'fairway' ? 0 : beta.get(l) - beta.get('fairway')
    const tourLie = l === 'semi-rough' ? 'fairway' : l
    const tourCost = mean(lr.map((r) => tourExpectedStrokes(tourLie, r.d) - fairwayTour(r.d)))
    const lo90 = l === 'fairway' ? 0 : quantile(boots.get(l), 0.05); const hi90 = l === 'fairway' ? 0 : quantile(boots.get(l), 0.95)
    const thin = lr.length < 30 || players < 8 ? '  THIN' : ''
    lieResults.push({ band: `${lo}-${hi}`, lie: l, n: lr.length, players, sim, lo90, hi90, tourCost })
    say(`   ${`${lo}-${hi}`.padEnd(8)} ${l.padEnd(12)} ${String(lr.length).padStart(5)} ${String(players).padStart(5)}   ${f(sim)}   [${f(lo90)},${f(hi90)}]   ${f(tourCost)}      ${f(mean(lr.map((r) => r.left)))}    ${f(mean(lr.map((r) => tourExpectedStrokes(tourLie, r.d))))}${thin}`)
  }
}
// Pooled over wider bands (more players per lie), same fit and player resampling.
say('   pooled:')
for (const [lo, hi, lie] of [[30, 260, 'rough'], [60, 260, 'sand'], [10, 60, 'sand'], [10, 260, 'deep-rough'], [10, 260, 'semi-rough'], [100, 260, 'rough']]) {
  const rows = shots.filter((s) => !s.isPutt && s.d >= lo && s.d < hi && ['fairway', lie].includes(lieOf(s))).map((s) => ({ ...s, lie2: lieOf(s), z: s.left - fairwayTour(s.d) }))
  const beta = fitLieEffects(rows, ['fairway', lie])
  const byPlayer = groupBy(rows, (r) => r.player); const playerList = [...byPlayer.keys()]
  const boots = []
  for (let b = 0; b < 400; b += 1) {
    const sample = []
    for (let k = 0; k < playerList.length; k += 1) { const p = playerList[Math.floor(random() * playerList.length)]; for (const r of byPlayer.get(p)) sample.push({ ...r, player: `${p}#${k}` }) }
    if (!sample.some((r) => r.lie2 === lie)) continue
    const bb = fitLieEffects(sample, ['fairway', lie]); boots.push(bb.get(lie) - bb.get('fairway'))
  }
  const lr = rows.filter((r) => r.lie2 === lie)
  const tourLie = lie === 'semi-rough' ? 'fairway' : lie
  say(`   ${`${lo}-${hi}`.padEnd(8)} ${lie.padEnd(12)} ${String(lr.length).padStart(5)} ${String(new Set(lr.map((r) => r.player)).size).padStart(5)}   ${f(beta.get(lie) - beta.get('fairway'))}   [${f(quantile(boots, 0.05))},${f(quantile(boots, 0.95))}]   ${f(mean(lr.map((r) => tourExpectedStrokes(tourLie, r.d) - fairwayTour(r.d))))}`)
}
// Why: from 100-200 yd, how often the next shot is on the green, and how close, by lie.
say('   from 100-200 yd: on the green / median feet left when on it / missed into sand or deep rough')
for (const l of ['fairway', 'rough', 'deep-rough', 'sand']) {
  const rows = shots.filter((s) => !s.isPutt && lieOf(s) === l && s.d >= 100 && s.d < 200)
  if (rows.length < 15) continue
  const on = rows.filter((r) => r.endLie === 'green' || r.endLie === 'holed')
  say(`   ${l.padEnd(12)} ${String(rows.length).padStart(4)} shots  on green ${pct(on.length / rows.length)}  ${f(median(on.filter((r) => r.endLie === 'green').map((r) => r.endYds * 3)), 0)} ft  trouble ${pct(mean(rows.map((r) => ['sand', 'deep-rough'].includes(r.endLie) || r.penalty > 0 ? 1 : 0)))}`)
}
// Robustness: the same fit without the most-played course.
{
  const courseCounts = [...groupBy(shots, (s) => s.course)].sort((a, b) => b[1].length - a[1].length)
  const top = courseCounts[0]?.[0]
  say(`   (most-played course has ${pct((courseCounts[0]?.[1].length ?? 0) / shots.length)} of strokes; check without it:)`)
  for (const [lo, hi] of [[60, 150], [10, 60]]) {
    const rows = shots.filter((s) => s.course !== top && !s.isPutt && s.d >= lo && s.d < hi && LIES.includes(lieOf(s))).map((s) => ({ ...s, lie2: lieOf(s), z: s.left - fairwayTour(s.d) }))
    const lies = LIES.filter((l) => rows.some((r) => r.lie2 === l))
    const beta = fitLieEffects(rows, lies)
    say(`   ${lo}-${hi} without it: ` + lies.filter((l) => l !== 'fairway').map((l) => `${l} ${f(beta.get(l) - beta.get('fairway'))} (n ${rows.filter((r) => r.lie2 === l).length})`).join(', '))
  }
}

// ------------------------------------------------------------- 2. sim vs tour, by lie and skill
say('')
say('2. STROKES TO HOLE OUT vs PGA TOUR FROM THE SAME LIE AND DISTANCE (+ = more strokes than tour), median player')
say('   lie/band            0-9        10-17      18+        all players (shots)')
for (const l of ['tee', 'fairway', 'semi-rough', 'rough', 'deep-rough', 'sand']) {
  for (const [lo, hi] of l === 'tee' ? [[100, 260], [260, 400], [400, 700]] : [[10, 30], [30, 100], [100, 200]]) {
    const rows = shots.filter((s) => !s.isPutt && lieOf(s) === l && s.d >= lo && s.d < hi)
    if (rows.length < 20) continue
    const cell = (band) => {
      const players = groupBy(rows.filter((r) => band == null || handicapBand(r.handicap) === band), (r) => r.player)
      const per = [...players.values()].filter((v) => v.length >= 3).map((v) => mean(v.map((r) => r.left - r.tour)))
      return per.length >= 3 ? `${f(median(per))} (${per.length}p)` : '   -      '
    }
    say(`   ${`${l} ${lo}-${hi}`.padEnd(19)} ${cell('0-9').padEnd(10)} ${cell('10-17').padEnd(10)} ${cell('18+').padEnd(10)} ${cell(null)} (${rows.length})`)
  }
}

// ------------------------------------------------------------------------ 3. bunkers up close
say('')
say('3. BUNKERS AND SHORT GAME (start 5-40 yd, by lie): up and down = holed in 2 or fewer from there')
say('   lie          shots players  up&down  out first try  on green  median left on green (ft)  sim avg  tour avg')
for (const l of ['fairway', 'semi-rough', 'rough', 'deep-rough', 'sand']) {
  const rows = shots.filter((s) => !s.isPutt && lieOf(s) === l && s.d >= 5 && s.d < 40)
  if (rows.length < 10) continue
  const tourLie = l === 'semi-rough' ? 'fairway' : l
  const onGreen = rows.filter((r) => r.endLie === 'green' || r.endLie === 'holed')
  say(`   ${l.padEnd(12)} ${String(rows.length).padStart(5)} ${String(new Set(rows.map((r) => r.player)).size).padStart(5)}    ${pct(mean(rows.map((r) => r.left <= 2 ? 1 : 0))).padStart(4)}     ${pct(mean(rows.map((r) => r.endLie !== l ? 1 : 0))).padStart(4)}        ${pct(onGreen.length / rows.length).padStart(4)}      ${f(median(onGreen.filter((r) => r.endLie === 'green').map((r) => r.endYds * 3)), 1)}                 ${f(mean(rows.map((r) => r.left)))}   ${f(mean(rows.map((r) => tourExpectedStrokes(tourLie, r.d))))}`)
}
for (const band of ['0-9', '10-17', '18+']) {
  const rows = shots.filter((s) => !s.isPutt && lieOf(s) === 'sand' && s.d >= 5 && s.d < 40 && handicapBand(s.handicap) === band)
  if (rows.length) say(`   sand by handicap ${band}: ${rows.length} shots, ${new Set(rows.map((r) => r.player)).size} players, up&down ${pct(mean(rows.map((r) => r.left <= 2 ? 1 : 0)))}, out first try ${pct(mean(rows.map((r) => r.endLie !== 'sand' ? 1 : 0)))}`)
}

// ------------------------------------------------------------------------------- 4. putting
say('')
say('4. PUTTING (caution: gimmes, auto putt and green settings differ by player)')
{
  const putts = shots.filter((s) => s.isPutt)
  say(`   putts ${putts.length}; in rounds with auto putt ${pct(mean(putts.map((p) => p.autoPutt ? 1 : 0)))}; conceded ${pct(mean(putts.map((p) => p.conceded ? 1 : 0)))}`)
  const real = putts.filter((p) => !p.autoPutt && !p.conceded)
  for (const [lo, hi] of [[0, 3], [3, 6], [6, 10], [10, 20], [20, 40], [40, 90]]) {
    const rows = real.filter((p) => p.d * 3 >= lo && p.d * 3 < hi)
    if (rows.length < 15) continue
    say(`   ${`${lo}-${hi} ft`.padEnd(9)} putts ${String(rows.length).padStart(5)}  made ${pct(mean(rows.map((r) => r.left === 1 ? 1 : 0))).padStart(4)}  3-putt+ ${pct(mean(rows.map((r) => r.left >= 3 ? 1 : 0))).padStart(4)}  avg ${f(mean(rows.map((r) => r.left)))}  tour ${f(mean(rows.map((r) => r.tour)))}`)
  }
}

// ------------------------------------------------------------------------- 5. scoring vs handicap
say('')
say('5. FULL 18-HOLE ROUNDS: SCORE TO PAR vs THE HANDICAP PLAYERS TYPED (rounds with every par known)')
{
  const full = rounds.filter((r) => r.complete === 18 && r.par != null && r.strokes >= 50 && r.strokes <= 140)
  say(`   rounds ${full.length} from ${new Set(full.map((r) => r.player)).size} players; mulligans per round median ${f(median(full.map((r) => r.mulligans)), 1)}; auto putt in ${pct(mean(full.map((r) => r.autoPutt ? 1 : 0)))}`)
  const per = [...groupBy(full.filter((r) => r.handicap != null), (r) => r.player)].map(([, v]) => ({ h: v[0].handicap, toPar: median(v.map((r) => r.strokes - r.par)), best: Math.min(...v.map((r) => r.strokes - r.par)), n: v.length }))
  for (const band of ['0-9', '10-17', '18+']) {
    const rows = per.filter((p) => handicapBand(p.h) === band)
    if (!rows.length) continue
    say(`   handicap ${band.padEnd(6)} players ${String(rows.length).padStart(3)}  median typed handicap ${f(median(rows.map((r) => r.h)), 1)}  median score to par ${f(median(rows.map((r) => r.toPar)), 1)}  median (score to par - handicap) ${f(median(rows.map((r) => r.toPar - r.h)), 1)}  best round (to par - handicap) ${f(median(rows.map((r) => r.best - r.h)), 1)}`)
  }
  say(`   all with a handicap: players ${per.length}, median (score to par - handicap) ${f(median(per.map((p) => p.toPar - p.h)), 1)}; players beating their handicap in their median round ${per.filter((p) => p.toPar < p.h).length} of ${per.length}; rank correlation handicap vs score ${f(spearman(per.map((p) => [p.h, p.toPar])))}`)
  say('   (a real-golf player averages about 2 to 5 over handicap + course rating; par is lower than most ratings from back tees)')
  const sgPer = [...groupBy(full, (r) => r.player)].map(([, v]) => ({ h: v[0].handicap, n: v.length, total: median(v.map((r) => r.sg.total)).valueOf(), cats: ['off-the-tee', 'approach', 'around-green', 'putting'].map((c) => median(v.map((r) => r.sg.categories[c]?.sg ?? 0))) }))
  say('   strokes gained vs tour per round (median player): band   total   tee   approach   around green   putting')
  for (const band of ['0-9', '10-17', '18+', 'no handicap']) {
    const rows = sgPer.filter((p) => handicapBand(p.h) === band && Number.isFinite(p.total))
    if (rows.length < 2) continue
    say(`      ${band.padEnd(12)} (${rows.length}p)  ${f(median(rows.map((r) => r.total)), 1)}  ${f(median(rows.map((r) => r.cats[0])), 1)}  ${f(median(rows.map((r) => r.cats[1])), 1)}  ${f(median(rows.map((r) => r.cats[2])), 1)}  ${f(median(rows.map((r) => r.cats[3])), 1)}`)
  }
  say(`   GIR median ${pct(median(full.map((r) => r.gir.of ? r.gir.hit / r.gir.of : NaN).filter(Number.isFinite)))}, fairways median ${pct(median(full.map((r) => r.fir.of ? r.fir.hit / r.fir.of : NaN).filter(Number.isFinite)))}, putts per round median ${f(median(full.filter((r) => !r.autoPutt).map((r) => r.putts)), 1)}, penalty strokes per round mean ${f(mean(full.map((r) => r.penalties)), 2)}`)
}

// ------------------------------------------------------------------------------- 6. tee shots
say('')
say('6. TEE SHOTS ON PAR 4s AND 5s')
{
  const tees = shots.filter((s) => s.index === 0 && (s.par === 4 || s.par === 5))
  const byBand = groupBy(tees, (s) => handicapBand(s.handicap))
  for (const [band, rows] of byBand) {
    const drives = rows.filter((r) => r.club === 'Driver' && r.carry != null)
    say(`   ${band.padEnd(12)} tee shots ${String(rows.length).padStart(5)}  fairway ${pct(mean(rows.map((r) => r.endLie === 'fairway' ? 1 : 0)))}  rough ${pct(mean(rows.map((r) => ['rough', 'fringe', 'deep-rough'].includes(r.endLie) ? 1 : 0)))}  sand ${pct(mean(rows.map((r) => r.endLie === 'sand' ? 1 : 0)))}  penalty ${pct(mean(rows.map((r) => r.penalty > 0 ? 1 : 0)))}  Driver carry median ${f(median(drives.map((r) => r.carry)), 0)} (n ${drives.length})`)
  }
}

// ---------------------------------------------------------- 7. dispersion vs the Quick Bag prior
// Range swings with a club (sessions saved in the app). Per player and club with 8+ swings:
// mishits = carry 8%+ under the club's median; carry and side spread = robust SD of the rest.
// The prior: the player's own Quick Bag at their typed handicap, scaled to the observed median carry.
say('')
say('7. SHOT SPREAD ON THE RANGE vs WHAT THE QUICK BAG ASSUMES FROM THE TYPED HANDICAP')
{
  const priorFor = new Map()
  for (const row of bagRows) {
    try {
      const prior = buildQuickBagPrior({ version: 1, handicap: row.handicap, anchors: row.anchors, clubs: row.clubs, carryOverrides: row.carry_overrides ?? undefined, handed: row.handed ?? 'right', savedAt: row.saved_at ?? '' })
      priorFor.set(row.user_id, { handicap: prior.handicap, clubs: new Map(prior.clubs.map((c) => [c.club, c])) })
    } catch { /* a bag the builder can't read */ }
  }
  const group = (club) => /Driver|W$/.test(club) ? 'woods' : /H$|^[2-5]i$/.test(club) ? 'long irons/hybrids' : /^[6-9]i$/.test(club) ? 'mid/short irons' : 'wedges'
  const cells = []
  for (const [key, list] of groupBy(rangeRows.filter((r) => r.included !== false && !r.warmup && r.club && r.carry_yards > 20), (r) => `${r.user_id}|${r.club}`)) {
    if (list.length < 8) continue
    const [userId, club] = key.split('|')
    const prior = priorFor.get(userId)?.clubs.get(club)
    const carries = list.map((r) => r.carry_yards)
    const med = median(carries)
    const clean = list.filter((r) => r.carry_yards >= med * 0.92)
    const lateral = clean.map((r) => r.offline_yards).filter((x) => x != null)
    const obs = { carrySd: robustSd(clean.map((r) => r.carry_yards)), sideSd: lateral.length >= 6 ? robustSd(lateral) : NaN, mishit: 1 - clean.length / list.length }
    cells.push({ userId, club, group: group(club), n: list.length, med, obs, handicap: priorFor.get(userId)?.handicap ?? null,
      prior: prior ? { carrySd: prior.carrySigmaYds / prior.carryYds * med, sideSd: prior.lateralSigmaYds / prior.carryYds * med, mishit: prior.mishitRate } : null })
  }
  const withPrior = cells.filter((c) => c.prior)
  say(`   player-club pairs with 8+ range swings: ${cells.length} (${new Set(cells.map((c) => c.userId)).size} players); with a Quick Bag to compare: ${withPrior.length}`)
  say('   group               pairs  carry spread obs/prior   side spread obs/prior   mishits obs vs prior')
  for (const g of ['woods', 'long irons/hybrids', 'mid/short irons', 'wedges']) {
    const rows = withPrior.filter((c) => c.group === g)
    if (rows.length < 3) continue
    say(`   ${g.padEnd(19)} ${String(rows.length).padStart(5)}   ${f(median(rows.map((c) => c.obs.carrySd / c.prior.carrySd)))} [${f(quantile(rows.map((c) => c.obs.carrySd / c.prior.carrySd), 0.25))},${f(quantile(rows.map((c) => c.obs.carrySd / c.prior.carrySd), 0.75))}]   ${f(median(rows.filter((c) => Number.isFinite(c.obs.sideSd)).map((c) => c.obs.sideSd / c.prior.sideSd)))} [${f(quantile(rows.filter((c) => Number.isFinite(c.obs.sideSd)).map((c) => c.obs.sideSd / c.prior.sideSd), 0.25))},${f(quantile(rows.filter((c) => Number.isFinite(c.obs.sideSd)).map((c) => c.obs.sideSd / c.prior.sideSd), 0.75))}]   ${pct(median(rows.map((c) => c.obs.mishit)))} vs ${pct(median(rows.map((c) => c.prior.mishit)))}`)
  }
  // Does the typed handicap predict spread at all? Per player: median side spread as a share of carry.
  const perPlayer = [...groupBy(withPrior.filter((c) => Number.isFinite(c.obs.sideSd)), (c) => c.userId)].map(([, v]) => ({ h: v[0].handicap, side: median(v.map((c) => c.obs.sideSd / c.med)), carry: median(v.map((c) => c.obs.carrySd / c.med)), mishit: median(v.map((c) => c.obs.mishit)) }))
  say(`   players ${perPlayer.length}: rank correlation typed handicap vs side spread ${f(spearman(perPlayer.map((p) => [p.h, p.side])))}, vs carry spread ${f(spearman(perPlayer.map((p) => [p.h, p.carry])))}, vs mishit rate ${f(spearman(perPlayer.map((p) => [p.h, p.mishit])))}`)
  say(`   side spread as % of carry, median player by band: ` + ['0-9', '10-17', '18+'].map((b) => { const r = perPlayer.filter((p) => handicapBand(p.h) === b); return `${b} ${r.length ? (median(r.map((p) => p.side)) * 100).toFixed(1) + '%' : '-'} (${r.length}p)` }).join(', ') + `; prior at hcp 5/14/25: ${[5, 14, 25].map((h) => ((0.04 + 0.0017 * h) * 100).toFixed(1) + '%').join('/')} x club factor`)
}

// --------------------------------------------------------------------- 8. typed vs played skill
say('')
say('8. DOES THE TYPED HANDICAP MATCH HOW PEOPLE PLAY THE SIM?')
{
  const full = rounds.filter((r) => r.complete === 18 && r.handicap != null && Number.isFinite(r.sg.total))
  const per = [...groupBy(full, (r) => r.player)].map(([, v]) => ({ h: v[0].handicap, sg: median(v.map((r) => r.sg.total)), n: v.length }))
  say(`   players with a handicap and a full round: ${per.length}; rank correlation handicap vs strokes gained per round ${f(spearman(per.map((p) => [p.h, p.sg])))}`)
  const perShot = [...groupBy(shots.filter((s) => s.handicap != null && !s.isPutt), (s) => s.player)].filter(([, v]) => v.length >= 40).map(([, v]) => ({ h: v[0].handicap, sg: mean(v.map((s) => s.sg)) }))
  say(`   players with 40+ non-putt strokes: ${perShot.length}; rank correlation handicap vs strokes gained per non-putt stroke ${f(spearman(perShot.map((p) => [p.h, p.sg])))}`)
}

say('')
say('END SIM STUDY')
