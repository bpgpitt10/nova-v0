import type { ClubAimEvaluation } from './aimOptimization'

type Evaluated = Pick<ClubAimEvaluation, 'smooth' | 'stockCarryYds' | 'modeledCarryYds' | 'modeledTotalYds' | 'expectedTotalYds' | 'decisionRank'>

/** A club this short of the pin isn't playing for it: a tee shot or a lay-up. */
const REACHES_WITHIN_YDS = 40

/**
 * How much longer (+) or shorter the shot plays than its distance, one number for the shot whatever club is
 * being looked at (Brian, 28 Dec 2026: "plays like changes with the club. that is DEAD wrong. it is how long
 * the hole is": 182 with his 7i, 215 and 233 when he tapped the 6i and 5i).
 *
 * It is what the day does to the club that fits the shot: Looper's pick when that reaches, else the best
 * ranked club that does. What another club does today is in its own carry. Null when nothing reaches.
 */
export const shotPlaysLongerYds = (evaluations: readonly Evaluated[], toPinYds: number): number | null => {
  const ranked = [...evaluations].sort((a, b) => (a.decisionRank ?? 99) - (b.decisionRank ?? 99))
  const fits = ranked.find((club) => (club.expectedTotalYds ?? club.modeledTotalYds) >= toPinYds - REACHES_WITHIN_YDS)
  return fits ? Math.round((fits.smooth?.swingCarryYds ?? fits.stockCarryYds) - fits.modeledCarryYds) : null
}
