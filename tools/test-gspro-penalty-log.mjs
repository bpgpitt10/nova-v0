// GSPro output_log penalty lines -> learned lie physics and code pairs.
// Line formats copied from a real FarmLinks output_log (2026-10-30); values synthetic.
import assert from 'node:assert/strict'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})

const db = new Map()
globalThis.window = { localStorage: {
  getItem: (k) => db.get(k) ?? null,
  setItem: (k, v) => db.set(k, String(v)),
  removeItem: (k) => db.delete(k),
} }

try {
  const log = await load('/src/adapters/gsproPenaltyLog.ts')
  const surface = await load('/src/liveCaddie/surfaceResponse.ts')

  const filename = '(Filename: C:\\buildslave\\unity\\build\\Runtime/Export/Debug.bindings.h Line: 43)'
  const shot = (launch, penalty, type) => [
    `LaunchExt Vars: ${launch}`, ' ', filename, '', 'LaunchExt - Regular Mode', ' ', filename, '',
    ...(penalty ? [penalty, ' ', filename, ''] : []),
    ...(type != null ? [` ... corrected type ${type}`, ' ', filename, ''] : []),
  ].join('\n')
  const text = [
    shot('sp 133.7, el 12.33, az 2.03, ts 2977.26, sa -5.24, cy 212.5, id 1', null, null),
    shot('sp 76.2, el 27.68, az -14.76, ts 8538.42, sa -4.64, cy 89.77, id 13',
      'Penalty Surface TVGdeeprough, Spin53%, Speed 80%, VLA 98%', 3),
    shot('sp 62.75, el 27.21, az -1.41, ts 6835.01, sa 3.02, cy 66.7, id 15',
      'Penalty Surface TVGdeeprough, Spin56%, Speed 78%, VLA 98%', null),
    shot('sp 98.01, el 20.83, az -0.79, ts 8528.51, sa -4.4, cy 126.88, id 17',
      'Penalty Surface TVGrough, Spin77%, Speed 94%, VLA 100%', 1),
    shot('sp 45.54, el 32.1, az -3.5, ts 8209.63, sa 3.15, cy 38.41, id 21',
      'Penalty Surface TVGsand, Spin86%, Speed 84%, VLA 100%', 11),
    shot('sp 30, el 30, az 0, ts 4000, sa 0, cy 20, id 23',
      'Penalty Surface TVGpinestraw, Spin70%, Speed 90%, VLA 100%', 9),
  ].join('\n')

  // 1. Parsing: each penalty bound to its launch and GSPro's code.
  const events = log.parseGsproPenaltyEvents(text)
  assert.equal(events.length, 5, 'only shots from penalty lies')
  const [deep1, deep2, rough, sand, pine] = events
  assert.deepEqual([deep1.lie, deep1.speed, deep1.spin, deep1.vla, deep1.typeCode], ['deep-rough', 0.8, 0.53, 0.98, 3])
  assert.equal(deep1.launch.ballSpeedMph, 76.2)
  assert.equal(deep1.launch.vlaDeg, 27.68)
  assert.equal(deep2.typeCode, null, 'no "corrected type" line -> unknown code')
  assert.deepEqual([rough.lie, rough.typeCode, sand.lie, sand.typeCode], ['rough', 1, 'sand', 11])
  assert.equal(pine.lie, null, 'unseen GSPro surface names stay unknown')

  // 2. Recording de-duplicates repeated log reads; unknown names are not stored.
  assert.equal(log.recordPenaltyEvents(events), 4)
  assert.equal(log.recordPenaltyEvents(log.parseGsproPenaltyEvents(text)), 0, 'same log re-read adds nothing')

  // 3. Learned physics: median per lie once there are 2+ shots.
  const learned = log.learnedSurfaceFactors()
  assert.deepEqual(learned['deep-rough'], { speed: 0.79, spin: 0.545, vla: 0.98, samples: 2 })
  assert.equal(learned.rough, undefined, 'one rough shot is not enough')
  assert.equal(learned.sand, undefined)

  // 4. Code pairs straight from GSPro: 3 deep rough, 1 rough, 11 sand.
  const codes = log.learnedCodeLies()
  assert.deepEqual([...codes.entries()].sort((a, b) => a[0] - b[0]), [[1, 'rough'], [3, 'deep-rough'], [11, 'sand']])

  // 5. Physics uses the golfer's own penalties when set, defaults otherwise.
  assert.equal(surface.getSurfaceResponse('deep-rough').factors.speed, 0.82, 'default before learning')
  surface.setLearnedSurfaceFactors(learned)
  const deep = surface.getSurfaceResponse('deep-rough')
  assert.equal(deep.factors.speed, 0.79)
  assert.equal(deep.factors.spin, 0.545)
  assert.match(deep.evidence, /Your GSPro shots \(2\)/)
  assert.equal(surface.getSurfaceResponse('rough').factors.speed, 0.96, 'rough keeps the default')
  surface.setLearnedSurfaceFactors({ 'deep-rough': { speed: 0.1, spin: 0.5, vla: 1, samples: 5 } })
  assert.equal(surface.getSurfaceResponse('deep-rough').factors.speed, 0.82, 'implausible values ignored')
  surface.setLearnedSurfaceFactors(null)

  // 5b. Sand: the speed penalty follows how hard the ball is hit (players' rounds, 18 Nov).
  // A greenside blast keeps 71 to 83%, a full shot from a fairway bunker 93%.
  assert.equal(surface.getSurfaceResponse('sand').factors.speed, 0.77, 'no shot speed: the greenside figure')
  // Refit 7 Dec on a 4.2.1 robot test and 227 saved sand shots: a steady rise from the shortest splash.
  assert.equal(surface.getSurfaceResponse('bunker', 30).factors.speed, 0.78)
  assert.ok(Math.abs(surface.getSurfaceResponse('bunker', 55).factors.speed - 0.89) < 1e-9)
  assert.equal(surface.getSurfaceResponse('bunker', 5).factors.speed, 0.71, 'held at the slowest shot measured')
  assert.ok(Math.abs(surface.getSurfaceResponse('bunker', 40).factors.speed - 0.83) < 1e-9, 'the old line said 76% here; saved shots say 82%')
  // A high launch keeps less: 45° and over is 3 to 5 points under 30° and under.
  assert.equal(surface.getSurfaceResponse('bunker', { ballSpeedMph: 30, vlaDeg: 22 }).factors.speed, 0.78)
  assert.ok(Math.abs(surface.getSurfaceResponse('bunker', { ballSpeedMph: 30, vlaDeg: 45 }).factors.speed - 0.74) < 1e-9)
  assert.ok(Math.abs(surface.getSurfaceResponse('bunker', { ballSpeedMph: 30, vlaDeg: 37.5 }).factors.speed - 0.76) < 1e-9)
  assert.ok(Math.abs(surface.getSurfaceResponse('bunker', { ballSpeedMph: 30, vlaDeg: 60 }).factors.speed - 0.74) < 1e-9)
  assert.ok(Math.abs(surface.getSurfaceResponse('bunker', { ballSpeedMph: 100, vlaDeg: 45 }).factors.speed - 0.88) < 1e-9)
  for (let mph = 6; mph < 140; mph += 1) assert.ok(surface.sandSpeedFactor(mph + 1, 35) >= surface.sandSpeedFactor(mph, 35), 'never falls as the swing gets harder')
  assert.equal(surface.getSurfaceResponse('bunker', 113).factors.speed, 0.93)
  assert.equal(surface.getSurfaceResponse('bunker', 113).label, 'Sand / fairway bunker')
  assert.equal(surface.getSurfaceResponse('bunker', 113).factors.spin, 1, 'a full shot keeps its spin')
  // A player's own median (mostly greenside) no longer drags full shots down, in speed or spin.
  surface.setLearnedSurfaceFactors({ sand: { speed: 0.76, spin: 0.7, vla: 1, samples: 9 } })
  assert.equal(surface.getSurfaceResponse('sand', 113).factors.speed, 0.93)
  assert.equal(surface.getSurfaceResponse('sand', 113).factors.spin, 1)
  assert.equal(surface.getSurfaceResponse('sand').factors.spin, 0.7, 'no shot speed: their own figure')
  assert.equal(surface.getSurfaceResponse('rough', 113).factors.speed, 0.96, 'other lies are untouched')

  // 7. Rough and deep rough follow the shot (GSPro's own penalty line, 18 Nov 2026: ball speed mph, launch deg, speed kept).
  const deepMeasured = [[134.2, 8.7, 0.6437], [143.8, 11.1, 0.6624], [123.5, 12, 0.7063], [95, 14, 0.7362], [145, 14, 0.6934], [121.5, 14.4, 0.7384],
    [113.1, 16.4, 0.7554], [105.7, 17.7, 0.7621], [105, 19, 0.7688], [94.4, 22.4, 0.7823], [60, 24, 0.7878], [100, 24, 0.7878], [88.7, 24.9, 0.7909],
    [50, 28, 0.7964], [40, 30, 0.8091], [70, 30, 0.7998]]
  let worstDeep = 0
  for (const [ballSpeedMph, vlaDeg, kept] of deepMeasured) {
    worstDeep = Math.max(worstDeep, Math.abs(surface.getSurfaceResponse('deep-rough', { ballSpeedMph, vlaDeg }).factors.speed - kept))
  }
  assert.ok(worstDeep < 0.03, `deep rough speed within 3 points of GSPro: ${worstDeep}`)
  const roughMeasured = [[134.2, 8.7, 0.9139, 0.808], [123.5, 12, 0.9287, 0.808], [113.1, 16.4, 0.94, 0.8], [94.4, 22.4, 0.94, 0.765], [78.6, 26.6, 0.95, 0.765], [40, 30, 0.97, 0.657]]
  for (const [ballSpeedMph, vlaDeg, kept, spinKept] of roughMeasured) {
    const factors = surface.getSurfaceResponse('rough', { ballSpeedMph, vlaDeg }).factors
    assert.ok(Math.abs(factors.speed - kept) < 0.012 && Math.abs(factors.spin - spinKept) < 0.04, `rough ${ballSpeedMph}/${vlaDeg}: ${factors.speed} ${factors.spin}`)
  }
  // A hybrid from deep rough loses far more than a wedge; the shot beats the player's own median.
  surface.setLearnedSurfaceFactors({ 'deep-rough': { speed: 0.8, spin: 0.53, vla: 0.98, samples: 9 } })
  const hybrid = surface.getSurfaceResponse('deep-rough', { ballSpeedMph: 134.2, vlaDeg: 8.7 })
  const wedge = surface.getSurfaceResponse('deep-rough', { ballSpeedMph: 78.6, vlaDeg: 26.6 })
  assert.ok(hybrid.factors.speed < 0.66 && wedge.factors.speed > 0.78 && hybrid.kind === 'deep-rough')
  assert.match(hybrid.evidence, /Lower launches lose more/)
  assert.equal(surface.getSurfaceResponse('deep-rough').factors.speed, 0.8, 'no launch: the learned figure')
  surface.setLearnedSurfaceFactors(null)
  // Semi-rough is its own, light penalty; sand keeps its spin on full shots.
  assert.deepEqual(surface.getSurfaceResponse('semi-rough', { ballSpeedMph: 113, vlaDeg: 16 }).factors, { speed: 0.985, spin: 0.95, vla: 1 })
  assert.equal(surface.getSurfaceResponse('semirough').label, 'Semi-rough')
  assert.equal(surface.getSurfaceResponse('sand', { ballSpeedMph: 113, vlaDeg: 16 }).factors.spin, 1)
  assert.ok(Math.abs(surface.getSurfaceResponse('sand', 50).factors.spin - 0.9) < 1e-9)
  assert.equal(surface.getSurfaceResponse('sand', 35).factors.spin, 0.765)
  surface.setLearnedSurfaceFactors(null)

  // 6. A contradicted code is not learned.
  const conflicting = log.parseGsproPenaltyEvents(shot('sp 50, el 25, az 0, ts 5000, sa 0, cy 40, id 31',
    'Penalty Surface TVGrough, Spin60%, Speed 97%, VLA 100%', 3))
  log.recordPenaltyEvents(conflicting)
  assert.equal(log.learnedCodeLies().has(3), false, 'code 3 seen as two different lies -> not learned')

  console.log('PASS: GSPro penalty log parsed; learned lie physics (median, 2+ shots) and code pairs; duplicates and unknown surfaces ignored.')
} finally {
  await server?.close()
}
