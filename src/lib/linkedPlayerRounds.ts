import { multiplayerOn } from './experiments'
import type { BrowserGsproCourseArchiveRound } from '../adapters/browserGsproCourseArchive'
import { bindPlayerLink, cachedLinkedPlayers, linkedPlayerFor, loadPlayerLinks, profileToBind } from '../cloud/playerLinks'
import { puttDetailRow } from './livePuttDetails'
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
  isArmedAttribution,
  looperLockOf,
  smoothSwingOf,
  rehitLockFrom,
  rawShotPayload,
  shotUploadBatches,
  type ArchivedGsproCourseShot,
  type ArchivedGsproRound,
} from './liveGsproRoundArchive'
import { linkedRoundId } from './linkedRoundId'
import { playedWithNames, settingsForLinkedRound, type RoundSettingsPayload } from './roundSettings'

/**
 * Linked players' shots, saved to their own accounts (multiplayer phase 2). The host's browser reads
 * GSPro's round like any other; each linked player's part goes to `live_course_rounds` and
 * `live_course_shots` under their user id, which the link allows
 * (supabase/migrations/20261209_player_links.sql). Club inference uses their own bag. A club locked in
 * for them on this sim is put on their shot from that spot. Nothing of theirs is kept in this browser
 * beyond this page's memory of which shots were already sent.
 */

// Per linked player and round: the shot ids already in their account (read once from the cloud, so a
// reload never rewrites a shot, or a club they corrected later, on their side).
const sent = new Map<string, Set<string>>()
const roundStart = new Map<string, string>()
const sentPutts = new Set<string>()
const bindTried = new Set<string>()
/** Each linked player's recent locked-in shots, so a re-hit (mulligan) of one takes the same club. */
const lockedShots = new Map<string, ArchivedGsproCourseShot[]>()
let linksLoadedAt = 0

/** `allowArm` false for shots read after the fact (the companion's backlog): no locked-in club applies. */
let queue: Promise<void> = Promise.resolve()
/** One at a time, so a shot is never sent twice at once. */
export const syncLinkedPlayerRounds = (whole: BrowserGsproCourseArchiveRound, observedAt: string, allowArm = true): Promise<void> => {
  if (!multiplayerOn()) return Promise.resolve()
  // The lock as it is now: by the time their bag has loaded, the next player's may have replaced it.
  const armed = allowArm ? loadArmedLiveClub() : null
  const run = queue.then(() => syncOnce(whole, observedAt, armed))
  queue = run.catch(() => undefined)
  return run
}

const syncOnce = async (whole: BrowserGsproCourseArchiveRound, observedAt: string, armed: ReturnType<typeof loadArmedLiveClub>) => {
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
  for (const player of whole.players) {
    const link = linkedPlayerFor(linked, player)
    if (!link) continue
    // Linked by typed name: lock the link to this GSPro profile now that GSPro has named it.
    const bind = profileToBind(linked, player)
    if (bind && !bindTried.has(bind.link.linkId)) {
      bindTried.add(bind.link.linkId)
      await bindPlayerLink(bind.link.linkId, bind.gsproPlayerId).catch(() => false)
    }
    const part = roundForPlayers(whole, new Set([player.key]))
    if (part.shots.length === 0) continue
    // Their account's own number for this round (never the host sim's: see linkedRoundId).
    const theirRoundId = linkedRoundId(user.id, whole.roundId)
    const memoryKey = `${link.userId}:${theirRoundId}`
    let known = sent.get(memoryKey)
    if (!known) {
      const cloud = await cloudRound(link.userId, theirRoundId)
      if (!cloud) continue // a round they deleted stays deleted
      known = cloud.shotIds
      sent.set(memoryKey, known)
      roundStart.set(memoryKey, cloud.firstObservedAt ?? observedAt)
    }
    const fresh = part.shots.filter((shot) => !known.has(shot.shotId))
    if (fresh.length > 0) {
      const kit = await loadPlayerKit(link.userId).catch(() => null)
      const theirArm = armed?.playerKey === player.key ? armed : null
      let armUsed = false
      const locked = lockedShots.get(memoryKey) ?? []
      const withRehit = (shot: ArchivedGsproCourseShot): ArchivedGsproCourseShot => {
        const inherited = rehitLockFrom(locked, shot)
        const result = inherited ? { ...shot, ...inherited } : shot
        if (isArmedAttribution(result)) locked.push(result)
        return result
      }
      const fromArm = (incoming: (typeof fresh)[number]): ArchivedGsproCourseShot => {
        const archived = archivedFromIncoming(incoming, observedAt, undefined)
        const inference = kit ? inferClubForGsproShot(kit.sessions, rawShotPayload(archived), observedAt, kit.quickBagPrior) : null
        const fits = theirArm && !armUsed
          ? armedClubFitsShot(theirArm.spot, { roundId: whole.roundId, holeNumber: archived.holeNumber, holeShot: archived.holeShot })
          : null
        if (!theirArm || fits !== 'apply') return { ...archived, clubInference: inference }
        armUsed = true
        const options = theirArm.intent?.options
        // Locked in by Looper with no tap ("Every shot" on the host's screen): the same check as the host's own.
        const looperLock = looperLockOf(archived, theirArm)
        return {
          ...archived,
          clubInference: inference,
          actualClub: theirArm.club,
          recommendedClub: theirArm.recommendedClub,
          clubSource: looperLock ? 'looper' : 'user',
          includeInAnalysis: !looperLock || looperLock.fits === true,
          ...(looperLock ? { looperLock } : {}),
          ...(smoothSwingOf(theirArm) != null ? { smoothSwingYds: smoothSwingOf(theirArm) } : {}),
          attributedAt: observedAt,
          armedExpectedStrokes: options?.find((option) => option.club === theirArm.club)?.expectedStrokes ?? null,
          recommendedExpectedStrokes: options?.find((option) => option.club === theirArm.recommendedClub)?.expectedStrokes ?? null,
          paperCostStrokes: paperCostStrokes(options, theirArm.club, theirArm.recommendedClub),
          modelBasis: decisionBasis(options),
        }
      }
      // A re-hit of a stroke that took their lock (a mulligan) was hit with that club too (overnight, 24 Dec).
      const shots = fresh.map((incoming) => withRehit(fromArm(incoming)))
      lockedShots.set(memoryKey, locked.slice(-20))
      const round: ArchivedGsproRound = {
        id: `gspro-course-round-${theirRoundId}`,
        roundId: theirRoundId,
        courseKey: whole.courseKey,
        firstObservedAt: roundStart.get(memoryKey) ?? observedAt,
        lastObservedAt: observedAt,
        shots,
        schemaVersion: 1,
      }
      await saveLinkedRound(round, link.userId, known.size + shots.length, whole.roundId,
        settingsForLinkedRound(whole.roundId, round.firstObservedAt, observedAt, playedWithNames(whole.players, new Set([player.key]))))
      void shareCourseInfo(link.userId, whole.courseKey)
      shots.forEach((shot) => known.add(shot.shotId))
      // Only the lock this shot took, never one made since for whoever is up now.
      if (armUsed && loadArmedLiveClub()?.armedAt === theirArm?.armedAt) clearArmedLiveClub()
    }
    // Their putts' roll details (for their Putting page), once each.
    const putts = part.puttDetails.filter((putt) => !sentPutts.has(`${link.userId}:${putt.roundId}:${putt.shotId}`))
    if (putts.length > 0) {
      const client = await getSupabaseClient()
      const now = new Date().toISOString()
      const result = await client.from<unknown>('live_putt_details').upsert(
        putts.map((putt) => puttDetailRow({ ...putt, roundId: theirRoundId }, link.userId, now)),
        { onConflict: 'user_id,gspro_round_id,shot_id', ignoreDuplicates: true },
      )
      if (result.error) throw new Error(result.error.message)
      putts.forEach((putt) => sentPutts.add(`${link.userId}:${putt.roundId}:${putt.shotId}`))
    }
  }
}

