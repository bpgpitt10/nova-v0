// On Course Practice (22 Dec 2026). In a round the next shot is from where the last one finished.
// In GSPro's On Course Practice the ball goes back to where the shot STARTED (65% of 4,084 practice
// steps in 60 days), or the player drops it (32%). Live Caddie followed the finish. This checks the
// ball, lie and distance Looper now uses in practice, and that a round comes out exactly as before.
import assert from 'node:assert/strict'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
const YD = 1.0936133
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol
try {
  const core = await load('/src/adapters/browserGsproCourseStateCore.ts')
  const practice = await load('/src/adapters/gsproPracticeMode.ts')
  const build = core.__buildSnapshotForTests
  core.__placeWorldDirectlyForTests(true)

  // GSPro's file: holes are 0-based. A practice shot has GlobalShotNumber 0; a round counts from 1.
  let id = 0
  const shot = (hole0, holeShot, global, from, to, extra = {}) => ({
    RoundID: 304, ShotID: `s${++id}`, Hole: hole0, HoleShot: holeShot, GlobalShotNumber: global, CourseKey: 'Briarwood_West_GSP',
    StartingPOS: { x: from[0], y: 30, z: from[1] }, EndingPOS: { x: to[0], y: 30, z: to[1] },
    StartingSurface: 2, EndingSurface: 2, DistanceToPin: 150, BallSpeed: 100, TotalDistance: 150, ...extra,
  })
  const file = (shots, currentShot) => JSON.stringify({ Shots: shots, ...(currentShot ? { CurrentShot: currentShot } : {}) })
  const TEE = 18
  const tee = [0, 0]
  const spotA = [10, 200]
  const spotB = [-20, 260]

  // ---- The pieces ----
  assert.equal(practice.isPracticeShotRecord({ GlobalShotNumber: 0 }), true)
  assert.equal(practice.isPracticeShotRecord({ GlobalShotNumber: '0' }), true)
  assert.equal(practice.isPracticeShotRecord({ GlobalShotNumber: 1 }), false)
  assert.equal(practice.isPracticeShotRecord({}), false, 'no count is not practice')
  assert.equal(practice.isPracticeShotRecord(null), false)
  // The session: the newest shots back to the last counted one, in the order GSPro wrote them.
  const mixed = [{ RoundID: 7, GlobalShotNumber: 1 }, { RoundID: 7, GlobalShotNumber: 2 }, { RoundID: 7, GlobalShotNumber: 0, n: 1 }, { RoundID: 7, GlobalShotNumber: 0, n: 2 }]
  assert.deepEqual(practice.practiceSessionRecords(mixed).map((r) => r.n), [1, 2])
  assert.deepEqual(practice.practiceSessionRecords(mixed.slice(0, 2)), [], 'a round is not practice')
  assert.deepEqual(practice.practiceSessionRecords([{ RoundID: 6, GlobalShotNumber: 0, n: 0 }, { RoundID: 7, GlobalShotNumber: 0, n: 1 }]).map((r) => r.n), [1], 'another round id ends it')
  assert.deepEqual(practice.practiceSessionRecords([]), [])
  // GSPro's "shot coming up" record only counts when it is newer than the last shot.
  const last = { RoundID: 7, Hole: 3, HoleShot: 5 }
  assert.equal(practice.currentShotIsAfter({ RoundID: 7, Hole: 3, HoleShot: 6 }, last), true)
  assert.equal(practice.currentShotIsAfter({ RoundID: 7, Hole: 3, HoleShot: 5 }, last), false, 'the shot already hit')
  assert.equal(practice.currentShotIsAfter({ RoundID: 7, Hole: 4, HoleShot: 0 }, last), true, 'another hole')
  assert.equal(practice.currentShotIsAfter({ RoundID: 8, Hole: 3, HoleShot: 9 }, last), false, 'another round')
  assert.equal(practice.currentShotIsAfter(null, last), false)
  assert.equal(practice.sameSpot({ x: 0, z: 0 }, { x: 0.5, z: 0.5 }), true)
  assert.equal(practice.sameSpot({ x: 0, z: 0 }, { x: 3, z: 0 }), false)

  // ---- 1. A round: untouched. The ball is where the last shot finished. ----
  id = 0
  const round = file([shot(0, 1, 1, tee, spotA, { StartingSurface: TEE, DistanceToPin: 180 })])
  const roundSnap = await build(round)
  assert.equal(roundSnap.practice ?? null, null)
  assert.ok(near(roundSnap.ballLocalYds[0], spotA[0] * YD) && near(roundSnap.ballLocalYds[1], spotA[1] * YD), 'a round follows the finish')
  assert.equal(roundSnap.nextShotNumber, 2)
  assert.equal(roundSnap.latestShot.practice ?? null, null)
  assert.ok(!roundSnap.warnings.some((w) => /Practice/.test(w)))

  // ---- 2. Practice, the same spot again (2 in 3): the ball goes back to where the shot started. ----
  id = 0
  const rehit = file([shot(0, 0, 0, spotA, [40, 330], { DistanceToPin: 150 })])
  const rehitSnap = await build(rehit)
  assert.deepEqual(rehitSnap.practice, { ball: 'spot', from: 'same-spot' })
  assert.ok(near(rehitSnap.ballLocalYds[0], spotA[0] * YD) && near(rehitSnap.ballLocalYds[1], spotA[1] * YD), 'back where it was hit from, not where it finished')
  assert.equal(rehitSnap.ballSource, 'currentRound')
  assert.equal(rehitSnap.holeNumber, 1)
  assert.equal(rehitSnap.surface, 'fairway', "the lie is the spot's, not where the ball finished")
  assert.ok(near(rehitSnap.distanceToPinYds, 150 * YD), "GSPro's distance for a practice shot is the spot's")
  assert.equal(rehitSnap.nextShotNumber, 1, 'numbered the way GSPro will number the next shot (0, then 1)')
  assert.equal(rehitSnap.latestShot.practice, true)
  // The finishing lie is never taken as the next lie.
  id = 0
  const intoSand = await build(file([shot(0, 0, 0, spotA, [40, 330], { EndingSurface: 11 })]))
  assert.equal(intoSand.surface, 'fairway')
  // Ten more from the same spot: still that spot, shots numbered on.
  id = 0
  const ten = Array.from({ length: 10 }, (_, i) => shot(0, i, 0, spotA, [i * 5, 300 + i]))
  const tenSnap = await build(file(ten))
  assert.ok(near(tenSnap.ballLocalYds[1], spotA[1] * YD))
  assert.equal(tenSnap.nextShotNumber, 10)

  // ---- 3. A warm-up on the tee: every ball is a tee shot, and the tee is placed as in a round. ----
  id = 0
  const teeBalls = file([shot(0, 0, 0, tee, [5, 230], { StartingSurface: TEE }), shot(0, 0, 0, tee, [-8, 241], { StartingSurface: TEE })])
  const teeSnap = await build(teeBalls)
  assert.deepEqual(teeSnap.practice, { ball: 'tee', from: 'same-spot' })
  assert.equal(teeSnap.surface, 'tee')
  assert.ok(near(teeSnap.ballLocalYds[1], 0))

  // ---- 4. A drop GSPro names: its "shot coming up" record is newer and somewhere else. ----
  id = 0
  const dropped = file(
    [shot(0, 0, 0, spotA, [40, 330]), shot(0, 1, 0, spotA, [35, 320])],
    { RoundID: 304, Hole: 0, HoleShot: 2, CourseKey: 'Briarwood_West_GSP', StartingPOS: { x: spotB[0], y: 31, z: spotB[1] }, StartingSurface: 1, DistanceToPin: 95 },
  )
  const dropSnap = await build(dropped)
  assert.deepEqual(dropSnap.practice, { ball: 'spot', from: 'sim-current-shot' })
  assert.ok(near(dropSnap.ballLocalYds[0], spotB[0] * YD) && near(dropSnap.ballLocalYds[1], spotB[1] * YD), 'the dropped ball')
  assert.ok(near(dropSnap.distanceToPinYds, 95 * YD))
  assert.equal(dropSnap.nextShotNumber, 2)
  assert.equal(dropSnap.latestShot.shotId, 's2', 'the last real shot is still the last shot')
  // The same record left over from the shot already hit says nothing: same spot.
  id = 0
  const stale = file(
    [shot(0, 0, 0, spotA, [40, 330]), shot(0, 1, 0, spotA, [35, 320])],
    { RoundID: 304, Hole: 0, HoleShot: 1, StartingPOS: { x: 999, y: 31, z: 999 }, StartingSurface: 1, DistanceToPin: 5 },
  )
  const staleSnap = await build(stale)
  assert.deepEqual(staleSnap.practice, { ball: 'spot', from: 'same-spot' })
  assert.ok(near(staleSnap.ballLocalYds[1], spotA[1] * YD))
  assert.ok(near(staleSnap.distanceToPinYds, 150 * YD), 'a left-over record gives no distance or lie either')
  assert.equal(staleSnap.surface, 'fairway')
  // Newer, but the same place (within a metre): the same spot.
  id = 0
  const sameAgain = await build(file([shot(0, 0, 0, spotA, [40, 330])],
    { RoundID: 304, Hole: 0, HoleShot: 1, StartingPOS: { x: spotA[0] + 0.3, y: 30, z: spotA[1] }, StartingSurface: 2, DistanceToPin: 150 }))
  assert.equal(sameAgain.practice.from, 'same-spot')

  // ---- 5. Another hole: it starts on its tee, as in a round, until a ball is hit there. ----
  id = 0
  const nextHole = file([shot(0, 0, 0, spotA, [40, 330])],
    { RoundID: 304, Hole: 4, HoleShot: 0, CourseKey: 'Briarwood_West_GSP', StartingSurface: 18, DistanceToPin: 410 })
  const nextHoleSnap = await build(nextHole)
  assert.equal(nextHoleSnap.holeNumber, 5)
  assert.deepEqual(nextHoleSnap.practice, { ball: 'tee', from: 'no-shot-yet' })
  assert.equal(nextHoleSnap.ballSource, 'cached-tee')
  assert.equal(nextHoleSnap.nextShotNumber, 1)
  assert.ok(near(nextHoleSnap.distanceToPinYds, 410 * YD))
  // Back on a hole hit on earlier in the session: that hole's own last spot, not another hole's.
  id = 0
  const twoHoles = file([shot(0, 0, 0, spotA, [40, 330]), shot(4, 0, 0, spotB, [0, 400]), shot(4, 1, 0, spotB, [3, 390])])
  const twoSnap = await build(twoHoles)
  assert.equal(twoSnap.holeNumber, 5)
  assert.ok(near(twoSnap.ballLocalYds[1], spotB[1] * YD))

  // ---- 6. Holing out in practice doesn't move to the next hole. ----
  id = 0
  const holed = await build(file([shot(2, 0, 0, spotA, [0, 300], { activeShot: { sd: { isHoled: true } }, EndingSurface: 5, DistanceToPin: 30 })]))
  assert.equal(holed.holeNumber, 3)
  assert.ok(near(holed.ballLocalYds[1], spotA[1] * YD))

  // ---- 7. Practice after a round under the same GSPro round id: the practice shots are the newest. ----
  id = 0
  const afterRound = file([
    shot(16, 1, 70, tee, [0, 250], { StartingSurface: TEE }), shot(17, 1, 71, tee, [0, 240], { StartingSurface: TEE }),
    shot(2, 0, 0, spotA, [40, 330]), shot(2, 1, 0, spotA, [45, 335]),
  ])
  const afterSnap = await build(afterRound)
  assert.equal(afterSnap.holeNumber, 3, "the practice hole, not the round's last hole")
  assert.ok(near(afterSnap.ballLocalYds[1], spotA[1] * YD))
  assert.equal(afterSnap.latestShot.shotId, 's4')
  // And a round after practice: back to a round, exactly as before.
  id = 0
  const roundAfter = await build(file([shot(2, 0, 0, spotA, [40, 330]), shot(0, 1, 1, tee, spotA, { StartingSurface: TEE })]))
  assert.equal(roundAfter.practice ?? null, null)
  assert.equal(roundAfter.holeNumber, 1)
  assert.ok(near(roundAfter.ballLocalYds[1], spotA[1] * YD), 'a round follows the finish')

  // ---- 8. A new round set up while old practice shots are still the newest in the file. ----
  id = 0
  const newRound = await build(file([shot(2, 0, 0, spotA, [40, 330])],
    { RoundID: 305, Hole: 0, HoleShot: 1, CourseKey: 'Briarwood_West_GSP', StartingSurface: 18, DistanceToPin: 380 }))
  assert.equal(newRound.practice ?? null, null, 'the round coming up is not practice')
  assert.equal(newRound.holeNumber, 1)
  assert.equal(newRound.ballSource, 'cached-tee')

  // ---- 9. A practice spot that couldn't be placed is never shown as the tee. ----
  const { liveBallForSnapshot } = await load('/src/courseGeometry/liveFirstUseTeeState.ts')
  const teeMarker = [0, 0]
  assert.deepEqual(liveBallForSnapshot({ nextShotNumber: 1, ballLocalYds: null, ballSource: 'unavailable' }, null, teeMarker), teeMarker, 'a round: the tee')
  assert.equal(liveBallForSnapshot({ nextShotNumber: 1, ballLocalYds: null, ballSource: 'unavailable', practice: { ball: 'spot' } }, null, teeMarker), null)
  assert.deepEqual(liveBallForSnapshot({ nextShotNumber: 1, ballLocalYds: null, ballSource: 'unavailable', practice: { ball: 'tee' } }, null, teeMarker), teeMarker)

  // ---- The yardage off GSPro's minimap (22 Dec: practice has no yardage box, the minimap is the same).
  const map = (scale, ball = { x: 100, y: 400 }, pin = { x: 100, y: 100 }) => ({ status: 'markers_found', ballPixel: ball, pinPixel: pin, scale })
  const yds = practice.practiceMinimapYds
  assert.ok(near(yds(map({ status: 'provisional_gray_waypoint', yardsPerPixel: 0.5, waypointCount: 2 })), 150), "two of GSPro's yardage markers that agree: 300 px at 0.5 yd")
  assert.ok(near(yds(map({ status: 'provisional_registered_tee', yardsPerPixel: 0.4 })), 120), "the tee picture's scale, matched to this picture")
  assert.equal(yds(map({ status: 'provisional_gray_waypoint', yardsPerPixel: 0.5, waypointCount: 1 })), null, 'one marker alone could be one misread')
  // These scales come from GSPro's shot record, which in practice is the OLD spot: never used.
  assert.equal(yds(map({ status: 'provisional_par3', yardsPerPixel: 0.5 })), null)
  assert.equal(yds(map({ status: 'provisional_world_distance', yardsPerPixel: 0.5 })), null)
  assert.equal(yds(map({ status: 'unavailable' })), null)
  assert.equal(yds({ status: 'markers_unavailable', scale: { status: 'provisional_gray_waypoint', yardsPerPixel: 0.5, waypointCount: 3 } }), null)
  assert.equal(yds(map({ status: 'provisional_gray_waypoint', yardsPerPixel: 0.5, waypointCount: 2 }, { x: 100, y: 110 })), null, 'under 10 yd is not a shot to move')
  assert.equal(yds(null), null)

  console.log('practice mode: ok')
} finally {
  await server?.close()
}
