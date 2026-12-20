// Your game (where you lose strokes): built from real captured rounds. The
// Old Game alone gives early reads, no "vs your normal", and putting without
// the 16 gimmes; a second round turns on the comparison.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})

try {
  const history = await load('/src/lib/roundHistory.ts')
  const { buildYourGame, FIRM_SHOTS } = await load('/src/lib/yourGame.ts')
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/round-history/rounds-268-269.json', import.meta.url), 'utf8'))
  const index = Object.fromEntries(fixture.columns.map((name, i) => [name, i]))
  const xyz = (value) => (value ? { x: value[0], y: value[1], z: value[2] } : null)
  const rows = fixture.rows.map((row) => ({
    gspro_round_id: row[index.gspro_round_id], course_key: row[index.course_key], hole_number: row[index.hole_number],
    hole_shot: row[index.hole_shot], observed_at: row[index.observed_at], starting_surface_raw: row[index.starting_surface_raw],
    ending_surface_raw: row[index.ending_surface_raw], distance_to_pin_yards: row[index.distance_to_pin_yards],
    carry_yards: row[index.carry_yards], total_yards: row[index.total_yards], spin_axis_degrees: row[index.spin_axis_degrees],
    gspro_club_index: row[index.gspro_club_index],
    raw_metrics: { isHoled: row[index.isHoled], isGimme: row[index.isGimme], startingPositionMeters: xyz(row[index.startingPositionMeters]), endingPositionMeters: xyz(row[index.endingPositionMeters]) },
    actual_club: row[index.actual_club], club_source: row[index.club_source], inferred_club: row[index.inferred_club],
    inference_confidence: row[index.inference_confidence], recommended_club: row[index.recommended_club],
  }))
  const records = rows.map(history.recordFromCloudRow)
  // The FarmLinks Live Caddie test session is marked "doesn't count", as a player would (Looper no longer
  // guesses which rounds are tests, 15 Dec). Unmarked it counts.
  const unmarked = buildYourGame(history.buildRounds(records, { Links_v1: { name: 'The Old Game' } }))
  assert.equal(unmarked.rounds, 2, 'every round counts until marked')
  const rounds = history.buildRounds(records, { Links_v1: { name: 'The Old Game' } }, { 269: { countState: 'excluded' } })

  const game = buildYourGame(rounds)
  assert.equal(game.rounds, 1, 'the FarmLinks test session, marked, is left out')
  assert.equal(game.holes, 18)
  assert.deepEqual(game.courses, ['The Old Game'])
  assert.ok(game.typical != null && game.typical < 0.5 && game.typical > -1, `typical ${game.typical}`)
  // Every field shot lands in exactly one rung.
  const old = rounds.find((r) => r.roundId === 268)
  const field = history.scoredShots(old).filter((s) => s.sg != null && (s.category === 'approach' || s.category === 'around-green'))
  assert.equal(game.ladder.reduce((sum, r) => sum + r.shots, 0), field.length)
  assert.ok(game.ladder.every((r) => r.dots <= 5 && r.onGreen <= r.shots))
  // Leaks and strengths are strokes per round vs your typical shot, early reads under 30 shots.
  for (const s of [...game.leaks, ...game.strengths]) {
    assert.equal(s.early, s.shots < FIRM_SHOTS)
    if (!s.id.startsWith('putt-')) assert.ok(Math.abs(s.perRound - s.sgPerShot * s.shots) < 1e-9, '18 holes: per round = per shot vs tour × shots')
  }
  // One scale, vs the tour: the four categories on top, and tee shots and putting compete for the leak slots.
  assert.deepEqual(game.categories.map((c) => c.id), ['off-the-tee', 'approach', 'around-green', 'putting'])
  for (const id of ['off-the-tee', 'approach', 'around-green']) {
    const row = game.categories.find((c) => c.id === id)
    assert.ok(Math.abs(row.perRound - old.sg.categories[id].sg) < 1e-9, `${id} matches the round page on an 18-hole round`)
  }
  const tee = game.categories[0]
  assert.equal(game.leaks[0].id, 'tee', 'the biggest loss in the Old Game is off the tee')
  assert.ok(Math.abs(game.leaks[0].perRound - tee.perRound) < 1e-9)
  // Putting is real putts only (no gimme credit), split so Read + Line + Pace add up to it.
  const puttingRow = game.categories[3]
  assert.ok(puttingRow.perRound < old.sg.categories.putting.sg, 'gimmes flatter the round-page number')
  assert.equal(puttingRow.href, '/game/putting')
  const all = buildYourGame(rounds)
  assert.equal(all.categories[3].shots, 14)
  assert.ok(game.leaks.every((s) => s.perRound < 0) && game.strengths.every((s) => s.perRound > 0))
  // Putting: 30 putts, 16 gimmes -> 14 real putts across the buckets.
  assert.deepEqual(game.putting.map((b) => b.label), ['5–10 ft', '10–15 ft', '15–25 ft', '25–35 ft', '35–50 ft', '50 ft +'])
  assert.equal(game.putting.reduce((sum, b) => sum + b.putts, 0), 14)
  assert.equal(game.gimmes, 16)
  assert.ok(game.putting[4].made >= 1, 'the 46-footer on 13')
  // One round: nothing to compare with yet.
  assert.equal(game.vsNormal, null)

  // A second, later copy of the round: the comparison turns on and reads even.
  const later = { ...old, roundId: 999, playedAt: '2099-01-01T00:00:00Z' }
  const two = buildYourGame([old, later])
  assert.equal(two.vsNormal.normalHoles, 18)
  assert.ok(two.vsNormal.rows.every((r) => r.perShot == null || Math.abs(r.perShot) < 1e-9), 'same shots -> no change')
  // Auto putt rounds keep putting out.
  assert.equal(buildYourGame([{ ...old, autoPutt: true }]).putting.reduce((sum, b) => sum + b.putts, 0), 0)

  // The stacked chart (7 Dec): each area's parts add up to its total, so the column is honest.
  assert.deepEqual(game.stack.map((c) => c.id), ['off-the-tee', 'approach', 'around-green', 'putting'])
  for (const column of game.stack) {
    const sum = column.slices.reduce((total, slice) => total + slice.perRound, 0)
    assert.ok(column.total == null || Math.abs(sum - column.total) < 1e-6, `${column.label}: parts ${sum} vs total ${column.total}`)
    assert.ok(column.slices.every((slice) => slice.shots > 0), `${column.label} has no empty parts`)
  }
  assert.ok(game.stack[0].slices.some((slice) => slice.label === 'Length vs tour'))
  // The short game is 50 yd and in: no approach starts inside it.
  assert.ok(rounds.flatMap((r) => r.holes.flatMap((h) => h.shots)).every((shot) => shot.category !== 'approach' || shot.startYds == null || shot.startYds > 50))
  // Hero shots and Carnage: by area, best (worst) first, five at most, heroes gain and carnage loses.
  for (const [list, sign] of [[game.heroes, 1], [game.carnage, -1]]) {
    assert.deepEqual(list.map((b) => b.category), ['off-the-tee', 'approach', 'around-green', 'putting'])
    for (const bucket of list) {
      assert.ok(bucket.moments.length <= 5)
      assert.ok(bucket.moments.every((m) => m.shot.category === bucket.category && Math.sign(m.shot.sg) === sign))
      const values = bucket.moments.map((m) => m.shot.sg * sign)
      assert.deepEqual(values, [...values].sort((a, b) => b - a), `${bucket.category} is in order`)
    }
  }
  assert.ok(game.heroes.some((b) => b.moments.length > 0) && game.carnage.some((b) => b.moments.length > 0))

  console.log(`PASS: your game from the Old Game: typical ${game.typical.toFixed(2)}, leaks [${game.leaks.map((s) => `${s.label} ${s.perRound.toFixed(2)}`).join('; ')}], strengths [${game.strengths.map((s) => `${s.label} ${s.perRound.toFixed(2)}`).join('; ')}], putts ${game.putting.map((b) => `${b.label} ${b.made}/${b.putts}`).join(', ')}.`)
} finally {
  await server?.close()
}
