// Trees in the flight path (spec: claude/spec-long-shot-engine.md, piece 3).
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
  const { flightBlockedAt, sampleModeledAimDistribution } = await load('/src/liveCaddie/aimOutcomeSampling.ts')
  const prov = { source: 'osm', confidence: 'high' }
  const tee = { id: 'tee', kind: 'tee', polygons: [[[-6, -6], [6, -6], [6, 6], [-6, 6]]], provenance: prov }
  const fairway = { id: 'fw', kind: 'fairway', polygons: [[[-25, 180], [25, 180], [25, 280], [-25, 280]]], provenance: prov }
  const woodsLayer = (polygons) => ({ id: 'w', kind: 'woods', polygons, provenance: prov })
  // A wall of trees 15-45 yd ahead, across the whole line.
  const boxedIn = { holeNumber: 1, markers: { tee: [0, 0], pin: [0, 420] }, surfaces: [tee, fairway],
    contextLayers: [woodsLayer([[[-60, 15], [60, 15], [60, 45], [-60, 45]]])] }
  const blocked = flightBlockedAt(boxedIn, [0, 0], [0, 240], 38)
  assert.equal(blocked?.tag, 'trees-early')
  assert.ok(blocked.point[1] >= 12 && blocked.point[1] <= 36)
  // One thin tree line crossing at 24 yd only: a single point, not a wall.
  const thin = { ...boxedIn, contextLayers: [woodsLayer([[[-60, 22], [60, 22], [60, 26], [-60, 26]]])] }
  assert.equal(flightBlockedAt(thin, [0, 0], [0, 240], 38), null)
  // Trees just short of the fairway, under 15 yd of height on a 50° wedge descent: trees-late.
  const shortTrees = { ...boxedIn, contextLayers: [woodsLayer([[[-60, 120], [60, 120], [60, 135], [-60, 135]]])] }
  const late = flightBlockedAt(shortTrees, [0, 0], [0, 140], 50)
  assert.equal(late?.tag, 'trees-late')
  // A steeper Driver-height descent 16 yd back is above the trees at 8 yd only if tan(d)*8 < 15: still checked at 8.
  assert.equal(flightBlockedAt(shortTrees, [0, 0], [0, 240], 38), null, 'trees far short of a long carry are flown over')
  // Mid-flight (Georgia Golf Club 2 and 9): a stand of pines 50-90 yd out. A Driver (peak 30 yd)
  // is still under the 27-yd canopy there, so it flies into them; the old checks missed it.
  const stand = (from, to) => ({ ...boxedIn, contextLayers: [woodsLayer([[[-60, from], [60, from], [60, to], [-60, to]]])] })
  assert.equal(flightBlockedAt(stand(50, 90), [0, 0], [0, 240], 38, 30)?.tag, 'trees-mid')
  // Near the top of the flight it clears them; a punched shot (peak 12 yd) does not.
  assert.equal(flightBlockedAt(stand(115, 150), [0, 0], [0, 240], 38, 30), null)
  assert.equal(flightBlockedAt(stand(115, 150), [0, 0], [0, 240], 38, 12)?.tag, 'trees-mid')
  // Coming down 40-60 yd short of the landing, still below the canopy: trees.
  assert.equal(flightBlockedAt({ ...stand(180, 200), surfaces: [tee] }, [0, 0], [0, 240], 38, 30)?.tag, 'trees-mid')
  // Trees standing on mapped rough count too (the woods layer, not the surface under it).
  const roughUnder = { id: 'r', kind: 'rough', polygons: [[[-100, 0], [100, 0], [100, 300], [-100, 300]]], provenance: prov }
  assert.equal(flightBlockedAt({ ...boxedIn, surfaces: [tee, fairway, roughUnder] }, [0, 0], [0, 240], 38)?.tag, 'trees-early')
  // A tree outline over the fairway or green is an outline error: ignored there.
  const overFairway = { ...boxedIn, contextLayers: [woodsLayer([[[-60, 150], [60, 150], [60, 300], [-60, 300]]])] }
  assert.equal(flightBlockedAt(overFairway, [0, 0], [0, 240], 38, 30), null)
  // A single 6-yd row is one point, not a stand.
  assert.equal(flightBlockedAt(stand(60, 66), [0, 0], [0, 240], 38, 30), null)
  // The height model: 0 at launch, the peak a little past halfway, 0 at the carry.
  const { ballHeightAt } = await load('/src/liveCaddie/aimOutcomeSampling.ts')
  assert.equal(ballHeightAt(0, 240, 30, 38), 0)
  assert.ok(Math.abs(ballHeightAt(240 * 0.56, 240, 30, 38) - 30) < 1e-9)
  assert.ok(Math.abs(ballHeightAt(240, 240, 30, 38)) < 1e-9)

  // Clear line: nothing.
  const open = { ...boxedIn, contextLayers: [] }
  assert.equal(flightBlockedAt(open, [0, 0], [0, 240], 38), null)

  // Trees of known height (LiDAR canopy, 5 Dec). Cape Kidnappers' 4-yd scrub was flown into as if
  // it were 27-yd pines.
  const heightLayer = (polygons, canopyYds) => ({ ...woodsLayer(polygons), canopyYds })
  const standAt = (from, to, canopyYds) => ({ ...boxedIn, contextLayers: [heightLayer([[[-60, from], [60, from], [60, to], [-60, to]]], canopyYds)] })
  // The same 50-90 yd stand: 27-yd pines still stop a Driver, 4-yd scrub doesn't.
  assert.equal(flightBlockedAt(standAt(50, 90, 27), [0, 0], [0, 240], 38, 30)?.tag, 'trees-mid')
  assert.equal(flightBlockedAt(standAt(50, 90, 4), [0, 0], [0, 240], 38, 30), null)
  // Low scrub right in front of the tee still catches a topped shot (peak 6 yd), not a normal one.
  assert.equal(flightBlockedAt(standAt(15, 45, 4), [0, 0], [0, 240], 38, 30), null)
  assert.equal(flightBlockedAt(standAt(15, 45, 4), [0, 0], [0, 240], 38, 6)?.tag, 'trees-early')
  // Scrub just short of a wedge's landing: 4-yd scrub 8 and 16 yd back at a 50° descent is cleared (8 yd up at 8 yd back).
  assert.equal(flightBlockedAt(standAt(120, 135, 4), [0, 0], [0, 140], 50), null)
  // Unknown height on the same spot: as before.
  assert.equal(flightBlockedAt(shortTrees, [0, 0], [0, 140], 50)?.tag, 'trees-late')

  // Ground under the flight. A terrain grid (1-yd cells) where the middle of the hole drops into a
  // 20-yd-deep valley: a Driver over 27-yd pines in the valley clears them; on flat ground it doesn't.
  const grid = (heightFt) => {
    const width = 121, height = 301
    const values = new Int32Array(width * height)
    for (let r = 0; r < height; r += 1) for (let c = 0; c < width; c += 1) values[r * width + c] = Math.round(heightFt(c - 60, r) * 10)
    return { minX: -60, minY: 0, width, height, runtimeSpacingYds: 1, elevationOffsetFt: 0, nodata: -999999, values }
  }
  const valley = grid((x, y) => (y > 40 && y < 110 ? -60 : 0))
  assert.equal(flightBlockedAt({ ...stand(50, 90), terrain: grid(() => 0) }, [0, 0], [0, 240], 38, 30)?.tag, 'trees-mid')
  assert.equal(flightBlockedAt({ ...stand(50, 90), terrain: valley }, [0, 0], [0, 240], 38, 30), null)
  // A rise between: low pines on a 60-ft hump are in the way of a flight that clears them on flat ground.
  const hump = grid((x, y) => (y > 110 && y < 160 ? 60 : 0))
  assert.equal(flightBlockedAt({ ...standAt(115, 150, 10), terrain: grid(() => 0) }, [0, 0], [0, 240], 38, 30), null)
  assert.equal(flightBlockedAt({ ...standAt(115, 150, 10), terrain: hump }, [0, 0], [0, 240], 38, 30)?.tag, 'trees-mid')

  // Packages carry one canopy height per woods ring ('woods-heights', yards): grouped into a layer per height.
  const { parseContextLayers } = await load('/src/courseGeometry/routePackagedCourseLoader.ts')
  const sq = (x) => [[x, 0], [x + 5, 0], [x + 5, 5], [x, 5]]
  const layers = parseContextLayers('c', 1, { woods: [sq(0), sq(10), sq(20), sq(30)], 'woods-heights': [4.2, 26.8, 3.9, null] })
  const byCanopy = Object.fromEntries(layers.map((layer) => [String(layer.canopyYds ?? 'unknown'), layer.polygons.length]))
  assert.deepEqual(byCanopy, { 4: 2, 27: 1, unknown: 1 })
  assert.equal(new Set(layers.map((layer) => layer.id)).size, layers.length)
  // No heights (older packages): one woods layer, no canopy, as before.
  const plain = parseContextLayers('c', 1, { woods: [sq(0), sq(10)] })
  assert.equal(plain.length, 1)
  assert.equal(plain[0].canopyYds, undefined)

  // Through the sampler: the boxed-in Driver is nearly all trees; an open line isn't.
  const sample = (hole) => sampleModeledAimDistribution({ hole, ball: [0, 0], aimPoint: [0, 240], carryMeanYds: 240,
    totalMeanYds: 258, lateralMeanYds: 0, carrySigmaYds: 8, lateralSigmaYds: 10, pinLocalYds: [0, 420],
    flightCheck: { descentDeg: 38 } })
  const share = (s) => s.samples.filter((q) => q.flightTag === 'trees-early').length / s.samples.length
  // Boxed in (a wall 15 to 45 yd ahead: two of the three launch points): most of them.
  const boxedShare = share(sample(boxedIn))
  assert.ok(boxedShare > 0.8 && boxedShare < 0.9, `boxed in: ${boxedShare}`)

  // Mapped trees are a chance of trouble that grows with how much of them the flight crosses (1 Dec).
  assert.equal(blocked.certainty, 0.85, 'trees at two of the three launch points')
  const allThree = { ...boxedIn, contextLayers: [woodsLayer([[[-60, 8], [60, 8], [60, 45], [-60, 45]]])] }
  assert.equal(flightBlockedAt(allThree, [0, 0], [0, 240], 38).certainty, 0.95)
  const patch = flightBlockedAt(stand(50, 62), [0, 0], [0, 240], 38, 30)   // 12 yd of trees: two points in a row
  const pines = flightBlockedAt(stand(50, 90), [0, 0], [0, 240], 38, 30)   // 40 yd: the Georgia stand
  assert.equal(patch.tag, 'trees-mid')
  assert.ok(patch.certainty <= 0.35 && pines.certainty >= 0.75, `a patch ${patch.certainty}, a stand ${pines.certainty}`)
  assert.ok(Math.abs(flightBlockedAt(stand(40, 100), [0, 0], [0, 240], 38, 30).certainty - 0.9) < 1e-9, 'a deep stand: about as sure as it gets')
  const midShare = (hole) => { const out = sampleModeledAimDistribution({ hole, ball: [0, 0], aimPoint: [0, 240], carryMeanYds: 240, totalMeanYds: 258, lateralMeanYds: 0, carrySigmaYds: 8, lateralSigmaYds: 10, pinLocalYds: [0, 420], flightCheck: { descentDeg: 38, peakHeightYds: 30 } }); return out.samples.filter((q) => q.flightTag).length / out.samples.length }
  assert.ok(midShare(stand(50, 62)) < 0.4 && midShare(stand(50, 90)) > 0.7, `through the sampler: patch ${midShare(stand(50, 62))}, stand ${midShare(stand(50, 90))}`)

  const shortTreesForFairway = () => ({ ...boxedIn, contextLayers: [woodsLayer([[[-60, 222], [60, 222], [60, 236], [-60, 236]]])], surfaces: [tee] })
  // GSPro says the ball is on a playable lie, the map has that spot in trees: the map is wrong here,
  // so its trees just ahead don't block the launch (Big Met 9, 1 Dec). The mid and late checks still run.
  const inMapTrees = { ...boxedIn, surfaces: [fairway], contextLayers: [woodsLayer([[[-60, -10], [60, -10], [60, 45], [-60, 45]]])] }
  assert.equal(flightBlockedAt(inMapTrees, [0, 0], [0, 240], 38)?.tag, 'trees-early', 'with no word from GSPro the map stands')
  assert.equal(flightBlockedAt(inMapTrees, [0, 0], [0, 240], 38, 30, true), null)
  assert.equal(flightBlockedAt(boxedIn, [0, 0], [0, 240], 38, 30, true)?.tag, 'trees-early', 'a ball clear of the trees with a wall ahead is still blocked')
  // GSPro has the ball on the fairway (1 Dec): trees just ahead and patches in flight aren't in play;
  // a real stand is, at half the chance; coming down in trees wide of the target still counts.
  assert.equal(flightBlockedAt(boxedIn, [0, 0], [0, 240], 38, 30, true, true), null)
  assert.equal(flightBlockedAt(stand(50, 62), [0, 0], [0, 240], 38, 30, true, true), null)
  assert.equal(flightBlockedAt(stand(50, 70), [0, 0], [0, 240], 38, 30, true, true), null, 'three points in a row is not yet a stand')
  const fromFairway = flightBlockedAt(stand(50, 90), [0, 0], [0, 240], 38, 30, true, true)
  assert.ok(fromFairway?.tag === 'trees-mid' && Math.abs(fromFairway.certainty - pines.certainty / 2) < 1e-9)
  assert.equal(flightBlockedAt(shortTreesForFairway(), [0, 0], [0, 240], 38, 30, true, true)?.tag, 'trees-late')
  const deepInTrees = { ...boxedIn, surfaces: [fairway], contextLayers: [woodsLayer([[[-60, -10], [60, -10], [60, 100], [-60, 100]]])] }
  assert.equal(flightBlockedAt(deepInTrees, [0, 0], [0, 240], 38, 30, true)?.tag, 'trees-mid', 'and 100 yd of trees ahead still counts in flight')
  assert.equal(share(sample(open)), 0)
  const blockedSample = sample(boxedIn).samples.find((q) => q.flightTag)
  assert.equal(blockedSample.kind, 'deep-rough')
  assert.equal(blockedSample.state.obstruction, 'woods-or-scrub')
  console.log('PASS: flights through trees after launch, in flight below the canopy or on the way down end in the trees; thin lines, open lines and stands flown over are clear.')
} finally {
  await server?.close()
}
