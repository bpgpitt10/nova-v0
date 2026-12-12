// A lay-up needs a real reason (src/liveCaddie/aimDecisionRanking.ts layUpPick, 11 Dec 2026).
// The cases are the logged Live Caddie calls from the overnight fixes log, with their own numbers.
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
  const { rankRiskAwareClubChoices } = await load('/src/liveCaddie/aimDecisionRanking.ts')
  const riskOf = (catastrophe) => ({
    bySurface: { water: catastrophe }, success: 0.8 - catastrophe, manageable: 0.2, seriousTrouble: 0, catastrophe,
    unknown: 0, expectedSeverity: 0, coreProbability: 1, tailProbability: 0, mishitProbability: 0,
    severeMishitProbability: 0, coreSampleCount: 1, tailSampleCount: 0, tailLandings: [],
  })
  // confidence 1 = 20+ shots over 3 sessions; lower numbers give the ranking's own uncertainty penalty.
  const club = (name, carry, strokes, catastrophe, context, shots = 24, sessions = 3) => ({
    club: name, modeledCarryYds: carry, targetDistanceYds: context.toPinYds, supportShots: shots, supportingSessions: sessions,
    shotContext: context,
    bestCandidate: { aimOffsetYds: 0, score: 0, riskProfile: riskOf(catastrophe), stateValue: { expectedFutureStrokes: strokes } },
  })
  const pick = (rows) => rankRiskAwareClubChoices(rows)[0]
  const tee = (toPinYds, par3Tee = false) => ({ toPinYds, par3Tee, lie: 'tee' })

  // Calusa Pines 1, 354 yd: the 3W was the lowest number, the uncertainty penalty made it 5i.
  let top = pick([
    club('5i', 176, 3.188, 0, tee(354), 18, 3),
    club('3W', 210, 3.174, 0.0142, tee(354), 12, 1),
    club('4H', 187, 3.204, 0.0101, tee(354), 14, 2),
    club('6i', 164, 3.269, 0, tee(354)),
  ])
  assert.equal(top.evaluation.club, '3W', 'Calusa 1: 3W, not 5i')
  assert.equal(top.decisionStrength, 'toss-up')
  assert.match(top.decisionReason, /Close call goes long/)

  // Calusa Pines 13, 465 yd: 8i over a 3W that was 0.014 better before the penalty.
  top = pick([
    club('8i', 151, 4.038, 0, tee(465), 16, 2),
    club('3W', 206, 4.024, 0.0149, tee(465), 12, 1),
    club('5i', 174, 4.061, 0, tee(465)),
    club('6i', 162, 4.053, 0, tee(465)),
    club('4H', 185, 4.058, 0, tee(465)),
  ])
  assert.equal(top.evaluation.club, '3W', 'Calusa 13: 3W, not 8i')

  // Close is close (0.15 strokes, Brian 11 Dec: "go looser"): Driver 0.14 behind goes, 0.20 behind stays.
  top = pick([club('5i', 176, 3.20, 0, tee(380)), club('Driver', 219, 3.34, 0, tee(380))])
  assert.equal(top.evaluation.club, 'Driver', 'Driver 0.14 strokes worse is a close call')
  top = pick([club('5i', 176, 3.20, 0, tee(380)), club('Driver', 219, 3.40, 0, tee(380))])
  assert.equal(top.evaluation.club, '5i', 'Driver 0.20 strokes worse is not a close call')
  // Water: up to 5 more points is fine, more than that is not.
  top = pick([club('5i', 176, 3.20, 0.01, tee(380)), club('Driver', 219, 3.25, 0.055, tee(380))])
  assert.equal(top.evaluation.club, 'Driver', '4.5 more points of water is within the cap')
  top = pick([club('5i', 176, 3.20, 0.01, tee(380)), club('Driver', 219, 3.25, 0.07, tee(380))])
  assert.equal(top.evaluation.club, '5i', '6 more points of water is not')

  // Real trouble still decides: Driver 17% water (Calusa 4) stays out even when close.
  top = pick([club('5i', 177, 3.206, 0.0256, tee(363)), club('Driver', 219, 3.25, 0.1715, tee(363))])
  assert.equal(top.evaluation.club, '5i', 'a Driver with 15 more points of water is not taken for distance')

  // The longest of the close clubs: Driver and 3W both close, Driver wins.
  top = pick([
    club('5i', 178, 3.167, 0.0417, tee(334)), club('3W', 205, 3.19, 0.03, tee(334)), club('Driver', 219, 3.21, 0.05, tee(334)),
  ])
  assert.equal(top.evaluation.club, 'Driver', 'longest close club')

  // Par 3, Calusa Pines 16, 165 yd: GW to 55 yd short is never the call; the best club to the green is.
  const p3 = tee(165, true)
  top = pick([
    club('GW', 111, 3.003, 0.0343, p3, 5, 1),
    club('SW', 93, 3.004, 0, p3, 5, 1),
    club('LW', 80, 3.02, 0, p3, 5, 1),
    club('PW', 117, 3.184, 0.1673, p3, 12, 2),
    club('8i', 158, 3.279, 0.499, p3),
    club('7i', 172, 3.197, 0.5755, p3),
  ])
  assert.ok(['8i', '7i'].includes(top.evaluation.club), `Calusa 16 plays to the green (got ${top.evaluation.club})`)
  assert.match(top.decisionReason, /Par 3: plays to the green, never a lay-up/)
  // ...but never a club that flies the green by more than 25 yd.
  top = pick([club('PW', 120, 2.9, 0, tee(150, true)), club('Driver', 230, 2.95, 0, tee(150, true))])
  assert.equal(top.evaluation.club, 'PW', 'never a club that flies a par 3 green by 80 yd')
  top = pick([club('9i', 135, 2.9, 0, tee(150, true)), club('Driver', 230, 2.95, 0, tee(150, true))])
  assert.equal(top.evaluation.club, '9i', 'a club that reaches is the pick already')
  // Woodhaven 6, 240 yd par 3, every option 0% water: PW 2.80 lay-up, Driver 260 reaches.
  top = pick([
    club('PW', 155, 2.8, 0, tee(240, true)), club('GW', 135, 2.906, 0, tee(240, true)), club('Driver', 260, 3.257, 0, tee(240, true)),
  ])
  assert.equal(top.evaluation.club, 'Driver', 'Woodhaven 6: Driver to the green, not PW short')

  // Never a lay-up on a par 3 (Brian, 11 Dec): nothing reaches, so the club that gets closest.
  const p240 = tee(240, true)
  top = pick([club('PW', 140, 2.7, 0, p240), club('7i', 165, 2.85, 0, p240), club('Driver', 210, 3.1, 0.05, p240)])
  assert.equal(top.evaluation.club, 'Driver', 'par 3 out of reach: the longest club, not a wedge')
  assert.match(top.decisionReason, /Nothing reaches; Driver gets closest/)
  // ...even when the only club that reaches has few shots behind it.
  top = pick([club('GW', 100, 2.9, 0, tee(160, true)), club('PW', 115, 2.95, 0, tee(160, true)), club('8i', 150, 3.2, 0, tee(160, true), 2, 1)])
  assert.equal(top.evaluation.club, '8i', 'a thin-data club that reaches beats a lay-up')
  // Short of a back pin is fine: 18 yd short counts as reaching.
  top = pick([club('9i', 147, 2.6, 0, tee(165, true)), club('7i', 172, 2.7, 0, tee(165, true))])
  assert.equal(top.evaluation.club, '9i', 'landing short of a back pin is not a lay-up')
  // The other clubs on a par 3: the ones that reach come before any lay-up.
  const order = rankRiskAwareClubChoices([
    club('GW', 111, 3.0, 0, p3, 24, 3), club('SW', 93, 3.01, 0, p3, 24, 3), club('8i', 158, 3.3, 0.3, p3), club('7i', 172, 3.2, 0.5, p3),
  ]).map((row) => row.evaluation.club)
  assert.deepEqual(order.slice(0, 2), ['7i', '8i'], `reaching clubs rank first: ${order}`)
  const { par3TeeFit } = await load('/src/liveCaddie/aimDecisionRanking.ts')
  assert.equal(par3TeeFit({ modeledCarryYds: 111, shotContext: p3 }), 'short', 'GW on 16 is a lay-up (safe play and close call skip it)')
  assert.equal(par3TeeFit({ modeledCarryYds: 111, shotContext: tee(300) }), null, 'not a par 3')

  // A pick that reaches is left alone (approach from 150, 8i).
  const fw = (toPinYds) => ({ toPinYds, par3Tee: false, lie: 'fairway' })
  top = pick([club('8i', 150, 2.9, 0, fw(150)), club('7i', 162, 2.95, 0, fw(150))])
  assert.equal(top.evaluation.club, '8i', 'no rule when the pick reaches')

  // From the fairway, a lay-up wedge loses to a close longer club (Big Met 14, 196 yd).
  top = pick([club('GW', 94, 2.79, 0, fw(196)), club('3W', 188, 2.85, 0, fw(196))])
  assert.equal(top.evaluation.club, '3W', 'Big Met 14: go for it when it is close')

  // From the rough: a longer iron yes, never a wood (Big Met 13, 227 yd: 3W fat twice).
  const rough = { toPinYds: 227, par3Tee: false, lie: 'rough' }
  top = pick([club('7i', 146, 2.89, 0, rough), club('3W', 200, 2.92, 0, rough)])
  assert.equal(top.evaluation.club, '7i', 'no wood from the rough for distance')
  top = pick([club('7i', 146, 2.89, 0, rough), club('5H', 180, 2.93, 0, rough), club('3W', 200, 2.92, 0, rough)])
  assert.equal(top.evaluation.club, '5H', 'a longer hybrid from the rough when it is close')

  // Deep rough or sand: a chip-out stays a chip-out (Bay Club 16).
  top = pick([club('SW', 60, 3.6, 0, { toPinYds: 142, par3Tee: false, lie: 'deep-rough' }), club('7i', 130, 3.65, 0, { toPinYds: 142, par3Tee: false, lie: 'deep-rough' })])
  assert.equal(top.evaluation.club, 'SW', 'chip-out from deep rough stays')

  // No context (old callers, proofs): ranking unchanged.
  top = rankRiskAwareClubChoices([
    { ...club('5i', 176, 3.188, 0, tee(354)), shotContext: undefined },
    { ...club('Driver', 219, 3.2, 0, tee(354)), shotContext: undefined },
  ])[0]
  assert.equal(top.evaluation.club, '5i', 'without a shot context nothing changes')

  // The ranking proofs still pass.
  const { AIM_DECISION_RANKING_PROOFS } = await load('/src/liveCaddie/aimDecisionRankingProof.ts')
  for (const proof of AIM_DECISION_RANKING_PROOFS) assert.ok(proof.passed, `${proof.id}: ${proof.actualWinner}`)

  console.log('lay-up rules: ok')
} finally {
  await server?.close()
}
