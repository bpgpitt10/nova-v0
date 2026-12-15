/**
 * Hole-by-hole scores for the data API (api/_looperData.js), worked out by the same code the
 * Rounds page uses (buildRounds), so an AI assistant sees the score Looper shows. Mulligans are
 * left out, GSPro's penalty drops are counted once, gimmes count a stroke, and holes GSPro
 * conceded take the score GSPro gave them (live_course_rounds.hole_scores).
 *
 * Bundled for the API by tools/build-api-round-scores.mjs into api/_roundScores.js.
 */
import { buildRounds, recordFromCloudRow, type LiveCourseShotRow, type RoundFlags, type RoundHoleScores } from './roundHistory'

type RoundRow = Readonly<{ gspro_round_id: number; hole_scores?: Record<string, { score?: unknown; conceded?: unknown }> | null }>

export type ApiHoleScore = Readonly<{
  hole: number
  strokes: number
  /** Finished, every shot chained, or conceded. Only finished holes go into `score`. */
  finished: boolean
  conceded: boolean
  putts: number
  penalty_strokes: number
  mulligans: number
}>

export type ApiRoundScore = Readonly<{
  /** Strokes on finished holes, as on the Rounds page. Null when no hole was finished. */
  score: number | null
  holes_finished: number
  holes_started: number
  mulligans: number
  holes: ApiHoleScore[]
}>

const conceded = (row: RoundRow): RoundHoleScores | undefined => {
  const scores: Record<number, { score: number; conceded: boolean }> = {}
  Object.entries(row.hole_scores ?? {}).forEach(([hole, value]) => {
    const holeNumber = Number(hole)
    const score = Number(value?.score)
    if (Number.isInteger(holeNumber) && holeNumber >= 1 && holeNumber <= 18 && Number.isInteger(score) && score >= 1) {
      scores[holeNumber] = { score, conceded: value?.conceded === true }
    }
  })
  return Object.keys(scores).length > 0 ? scores : undefined
}

export const scoreRoundsForApi = (
  shotRows: readonly LiveCourseShotRow[],
  roundRows: readonly RoundRow[],
): Record<string, ApiRoundScore> => {
  const wanted = new Set(roundRows.map((row) => Number(row.gspro_round_id)))
  const flags: Record<number, RoundFlags> = {}
  roundRows.forEach((row) => { flags[Number(row.gspro_round_id)] = { holeScores: conceded(row) } })
  const records = shotRows.filter((row) => wanted.has(Number(row.gspro_round_id))).map(recordFromCloudRow)
  const out: Record<string, ApiRoundScore> = {}
  buildRounds(records, {}, flags).forEach((round) => {
    const holes = round.holes.map((hole) => ({
      hole: hole.holeNumber,
      strokes: hole.strokes,
      finished: hole.complete,
      conceded: hole.conceded === true,
      putts: hole.putts,
      penalty_strokes: hole.penaltyStrokes ?? 0,
      mulligans: hole.mulligans,
    }))
    out[String(round.roundId)] = {
      score: round.completeHoles > 0 ? round.strokes : null,
      holes_finished: round.completeHoles,
      holes_started: round.holesPlayed,
      mulligans: round.mulligans,
      holes,
    }
  })
  return out
}
