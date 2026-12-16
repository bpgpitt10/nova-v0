/**
 * Hole-by-hole scores for the data API (api/_looperData.js), worked out by the same code the
 * Rounds page uses (buildRounds), so an AI assistant sees the score Looper shows. Mulligans are
 * left out, GSPro's penalty drops are counted once, gimmes count a stroke, and holes GSPro
 * conceded take the score GSPro gave them (live_course_rounds.hole_scores).
 *
 * Bundled for the API by tools/build-api-round-scores.mjs into api/_roundScores.js.
 */
import { buildRounds, recordFromCloudRow, splitSessionsWithoutRoundId, type CategoryTotals, type CourseInfo, type LiveCourseShotRow, type RoundFlags, type RoundHoleScores, type ScoringMethod } from './roundHistory'

type RoundRow = Readonly<{
  gspro_round_id: number
  course_key?: string | null
  hole_scores?: Record<string, { score?: unknown; conceded?: unknown }> | null
  /** Par per hole from the player's course info (live_course_info), as the Rounds page uses it. */
  course_pars?: Record<string, unknown> | null
}>

export type ApiCategory = Readonly<{ strokes_gained: number; shots: number }>

/** Strokes gained against the PGA Tour baseline, as the Rounds page and Your game show it. */
export type ApiStrokesGained = Readonly<{
  baseline: 'PGA Tour'
  total: number | null
  off_the_tee: ApiCategory
  approach: ApiCategory
  around_green: ApiCategory
  putting: ApiCategory
}>

export type ApiHoleScore = Readonly<{
  hole: number
  par: number | null
  strokes: number
  /** Finished, every shot chained, or conceded. Only finished holes go into `score`. */
  finished: boolean
  conceded: boolean
  /** GSPro's own score; the shots couldn't be followed tee to cup, so no strokes gained. */
  scored_by_gspro: boolean
  putts: number
  penalty_strokes: number
  mulligans: number
  /** Null on a conceded hole or one with no shot Looper could place. */
  strokes_gained: number | null
}>

export type ApiRoundScore = Readonly<{
  /** Strokes on finished holes, as on the Rounds page. Null when no hole was finished. */
  score: number | null
  holes_finished: number
  holes_started: number
  mulligans: number
  /** Par of the finished holes, when every one of them has a known par. */
  par: number | null
  /** Finished holes only, like score. */
  strokes_gained: ApiStrokesGained
  holes: ApiHoleScore[]
}>

const round2 = (value: number) => Math.round(value * 100) / 100

const category = (totals: CategoryTotals[keyof CategoryTotals]): ApiCategory =>
  ({ strokes_gained: round2(totals.sg), shots: totals.shots })

const parsFrom = (value: RoundRow['course_pars']): Record<number, number> | undefined => {
  const pars: Record<number, number> = {}
  Object.entries(value ?? {}).forEach(([hole, par]) => {
    const holeNumber = Number(hole)
    const parNumber = Number(par)
    if (Number.isInteger(holeNumber) && holeNumber >= 1 && holeNumber <= 18 && Number.isInteger(parNumber) && parNumber >= 3 && parNumber <= 6) {
      pars[holeNumber] = parNumber
    }
  })
  return Object.keys(pars).length > 0 ? pars : undefined
}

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
  /** 'current': the rules before GSPro's count was used, for the nightly side-by-side check. */
  method: ScoringMethod = 'gspro-count',
): Record<string, ApiRoundScore> => {
  const wanted = new Set(roundRows.map((row) => Number(row.gspro_round_id)))
  const flags: Record<number, RoundFlags> = {}
  const courses: Record<string, CourseInfo> = {}
  roundRows.forEach((row) => {
    flags[Number(row.gspro_round_id)] = { holeScores: conceded(row) }
    const pars = parsFrom(row.course_pars)
    if (row.course_key && pars) courses[row.course_key] = { pars }
  })
  // Shots GSPro sent with no round id belong to the round Looper numbered for their sitting (the data
  // API lists those rounds too, numbered the same way: private.no_round_id_sittings).
  const records = splitSessionsWithoutRoundId(shotRows.map(recordFromCloudRow)).filter((record) => wanted.has(record.roundId))
  const out: Record<string, ApiRoundScore> = {}
  buildRounds(records, courses, flags, method).forEach((round) => {
    const holes = round.holes.map((hole) => ({
      hole: hole.holeNumber,
      par: hole.par,
      strokes: hole.strokes,
      finished: hole.complete,
      conceded: hole.conceded === true,
      scored_by_gspro: hole.scoredByGspro === true,
      putts: hole.putts,
      penalty_strokes: hole.penaltyStrokes ?? 0,
      mulligans: hole.mulligans,
      strokes_gained: hole.sg == null ? null : round2(hole.sg),
    }))
    const sg = round.sg.categories
    out[String(round.roundId)] = {
      score: round.completeHoles > 0 ? round.strokes : null,
      holes_finished: round.completeHoles,
      holes_started: round.holesPlayed,
      mulligans: round.mulligans,
      par: round.par,
      strokes_gained: {
        baseline: 'PGA Tour',
        total: round.sg.total == null ? null : round2(round.sg.total),
        off_the_tee: category(sg['off-the-tee']),
        approach: category(sg.approach),
        around_green: category(sg['around-green']),
        putting: category(sg.putting),
      },
      holes,
    }
  })
  return out
}

/**
 * The round each shot row belongs to, with rounds GSPro sent with no round id numbered the way the
 * Rounds page numbers them (splitSessionsWithoutRoundId). One player's rows; same order.
 */
export const roundIdsForShotRows = (shotRows: readonly LiveCourseShotRow[]): number[] =>
  splitSessionsWithoutRoundId(shotRows.map(recordFromCloudRow)).map((record) => record.roundId)