/** What their account already has of this round; null when they deleted the round. */
const cloudRound = async (userId: string, roundId: number): Promise<{ shotIds: Set<string>; firstObservedAt: string | null } | null> => {
  const client = await getSupabaseClient()
  const round = await client.from<Array<{ count_state: string | null; first_observed_at: string | null }>>('live_course_rounds')
    .select('count_state, first_observed_at').eq('user_id', userId).eq('gspro_round_id', roundId).limit(1)
  if (round.error) throw new Error(round.error.message)
  if (round.data?.[0]?.count_state === 'deleted') return null
  const shots = await client.from<Array<{ shot_id: string }>>('live_course_shots')
    .select('shot_id').eq('user_id', userId).eq('gspro_round_id', roundId)
  if (shots.error) throw new Error(shots.error.message)
  return { shotIds: new Set((shots.data ?? []).map((row) => row.shot_id)), firstObservedAt: round.data?.[0]?.first_observed_at ?? null }
}

// The course's name, pars and map match, once per player and course: their phone or PC may never have
// seen this course, and their round would have no par and no shot map.
const shared = new Set<string>()
const shareCourseInfo = async (userId: string, courseKey: string | null) => {
  const key = `${userId}:${courseKey}`
  if (!courseKey || shared.has(key)) return
  shared.add(key)
  try {
    const client = await getSupabaseClient()
    const result = await client.rpc<null>('share_course_info', { p_player: userId, p_course_key: courseKey })
    if (result.error) throw new Error(result.error.message)
  } catch (error) {
    console.warn('[Linked player] course info not shared.', error)
  }
}

const saveLinkedRound = async (
  round: ArchivedGsproRound, userId: string, shotCount: number, hostRoundId: number, settings: RoundSettingsPayload | null,
) => {
  const client = await getSupabaseClient()
  const roundResult = await client.from<unknown>('live_course_rounds').upsert({
    user_id: userId,
    gspro_round_id: round.roundId,
    course_key: round.courseKey,
    first_observed_at: round.firstObservedAt,
    last_observed_at: round.lastObservedAt,
    shot_count: shotCount,
    schema_version: round.schemaVersion,
    source_round_id: String(hostRoundId),
    ...(settings ? { round_settings: settings } : {}),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,gspro_round_id' })
  if (roundResult.error) throw new Error(roundResult.error.message)
  for (const rows of shotUploadBatches(round, userId)) {
    const result = await client.from<unknown>('live_course_shots').upsert(rows, { onConflict: 'user_id,gspro_round_id,shot_id' })
    if (result.error) throw new Error(result.error.message)
  }
}

/** Tests only. */
export const __resetLinkedRoundsForTests = () => { bindTried.clear(); sent.clear(); roundStart.clear(); sentPutts.clear(); linksLoadedAt = 0 }
