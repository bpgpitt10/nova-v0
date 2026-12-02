// A hole whose map has no rough (loaded courses, 1 Dec): what the map calls a tree area, or leaves
// blank, is where GSPro's rough is, so it is not valued as a punch-out or charged for being unknown.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { evaluateDecisionLandingStateValue, UNKNOWN_GEOMETRY_EXPECTED_STROKES_PENALTY } = await server.ssrLoadModule('/src/liveCaddie/nextStateValue.ts')
  const { buildDecisionLandingState } = await server.ssrLoadModule('/src/liveCaddie/decisionLandingState.ts')
  const state = (surface, extra = {}) => ({ landing: [0, 0], surface, surfaceId: surface === 'unknown' ? null : 's1', surfaceConfidence: 'high',
    distanceToPinYds: 150, penaltyStrokeCount: 0, requiresRelief: false,
    obstruction: surface === 'deep-rough' ? 'woods-or-scrub' : surface === 'unknown' ? 'unknown' : 'none', unknownGround: null, ...extra })
  const value = (s) => evaluateDecisionLandingStateValue(s).expectedStrokes
  const rough = value(state('rough')), recovery = value(state('deep-rough'))
  assert.ok(recovery > rough + 0.3, `a recovery costs well over rough at 150 yd (${rough} vs ${recovery})`)

  // Rough mapped (built-in courses): unchanged.
  assert.equal(value(state('unknown')), rough + UNKNOWN_GEOMETRY_EXPECTED_STROKES_PENALTY)
  // No rough on the map: a mapped tree area is half rough, half recovery; blank grass is plain rough.
  const trees = value(state('deep-rough', { roughUnmapped: true }))
  assert.ok(Math.abs(trees - (rough + recovery) / 2) < 1e-9, `${trees}`)
  assert.equal(value(state('unknown', { roughUnmapped: true })), rough)
  // A flight the trees stopped (no mapped surface under it) is still a full recovery, on any course.
  assert.equal(value(state('deep-rough', { roughUnmapped: true, surfaceId: null })), recovery)
  // Fairway, sand and off-grass blank ground are untouched by the flag.
  assert.equal(value(state('fairway', { roughUnmapped: true })), value(state('fairway')))
  assert.equal(value(state('bunker', { roughUnmapped: true })), value(state('bunker')))
  assert.equal(value(state('unknown', { roughUnmapped: true, unknownGround: 'other' })), value(state('unknown', { unknownGround: 'other' })))

  // The flag comes from the hole's own map.
  const prov = { source: 'osm', confidence: 'high' }
  const hole = (rough) => ({ holeNumber: 1, markers: { tee: [0, 0], pin: [0, 300] }, contextLayers: [],
    surfaces: [{ id: 'fw', kind: 'fairway', polygons: [[[-20, 100], [20, 100], [20, 260], [-20, 260]]], provenance: prov }],
    availability: { tee: 'available', fairway: 'available', rough, 'deep-rough': 'available', green: 'available', bunker: 'unavailable', water: 'unavailable', penalty: 'unavailable' } })
  const unknown = { kind: 'unknown', surfaceId: null, confidence: 'low' }
  assert.equal(buildDecisionLandingState(hole('unavailable'), [40, 150], unknown, [0, 300]).roughUnmapped, true)
  assert.equal(buildDecisionLandingState(hole('available'), [40, 150], unknown, [0, 300]).roughUnmapped, undefined)
  console.log('rough unmapped ok', rough.toFixed(2), trees.toFixed(2), recovery.toFixed(2))
} finally {
  await server.close()
}
