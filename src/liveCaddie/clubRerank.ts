import { sortClubIds, type Club } from '../lib/bagConfig'
import { rankRiskAwareClubChoices } from './aimDecisionRanking'
import type { ClubAimEvaluation } from './aimOptimization'

/**
 * Final club ranking over the whole bag. Run once on all clubs, whether they
 * were evaluated in one worker or split across several (each club's own
 * evaluation does not depend on the other clubs).
 */
export const rerankClubs = <E extends ClubAimEvaluation>(evaluations: readonly E[]): E[] => {
  // Bag order, as one worker would have produced them: ties then break the same way.
  const order = sortClubIds(evaluations.map((evaluation) => evaluation.club as Club))
  const sorted = [...evaluations].sort((a, b) => order.indexOf(a.club as Club) - order.indexOf(b.club as Club))
  const reset: E[] = sorted.map((evaluation) => ({
    ...evaluation,
    decisionRank: null,
    targetFit: null,
    withinCatastropheGuardrail: null,
    decisionReason: null,
  }))
  // Woods from sand or deep rough stay out of the ranking (evaluateAimLab marks them).
  const ranked = rankRiskAwareClubChoices(reset.filter((evaluation) => evaluation.recommendable !== false))
  ranked.forEach((row) => {
    row.evaluation.decisionRank = row.rank
    row.evaluation.targetFit = row.targetFit
    row.evaluation.withinCatastropheGuardrail = row.withinCatastropheGuardrail
    row.evaluation.decisionReason = row.decisionReason
    // The bag-wide values too: each worker (and the landing-height pass, which reruns one club at a
    // time) ranked only its own clubs, so its strength ("clear" with nothing to compare against) and
    // its gap to the best club are stale. Live Caddie saves these with every pick.
    row.evaluation.decisionValue = {
      expectedFutureStrokes: row.expectedFutureStrokes,
      confidenceAdjustedStrokes: row.confidenceAdjustedStrokes,
      catastropheProbability: row.catastropheProbability,
      modelConfidence: row.modelConfidence,
      evDeltaToRawBest: row.evDeltaToRawBest,
      decisionStrength: row.decisionStrength,
    }
  })
  return [...ranked.map((row) => row.evaluation), ...reset.filter((evaluation) => evaluation.recommendable === false)]
}
