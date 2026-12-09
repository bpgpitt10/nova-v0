import type { BrowserGsproCourseArchiveRound } from '../adapters/browserGsproCourseArchive'
import { cachedLinkedPlayers, loadPlayerLinks } from '../cloud/playerLinks'
import { getCurrentLooperUser, getSupabaseClient, isSupabaseConfigured } from '../cloud/supabaseClient'
import { loadPlayerKit } from '../liveCaddie/playerKit'
import { decisionBasis, paperCostStrokes } from '../liveCaddie/decisionOptions'
import { roundForPlayers } from './gsproPlayers'
import {
  armedClubFitsShot,
  clearArmedLiveClub,
  inferClubForGsproShot,
  loadArmedLiveClub,
} from './liveClubAttribution'
import {
  archivedFromIncoming,
  rawShotPayload,
  shotUploadBatches,
  type ArchivedGsproCourseShot,
  type ArchivedGsproRound,
} from './liveGsproRoundArchive'

/**
 * Linked players' shots, saved to their own accounts (multiplayer phase 2). The host's browser reads
 * GSPro's round like any other; each linked player's part goes to `live_course_rounds` and
 * `live_course_shots` under their user id, which the link allows
 * (supabase/migrations/20261209_player_links.sql). Club inference uses their own bag. A club locked in
 * for them on this sim is put on their shot from that spot. Nothing of theirs is kept in this browser
 * beyond this page's memory of which shots were already sent.
 */

// Per linked player and round: the shots already sent (by key, with what was sent).
const sent = new Map<string, Map<string, ArchivedGsproCourseShot>>()
let linksLoadedAt = 0

export const syncLinkedPlayerRounds = async (whole: BrowserGsproCourseArchiveRound, observedAt: string) => {
  if (!isSupabaseConfigured()) return
  const user = await getCurrentLooperUser()
  if (!user) return
  // The links change rarely; read them again every few minutes so a new link starts saving.
  if (Date.now() - linksLoadedAt > 5 * 60 * 1000) {
    linksLoadedAt = Date.now()
    await loadPlayerLinks().catch(() => undefined)
  }
  const linked = cachedLinkedPlayers(user.id)
  if (linked.size === 0) return
  for (const [gsproPlayerId, link] of linked) {
    const part = roundForPlayers(whole, new Set([gsproPlayerId]))
    if (part.shots.length === 0) continue
    const memoryKey = `${link.userId}:${whole.roundId}`
    const known = sent.get(memoryKey) ?? new Map<string, ArchivedGsproCourseShot>()
    const fresh = part.shots.filter((shot) => !known.has(shot.key))
    if (fresh.length === 0) continue
    const kit = await loadPlayerKit(link.userId).catch(() => null)
    const armed = loadArmedLiveClub()
    const theirArm = armed?.playerKey === gsproPlayerId ? armed : null
    let armUsed = false
    const shots = part.shots.map((incoming): ArchivedGsproCourseShot => {
      const prior = known.get(incoming.key)
      if (prior) return prior
      const archived = archivedFromIncoming(incoming, observedAt, undefined)
      const inference = kit ? inferClubForGsproShot(kit.sessions, rawShotPayload(archived), observedAt, kit.quickBagPrior) : null
      const fits = theirArm && !armUsed
        ? armedClubFitsShot(theirArm.spot, { roundId: whole.roundId, holeNumber: archived.holeNumber, holeShot: archived.holeShot })
        : null
      if (!theirArm || fits !== 'apply') return { ...archived, clubInference: inference }
      armUsed = true
      const options = theirArm.intent?.options
      return {
        ...archived,
        clubInference: inference,
        actualClub: theirArm.club,
        recommendedClub: theirArm.recommendedClub,
        clubSource: 'user',
        includeInAnalysis: true,
        attributedAt: observedAt,
        armedExpectedStrokes: options?.find((option) => option.club === theirArm.club)?.expectedStrokes ?? null,
        recommendedExpectedStrokes: options?.find((option) => option.club === theirArm.recommendedClub)?.expectedStrokes ?? null,
        paperCostStrokes: paperCostStrokes(options, theirArm.club, theirArm.recommendedClub),
        modelBasis: decisionBasis(options),
      }
    })
    const round: ArchivedGsproRound = {
      id: `gspro-course-round-${whole.roundId}`,
      roundId: whole.roundId,
      courseKey: whole.courseKey,
      firstObservedAt: [...shots.map((shot) => shot.observedAt)].sort()[0] ?? observedAt,
      lastObservedAt: observedAt,
      shots,
      schemaVersion: 1,
    }
    await saveLinkedRound(round, link.userId)
    shots.forEach((shot) => known.set(shot.key, shot))
    sent.set(memoryKey, known)
    if (armUsed) clearArmedLiveClub()
  }
}

const saveLinkedRound = async (round: ArchivedGsproRound, userId: string) => {
  const client = await getSupabaseClient()
  // A round they deleted stays deleted.
  const existing = await client.from<Array<{ count_state: string | null }>>('live_course_rounds')
    .select('count_state').eq('user_id', userId).eq('gspro_round_id', round.roundId).limit(1)
  if (existing.error) throw new Error(existing.error.message)
  if (existing.data?.[0]?.count_state === 'deleted') return
  const roundResult = await client.from<unknown>('live_course_rounds').upsert({
    user_id: userId,
    gspro_round_id: round.roundId,
    course_key: round.courseKey,
    first_observed_at: round.firstObservedAt,
    last_observed_at: round.lastObservedAt,
    shot_count: round.shots.length,
    schema_version: round.schemaVersion,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,gspro_round_id' })
  if (roundResult.error) throw new Error(roundResult.error.message)
  for (const rows of shotUploadBatches(round, userId)) {
    const result = await client.from<unknown>('live_course_shots').upsert(rows, { onConflict: 'user_id,gspro_round_id,shot_id' })
    if (result.error) throw new Error(result.error.message)
  }
}

/** Tests only. */
export const __resetLinkedRoundsForTests = () => { sent.clear(); linksLoadedAt = 0 }
