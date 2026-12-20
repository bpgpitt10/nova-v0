// Your data: rounds come back with the score Looper's Rounds page shows (api/_roundScores.js, bundled
// from src/lib/roundScoresForApi.ts). The Old Game, a real 71, must come back as 71 through the API.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/round-history/rounds-268-269.json', import.meta.url), 'utf8'))
const index = Object.fromEntries(fixture.columns.map((name, i) => [name, i]))
const xyz = (value) => (value ? { x: value[0], y: value[1], z: value[2] } : null)
const shots = fixture.rows.map((row) => ({
  gspro_round_id: row[index.gspro_round_id], course_key: row[index.course_key], hole_number: row[index.hole_number],
  hole_shot: row[index.hole_shot], observed_at: row[index.observed_at], starting_surface_raw: row[index.starting_surface_raw],
  ending_surface_raw: row[index.ending_surface_raw], distance_to_pin_yards: row[index.distance_to_pin_yards],
  carry_yards: row[index.carry_yards], total_yards: row[index.total_yards], spin_axis_degrees: row[index.spin_axis_degrees],
  gspro_club_index: row[index.gspro_club_index],
  raw_metrics: { isHoled: row[index.isHoled], isGimme: row[index.isGimme], startingPositionMeters: xyz(row[index.startingPositionMeters]), endingPositionMeters: xyz(row[index.endingPositionMeters]) },
  actual_club: row[index.actual_club], club_source: row[index.club_source], inferred_club: row[index.inferred_club],
  inference_confidence: row[index.inference_confidence], recommended_club: row[index.recommended_club],
}))
const roundIds = [...new Set(shots.map((shot) => shot.gspro_round_id))]
const times = (id) => shots.filter((s) => s.gspro_round_id === id).map((s) => s.observed_at).sort()
const rounds = roundIds.map((id) => ({ gspro_round_id: id, course_key: shots.find((s) => s.gspro_round_id === id).course_key, first_observed_at: times(id)[0], last_observed_at: times(id).at(-1), hole_scores: null }))

// 1. The bundle itself.
const { scoreRoundsForApi } = await import('../api/_roundScores.js')
const scores = scoreRoundsForApi(shots, rounds)
const oldGame = Object.values(scores).find((round) => round.score === 71)
assert.ok(oldGame, `The Old Game is a 71: got ${JSON.stringify(Object.values(scores).map((r) => r.score))}`)
assert.equal(oldGame.holes_finished, 18)
assert.equal(oldGame.holes.reduce((sum, hole) => sum + hole.strokes, 0), 71)
assert.ok(oldGame.holes.every((hole) => hole.finished))

// Strokes gained, as the Rounds page shows it: the categories add up to the total, and so do the holes.
const sg = oldGame.strokes_gained
assert.equal(sg.baseline, 'PGA Tour')
assert.equal(typeof sg.total, 'number')
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.05, `${what}: ${a} vs ${b}`)
near(sg.off_the_tee.strokes_gained + sg.approach.strokes_gained + sg.around_green.strokes_gained + sg.putting.strokes_gained, sg.total, 'categories add up')
near(oldGame.holes.reduce((sum, hole) => sum + (hole.strokes_gained ?? 0), 0), sg.total, 'holes add up')
assert.ok(sg.putting.shots > 0 && sg.approach.shots > 0)
// Par decides whether a tee shot is off the tee or an approach (course_pars from the player's course info).
const allPar = (par) => Object.fromEntries(Array.from({ length: 18 }, (_, i) => [String(i + 1), par]))
const asFours = scoreRoundsForApi(shots, rounds.map((round) => ({ ...round, course_pars: allPar(4) })))
const asThrees = scoreRoundsForApi(shots, rounds.map((round) => ({ ...round, course_pars: allPar(3) })))
const sameRound = (all) => all[Object.keys(scores).find((id) => scores[id] === oldGame)]
assert.ok(sameRound(asFours).strokes_gained.off_the_tee.shots >= sg.off_the_tee.shots && sameRound(asFours).strokes_gained.off_the_tee.shots > 0, 'tee shots on par 4s are off the tee')
assert.equal(sameRound(asThrees).strokes_gained.off_the_tee.shots, 0, 'no tee shot on a par 3 is off the tee')
assert.equal(sameRound(asFours).par, 72)
assert.equal(sameRound(asFours).holes[0].par, 4)
near(sameRound(asFours).strokes_gained.total, sg.total, 'par moves shots between categories, not the total')
// (Conceded holes are checked in test-round-history.mjs; this bundle runs the same code.)

