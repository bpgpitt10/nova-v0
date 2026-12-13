// EXPERIMENTAL Muni Golf rounds (28 Nov): Muni's local round store becomes Looper round rows that the
// Rounds, Your game and Putting pages read like GSPro's.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const m = await server.ssrLoadModule('/src/muni/muniRounds.ts')
  const { recordFromCloudRow, buildRounds } = await server.ssrLoadModule('/src/lib/roundHistory.ts')
  const { profilePutts } = await server.ssrLoadModule('/src/lib/puttingProfile.ts')

  // Ids: stable, above every GSPro id, safe integers, never negative (negative ids mean the range).
  const id = m.muniRoundNumber('7e5cfb91-4569-5bbe-d5d8-d7b1281c5ae0')
  assert.equal(id, m.muniRoundNumber('7e5cfb91-4569-5bbe-d5d8-d7b1281c5ae0'))
  assert.ok(m.isMuniRoundId(id) && Number.isSafeInteger(id) && id > 0)
  // Unreal cm (X forward, Y right, Z up) to GSPro-style metres (x right, y up, z forward).
  assert.deepEqual(m.muniWorld(10000, 200, 300), { x: 2, y: 3, z: 100 })
  assert.equal(m.muniSurfaceCode('deep_rough'), 3)
  assert.equal(m.muniSurfaceCode('Tee'), 18)
  assert.equal(m.muniSurfaceCode('water'), null)
  assert.equal(m.muniClub('I7'), '7i')
  assert.equal(m.muniClub('W3'), '3W')
  assert.equal(m.muniClub('H4'), '4H')
  assert.equal(m.muniClub('DR'), 'Driver')
  assert.equal(m.parFromLength(143), 3)
  assert.equal(m.parFromLength(288), 4)
  assert.equal(m.parFromLength(520), 5)

  // A par 4 in Muni: drive, wedge onto the green, one putt hit (18 ft), one awarded (auto-putt).
  const yd = 91.44 // cm per yard
  const pin = { x: 300 * yd, y: 0, z: 1000 }
  // Tee 500 m from Muni's origin (a ball at the origin reads as a junk record).
  const O = 50000
  const shot = (n, sx, sy, ex, ey, startSurface, endSurface, extra = {}) => ({
    id: `s${n}`, round_id: 'r1', round_hole_id: 'h1', shot_number: n, start_x: sx + O, start_y: sy + O, start_z: 1000,
    end_x: ex + O, end_y: ey + O, end_z: 1000, start_surface: startSurface, end_surface: endSurface, taken_at: String(1795921800 + n * 30),
    distance_to_pin: Math.hypot(pin.x - sx, pin.y - sy) / yd, distance_to_pin_after: Math.hypot(pin.x - ex, pin.y - ey) / yd, ...extra,
  })
  const payload = {
    status: 'ok',
    players: [{ id: 'p1', display_name: 'Me', is_active: 1 }, { id: 'p2', display_name: 'Friend', is_active: 0 }],
    rounds: [
      { id: 'r1', profile_id: 'p1', course_id: 'c1', tee_id: 'Blue', green_stimp: 10, gimme_radius: 'autoPutt', started_at: '1795921800' },
      { id: 'r2', profile_id: 'p2', course_id: 'c1', started_at: '1795921000' },
    ],
    holes: [{ id: 'h1', round_id: 'r1', hole_number: 1, pin_x: pin.x + O, pin_y: pin.y + O, pin_z: pin.z }],
    shots: [
      shot(1, 0, 0, 220 * yd, 5 * yd, 'tee', 'fairway', { club_used: 'DR', ball_speed: 140, vla: 12, total_spin: 2600, carry_yards: 205, raw_carry_yards: 211.5 }),
      shot(2, 220 * yd, 5 * yd, 294 * yd, 0, 'fairway', 'green', { club_used: 'GW', ball_speed: 80, carry_yards: 70 }),
      shot(3, 294 * yd, 0, 299.5 * yd, 0, 'green', 'green', { club_used: 'PT', is_putt: 1, ball_speed: 6, hla: -1.5 }),
      shot(4, 299.5 * yd, 0, pin.x, pin.y, 'green', 'green', { club_used: 'PT', is_putt: 1, is_auto: 1, distance_to_pin_after: null }),
      shot(5, 0, 0, 10, 10, 'tee', 'rough', { is_mulligan: 1 }),
      { ...shot(9, 0, 0, 1, 1, 'tee', 'rough'), round_id: 'r2' },
    ],
    sessions: [],
    courses: { c1: { name: 'Test Muni GC', pars: { 1: 4 }, osm: { type: 'way', id: '1' } } },
  }
  const imports = m.muniRoundImports(payload)
  // Only the active Muni player's rounds; mulligans left out.
  assert.equal(imports.length, 1)

  // 13 Dec: the account's own Muni profiles are remembered; another profile's rounds are asked about.
  {
    // Nothing remembered: the active profile is taken as the account's; the friend's round is asked about.
    const first = m.muniProfileChoice(payload, { mine: [], notMe: [] })
    assert.deepEqual(first.mine, ['p1'])
    assert.deepEqual(first.ask, [{ id: 'p2', name: 'Friend', rounds: 1 }])
    // The friend's profile is active in Muni the next time Looper looks: still not the account's.
    const swapped = { ...payload, players: [{ id: 'p1', display_name: 'Me', is_active: 0 }, { id: 'p2', display_name: 'Friend', is_active: 1 }] }
    const later = m.muniProfileChoice(swapped, { mine: ['p1'], notMe: [] })
    assert.deepEqual(later.mine, ['p1'])
    assert.equal(later.ask[0].id, 'p2')
    assert.deepEqual(m.muniRoundImports(swapped, new Set(later.mine)).map((round) => round.sourceRoundId), imports.map((round) => round.sourceRoundId))
    // "Not me" isn't asked again; "yes" brings that profile's rounds in too.
    assert.deepEqual(m.muniProfileChoice(swapped, { mine: ['p1'], notMe: ['p2'] }).ask, [])
    assert.equal(m.muniRoundImports(swapped, new Set(['p1', 'p2'])).length, 2)
    // No profile marked active and two with rounds: nobody's until the player says.
    const none = { ...payload, players: payload.players.map((player) => ({ ...player, is_active: 0 })) }
    const unsure = m.muniProfileChoice(none, { mine: [], notMe: [] })
    assert.deepEqual(unsure.mine, [])
    assert.equal(unsure.ask.length, 2)
  }
  const round = imports[0]
  assert.equal(round.courseKey, 'muni:c1')
  assert.equal(round.courseName, 'Test Muni GC')
  assert.deepEqual(round.pars, { 1: 4 })
  assert.equal(round.parSource, 'scorecard')
  assert.equal(round.shots.length, 4)
  assert.ok(round.shots.every((s) => s.include_in_analysis === false && s.course_key === 'muni:c1'))
  assert.equal(round.roundSettings.sim, 'muni')
  const [drive, wedge, putt, awarded] = round.shots
  assert.equal(drive.actual_club, 'Driver')
  assert.equal(drive.club_source, 'sim')
  assert.equal(drive.starting_surface_raw, 18)
  // Muni's flat, clean-lie, calm carry rides along for the flight comparison.
  assert.equal(drive.raw_metrics.rawCarryYards, 211.5)
  assert.equal(wedge.raw_metrics.rawCarryYards, null)
  assert.equal(wedge.ending_surface_raw, 5)
  assert.equal(putt.raw_metrics.putt.startOffsetDeg, -1.5)
  assert.equal(awarded.raw_metrics.isHoled, true)
  assert.equal(awarded.raw_metrics.isGimme, true)
  assert.equal(awarded.ball_speed_mph, null)
  assert.equal(awarded.distance_to_pin_yards, 0)

  // Read by the round pages exactly like a GSPro round.
  const records = round.shots.map((s) => recordFromCloudRow(s))
  const [summary] = buildRounds(records, { 'muni:c1': { name: 'Test Muni GC', pars: { 1: 4 } } })
  assert.equal(summary.courseName, 'Test Muni GC')
  const hole = summary.holes[0]
  assert.equal(hole.complete, true)
  assert.equal(hole.strokes, 4)
  assert.equal(hole.putts, 2)
  assert.equal(hole.gir, true)
  assert.equal(hole.fir, true)
  assert.ok(hole.sg != null)
  assert.equal(hole.shots[0].club, 'Driver')
  assert.equal(Math.round(hole.shots[0].startYds), 300)
  // The putt the player hit reaches the Putting page (line and pace); the awarded one doesn't.
  const putts = profilePutts({ ...summary, counts: true })
  assert.equal(putts.length, 1)
  assert.equal(Math.round(putts[0].lengthFt), 18)
  assert.equal(putts[0].pace, 'short')
  assert.equal(putts[0].startDirectionDeg, -1.5)

  console.log('muni rounds ok')

  // 13 Dec: Muni's range shots (practice rounds) into the Practice Range.
  {
    const { muniRangeShots } = await server.ssrLoadModule('/src/muni/muniRange.ts')
    const range = {
      status: 'ok',
      players: [{ id: 'me', display_name: 'Me', is_active: 1 }, { id: 'kid', display_name: 'Kid', is_active: 0 }],
      rounds: [
        { id: 'pr', profile_id: 'me', is_practice: 1 },
        { id: 'kidpr', profile_id: 'kid', is_practice: 1 },
        { id: 'real', profile_id: 'me', is_practice: 0 },
      ],
      shots: [
        { id: 's2', round_id: 'pr', round_hole_id: 'h', shot_number: 2, taken_at: '1797200020', club_used: 'I7', ball_speed: 120.4, vla: 17.1, hla: -1.2, total_spin: 6400, spin_axis: 2.5, carry_yards: 171.2, total_yards: 180.5, offline_yards: -3.1, apex_feet: 96, club_speed: 88 },
        { id: 's1', round_id: 'pr', round_hole_id: 'h', shot_number: 1, taken_at: '1797200010', club_used: 'DR', ball_speed: 160, carry_yards: 250 },
        { id: 'old', round_id: 'pr', round_hole_id: 'h', shot_number: 0, taken_at: '1797100000', club_used: 'I7', carry_yards: 170 },
        { id: 'mull', round_id: 'pr', round_hole_id: 'h', shot_number: 3, taken_at: '1797200030', is_mulligan: 1, club_used: 'I7' },
        { id: 'putt', round_id: 'pr', round_hole_id: 'h', shot_number: 4, taken_at: '1797200040', is_putt: 1, club_used: 'PT' },
        { id: 'kid1', round_id: 'kidpr', round_hole_id: 'h', shot_number: 1, taken_at: '1797200050', club_used: 'I9' },
        { id: 'rd1', round_id: 'real', round_hole_id: 'h', shot_number: 1, taken_at: '1797200060', club_used: 'DR' },
        { id: 'odd', round_id: 'pr', round_hole_id: 'h', shot_number: 5, taken_at: '1797200070', club_used: 'XX', carry_yards: 99 },
      ],
    }
    const shots = muniRangeShots(range, 1797200000 * 1000, { selectedClub: 'PW', selectedShotVariantId: 'stock', clubs: ['Driver', '7i', 'PW'] })
    assert.deepEqual(shots.map((shot) => shot.id), ['muni-range-s1', 'muni-range-s2', 'muni-range-odd'], 'since the session began, oldest first; no putts, mulligans, other profiles or rounds')
    assert.deepEqual(shots.map((shot) => shot.club), ['Driver', '7i', 'PW'], "Muni's club when the bag has it, else the picked club")
    const seven = shots[1]
    assert.equal(seven.carryYards, 171.2)
    assert.equal(seven.totalYards, 180.5)
    assert.equal(seven.offlineYards, -3.1)
    assert.equal(seven.ballSpeedMph, 120.4)
    assert.equal(seven.verticalLaunchAngleDegrees, 17.1)
    assert.equal(seven.totalSpinRpm, 6400)
    assert.equal(seven.peakHeight, 32, 'apex 96 ft is 32 yd')
    assert.equal(seven.clubSpeed, 88)
    assert.equal(seven.capturedAt, new Date(1797200020 * 1000).toISOString())
    assert.equal(seven.source, 'simread')
    assert.deepEqual(muniRangeShots({ status: 'absent' }, 0, { selectedClub: 'PW', selectedShotVariantId: 'stock' }), [])
  }
} finally {
  await server.close()
}
