// One bag per sim (13 Dec 2026): GSPro and Muni swings never build the same bag; Muni course swings
// count with a club armed in Looper, at Muni's own calm, flat carry.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const B = await server.ssrLoadModule('/src/lib/bagSim.ts')
  const { courseSessionsFromRecords } = await server.ssrLoadModule('/src/lib/courseSessions.ts')
  const { recordFromCloudRow } = await server.ssrLoadModule('/src/lib/roundHistory.ts')
  const { muniArmsForShots } = await server.ssrLoadModule('/src/muni/muniPickLog.ts')

  const range = (source, n) => ({ id: `r-${source}`, startedAt: '2026-12-13T10:00:00Z', endedAt: '2026-12-13T10:30:00Z', shots: Array.from({ length: n }, (_, i) => ({ id: `${source}${i}`, club: '7i' })), metadata: { source } })
  const sessions = [range('gspro', 4), range('muni', 3)]
  assert.deepEqual(B.sessionsForSim(sessions, 'muni').map((s) => s.id), ['r-muni'])
  assert.deepEqual(B.sessionsForSim(sessions, 'gspro').map((s) => s.id), ['r-gspro'])
  assert.equal(B.sessionSim({ metadata: undefined }), 'gspro', 'old sessions are GSPro')

  const rec = (over) => ({ roundId: 9, holeNumber: 1, holeShot: 1, observedAt: '2026-12-13T12:00:00Z', startSurface: 18, club: 'Driver', clubSource: 'armed', recommendedClub: 'Driver', ballSpeedMph: 150, launchDeg: 11, spinRpm: 2800, ...over })
  const records = [rec({ sim: 'gspro' }), rec({ sim: 'muni', simFlatCarryYds: 241 }), rec({ sim: 'muni', holeNumber: 2, simFlatCarryYds: 238 }), rec({ sim: 'pureplay' }), rec({ sim: 'muni', holeNumber: 3, clubSource: 'inferred' })]
  assert.equal(B.recordsForSim(records, 'muni').length, 3)
  assert.equal(B.recordsForSim(records, 'gspro').length, 1, 'Pureplay is in neither bag')
  // A Muni-only player's bag is Muni; ties and new players are GSPro.
  assert.deepEqual(B.swingsBySim(sessions, records), { gspro: 5, muni: 5 })
  assert.equal(B.mainBagSim(sessions, records), 'gspro')
  assert.equal(B.mainBagSim([range('muni', 10)], records), 'muni')
  assert.equal(B.mainBagSim([], []), 'gspro')

  // Muni course swings become Muni sessions at Muni's own flat carry; GSPro's stay GSPro.
  const course = courseSessionsFromRecords(records, () => 240)
  const muni = course.find((s) => s.metadata.source === 'muni')
  assert.ok(muni, 'a Muni course session')
  assert.equal(muni.metadata.measurementProfile, 'muni/sim-v1')
  assert.deepEqual(muni.shots.map((s) => s.carryYards).sort(), [238, 241], 'armed Muni swings only, at their flat carry')
  assert.ok(course.find((s) => s.metadata.source === 'gspro'), 'and a GSPro one')
  assert.notEqual(muni.id, course.find((s) => s.metadata.source === 'gspro').id)

  // Muni's own club is shown but is a guess; a club armed in Looper is the club hit.
  const row = { gspro_round_id: 8.1e15, course_key: 'muni:x', hole_number: 1, hole_shot: 1, observed_at: '2026-12-13T12:00:00Z', raw_metrics: { sim: 'muni', rawCarryYards: 241 } }
  const guessed = recordFromCloudRow({ ...row, actual_club: 'Driver', club_source: 'sim' })
  assert.equal(guessed.club, 'Driver')
  assert.equal(guessed.clubSource, 'inferred')
  assert.equal(guessed.simFlatCarryYds, 241)
  assert.equal(recordFromCloudRow({ ...row, actual_club: '3W', club_source: 'user' }).clubSource, 'armed')

  // The armed club goes on the shot it was armed for, by where it was hit from.
  const kept = { 77: [{ hole: 1, toPinYds: 400, tee: true, club: '3W' }, { hole: 1, toPinYds: 152.4, tee: false, club: '7i' }] }
  const shots = [
    { hole_number: 1, hole_shot: 1, starting_surface_raw: 18, distance_to_pin_yards: 152 },
    { hole_number: 1, hole_shot: 2, starting_surface_raw: 2, distance_to_pin_yards: 10 },
    { hole_number: 1, hole_shot: 3, starting_surface_raw: 5, distance_to_pin_yards: 0 },
  ]
  assert.deepEqual(muniArmsForShots(77, shots, kept), ['3W', '7i', null])
  // 13 Dec: beside Muni with no Muni swings, Looper gave no pick. A club short of swings in this sim
  // plans from the other sim's; one sim per club, never a mix within a club.
  {
    const shotsOf = (club, n) => Array.from({ length: n }, (_, i) => ({ id: `${club}${i}`, club }))
    const gspro = { id: 'g', shots: [...shotsOf('7i', 20), ...shotsOf('Driver', 20)], metadata: { source: 'gspro' } }
    const muniRange = { id: 'm', shots: [...shotsOf('7i', 6), ...shotsOf('Driver', 2)], metadata: { source: 'muni' } }
    const plan = B.planningInputsForSim([gspro, muniRange], [], 'muni')
    const clubsBySource = plan.sessions.map((s) => [s.metadata.source, [...new Set(s.shots.map((x) => x.club))]])
    assert.deepEqual(clubsBySource, [['muni', ['7i']], ['gspro', ['Driver']]])
    assert.deepEqual(plan.borrowed, ['Driver'])
    const empty = B.planningInputsForSim([gspro], [], 'muni')
    assert.equal(empty.sessions.length, 1, 'no Muni swings: the GSPro bag')
    assert.equal(B.planningInputsForSim([gspro, muniRange], [], 'gspro').sessions.map((s) => s.id).join(), 'g', 'GSPro has enough of both')
  }
  {
    // 27 Dec: a new player's 9 range swings over 3 clubs gave no pick for 8 holes. Nothing to plan with
    // and no starting bag: Live Caddie says so. A starting bag, or one club with enough swings, ends it.
    const shotsOf = (club, n) => Array.from({ length: n }, (_, i) => ({ id: `${club}${i}`, club }))
    const thin = { id: 'm', shots: [...shotsOf('7i', 3), ...shotsOf('PW', 2), ...shotsOf('SW', 4)], metadata: { source: 'muni' } }
    const planOf = (list, sim) => B.planningInputsForSim(list, [], sim).sessions
    assert.equal(B.noClubNumbers(planOf([thin], 'muni'), null), true)
    assert.equal(B.noClubNumbers([], null), true, 'no swings at all')
    assert.equal(B.noClubNumbers(planOf([thin], 'muni'), { clubs: [] }), false, 'a starting bag')
    assert.equal(B.noClubNumbers(planOf([thin, { ...thin, id: 'm2', shots: shotsOf('7i', 2) }], 'muni'), null), false, 'five 7 irons')
    assert.equal(B.noClubNumbers(planOf([thin], 'gspro'), null), false, "the other sim's swings are used")
  }
  {
    // The toggle (19 Dec): an empty bag is never a dead end.
    assert.equal(B.bagSimToggleShows({ gspro: 40, muni: 8 }, 'gspro'), true, 'swings in both')
    assert.equal(B.bagSimToggleShows({ gspro: 40, muni: 0 }, 'gspro'), false, 'GSPro only, GSPro shown: no toggle')
    assert.equal(B.bagSimToggleShows({ gspro: 40, muni: 0 }, 'muni'), true, 'Muni picked with no Muni swings: a way back')
    assert.equal(B.bagSimToggleShows({ gspro: 0, muni: 30 }, 'gspro'), true, 'Muni-only player on an empty GSPro bag')
    assert.equal(B.bagSimToggleShows({ gspro: 0, muni: 30 }, 'muni'), false)
  }
  console.log('bag sim ok')
} finally {
  await server.close()
}
