import { getAllowedUserRecord, getCurrentLooperUser, getSupabaseClient, isSupabaseConfigured } from '../cloud/supabaseClient'
import { seenGsproConcededHoles, type SeenConcededHole } from '../adapters/gsproHoleScoreLog'

/**
 * Conceded holes, saved on the round they belong to: live_course_rounds.hole_scores.
 *
 * A conceded hole has no shots to count, so without this it shows as unfinished and an 18-hole
 * round with one concede never counts as a full round. GSPro's log gives the score it awarded
 * (gsproHoleScoreLog.ts); this ties each concede to the round being played and saves it.
 *
 * Only the first player's concedes are kept: on a shared sim Looper can't yet tell which of
 * GSPro's player numbers is this account.
 */
export type SavedHoleScore = Readonly<{
  score: number
  conceded: true
  source: 'gspro-log'
  seenAt: string
}>
export type SavedHoleScores = Readonly<Record<string, SavedHoleScore>>

/** A concede belongs to the round being played: one whose latest shot is this close to it. */
const ROUND_FRESH_MS = 20 * 60 * 1000
const sent = new Map<number, string>()

/**
 * The concedes that belong to a round: seen while it was being played, on the hole of its latest
 * shot or right beside it (a hole conceded from the tee has no shot of its own).
 */
export const concedesForRound = (
  seen: readonly SeenConcededHole[],
  round: Readonly<{ firstObservedAt: string | null; lastObservedAt: string | null; holes: readonly number[] }>,
): SavedHoleScores => {
  const first = round.firstObservedAt ? Date.parse(round.firstObservedAt) : NaN
  const last = round.lastObservedAt ? Date.parse(round.lastObservedAt) : NaN
  if (!Number.isFinite(first) || !Number.isFinite(last) || round.holes.length === 0) return {}
  const played = new Set(round.holes)
  const out: Record<string, SavedHoleScore> = {}
  seen.forEach((hole) => {
    if (hole.player !== 0) return
    if (hole.seenAtMs < first || hole.seenAtMs > last + ROUND_FRESH_MS) return
    if (!played.has(hole.holeNumber) && !played.has(hole.holeNumber - 1) && !played.has(hole.holeNumber + 1)) return
    out[String(hole.holeNumber)] = { score: hole.score, conceded: true, source: 'gspro-log', seenAt: new Date(hole.seenAtMs).toISOString() }
  })
  return out
}

/** Save any concedes seen for this round. Never replaces a hole another read already saved differently. */
export const syncConcededHolesToCloud = async (
  round: Readonly<{ roundId: number; firstObservedAt: string | null; lastObservedAt: string | null; holes: readonly number[] }>,
) => {
  if (!isSupabaseConfigured()) return false
  const mine = concedesForRound(seenGsproConcededHoles(), round)
  if (Object.keys(mine).length === 0) return false
  const fingerprint = JSON.stringify(Object.entries(mine).map(([hole, value]) => [hole, value.score]))
  if (sent.get(round.roundId) === fingerprint) return false
  const user = await getCurrentLooperUser()
  if (!user || !(await getAllowedUserRecord(user))) return false
  const client = await getSupabaseClient()
  const existing = await client.from<Array<{ hole_scores: SavedHoleScores | null }>>('live_course_rounds')
    .select('hole_scores').eq('user_id', user.id).eq('gspro_round_id', round.roundId).limit(1)
  if (existing.error) throw new Error(existing.error.message)
  if (!existing.data?.[0]) return false
  const merged = { ...mine, ...(existing.data[0].hole_scores ?? {}) }
  const result = await client.from<unknown>('live_course_rounds').update({ hole_scores: merged })
    .eq('user_id', user.id).eq('gspro_round_id', round.roundId)
  if (result.error) throw new Error(result.error.message)
  sent.set(round.roundId, fingerprint)
  return true
}
