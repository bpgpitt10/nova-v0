// On one player's PC, GSPro's CurrentShot still says "Shot 1" of the hole he just finished while
// he stands on the next tee, so every tee pick ran on the previous hole's map (18 Dec 2026: 59 of
// 59 tees on 5 courses; 0 of ~330 for everyone else). A finished hole has no Shot 1 left, so that
// record is set aside. Everything else must come out exactly as before.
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
  const { __buildSnapshotForTests: build, staleCurrentShotHole } = await load('/src/adapters/browserGsproCourseStateCore.ts')

  // Holes are 0-based in GSPro's file (Hole 2 = Looper's hole 3).
  let global = 0
  const shot = (hole0, holeShot, extra = {}) => ({
    RoundID: 90, ShotID: `h${hole0}s${holeShot}`, Hole: hole0, HoleShot: holeShot, GlobalShotNumber: ++global,
    CourseKey: 'yeamanshall_gsp', StartingPOS: { x: 0, y: 0, z: holeShot * 100 }, EndingPOS: { x: 0, y: 0, z: holeShot * 100 + 90 },
    DistanceToPin: 40, BallSpeed: 100, TotalDistance: 150, EndingSurface: 2, ...extra,
  })
  const holed = { activeShot: { sd: { isHoled: true } }, EndingSurface: 5, DistanceToPin: 0 }
  const gimme = { activeShot: { sd: { isGimme: true } }, EndingSurface: 5, DistanceToPin: 0.5 }
  const current = (hole0, holeShot, extra = {}) => ({
    RoundID: 90, Hole: hole0, HoleShot: holeShot, CourseKey: 'yeamanshall_gsp', StartingSurface: holeShot === 1 ? 1 : 2,
    DistanceToPin: 400, StartingPOS: { x: 0, y: 0, z: 0 }, ...extra,
  })
  const roundFile = (shots, currentShot) => JSON.stringify({ Shots: shots, ...(currentShot ? { CurrentShot: currentShot } : {}) })

  global = 0
  const holes2and3 = [shot(1, 1), shot(1, 2), shot(1, 3, holed), shot(2, 1), shot(2, 2), shot(2, 3), shot(2, 4, holed)]

  // 1. His case: hole 3 is holed; CurrentShot still says hole 3, shot 1. He's on hole 4's tee.
  const his = roundFile(holes2and3, current(2, 1))
  assert.equal(staleCurrentShotHole(his), 3)
  const snap = await build(his)
  assert.equal(snap.holeNumber, 4, 'hole 4, not the hole just finished')
  assert.equal(snap.nextShotNumber, 1)
  assert.equal(snap.distanceToPinYds, null, "hole 3's tee distance isn't carried onto hole 4")
  assert.ok(snap.warnings.some((w) => /still names finished Hole 3/.test(w)))
  // Same with a gimme finish.
  global = 0
  assert.equal((await build(roundFile([shot(2, 1), shot(2, 2, gimme)], current(2, 1)))).holeNumber, 4)

  // 2. Everyone else: on hole 4's tee GSPro's CurrentShot already says hole 4, shot 1. Unchanged.
  const normal = roundFile(holes2and3, current(3, 1, { DistanceToPin: 447 }))
  assert.equal(staleCurrentShotHole(normal), null)
  const normalSnap = await build(normal)
  assert.equal(normalSnap.holeNumber, 4)
  assert.ok(Math.abs(normalSnap.distanceToPinYds - 447 * 1.0936133) < 0.01, "GSPro's own tee distance is kept")
  assert.ok(!normalSnap.warnings.some((w) => /still names finished/.test(w)))

  // 3. Right after holing out, before GSPro writes the next tee, CurrentShot can still be the last
  // shot of the finished hole (shot 4 here). Not Shot 1, so the guard stays out: same as before.
  const window = roundFile(holes2and3, current(2, 4))
  assert.equal(staleCurrentShotHole(window), null)
  assert.equal((await build(window)).holeNumber, 3, 'exactly as today')

  // 4. Mid-hole: hole 3 not finished, CurrentShot says hole 3 shot 1 (or 3). Untouched.
  global = 0
  const midHole = [shot(1, 1), shot(1, 2, holed), shot(2, 1)]
  assert.equal(staleCurrentShotHole(roundFile(midHole, current(2, 1))), null)
  assert.equal(staleCurrentShotHole(roundFile(midHole, current(2, 2))), null)
  assert.equal((await build(roundFile(midHole, current(2, 2)))).holeNumber, 3)

  // 5. Hole 18 finished: the round is over; nothing moves to a hole 19.
  global = 0
  assert.equal(staleCurrentShotHole(roundFile([shot(17, 1), shot(17, 2, holed)], current(17, 1))), null)

  // 6. A finished hole from another round doesn't count.
  global = 0
  const otherRound = roundFile([{ ...shot(2, 1), RoundID: 89 }, { ...shot(2, 2, holed), RoundID: 89 }], current(2, 1))
  assert.equal(staleCurrentShotHole(otherRound), null)

  // 7. No CurrentShot, or a file that isn't JSON: nothing to set aside.
  assert.equal(staleCurrentShotHole(roundFile(holes2and3, null)), null)
  assert.equal(staleCurrentShotHole('not json'), null)
  assert.equal((await build(roundFile(holes2and3, null))).holeNumber, 4, 'the finished-hole rule still preloads the next tee')

  console.log('stale CurrentShot hole: ok')
} finally {
  await server?.close()
}
