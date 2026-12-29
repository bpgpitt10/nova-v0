// Course full swings count the same as range swings in the bag (Brian, 9 Dec 2026): carry, left/right
// spread and mishits. lib/courseSessions turns them into range-style sessions, one per day.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { courseSessionsFromRecords, withCourseSessions, flatCourseFlight, isCourseSession, isCourseShot } =
    await server.ssrLoadModule('/src/lib/courseSessions.ts')
  const { buildLiveCaddieProfileSet } = await server.ssrLoadModule('/src/liveCaddie/profileProvider.ts')
  const { buildMishitPlanningState } = await server.ssrLoadModule('/src/lib/mishitPlanningPopulation.ts')
  const { TEE_SHOT_VARIANT_ID } = await server.ssrLoadModule('/src/lib/shotVariants.ts')

  let at = 0
  const shot = (over) => ({
    roundId: 7, courseKey: 'x', holeNumber: 1, holeShot: 1,
    observedAt: `2026-12-08T15:${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at++ % 60).padStart(2, '0')}Z`,
    startSurface: 18, endSurface: 2, distanceToPinYds: 150, carryYards: 230, totalYards: 245, spinAxisDegrees: 0, gsproClubIndex: 1,
    isHoled: false, isGimme: false, start: null, end: null, club: 'Driver', clubSource: 'armed', clubConfidence: 1, recommendedClub: 'Driver',
    ballSpeedMph: 147.2, rawBallSpeedMph: 147.2, launchDeg: 11, spinRpm: 2600, startDirectionDeg: 0, ...over,
  })
  const stock = () => 240

  // 1. Left and right against the aim line: start direction (negative is left) plus the curve.
  // How far a course swing carried is GSPro's own number, the same as a range swing's (29 Dec 2026). Launches from
  // a real round on 28 Dec: Looper's own flight model said 169 to 179 for the three irons.
  const { flatCarryFromLaunch } = await server.ssrLoadModule('/src/lib/looperLock.ts')
  for (const [mph, launch, spin, yds] of [[116, 18.4, 7415, 159], [114, 19.5, 7627, 155], [112, 18.9, 8094, 151], [153, 12.9, 2335, 260]]) {
    assert.ok(Math.abs(flatCarryFromLaunch(mph, launch, spin) - yds) < 2.5, `${mph} mph: ${flatCarryFromLaunch(mph, launch, spin)}`)
    const flight = flatCourseFlight(shot({ ballSpeedMph: mph, rawBallSpeedMph: mph, launchDeg: launch, spinRpm: spin, spinAxisDegrees: 0, startDirectionDeg: 0 }))
    assert.ok(Math.abs(flight.carryYds - flatCarryFromLaunch(mph, launch, spin)) < 0.01, 'the bag and the club check use one number')
  }
  // Just outside what GSPro was measured at, no jump: 1,500 rpm is the edge.
  assert.ok(Math.abs(flatCarryFromLaunch(150, 12, 1499) - flatCarryFromLaunch(150, 12, 1501)) < 0.5)
  assert.ok(flatCarryFromLaunch(150, 12, 1200) > 200)
  const straight = flatCourseFlight(shot({}))
  assert.ok(Math.abs(straight.offlineYds) < 0.5, `straight: ${straight.offlineYds}`)
  const pushed = flatCourseFlight(shot({ startDirectionDeg: 3 }))
  assert.ok(pushed.offlineYds > 9 && pushed.offlineYds < 15, `3° right: ${pushed.offlineYds}`)
  const pulled = flatCourseFlight(shot({ startDirectionDeg: -3 }))
  assert.ok(Math.abs(pulled.offlineYds + pushed.offlineYds) < 0.01, 'left is the mirror of right')
  const fade = flatCourseFlight(shot({ spinAxisDegrees: 12 }))
  assert.ok(fade.offlineYds > 8, `fade curves right: ${fade.offlineYds}`)
  const draw = flatCourseFlight(shot({ spinAxisDegrees: -12 }))
  assert.ok(draw.offlineYds < -8, `draw curves left: ${draw.offlineYds}`)
  assert.ok(Math.abs(pushed.carryYds - straight.carryYds) < 1, 'a few degrees off line barely changes carry')
  // No start direction captured: the carry still counts, the miss doesn't.
  assert.equal(flatCourseFlight(shot({ startDirectionDeg: null })).offlineYds, null)
  assert.equal(flatCourseFlight(shot({ launchDeg: null })), null)

  // 2. One session per day, every swing a range-style shot tagged as from the course.
  const day1 = [0, 2, -4, 1].map((dir, hole) => shot({ holeNumber: hole + 1, startDirectionDeg: dir }))
  const day2 = [shot({ roundId: 8, observedAt: '2026-12-09T16:00:00Z', holeNumber: 1 })]
  const sessions = courseSessionsFromRecords([...day1, ...day2], stock)
  assert.equal(sessions.length, 2)
  assert.equal(sessions[0].shots.length, 1, 'newest day first')
  assert.equal(sessions[1].shots.length, 4)
  assert.ok(sessions.every(isCourseSession))
  assert.ok(sessions.flatMap((s) => s.shots).every((s) => isCourseShot(s) && s.included && s.club === 'Driver'))
  assert.equal(sessions[1].metadata.measurementProfile, 'gspro/simread-v1', 'with GSPro range swings, so mishits are judged together')
  assert.equal(new Set(sessions.flatMap((s) => s.shots.map((x) => x.id))).size, 5, 'ids are unique')

  // 3. Same rules as the Course column: locked-in clubs only, GSPro only, rounds not the range.
  assert.equal(courseSessionsFromRecords([shot({ clubSource: 'inferred' }), shot({ sim: 'muni', holeNumber: 2 }), shot({ roundId: -1, holeNumber: 3 })], stock).length, 0)

  // 4. A wood or hybrid off the tee goes to its tee shot; off the ground, to its stock shot. A Driver is just a Driver.
  const wood = { club: '3W', recommendedClub: '3W', launchDeg: 11, spinRpm: 3400, ballSpeedMph: 140, rawBallSpeedMph: 140 }
  const woodSessions = courseSessionsFromRecords([
    shot({ ...wood, holeNumber: 1 }),
    shot({ holeNumber: 2, distanceToPinYds: 250 }),
    shot({ ...wood, holeNumber: 2, holeShot: 2, startSurface: 2 }),
  ], (club) => (club === '3W' ? 220 : 240))
  const woodShots = woodSessions.flatMap((s) => s.shots)
  assert.equal(woodShots.find((s) => s.id.endsWith('-1-1')).shotVariantId, TEE_SHOT_VARIANT_ID)
  assert.equal(woodShots.find((s) => s.id.endsWith('-2-2')).shotVariantId, undefined)
  assert.equal(sessions[1].shots[0].shotVariantId, undefined)

  // 4b. A locked-in club that wasn't the one swung (LW locked in, a 143 mph drive hit) adds no LW swing,
  // so a starting-bag LW of 80 isn't pulled toward 233 (it was about 131 after one such swing).
  const wrongLw = shot({ club: 'LW', recommendedClub: 'LW', ballSpeedMph: 143.2, rawBallSpeedMph: 143.2, launchDeg: 12, spinRpm: 2700,
    start: { x: 0, y: 0, z: 0 }, end: { x: 0, y: 0, z: 220 }, distanceToPinYds: 226 })
  assert.equal(courseSessionsFromRecords([wrongLw], (club) => (club === 'LW' ? 80 : 240)).length, 0)

  // 5. "Keep my number": a pinned club's course swings stay out.
  assert.equal(courseSessionsFromRecords(day1, stock, ['Driver']).length, 0)

  // 6. Mishits stay in, and the classifier sorts them with the range swings of the same club.
  const range = {
    id: 'range-1', startedAt: '2026-12-01T15:00:00Z', endedAt: '2026-12-01T16:00:00Z',
    metadata: { app: 'nova-validation', schemaVersion: 1, source: 'gspro' },
    shots: Array.from({ length: 30 }, (_, i) => ({
      id: `r${i}`, club: 'Driver', included: true, capturedAt: `2026-12-01T15:${String(i).padStart(2, '0')}:00Z`,
      enrichmentStatus: 'raw_only', source: 'simread',
      ballSpeedMph: 146 + (i % 5) - 2, launchAngleDeg: 11, spinRpm: 2600, carryYards: 236 + (i % 7) - 3, offlineYards: ((i % 9) - 4) * 6,
    })),
  }
  const topped = shot({ holeNumber: 9, ballSpeedMph: 92, rawBallSpeedMph: 92, launchDeg: 30, spinRpm: 5000 })
  const merged = withCourseSessions([range], [...day1, topped], stock)
  assert.equal(merged.length, 2)
  const state = buildMishitPlanningState(merged)
  const toppedId = merged.flatMap((s) => s.shots).find((s) => s.id.endsWith('-9-1')).id
  assert.notEqual(state.classificationByShotId.get(toppedId)?.planningEligible, true, 'the topped drive is a mishit, as it would be on the range')

  // 7. Straight course drives narrow a Driver that sprays on the range.
  const rangeOnly = buildLiveCaddieProfileSet([range], Date.parse('2026-12-09T20:00:00Z')).clubs.find((c) => c.club === 'Driver')
  const straightDrives = Array.from({ length: 30 }, (_, i) => shot({ holeNumber: i + 1, startDirectionDeg: ((i % 5) - 2) * 0.6 }))
  const withCourse = buildLiveCaddieProfileSet(withCourseSessions([range], straightDrives, stock), Date.parse('2026-12-09T20:00:00Z'))
    .clubs.find((c) => c.club === 'Driver')
  assert.ok(withCourse.lateral_sigma_yds < rangeOnly.lateral_sigma_yds * 0.85,
    `spread ${rangeOnly.lateral_sigma_yds.toFixed(1)} -> ${withCourse.lateral_sigma_yds.toFixed(1)}`)

  // 8. Never doubled: merging twice gives the same sessions, and no records changes nothing.
  assert.deepEqual(withCourseSessions(merged, day1, stock).map((s) => s.id).sort(), withCourseSessions([range], day1, stock).map((s) => s.id).sort())
  assert.deepEqual(withCourseSessions([range], [], stock), [range])

  console.log('course sessions: ok')
} finally {
  await server.close()
}
