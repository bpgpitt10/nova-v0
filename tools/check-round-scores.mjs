// Nightly check: does Looper score every finished hole the way GSPro counted it?
//
// GSPro numbers a hole's strokes itself, penalties included: the holed shot's number is GSPro's
// score for the hole. Looper rebuilds the score from the shots (src/lib/roundHistory.ts, bundled as
// api/_roundScores.js). On 15 Dec 2026 the two had disagreed for weeks without anyone seeing it:
// range swings logged as "shot 0" and shots GSPro wrote twice had thrown out 131 finished holes.
//
// Reads every player's course shots with the service key and prints TOTALS AND PATTERNS ONLY: this
// repo's Actions logs are public, so no player, round or course is ever printed.
//
//   SUPABASE_SECRET_KEY=... node tools/check-round-scores.mjs [--days 30]
import { roundIdsForShotRows, scoreRoundsForApi } from '../api/_roundScores.js'

const URL_BASE = process.env.SUPABASE_URL || 'https://kdjfdchzfemjpmaqpobn.supabase.co'
const KEY = process.env.SUPABASE_SECRET_KEY
if (!KEY) { console.log('SUPABASE_SECRET_KEY not set: nothing checked.'); process.exit(0) }
const daysArg = process.argv.indexOf('--days')
const DAYS = daysArg > 0 ? Number(process.argv[daysArg + 1]) : 30
const since = new Date(Date.now() - DAYS * 86400000).toISOString()

