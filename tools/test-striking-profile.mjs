// The striking page's numbers: misses from the player's own stock shot, split into start, curve and distance.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const s = await server.ssrLoadModule('/src/lib/strikingProfile.ts')
  let next = 0
  // A 170 yd 7i that starts 1 degree left and draws 8: a player with a shape, not a straight hitter.
  const swing = (change = {}, club = '7i') => {
    const { start = -1, curve = -8, carry = 170, ...rest } = change
    next += 1
    return {
      id: `s${next}`, club, included: true, capturedAt: '2026-12-01T00:00:00Z', enrichmentStatus: 'enriched', source: 'simread',
      carryYards: carry, horizontalLaunchAngleDegrees: start, offlineYards: carry * Math.sin((start * Math.PI) / 180) + (curve * carry) / 170,
      verticalLaunchAngleDegrees: 17, totalSpinRpm: 6500, clubSpeed: 90, clubPathDegrees: 2, faceToTargetDegrees: -1, faceToPathDegrees: 2, ...rest,
    }
  }
  const session = (id, shots, startedAt = '2026-12-01') => ({ id, startedAt, endedAt: startedAt, shots, metadata: { app: 'nova-validation', schemaVersion: 1 } })
  const norm = () => Array.from({ length: 9 }, () => swing())
  const only = (change) => {
    const profile = s.buildStrikingProfile([session('a', [...norm(), swing(change)])])
    return { club: profile.clubs[0], shot: profile.clubs[0].swings.at(-1), profile }
  }

  // The player's own shape is no miss at all.
  const same = s.buildStrikingProfile([session('a', norm())])
  assert.ok(same.clubs[0].typicalMissYds < 1e-9)
  assert.equal(same.clubs[0].onTarget, 9)
  assert.equal(Math.round(same.clubs[0].stock.curveYds), -8)

  // One thing wrong lands on that part, and the parts add up to the miss.
  for (const [part, change] of [['start', { start: 5 }], ['curve', { curve: 16 }], ['distance', { carry: 140 }]]) {
    const { shot } = only(change)
    assert.equal(shot.mainPart, part)
    assert.ok(shot.parts[part] > shot.missYds * 0.95, `${part}: ${JSON.stringify(shot.parts)}`)
  }
  const mixed = only({ start: 4, curve: 10, carry: 150 }).shot
  assert.ok(Math.abs(mixed.parts.start + mixed.parts.curve + mixed.parts.distance - mixed.missYds) < 1e-9)
  assert.ok(mixed.sideYds > 0 && mixed.longYds < 0)

  // How bad: a green of 7% of carry, then 10% and 20%.
  const tier = (carry, club = '7i') => s.buildStrikingProfile([session('a', [...Array.from({ length: 9 }, () => swing({}, club)), swing({ carry }, club)])]).clubs[0].swings.at(-1).tier
  assert.deepEqual([160, 155, 145, 130].map((carry) => tier(carry)), ['on-target', 'playable', 'costly', 'severe'])
  assert.equal(tier(152, 'Driver'), 'on-target', 'a Driver gets a fairway: 20 yd long or short')

  // Face to path: the saved column is often a copy of the path, so face minus path wins.
  assert.equal(s.strikeFaceToPathDeg({ clubPathDegrees: 2, faceToTargetDegrees: -1, faceToPathDegrees: 2 }), -3)
  assert.equal(s.strikeFaceToPathDeg({ clubPathDegrees: 2, faceToPathDegrees: 2 }), null)
  assert.equal(s.strikeFaceToPathDeg({ clubPathDegrees: 2, faceToPathDegrees: -1.5 }), -1.5)

  // Likely causes.
  assert.equal(only({ curve: -28, totalSpinRpm: 5000 }).shot.cause, 'toe')
  assert.equal(only({ curve: 14, totalSpinRpm: 8000 }).shot.cause, 'heel')
  assert.equal(only({ carry: 140, verticalLaunchAngleDegrees: 25, totalSpinRpm: 9000 }).shot.cause, 'popup')
  assert.equal(only({ carry: 140, clubSpeed: 76 }).shot.cause, 'speed')
  assert.equal(only({}).shot.cause, null)
  const lefty = s.buildStrikingProfile([session('a', [...norm(), swing({ curve: 14, totalSpinRpm: 5000 })])], { leftHanded: true })
  assert.equal(lefty.clubs[0].swings.at(-1).cause, 'toe', 'a lefty off the toe goes right')

  // A new session is judged against the norm, not against itself.
  const two = s.buildStrikingProfile([session('old', norm(), '2026-11-01'), session('new', [swing({ carry: 150 }), swing({ carry: 150 })], '2026-12-01')])
  const latest = s.strikingInSessions(two, new Set(['new']))
  assert.equal(latest.clubs[0].swings.length, 2)
  assert.ok(Math.abs(latest.clubs[0].typicalMissYds - 20) < 0.5)
  assert.ok(latest.clubs[0].enough, 'the stock shot is still known')

  // Too few swings, swings taken out, part swings saved as their own shot, and sessions left out.
  const thin = s.buildStrikingProfile([session('a', norm().slice(0, 7))])
  assert.equal(thin.bag, null)
  const out = s.buildStrikingProfile([
    session('a', [...norm(), swing({ carry: 90, included: false }), swing({ carry: 90, shotVariantId: 'half' })]),
    { ...session('b', norm()), metadata: { app: 'nova-validation', schemaVersion: 1, includeInAnalysis: false } },
  ])
  assert.equal(out.clubs[0].swings.length, 9)
  console.log('striking profile ok')
} finally { await server.close() }
