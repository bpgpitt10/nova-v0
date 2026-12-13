// The bag-wide re-rank (parallel workers, landing-height pass) must refresh each club's
// decision values, not only its rank and reason. Live Caddie saves decisionValue.decisionStrength
// with every pick; a worker that ranked one club alone left it "clear".
// Calusa Pines h1 tee, 12 Dec: Driver was the pick by the close-call rule (3.285 vs 5i 3.162)
// but was saved as "clear".
import assert from 'node:assert/strict'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})

const { rerankClubs } = await load('/src/liveCaddie/clubRerank.ts')
const { rankRiskAwareClubChoices } = await load('/src/liveCaddie/aimDecisionRanking.ts')

const shotContext = { toPinYds: 348, par3Tee: false, lie: 'tee' }
const club = (name, carry, strokes, catastrophe) => ({
  club: name,
  shotContext,
  modeledCarryYds: carry,
  targetDistanceYds: 348,
  supportShots: 30,
  supportingSessions: 5,
  bestCandidate: {
    aimOffsetYds: 0,
    riskProfile: { catastrophe, unknown: 0 },
    stateValue: { expectedFutureStrokes: strokes },
    score: null,
  },
  decisionRank: null,
  targetFit: null,
  withinCatastropheGuardrail: null,
  decisionReason: null,
  decisionValue: null,
  notes: [],
})
const bag = () => [
  club('Driver', 218, 3.285, 0.025),
  club('3W', 210, 3.16, 0.02),
  club('4H', 187, 3.18, 0.01),
  club('5i', 175, 3.162, 0),
]

// What one worker writes: rank its own clubs and store the values (as evaluateAimLab does).
const workerRank = (evaluations) => {
  rankRiskAwareClubChoices(evaluations).forEach((ranked) => {
    ranked.evaluation.decisionRank = ranked.rank
    ranked.evaluation.decisionReason = ranked.decisionReason
    ranked.evaluation.decisionValue = {
      expectedFutureStrokes: ranked.expectedFutureStrokes,
      confidenceAdjustedStrokes: ranked.confidenceAdjustedStrokes,
      catastropheProbability: ranked.catastropheProbability,
      modelConfidence: ranked.modelConfidence,
      evDeltaToRawBest: ranked.evDeltaToRawBest,
      decisionStrength: ranked.decisionStrength,
    }
  })
  return evaluations
}

const values = (evaluations) => evaluations.map((e) => ({
  club: e.club, rank: e.decisionRank, reason: e.decisionReason,
  strength: e.decisionValue?.decisionStrength ?? null,
  evDelta: e.decisionValue?.evDeltaToRawBest ?? null,
}))

// One worker with the whole bag.
const single = rerankClubs(workerRank(bag()))
assert.equal(single[0].club, 'Driver', 'close call goes long: Driver is the pick')
assert.match(single[0].decisionReason, /Close call goes long/)
assert.equal(single[0].decisionValue.decisionStrength, 'toss-up', 'a close-call pick is a toss-up')
assert.ok(single[0].decisionValue.evDeltaToRawBest > 0.1, 'Driver is behind the raw best club')

// Each club alone (a worker per club, or the landing-height pass rerunning one club):
// every club is "clear" with a gap of 0 until the merge re-ranks the bag.
const alone = bag().flatMap((evaluation) => workerRank([evaluation]))
assert.ok(alone.every((e) => e.decisionValue.decisionStrength === 'clear'))
const merged = rerankClubs(alone)
assert.deepEqual(values(merged), values(single), 'merged values match one worker')
assert.equal(merged[0].decisionValue.decisionStrength, 'toss-up', 'not the stale "clear"')

// Two workers, Driver with 4H.
const two = rerankClubs([
  ...workerRank(bag().filter((e) => ['Driver', '4H'].includes(e.club))),
  ...workerRank(bag().filter((e) => ['3W', '5i'].includes(e.club))),
])
assert.deepEqual(values(two), values(single), 'two workers match one worker')

if (server) await server.close()
console.log('rerank: decision strength and gap are the bag-wide ones, however the bag was split')
