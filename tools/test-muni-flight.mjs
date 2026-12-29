// Muni Golf against Looper's GSPro-fitted models (muni/muniFlight, 14 Dec 2026): real Muni shots.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { simulateFlight } = await server.ssrLoadModule('/src/liveCaddie/flightPhysics.ts')
  const M = await server.ssrLoadModule('/src/muni/muniFlight.ts')
  const G = await server.ssrLoadModule('/src/liveCaddie/greenReleaseModel.ts')
  const B = await server.ssrLoadModule('/src/lib/bagSim.ts')

  // Ball speed, launch, spin, and Muni's own calm, flat carry.
  const shots = [
    [43.8, 30.5, 4880, 36.1], [64.9, 40.4, 3300, 74.1], [76.3, 17.9, 1160, 84.0], [84.2, 24.4, 6350, 106.5],
    [93.1, 24.9, 7170, 120.2], [103.6, 21.8, 8950, 134.5], [110.5, 16.5, 7270, 148.8], [115.8, 17.6, 3730, 175.9],
    [127.3, 18.7, 2660, 208.9], [136.8, 14.4, 1970, 229.1], [139.7, 14.4, 1210, 220.9], [141.4, 10.7, 4100, 215.5],
    [150.4, 11.4, 1970, 249.9], [153.4, 11.2, 2880, 251.3],
  ]
  let raw = 0, fitted = 0
  shots.forEach(([ballSpeedMph, launchDeg, spinRpm, carry]) => {
    const model = simulateFlight({ ballSpeedMph, vlaDeg: launchDeg, hlaDeg: 0, totalSpinRpm: spinRpm, spinAxisDeg: 0 }).carryYds
    const mine = model * M.muniCarryFactor({ ballSpeedMph, launchDeg, spinRpm })
    assert.ok(Math.abs(mine - carry) < 10, `${ballSpeedMph} mph: ${mine.toFixed(1)} against Muni's ${carry}`)
    raw += Math.abs(model - carry); fitted += Math.abs(mine - carry)
  })
  assert.ok(fitted < raw * 0.6, `the factor more than cuts the miss: ${(fitted / shots.length).toFixed(1)} yd against ${(raw / shots.length).toFixed(1)}`)
  assert.ok(M.muniCarryFactor({ ballSpeedMph: 50, launchDeg: 35, spinRpm: 4000 }) > 1.1, 'soft shots carry farther in Muni')
  assert.ok(M.muniCarryFactor({ ballSpeedMph: 105, launchDeg: 22, spinRpm: 7500 }) < 0.97, 'high-spin irons carry shorter')
  assert.equal(M.muniCarryFactor({ ballSpeedMph: 105 }), 1, 'no launch numbers, no change')
  assert.ok(M.muniCarryFactor({ ballSpeedMph: 20, launchDeg: 80, spinRpm: 20000 }) <= 1.2)

  // A GSPro swing borrowed beside Muni, and back again.
  const swing = { id: 'a', club: '7i', included: true, capturedAt: '2026-12-01T00:00:00Z', enrichmentStatus: 'raw_only', source: 'simread', ballSpeedMph: 105, launchAngleDeg: 22, spinRpm: 7500, carryYards: 150, totalYards: 155, offlineYards: 10 }
  const asMuni = M.shotForSim(swing, 'muni')
  assert.ok(asMuni.carryYards < 146 && asMuni.carryYards > 135)
  assert.ok(Math.abs((asMuni.totalYards - asMuni.carryYards) - 5) < 1e-9, 'its roll is kept')
  assert.ok(Math.abs(M.shotForSim(asMuni, 'gspro').carryYards - 150) < 1e-6, 'and back')
  const bare = { ...swing, ballSpeedMph: undefined }
  assert.equal(M.shotForSim(bare, 'muni'), bare)
  const session = (id, source, shotsIn) => ({ id, startedAt: '', endedAt: '', shots: shotsIn, metadata: source ? { source } : {} })
  const [g, m] = B.sessionsAsSim([session('g', null, [swing]), session('m', 'muni', [swing])], 'muni')
  assert.ok(g.shots[0].carryYards < 146, 'the GSPro session is converted beside Muni')
  assert.equal(m.shots[0].carryYards, 150, 'the Muni session is not')
  assert.equal(B.sessionsAsSim([session('g', null, [swing])], 'gspro')[0].shots[0].carryYards, 150, 'GSPro beside GSPro is untouched')

  // Greens: Muni releases about 4 yd more than GSPro past a chip; GSPro itself is unchanged.
  const gspro = { courseType: 'medium', greenFirmness: 'medium', stimp: 10.5 }
  const muni = { ...gspro, sim: 'muni' }
  const approach = { ballSpeedMph: 104.4, spinRpm: 6300, descentDeg: 48 } // Muni: 5.2 yd
  const base = G.predictGreenRelease(approach, gspro)
  assert.ok(Math.abs(G.predictGreenRelease(approach, muni) - base - 4) < 1e-9)
  assert.ok(Math.abs(G.predictGreenRelease(approach, muni) - 5.2) < 2.5)
  const chip = { speedMph: 25, descentDeg: 35, spinRpm: 3000 }
  // A chip beside Muni keeps the lab run; GSPro's is shorter since the real chips of 28 Dec.
  assert.ok(Math.abs(G.greenReleaseFromLanding(chip, muni) - 10.18) < 0.05, 'a chip gets no Muni extra')
  assert.ok(G.greenReleaseFromLanding(chip, gspro) < G.greenReleaseFromLanding(chip, muni))

  // The extra grows with landing speed (23 Dec): a soft wedge or a ball out of the rough gets little of it.
  assert.equal(M.muniExtraGreenRelease(41), 0)
  assert.ok(Math.abs(M.muniExtraGreenRelease(45.5) - 2) < 1e-9)
  assert.equal(M.muniExtraGreenRelease(55), 4)

  // Fairway roll: low-spin drives run farther in Muni; from 3,000 rpm up it is GSPro's.
  const F = await server.ssrLoadModule('/src/liveCaddie/fairwayRollModel.ts')
  const fairway = { courseType: 'medium', fairwayFirmness: 'medium' }
  const drive = { ballSpeedMph: 136.8, spinRpm: 1580, descentDeg: 31 } // Muni: 41 yd of roll
  const gsproRoll = F.predictFairwayRoll(drive, fairway), muniRoll = F.predictFairwayRoll(drive, { ...fairway, sim: 'muni' })
  assert.ok(muniRoll > gsproRoll * 1.15 && muniRoll < gsproRoll * 1.3, `low-spin drive: ${gsproRoll.toFixed(1)} -> ${muniRoll.toFixed(1)}`)
  const iron = { ballSpeedMph: 117, spinRpm: 6200, descentDeg: 47 }
  assert.equal(F.predictFairwayRoll(iron, { ...fairway, sim: 'muni' }), F.predictFairwayRoll(iron, fairway), 'irons unchanged')
  assert.equal(M.muniFairwayRollFactor(null), 1)
  assert.equal(M.muniFairwayRollFactor(500), 1.3)

  console.log(`muni flight ok: carry miss ${(raw / shots.length).toFixed(1)} yd -> ${(fitted / shots.length).toFixed(1)} yd on ${shots.length} shots; greens +4 yd past a chip`)
} finally {
  await server.close()
}