const get = async (path) => {
  const rows = []
  for (let offset = 0; ; offset += 1000) {
    const response = await fetch(`${URL_BASE}/rest/v1/${path}&limit=1000&offset=${offset}`, {
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}` },
    })
    if (!response.ok) throw new Error(`read failed (${response.status})`)
    const page = await response.json()
    rows.push(...page)
    if (page.length < 1000) return rows
  }
}

const SHOT_COLUMNS = 'user_id,gspro_round_id,course_key,hole_number,hole_shot,observed_at,global_shot_number,starting_surface_raw,ending_surface_raw,distance_to_pin_yards,carry_yards,total_yards,spin_axis_degrees,gspro_club_index,raw_metrics,actual_club,club_source,inferred_club,inference_confidence,recommended_club'
const rounds = (await get(`live_course_rounds?select=user_id,gspro_round_id,course_key,hole_scores,count_state&last_observed_at=gte.${since}&gspro_round_id=gte.0&order=user_id,gspro_round_id`))
  .filter((round) => round.count_state !== 'deleted')
const shots = await get(`live_course_shots?select=${SHOT_COLUMNS}&observed_at=gte.${new Date(Date.parse(since) - 86400000).toISOString()}&gspro_round_id=gte.0&order=user_id,gspro_round_id,observed_at,global_shot_number`)

// Rounds GSPro sent with no round id (-1, the id of its practice range) on a real course: the Rounds
// page numbers each sitting as a round of its own (16 Dec). Scored and checked the same way.
const looseShots = await get(`live_course_shots?select=${SHOT_COLUMNS}&observed_at=gte.${since}&gspro_round_id=eq.-1&order=user_id,observed_at,global_shot_number`)
const sittingTotals = { sittings: 0, players: new Set() }
{
  const loosePlayers = new Map()
  for (const shot of looseShots) {
    const list = loosePlayers.get(shot.user_id) ?? []
    list.push(shot)
    loosePlayers.set(shot.user_id, list)
  }
  for (const [userId, list] of loosePlayers) {
    const ids = roundIdsForShotRows(list)
    const seen = new Set()
    list.forEach((shot, index) => {
      if (ids[index] === -1) return
      shots.push({ ...shot, gspro_round_id: ids[index] })
      if (seen.has(ids[index])) return
      seen.add(ids[index])
      rounds.push({ user_id: userId, gspro_round_id: ids[index], course_key: shot.course_key, hole_scores: null, count_state: null })
      sittingTotals.sittings += 1
      sittingTotals.players.add(userId)
    })
  }
}

const byPlayer = new Map()
for (const shot of shots) {
  // Muni and Pureplay rounds are numbered by Looper, not GSPro: nothing to compare against.
  if (shot.raw_metrics?.sim && shot.raw_metrics.sim !== 'gspro') continue
  const list = byPlayer.get(shot.user_id) ?? []
  list.push(shot)
  byPlayer.set(shot.user_id, list)
}

const surface = (code) => ({ 18: 'T', 2: 'F', 12: 'S', 1: 'R', 16: 'R', 3: 'D', 11: 'B', 5: 'G' }[code] ?? '?')
/** A hole's shots as a pattern with nothing personal in it: number, lies, and what kind of row it is. */
const pattern = (rows) => {
  let previous = null
  return rows.map((row) => {
    const start = row.raw_metrics?.startingPositionMeters, end = row.raw_metrics?.endingPositionMeters
    const ps = previous?.raw_metrics?.startingPositionMeters, pe = previous?.raw_metrics?.endingPositionMeters
    const near = (a, b) => a && b && Math.hypot(a.x - b.x, a.z - b.z) < 0.9
    const kind = !previous ? ''
      : near(start, ps) && near(end, pe) ? '=' // the same shot again
      : near(start, ps) ? '^' // again from the same spot
      : near(start, pe) ? '' // follows on
      : '!' // doesn't follow on
    previous = row
    return `${kind}${row.hole_shot}${surface(row.starting_surface_raw)}${surface(row.ending_surface_raw)}${row.raw_metrics?.isHoled ? 'h' : ''}${row.raw_metrics?.isGimme ? 'g' : ''}`
  }).join(' ')
}

/** Why a finished hole was probably thrown out, in broad classes (first that fits). */
const reason = (rows) => {
  const played = rows.filter((row) => row.hole_shot > 0)
  const xz = (row, key) => row.raw_metrics?.[key]
  const dist = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.z - b.z) : null)
  if (played[0]?.starting_surface_raw === 5) return 'starts on the green (putting practice)'
  if (played[0]?.hole_shot !== 1) return 'no shot 1'
  const numbers = played.map((row) => row.hole_shot)
  let worstGap = 0, sameSpotAgain = false, repeatedNumber = new Set(numbers).size !== numbers.length
  for (let i = 1; i < played.length; i += 1) {
    const gap = dist(xz(played[i - 1], 'endingPositionMeters'), xz(played[i], 'startingPositionMeters'))
    const again = dist(xz(played[i - 1], 'startingPositionMeters'), xz(played[i], 'startingPositionMeters'))
    if (again != null && again < 3) { sameSpotAgain = true; continue }
    if (gap != null && gap > worstGap) worstGap = gap
  }
  if (repeatedNumber && sameSpotAgain) return 'a shot number hit more than once, plus a shot again from the same spot'
  if (repeatedNumber) return 'a shot number used more than once (not from one spot)'
  if (sameSpotAgain) return 'a shot again from the same spot (re-hit or copy)'
  if (worstGap > 50) return 'next shot starts over 50 m from where the last one stopped'
  if (worstGap > 10) return 'next shot starts 10 to 50 m from where the last one stopped'
  if (worstGap > 1) return 'next shot starts 1 to 10 m from where the last one stopped'
  return 'other'
}
const reasons = new Map()
const samples = new Map()

const changes = new Map()
const totals = { regressions: 0, changed: 0, changedScore: 0, players: 0, rounds: 0, holesGsproFinished: 0, same: 0, thrownOut: 0, differentScore: 0, conceded: 0 }
const patterns = { thrownOut: new Map(), differentScore: new Map() }
const bump = (map, key) => map.set(key, (map.get(key) ?? 0) + 1)

for (const [userId, playerShots] of byPlayer) {
  const playerRounds = rounds.filter((round) => round.user_id === userId)
  if (playerRounds.length === 0) continue
  totals.players += 1
  const scores = scoreRoundsForApi(playerShots, playerRounds)
  // The rules before GSPro's count was used, on the same shots: every hole whose result differs is listed.
  const before = scoreRoundsForApi(playerShots, playerRounds, 'current')
  for (const round of playerRounds) {
    const score = scores[String(round.gspro_round_id)]
    if (!score) continue
    totals.rounds += 1
    const roundShots = playerShots.filter((shot) => Number(shot.gspro_round_id) === Number(round.gspro_round_id))
    for (let hole = 1; hole <= 18; hole += 1) {
      const rows = roundShots.filter((shot) => shot.hole_number === hole)
      const holed = rows.filter((row) => row.raw_metrics?.isHoled && row.hole_shot > 0)
      if (holed.length === 0) continue
      const gsproStrokes = Math.max(...holed.map((row) => row.hole_shot))
      if (gsproStrokes > 20) continue // practice logged as a round, not a hole of golf
      totals.holesGsproFinished += 1
      const mine = score.holes.find((entry) => entry.hole === hole)
      const old = before[String(round.gspro_round_id)]?.holes.find((entry) => entry.hole === hole)
      const describe = (entry) => (!entry ? 'none' : !entry.finished ? 'thrown out'
        : `${entry.strokes}${entry.scored_by_gspro ? ' (no SG)' : entry.strokes_gained == null ? ' (no SG)' : ''}`)
      if (describe(old) !== describe(mine)) {
        // A hole the rules before already scored as GSPro did must come out exactly the same.
        if (old?.finished && old.strokes === gsproStrokes) totals.regressions += 1
        totals.changed += 1
        if (old?.finished && mine?.finished && old.strokes !== mine.strokes) totals.changedScore += 1
        bump(changes, `${describe(old)} -> ${describe(mine)}, GSPro ${gsproStrokes}`)
      }
      if (mine?.conceded && mine.strokes === gsproStrokes) { totals.conceded += 1; continue }
      if (!mine || !mine.finished) { totals.thrownOut += 1; bump(patterns.thrownOut, pattern(rows)); bump(reasons, reason(rows))
        const list = samples.get(reason(rows)) ?? []
        if (list.length < 6) list.push(pattern(rows))
        samples.set(reason(rows), list)
        continue
      }
      if (mine.strokes !== gsproStrokes) {
        totals.differentScore += 1
        bump(patterns.differentScore, `Looper ${mine.strokes} vs GSPro ${gsproStrokes}: ${pattern(rows)}`)
        continue
      }
      totals.same += 1
    }
  }
}

const share = (count) => totals.holesGsproFinished ? `${((count / totals.holesGsproFinished) * 100).toFixed(1)}%` : '-'
console.log(`Round score check, last ${DAYS} days (GSPro rounds)`)
console.log(`  players ${totals.players}, rounds ${totals.rounds}, holes GSPro finished ${totals.holesGsproFinished}`)
console.log(`  of the rounds, ${sittingTotals.sittings} on ${sittingTotals.players.size} players came from GSPro with no round id (numbered by Looper)`)
console.log(`  same score:        ${totals.same} (${share(totals.same)})`)
console.log(`  ended by GSPro, its score kept: ${totals.conceded} (${share(totals.conceded)})`)
console.log(`  thrown out:        ${totals.thrownOut} (${share(totals.thrownOut)})`)
console.log(`  different score:   ${totals.differentScore} (${share(totals.differentScore)})`)
console.log(`\nSide by side with the rules before GSPro's count: ${totals.changed} finished holes differ, ${totals.changedScore} of them already scored and now scored differently`)
;[...changes.entries()].sort((a, b) => b[1] - a[1]).forEach(([key, count]) => console.log(`  ${String(count).padStart(4)}  ${key}`))
console.log('\nKey: number = GSPro shot number; lies T tee, F fairway, S semi-rough, R rough, D deep rough, B bunker, G green;')
console.log('     h holed, g gimme; = the same shot again, ^ again from the same spot, ! does not follow on from the shot before.')
console.log('\nThrown out, by likely reason')
;[...reasons.entries()].sort((a, b) => b[1] - a[1]).forEach(([key, count]) => {
  console.log(`  ${String(count).padStart(4)}  ${key}`)
  ;(samples.get(key) ?? []).forEach((sample) => console.log(`          e.g. ${sample}`))
})
for (const [label, map] of [['Thrown out', patterns.thrownOut], ['Different score', patterns.differentScore]]) {
  console.log(`\n${label}: commonest patterns`)
  ;[...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([key, count]) => console.log(`  ${String(count).padStart(4)}  ${key}`))
}
if (totals.regressions > 0) {
  console.log(`\nFAIL: ${totals.regressions} holes the rules before scored as GSPro did came out differently.`)
  process.exit(1)
}
// A failing run is how a regression gets seen: more than 3% of finished holes off is not normal.
const off = totals.thrownOut + totals.differentScore
if (totals.holesGsproFinished > 200 && off / totals.holesGsproFinished > 0.03) {
  console.log(`\nFAIL: ${off} of ${totals.holesGsproFinished} finished holes are not scored as GSPro counted them.`)
  process.exit(1)
}
