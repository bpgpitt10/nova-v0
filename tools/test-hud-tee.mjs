// GSPro's own yardage says which tee the player is on (3s Greenville 1, 26 Dec), and only when it's sure.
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
  const { teeForHudDistance, sameLookTwice } = await load('/src/liveCaddie/hudTee.ts')
  const { dayPinRuledOut } = await load('/src/liveCaddie/pinReconcile.ts')
  const tee = (name, x, z) => ({ name, x, y: 28, z, distanceM: 0 })
  const pin = (slot, label, x, z) => ({ slot, label, x, y: 29.3, z })
  // The hole as played: tees and pins from GSPro's own shot records there.
  const thursday = pin(1, 'Thursday', 625.89, 577.26)
  const greenville = {
    hole: 1, par: 3, greenCenter: null, aimPoints: [],
    tees: { Black: tee('Black', 638.27, 438.77), White: tee('White', 638.41, 448.09), Green: tee('Green', 641.58, 472.24) },
    pins: [thursday, pin(2, 'Friday', 643, 582.7)],
  }
  const green = greenville.tees.Green
  assert.equal(teeForHudDistance(greenville, green, thursday, 142)?.name, 'White', 'Green picked, 142 on the screen')
  assert.equal(teeForHudDistance(greenville, green, thursday, 152)?.name, 'Black')
  assert.equal(teeForHudDistance(greenville, green, thursday, 116), null, 'the tee picked fits')
  assert.equal(teeForHudDistance(greenville, green, thursday, 121), null, 'another pin from the same tee fits: not the tee')
  assert.equal(teeForHudDistance(greenville, green, thursday, 134), null, 'no tee fits: leave it')
  assert.equal(teeForHudDistance(greenville, green, null, 147)?.name, 'White', 'no pin day picked, one tee fits')
  assert.equal(teeForHudDistance(greenville, green, thursday, 290), null, "another hole's yardage")
  assert.equal(teeForHudDistance(greenville, green, thursday, Number.NaN), null)
  // Two tees fit: not sure, so nothing moves.
  const crowded = { ...greenville, tees: { ...greenville.tees, Blue: tee('Blue', 612, 448.2) } }
  assert.equal(teeForHudDistance(crowded, green, thursday, 142), null)
  // The same spot under two names is one tee.
  const twice = { ...greenville, tees: { ...greenville.tees, Yellow: tee('Yellow', 638.5, 448.2) } }
  assert.equal(teeForHudDistance(twice, green, thursday, 142)?.z, 448.09)
  // A dogleg: GSPro measures round the bend, so its longer yardage says nothing about the tee (Woodbridge 13: 525 for 495).
  const bent = { ...greenville, par: 4, aimPoints: [{ x: 700, y: 28, z: 520 }] }
  assert.equal(teeForHudDistance(bent, green, thursday, 142), null)

  assert.equal(teeForHudDistance({ ...bent, par: 3 }, green, thursday, 142)?.name, 'White', 'a par 3 is straight whatever its file says')

  const look = (yds, at, key = 'k') => ({ key, yds, at })
  assert.equal(sameLookTwice(null, look(142, 'a')), false)
  assert.equal(sameLookTwice(look(142, 'a'), look(142, 'a')), false, 'one reading is one reading')
  assert.equal(sameLookTwice(look(142, 'a'), look(142.4, 'b')), true)
  assert.equal(sameLookTwice(look(142, 'a'), look(112, 'b')), false)
  assert.equal(sameLookTwice(look(142, 'a', 'last hole'), look(142, 'b')), false)

  // The pin day picked is wrong: only on a straight hole, by a green's depth, with a pin that fits.
  const day = { ball: [0, 0], dayPin: [0, 116], hudPin: [2, 130], hudYds: 130, aimPoints: [] }
  assert.equal(dayPinRuledOut(day), true)
  assert.equal(dayPinRuledOut({ ...day, hudYds: 118 }), false, "the day's pin fits")
  assert.equal(dayPinRuledOut({ ...day, hudPin: [2, 140] }), false, 'no pin fits')
  assert.equal(dayPinRuledOut({ ...day, aimPoints: [[30, 60]] }), false, 'a bend')
  assert.equal(dayPinRuledOut({ ...day, dayPin: [0, 60] }), false, "too far off: another hole's yardage")

  // "Yes, I'm on Green": the rest of the round is on Green. "No": not asked again this round.
  const store = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) } }
  globalThis.CustomEvent ??= class { constructor(type, init) { this.type = type; this.detail = init?.detail } }
  globalThis.window = { localStorage: store(), sessionStorage: store(), dispatchEvent: () => true }
  const { loadActiveLiveCaddieRound, setActiveRoundTeeSet } = await load('/src/liveCaddie/roundRuntime.ts')
  const { hudTeeRefused, refuseHudTee } = await load('/src/liveCaddie/hudTee.ts')
  window.localStorage.setItem('looper.live-caddie.active-round.v1', JSON.stringify({
    schemaVersion: 'looper-live-caddie-round-v1', id: 'r1', courseId: 'c', teeSet: 'White', normalizedTeeSet: 'white', pinDay: 'Thursday',
    startedAt: '2026-12-27T02:10:33Z', phase: 'live', startHoleNumber: 1, startShotNumber: 1, assumedTeeLocalYds: null, teeEvidence: 'assumed',
  }))
  assert.equal(setActiveRoundTeeSet('last round', 'Green'), false, "an answer about another round changes nothing")
  assert.equal(loadActiveLiveCaddieRound().normalizedTeeSet, 'white')
  assert.equal(setActiveRoundTeeSet('r1', 'Green'), true)
  assert.deepEqual([loadActiveLiveCaddieRound().teeSet, loadActiveLiveCaddieRound().normalizedTeeSet, loadActiveLiveCaddieRound().pinDay], ['Green', 'green', 'Thursday'])
  assert.equal(hudTeeRefused('r1'), false)
  refuseHudTee('r1')
  assert.equal(hudTeeRefused('r1'), true)
  assert.equal(hudTeeRefused('r2'), false, 'asked again next round')
  assert.equal(hudTeeRefused(null), false)

  const { readFileSync } = await import('node:fs')
  const page = readFileSync(new URL('../src/pages/LiveCaddiePage.tsx', import.meta.url), 'utf8')
  assert.match(page, /!turnUncertain && !checkingTee \? \{/, 'nothing is said while the tee is checked')
  assert.match(page, /!turnUncertain && !checkingTee && /, 'nothing is locked in either')
  console.log('hud tee ok')
} finally {
  await server?.close()
}
