// An On Course Practice session is not a round (22 Dec 2026: one showed up in Rounds with nothing
// in it). GSPro counts a round's shots from 1 and gives a practice shot 0. A session where GSPro
// counted nothing is filed with the range; a round is untouched, and so is a round id that holds
// both a round and practice shots.
import assert from 'node:assert/strict'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
try {
  const h = await load('/src/lib/roundHistory.ts')
  let n = 0
  const row = (round, hole, holeShot, global, extra = {}) => ({
    gspro_round_id: round, course_key: 'Briarwood_West_GSP', hole_number: hole, hole_shot: holeShot, global_shot_number: global,
    observed_at: new Date(Date.UTC(2026, 11, 22, 15, 0, n++)).toISOString(),
    starting_surface_raw: holeShot <= 1 ? 18 : 2, ending_surface_raw: 2, distance_to_pin_yards: Math.max(0, 300 - holeShot * 140),
    carry_yards: 150, total_yards: 155, spin_axis_degrees: 0, gspro_club_index: 1,
    raw_metrics: { startingPositionMeters: { x: 0, y: 0, z: holeShot * 100 }, endingPositionMeters: { x: 0, y: 0, z: holeShot * 100 + 90 }, ...extra },
    actual_club: null, club_source: null, inferred_club: null, inference_confidence: null, recommended_club: null,
  })
  const records = (rows) => rows.map(h.recordFromCloudRow)

  // Practice: seven shots on one hole, numbered 0 to 6, none counted by GSPro.
  const practice = records(Array.from({ length: 7 }, (_, i) => row(410, 1, i, 0)))
  assert.ok(practice.every((record) => record.practice === true))
  const [session] = h.buildRounds(practice)
  assert.equal(session.status, 'range', 'a practice session is filed with the range, not as a round')
  assert.equal(session.counts, false)

  // A round: counted from 1. Exactly as before.
  const roundRows = [row(411, 1, 1, 1), row(411, 1, 2, 2), row(411, 1, 3, 3, { isHoled: true }), row(411, 2, 1, 4), row(411, 2, 2, 5, { isHoled: true })]
  const [round] = h.buildRounds(records(roundRows))
  assert.notEqual(round.status, 'range')
  assert.deepEqual(round, h.buildRounds(records(roundRows).map(({ practice: _unused, ...rest }) => rest))[0], 'knowing the count changes nothing for a round')

  // One round id holding a round and practice shots: left as it was.
  const mixed = h.buildRounds(records([...roundRows.map((r) => ({ ...r, gspro_round_id: 412 })), row(412, 5, 0, 0), row(412, 5, 1, 0)]))
  assert.equal(mixed.length, 1)
  assert.notEqual(mixed[0].status, 'range')

  // Rows that carry no count at all (older saves, other sims): never taken for practice.
  const noCount = roundRows.map(({ global_shot_number: _unused, ...rest }) => ({ ...rest, gspro_round_id: 413 }))
  assert.ok(records(noCount).every((record) => record.practice === false))
  assert.notEqual(h.buildRounds(records(noCount))[0].status, 'range')

  // The browser's own copy of a shot says the same.
  const archived = { roundId: 414, courseKey: 'x', holeNumber: 1, holeShot: 2, globalShotNumber: 0, startingSurfaceRaw: 2, endingSurfaceRaw: 2,
    distanceToPinYds: 100, carryYards: 100, totalYards: 100, spinAxisDegrees: 0, gsproClubIndex: 1, isHoled: false, isGimme: false, rawMetrics: {} }
  assert.equal(h.recordFromArchivedShot(archived).practice, true)
  assert.equal(h.recordFromArchivedShot({ ...archived, globalShotNumber: 3 }).practice, false)
  assert.equal(h.recordFromArchivedShot({ ...archived, globalShotNumber: null }).practice, false)

  console.log('practice is not a round: ok')
} finally {
  await server?.close()
}