// A round GSPro sent with no round id: the API lists it under the number Looper gives its sitting
// (private.no_round_id_sittings), and its -1 shots are scored as that round, the same 71.
{
  const { roundIdsForShotRows } = await import('../api/_roundScores.js')
  const oldGameId = Number(Object.keys(scores).find((id) => scores[id] === oldGame))
  const loose = shots.filter((shot) => shot.gspro_round_id === oldGameId).map((shot) => ({ ...shot, gspro_round_id: -1 }))
  const sittingId = -Math.floor(Date.parse(loose.map((shot) => shot.observed_at).sort()[0]) / 1000)
  assert.ok(roundIdsForShotRows(loose).every((id) => id === sittingId))
  const looseScores = scoreRoundsForApi(loose, [{ gspro_round_id: sittingId, course_key: loose[0].course_key, hole_scores: null }])
  assert.equal(looseScores[String(sittingId)]?.score, 71, 'a round with no GSPro round id scores as the same 71')
  assert.equal(looseScores[String(sittingId)].strokes_gained.total, oldGame.strokes_gained.total)
}

// 2. Through the web API: rounds get their scores; the shots are read over the rounds' span, paged.
process.env.VITE_SUPABASE_URL = 'https://example.supabase.co'
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'public-key'
const calls = []
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body)
  calls.push(body)
  let payload
  if (body.p_resource === 'rounds') payload = { rows: rounds, total: rounds.length, limit: 500, offset: 0, more: false }
  else if (body.p_resource === 'course_shots') {
    const offset = Number(body.p_args.offset ?? 0)
    // Two pages, to check paging.
    const half = Math.ceil(shots.length / 2)
    payload = offset === 0 ? { rows: shots.slice(0, half), more: true } : { rows: shots.slice(half), more: false }
  } else payload = { rows: [] }
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
}
const { default: data } = await import('../api/data.js')
const res = { headers: {}, code: 0, body: undefined, setHeader(k, v) { this.headers[k] = v }, status(c) { this.code = c; return this }, json(b) { this.body = b; return this }, end() { return this } }
await data({ method: 'GET', headers: {}, url: '/api/data?kind=rounds&key=good' }, res)
assert.equal(res.code, 200)
assert.ok(res.body.rows.some((row) => row.score === 71), 'The Old Game is 71 through the API')
assert.ok(res.body.rows.every((row) => Array.isArray(row.holes) && 'holes_finished' in row))
const shotCalls = calls.filter((c) => c.p_resource === 'course_shots')
assert.equal(shotCalls.length, 2, 'shots read in pages')
assert.ok(shotCalls[0].p_args.since && shotCalls[0].p_args.until, 'over the rounds\' own time span')
assert.equal(res.body.scores_note, undefined)

// 3. If the shots can't be read, the rounds still come back, saying why.
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body)
  if (body.p_resource === 'course_shots') return new Response('oops', { status: 500 })
  return new Response(JSON.stringify({ rows: rounds, more: false }), { status: 200 })
}
const res2 = { ...res, headers: {}, code: 0, body: undefined }
await data({ method: 'GET', headers: {}, url: '/api/data?kind=rounds&key=good' }, res2)
assert.equal(res2.code, 200)
assert.match(res2.body.scores_note, /could not be read/)

// The guide tells assistants to use the scores and what hole_scores really is.
const { GUIDE } = await import('../api/_looperData.js')
assert.match(GUIDE, /don't count shots or work them out yourself/)
assert.match(GUIDE, /PGA Tour baseline/)
assert.match(GUIDE, /club_source is "user"/)
assert.match(GUIDE, /not strokes gained/)
assert.match(GUIDE, /only holes GSPro conceded/)
assert.match(GUIDE, /saved in one go/)
console.log('data api scores ok')
