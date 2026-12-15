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
const rounds = roundIds.map((id) => ({ gspro_round_id: id, course_key: 'x', first_observed_at: times(id)[0], last_observed_at: times(id).at(-1), hole_scores: null }))

// 1. The bundle itself.
const { scoreRoundsForApi } = await import('../api/_roundScores.js')
const scores = scoreRoundsForApi(shots, rounds)
const oldGame = Object.values(scores).find((round) => round.score === 71)
assert.ok(oldGame, `The Old Game is a 71: got ${JSON.stringify(Object.values(scores).map((r) => r.score))}`)
assert.equal(oldGame.holes_finished, 18)
assert.equal(oldGame.holes.reduce((sum, hole) => sum + hole.strokes, 0), 71)
assert.ok(oldGame.holes.every((hole) => hole.finished))
// (Conceded holes are checked in test-round-history.mjs; this bundle runs the same code.)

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
assert.match(GUIDE, /don't count shots yourself/)
assert.match(GUIDE, /only holes GSPro conceded/)
assert.match(GUIDE, /saved in one go/)
console.log('data api scores ok')
