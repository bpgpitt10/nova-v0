import { refreshGsproVersion } from '../adapters/gsproVersionWatch'
import { loadGsproDirectoryHandle } from '../adapters/browserGsproAccess'
import { withGsproClubData } from '../adapters/gsproRoundClubData'
import { gsproVersionAt } from './gsproVersion'
import { flatCarryFromLaunch, looperLockFits } from './looperLock'
import {
  archiveRoundsFromRecords,
  readBrowserGsproCourseRoundArchive,
  type BrowserGsproCourseArchiveShot,
} from '../adapters/browserGsproCourseArchive'
import {
  isCompanionGsproFilesAvailable,
  readCompanionRoundRecords,
  type CompanionRoundRecordEntry,
} from '../adapters/companionGsproFiles'
import {
  getAllowedUserRecord,
  getCurrentLooperUser,
  getSupabaseClient,
  isSupabaseConfigured,
} from '../cloud/supabaseClient'
import { decisionBasis, paperCostStrokes } from '../liveCaddie/decisionOptions'
import type { ModelBasis } from './quickBag'
import { syncPuttDetailsToCloud } from './livePuttDetails'
import { myPartOfRound } from './gsproPlayers'
import { playedWithNames, syncRoundSettingsToCloud } from './roundSettings'
import { multiplayerOn } from './experiments'
import { syncConcededHolesToCloud } from './concededHoles'
import type { Club } from './bagConfig'
import { loadSavedSessions } from './sessions'
import { loadQuickBagPrior } from './quickBagStore'
import {
  armedClubFitsShot,
  clearArmedLiveClub,
  inferClubForGsproShot,
  loadArmedLiveClub,
  type ArmedLiveClub,
  type ClubInferenceResult,
  shownRecommendationBefore,
  shownShortGameCardBefore,
  type ShownShortGameCard,
} from './liveClubAttribution'
import {
  LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY,
  persistWorkingCacheValueForActiveUser,
} from './localUserScope'
import { reportStorageFull } from './storageFullReport'

const finiteOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

export type ArchivedGsproCourseShot = BrowserGsproCourseArchiveShot & {
  observedAt: string
  actualClub: Club | null
  recommendedClub: Club | null
  /** 'user': the player locked it in. 'looper': "Every shot" locked in Looper's pick with no tap. */
  clubSource: 'user' | 'looper' | null
  includeInAnalysis: boolean
  attributedAt: string | null
  clubInference: ClubInferenceResult | null
  /** Caddie vs you: the engine's expected strokes at arm time (null before 11/6 or when unknown). */
  armedExpectedStrokes?: number | null
  recommendedExpectedStrokes?: number | null
  /** armed − recommended: positive means the engine expected its pick to do better. */
  paperCostStrokes?: number | null
  /** What the recommendation's club numbers rested on (Quick Bag prior, blend, range data). */
  modelBasis?: ModelBasis | null
  /** The chip or wedge card on screen when it was hit (live shots only); saved into raw_metrics.shownCard. */
  shownCard?: ShownShortGameCard | null
  /** A club Looper locked in by itself: its number then, and whether the ball fits it (lib/looperLock); saved into raw_metrics.looperLock. */
  looperLock?: { stockCarryYds: number | null; fits: boolean | null } | null
  /** Looper asked for less than a full swing (smoothSwing.ts): that swing as flat carry; saved into raw_metrics.smoothSwingYds. */
  smoothSwingYds?: number | null
  /** The GSPro version it was hit on (lib/gsproVersion), when Looper could tell; saved into raw_metrics.gsproVersion. */
  gsproVersion?: string | null
}

export type ArchivedGsproRound = {
  id: string
  roundId: number
  courseKey: string | null
  firstObservedAt: string
  lastObservedAt: string
  shots: ArchivedGsproCourseShot[]
  schemaVersion: 1
}

export type LiveGsproRoundArchiveState = {
  version: 1
  rounds: ArchivedGsproRound[]
}

const MAX_ARCHIVED_ROUNDS = 20
/** Rounds kept on this PC when browser storage is full. */
const QUOTA_FALLBACK_ROUNDS = 3
const ARCHIVE_POLL_INTERVAL_MS = 3000
const ARMED_CLUB_MAX_AGE_MS = 30 * 60 * 1000

const emptyArchive = (): LiveGsproRoundArchiveState => ({
  version: 1,
  rounds: [],
})

const shotOrder = (left: BrowserGsproCourseArchiveShot, right: BrowserGsproCourseArchiveShot) => {
  const globalDelta = (left.globalShotNumber ?? Number.MAX_SAFE_INTEGER)
    - (right.globalShotNumber ?? Number.MAX_SAFE_INTEGER)
  if (globalDelta !== 0) return globalDelta
  const holeDelta = left.holeNumber - right.holeNumber
  if (holeDelta !== 0) return holeDelta
  return (left.holeShot ?? Number.MAX_SAFE_INTEGER) - (right.holeShot ?? Number.MAX_SAFE_INTEGER)
}

export const rawShotPayload = (
  shot: BrowserGsproCourseArchiveShot | ArchivedGsproCourseShot,
): BrowserGsproCourseArchiveShot => ({
  key: shot.key,
  player: shot.player ?? UNKNOWN_PLAYER,
  roundId: shot.roundId,
  holeNumber: shot.holeNumber,
  holeShot: shot.holeShot,
  globalShotNumber: shot.globalShotNumber,
  shotId: shot.shotId,
  courseKey: shot.courseKey,
  startingSurfaceRaw: shot.startingSurfaceRaw,
  endingSurfaceRaw: shot.endingSurfaceRaw,
  distanceToPinYds: shot.distanceToPinYds,
  isHoled: shot.isHoled === true,
  isGimme: shot.isGimme === true,
  ballSpeedMph: shot.ballSpeedMph,
  carryYards: shot.carryYards,
  totalYards: shot.totalYards,
  verticalLaunchAngleDegrees: shot.verticalLaunchAngleDegrees,
  horizontalLaunchAngleDegrees: shot.horizontalLaunchAngleDegrees,
  totalSpinRpm: shot.totalSpinRpm,
  spinAxisDegrees: shot.spinAxisDegrees,
  backSpinRpm: shot.backSpinRpm,
  sideSpinRpm: shot.sideSpinRpm,
  gsproClubIndex: shot.gsproClubIndex,
  rawMetrics: shot.rawMetrics,
})

const shotPayloadFingerprint = (
  shot: BrowserGsproCourseArchiveShot | ArchivedGsproCourseShot,
) => JSON.stringify(rawShotPayload(shot))

const UNKNOWN_PLAYER = { key: 'unknown', name: null, guid: null }

const normalizeArchivedShot = (shot: ArchivedGsproCourseShot): ArchivedGsproCourseShot => ({
  ...shot,
  player: shot.player && typeof shot.player.key === 'string' ? shot.player : UNKNOWN_PLAYER,
  isHoled: shot.isHoled === true,
  isGimme: shot.isGimme === true,
  actualClub: typeof shot.actualClub === 'string' ? shot.actualClub as Club : null,
  recommendedClub: typeof shot.recommendedClub === 'string' ? shot.recommendedClub as Club : null,
  clubSource: shot.clubSource === 'user' || shot.clubSource === 'looper' ? shot.clubSource : null,
  includeInAnalysis: shot.includeInAnalysis === true,
  attributedAt: typeof shot.attributedAt === 'string' ? shot.attributedAt : null,
  armedExpectedStrokes: finiteOrNull(shot.armedExpectedStrokes),
  recommendedExpectedStrokes: finiteOrNull(shot.recommendedExpectedStrokes),
  paperCostStrokes: finiteOrNull(shot.paperCostStrokes),
  modelBasis: shot.modelBasis === 'starting-bag' || shot.modelBasis === 'learning' || shot.modelBasis === 'measured'
    ? shot.modelBasis : null,
  clubInference: shot.clubInference && typeof shot.clubInference === 'object'
    ? shot.clubInference
    : null,
})

export const loadLiveGsproRoundArchive = (): LiveGsproRoundArchiveState => {
  if (typeof window === 'undefined') return emptyArchive()
  try {
    const raw = window.localStorage.getItem(LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY)
    if (!raw) return emptyArchive()
    const parsed = JSON.parse(raw) as Partial<LiveGsproRoundArchiveState>
    if (parsed.version !== 1 || !Array.isArray(parsed.rounds)) return emptyArchive()
    return {
      version: 1,
      rounds: parsed.rounds
        .filter((round): round is ArchivedGsproRound => (
          Boolean(round)
          && typeof round.roundId === 'number'
          && Number.isFinite(round.roundId)
          && Array.isArray(round.shots)
        ))
        .map((round) => ({
          ...round,
          shots: round.shots.map(normalizeArchivedShot),
        }))
        .slice(0, MAX_ARCHIVED_ROUNDS),
    }
  } catch {
    return emptyArchive()
  }
}

const saveLiveGsproRoundArchive = (state: LiveGsproRoundArchiveState) => {
  if (typeof window === 'undefined') return
  const serialized = JSON.stringify(state)
  try {
    window.localStorage.setItem(LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY, serialized)
    persistWorkingCacheValueForActiveUser(LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY, serialized)
  } catch (error) {
    // The cloud archive is authoritative long-term. A browser quota failure must
    // not prevent the current round from continuing to sync to Supabase.
    // Keep a smaller copy (newest rounds first) instead of leaving the old, full
    // one in place: a full archive is what filled Brian's storage (5 Dec).
    try {
      const smaller = JSON.stringify({ ...state, rounds: state.rounds.slice(0, QUOTA_FALLBACK_ROUNDS) })
      window.localStorage.removeItem(LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY)
      persistWorkingCacheValueForActiveUser(LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY, null)
      window.localStorage.setItem(LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY, smaller)
      persistWorkingCacheValueForActiveUser(LIVE_GSPRO_ROUND_ARCHIVE_STORAGE_KEY, smaller)
    } catch {
      console.warn('[GSPro course archive] local safety cache could not be updated.', error)
      reportStorageFull('round-archive')
    }
  }
}

/** Club data from GSPro.db, once found, survives a later read that couldn't reach GSPro.db. */
const keepPriorClubData = (
  incoming: Record<string, unknown>,
  prior: Record<string, unknown> | undefined,
): Record<string, unknown> => (
  incoming.club || !prior?.club ? incoming : { ...incoming, club: prior.club }
)

export const archivedFromIncoming = (
  incoming: BrowserGsproCourseArchiveShot,
  observedAt: string,
  prior: ArchivedGsproCourseShot | undefined,
): ArchivedGsproCourseShot => ({
  ...incoming,
  rawMetrics: keepPriorClubData(incoming.rawMetrics, prior?.rawMetrics),
  observedAt: prior?.observedAt ?? observedAt,
  actualClub: prior?.actualClub ?? null,
  recommendedClub: prior?.recommendedClub ?? null,
  clubSource: prior?.clubSource ?? null,
  includeInAnalysis: prior?.includeInAnalysis ?? false,
  attributedAt: prior?.attributedAt ?? null,
  armedExpectedStrokes: prior?.armedExpectedStrokes ?? null,
  recommendedExpectedStrokes: prior?.recommendedExpectedStrokes ?? null,
  paperCostStrokes: prior?.paperCostStrokes ?? null,
  modelBasis: prior?.modelBasis ?? null,
  clubInference: prior?.clubInference ?? null,
  shownCard: prior?.shownCard ?? null,
  looperLock: prior?.looperLock ?? null,
  smoothSwingYds: prior?.smoothSwingYds ?? null,
  // Once known it stays (another browser may have saved it); else the version GSPro was on when the shot was first seen.
  gsproVersion: prior?.gsproVersion ?? savedGsproVersion(prior?.rawMetrics) ?? savedGsproVersion(incoming.rawMetrics)
    ?? gsproVersionAt(prior?.observedAt ?? observedAt),
})

const savedGsproVersion = (rawMetrics: unknown): string | null => {
  const value = rawMetrics && typeof rawMetrics === 'object' ? (rawMetrics as { gsproVersion?: unknown }).gsproVersion : null
  return typeof value === 'string' && value ? value : null
}

export const upsertLiveGsproRoundArchive = ({
  roundId,
  courseKey,
  shots,
  observedAt,
  observedAtByKey,
}: {
  roundId: number | null
  courseKey: string | null
  shots: readonly BrowserGsproCourseArchiveShot[]
  observedAt: string
  /** When each shot was first seen (companion backlog); defaults to observedAt. */
  observedAtByKey?: ReadonlyMap<string, string>
}): { round: ArchivedGsproRound | null; changed: boolean } => {
  if (roundId == null || !Number.isFinite(roundId) || shots.length === 0) {
    return { round: null, changed: false }
  }

  const state = loadLiveGsproRoundArchive()
  const existingIndex = state.rounds.findIndex((round) => round.roundId === roundId)
  const existing = existingIndex >= 0 ? state.rounds[existingIndex] : null
  const existingByKey = new Map(existing?.shots.map((shot) => [shot.key, shot]) ?? [])
  let changed = existing == null || (courseKey != null && courseKey !== existing?.courseKey)

  for (const incoming of shots) {
    const prior = existingByKey.get(incoming.key)
    if (!prior || shotPayloadFingerprint(prior) !== shotPayloadFingerprint(incoming)) {
      existingByKey.set(
        incoming.key,
        archivedFromIncoming(incoming, observedAtByKey?.get(incoming.key) ?? observedAt, prior),
      )
      changed = true
    }
  }

  if (!changed && existing) {
    return { round: existing, changed: false }
  }

  const round: ArchivedGsproRound = {
    id: `gspro-course-round-${roundId}`,
    roundId,
    courseKey: courseKey ?? existing?.courseKey ?? null,
    firstObservedAt: existing?.firstObservedAt
      ?? [...(observedAtByKey?.values() ?? [])].sort()[0]
      ?? observedAt,
    lastObservedAt: observedAt,
    shots: [...existingByKey.values()].sort(shotOrder),
    schemaVersion: 1,
  }

  const rounds = existingIndex >= 0
    ? state.rounds.map((candidate, index) => index === existingIndex ? round : candidate)
    : [round, ...state.rounds]

  rounds.sort((left, right) => right.lastObservedAt.localeCompare(left.lastObservedAt))
  saveLiveGsproRoundArchive({
    version: 1,
    rounds: rounds.slice(0, MAX_ARCHIVED_ROUNDS),
  })

  return { round, changed: true }
}

/** Drops rounds from this browser's archive (the player deleted them on the Rounds page). */
export const removeRoundsFromLiveGsproArchive = (roundIds: readonly number[]) => {
  const drop = new Set(roundIds)
  const state = loadLiveGsproRoundArchive()
  if (!state.rounds.some((round) => drop.has(round.roundId))) return
  saveLiveGsproRoundArchive({ version: 1, rounds: state.rounds.filter((round) => !drop.has(round.roundId)) })
}

const replaceRoundInArchive = (round: ArchivedGsproRound) => {
  const state = loadLiveGsproRoundArchive()
  const existingIndex = state.rounds.findIndex((candidate) => candidate.roundId === round.roundId)
  const rounds = existingIndex >= 0
    ? state.rounds.map((candidate, index) => index === existingIndex ? round : candidate)
    : [round, ...state.rounds]
  rounds.sort((left, right) => right.lastObservedAt.localeCompare(left.lastObservedAt))
  saveLiveGsproRoundArchive({
    version: 1,
    rounds: rounds.slice(0, MAX_ARCHIVED_ROUNDS),
  })
}

const isFreshArmedSelection = (armedAt: string, observedAt: string) => {
  const armedMs = Date.parse(armedAt)
  const observedMs = Date.parse(observedAt)
  if (!Number.isFinite(armedMs) || !Number.isFinite(observedMs)) return false
  return observedMs >= armedMs && observedMs - armedMs <= ARMED_CLUB_MAX_AGE_MS
}

/** Distance to the pin where `shot` was hit from: the previous stroke's finish on the same hole, when Looper has it. */
export const startDistanceYds = (
  shots: readonly BrowserGsproCourseArchiveShot[],
  shot: BrowserGsproCourseArchiveShot,
): number | null => {
  if (shot.holeShot == null || shot.holeShot <= 1) return null
  const previous = shots.find((other) => other.holeNumber === shot.holeNumber
    && other.holeShot === (shot.holeShot as number) - 1
    && other.player?.key === shot.player?.key)
  return finiteOrNull(previous?.distanceToPinYds)
}

/** The smooth swing the locked-in card asked for, as flat carry; null for a full one. It must never count as the club's full number. */
export const smoothSwingOf = (armed: ArmedLiveClub): number | null => {
  const full = armed.intent?.stockCarryYds
  const asked = armed.intent?.plannedCarryYds
  return full != null && asked != null && asked > 0 && full - asked >= 2 ? Math.round(asked * 10) / 10 : null
}

/** For a club Looper locked in with no tap: its stock carry, and whether the ball looks like it. Null for a player's own lock. */
export const looperLockOf = (archived: ArchivedGsproCourseShot, armed: ArmedLiveClub) => (
  armed.lockedBy !== 'looper' ? null : {
    stockCarryYds: armed.intent?.stockCarryYds ?? null,
    fits: looperLockFits(
      flatCarryFromLaunch(
        finiteOrNull(archived.rawMetrics?.ballSpeedRaw) ?? archived.ballSpeedMph,
        archived.verticalLaunchAngleDegrees, archived.backSpinRpm ?? archived.totalSpinRpm,
      ),
      armed.intent?.stockCarryYds, armed.intent?.plannedCarryYds,
    ),
  })

/** How long after a locked-in swing a re-hit of the same stroke still takes its club. */
export const REHIT_LOCK_MAX_GAP_MS = ARMED_CLUB_MAX_AGE_MS

/**
 * A re-hit of a stroke that already took a locked-in club (a GSPro mulligan: same player, round,
 * hole and stroke number, from the same lie) was hit with that club too. The lock is used up by the
 * first ball, so without this the ball the player kept has no club while the replaced one keeps it
 * (overnight, 24 Dec: 46 of 48 tagged re-hits in 30 days on 8 players, 14 in one two-player round).
 * Returns the club fields to copy onto `shot`, or null. Never for putts, and never over a club the
 * shot already has.
 */
export const rehitLockFrom = (
  earlier: readonly ArchivedGsproCourseShot[],
  shot: ArchivedGsproCourseShot,
): Partial<ArchivedGsproCourseShot> | null => {
  if (shot.holeShot == null || shot.startingSurfaceRaw === 5 || isArmedAttribution(shot)) return null
  const shotMs = Date.parse(shot.observedAt)
  const source = [...earlier].reverse().find((candidate) =>
    candidate.shotId !== shot.shotId
    && candidate.player?.key === shot.player?.key
    && candidate.roundId === shot.roundId
    && candidate.holeNumber === shot.holeNumber
    && candidate.holeShot === shot.holeShot
    && candidate.startingSurfaceRaw === shot.startingSurfaceRaw
    && isArmedAttribution(candidate)
    && candidate.attributedAt != null
    && Number.isFinite(shotMs)
    && shotMs >= Date.parse(candidate.attributedAt)
    && shotMs - Date.parse(candidate.attributedAt) <= REHIT_LOCK_MAX_GAP_MS)
  if (!source) return null
  // Looper's own lock: the same "does the ball look like the club?" check, on this ball.
  const looperLock = source.clubSource === 'looper'
    ? {
      stockCarryYds: source.looperLock?.stockCarryYds ?? null,
      fits: looperLockFits(
        flatCarryFromLaunch(
          finiteOrNull(shot.rawMetrics?.ballSpeedRaw) ?? shot.ballSpeedMph,
          shot.verticalLaunchAngleDegrees, shot.backSpinRpm ?? shot.totalSpinRpm,
        ),
        source.looperLock?.stockCarryYds, source.smoothSwingYds,
      ),
    }
    : null
  return {
    actualClub: source.actualClub,
    recommendedClub: source.recommendedClub,
    clubSource: source.clubSource,
    includeInAnalysis: !looperLock || looperLock.fits === true,
    ...(looperLock ? { looperLock } : {}),
    ...(source.smoothSwingYds != null ? { smoothSwingYds: source.smoothSwingYds } : {}),
    attributedAt: shot.observedAt,
    armedExpectedStrokes: source.armedExpectedStrokes ?? null,
    recommendedExpectedStrokes: source.recommendedExpectedStrokes ?? null,
    paperCostStrokes: source.paperCostStrokes ?? null,
    modelBasis: source.modelBasis ?? null,
  }
}

export const annotateNewShots = ({
  round,
  newShots,
  observedAt,
  allowArm = true,
}: {
  round: ArchivedGsproRound
  newShots: readonly BrowserGsproCourseArchiveShot[]
  observedAt: string
  /** False for rounds from the companion backlog: never touch the player's armed club. */
  allowArm?: boolean
}): { round: ArchivedGsproRound; changed: boolean; consumedArmedClub: boolean } => {
  if (newShots.length === 0) return { round, changed: false, consumedArmedClub: false }

  const sessions = loadSavedSessions()
  const quickBag = loadQuickBagPrior()
  // A club locked in for a linked player (multiplayer phase 2) is theirs: never this account's shots.
  const armed = allowArm ? loadArmedLiveClub() : null
  const ownArm = armed && !armed.playerKey ? armed : null
  const usableArmed = ownArm && isFreshArmedSelection(ownArm.armedAt, observedAt) ? ownArm : null
  if (ownArm && !usableArmed) clearArmedLiveClub()

  const orderedNewKeys = new Set([...newShots].sort(shotOrder).map((shot) => shot.key))
  let mayConsumeArm = Boolean(usableArmed)
  let consumedArmedClub = false
  let staleArm = false
  let changed = false

  const shots = round.shots.map((archived) => {
    if (!orderedNewKeys.has(archived.key)) return archived
    const raw = rawShotPayload(archived)
    const inference = inferClubForGsproShot(sessions, raw, observedAt, quickBag)
    // Only a shot from the spot the club was locked in on takes it (overnight fix, 9 Dec).
    const fit = mayConsumeArm && usableArmed != null
      ? armedClubFitsShot(usableArmed.spot, {
        roundId: round.roundId, holeNumber: archived.holeNumber, holeShot: archived.holeShot,
      })
      : null
    if (fit === 'stale') {
      mayConsumeArm = false
      staleArm = true
    }
    const shouldApplyArm = mayConsumeArm && usableArmed != null && fit === 'apply'
    if (shouldApplyArm) {
      mayConsumeArm = false
      consumedArmedClub = true
    }
    // No club armed, live (not the companion backlog), not already attributed:
    // what Live Caddie had on screen when the shot was hit (20 Nov). The club
    // hit stays the inferred one; this only records "Looper said X".
    // Nor from a lock that didn't fit: the card on screen was for that other spot too.
    const shown = !shouldApplyArm && allowArm && !armed?.playerKey && archived.recommendedClub == null
      && archived.startingSurfaceRaw !== 5 && (fit == null || fit === 'apply')
      ? shownRecommendationBefore(observedAt)
      : null
    // The chip or wedge card, whether or not a club was armed: what it expected this shot to do.
    // Not the card for where this shot finished, which may already be up when GSPro's record arrives.
    const shownCard = allowArm && archived.startingSurfaceRaw !== 5 && archived.shownCard == null
      ? shownShortGameCardBefore(observedAt, null, undefined, {
        landedDistanceYds: archived.distanceToPinYds,
        startDistanceYds: startDistanceYds(round.shots, archived),
      })
      : null

    // Locked in by Looper with no tap: does the ball look like that club? Nobody is asked; a swing
    // that doesn't fit stays in the round and never reaches the bag (Brian, 22 Dec).
    const looperLock = shouldApplyArm ? looperLockOf(archived, usableArmed) : null
    const byLooper = looperLock != null

    const next: ArchivedGsproCourseShot = {
      ...archived,
      clubInference: inference,
      ...(shownCard ? { shownCard } : {}),
      ...(shouldApplyArm ? {
        actualClub: usableArmed.club,
        recommendedClub: usableArmed.recommendedClub,
        clubSource: byLooper ? 'looper' as const : 'user' as const,
        includeInAnalysis: !looperLock || looperLock.fits === true,
        ...(looperLock ? { looperLock } : {}),
        ...(smoothSwingOf(usableArmed) != null ? { smoothSwingYds: smoothSwingOf(usableArmed) } : {}),
        attributedAt: observedAt,
        armedExpectedStrokes: usableArmed.intent?.options
          ?.find((option) => option.club === usableArmed.club)?.expectedStrokes ?? null,
        recommendedExpectedStrokes: usableArmed.intent?.options
          ?.find((option) => option.club === usableArmed.recommendedClub)?.expectedStrokes ?? null,
        paperCostStrokes: paperCostStrokes(
          usableArmed.intent?.options, usableArmed.club, usableArmed.recommendedClub,
        ),
        modelBasis: decisionBasis(usableArmed.intent?.options),
      } : shown ? {
        recommendedClub: shown.recommendedClub,
        recommendedExpectedStrokes: shown.intent?.options
          ?.find((option) => option.club === shown.recommendedClub)?.expectedStrokes ?? null,
        modelBasis: decisionBasis(shown.intent?.options),
      } : {}),
    }
    if (JSON.stringify(next) !== JSON.stringify(archived)) changed = true
    return next
  })

  // A re-hit of a stroke that took the lock (a mulligan) was hit with that club too (overnight, 24 Dec).
  if (allowArm) {
    const newInOrder = shots.filter((shot) => orderedNewKeys.has(shot.key)).sort(shotOrder)
    newInOrder.forEach((shot) => {
      const index = shots.findIndex((candidate) => candidate.key === shot.key)
      const inherited = rehitLockFrom(shots, shots[index])
      if (!inherited) return
      shots[index] = { ...shots[index], ...inherited }
      changed = true
    })
  }

  const annotated = changed ? { ...round, shots } : round
  if (changed) replaceRoundInArchive(annotated)
  if (consumedArmedClub || staleArm) clearArmedLiveClub()
  return { round: annotated, changed, consumedArmedClub }
}

const syncRoundToCloud = async (
  round: ArchivedGsproRound,
  { preserveAttribution = false }: { preserveAttribution?: boolean } = {},
) => {
  if (!isSupabaseConfigured()) return

  const user = await getCurrentLooperUser()
  if (!user) return
  const allowed = await getAllowedUserRecord(user)
  if (!allowed) return

  const client = await getSupabaseClient()
  // A round the player deleted stays deleted: the sim PC still has it and
  // would otherwise sync it straight back.
  const existing = await client.from<Array<{ count_state: string | null }>>('live_course_rounds')
    .select('count_state').eq('user_id', user.id).eq('gspro_round_id', round.roundId).limit(1)
  if (existing.error) throw new Error(existing.error.message)
  if (existing.data?.[0]?.count_state === 'deleted') return

  const roundResult = await client.from<unknown>('live_course_rounds').upsert(
    {
      user_id: user.id,
      gspro_round_id: round.roundId,
      course_key: round.courseKey,
      first_observed_at: round.firstObservedAt,
      last_observed_at: round.lastObservedAt,
      shot_count: round.shots.length,
      schema_version: round.schemaVersion,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,gspro_round_id' },
  )
  if (roundResult.error) throw new Error(roundResult.error.message)

  if (round.shots.length === 0) return
  for (const rows of shotUploadBatches(round, user.id, preserveAttribution)) {
    const shotResult = await client.from<unknown>('live_course_shots').upsert(
      rows,
      { onConflict: 'user_id,gspro_round_id,shot_id' },
    )
    if (shotResult.error) throw new Error(shotResult.error.message)
  }
}

/**
 * live_course_shots rows for one round, in upload batches.
 *
 * Only a browser that saw the arm may write the attribution columns. Every
 * Looper page runs the archiver, and each site (thelooper.golf, a preview) has
 * its own storage, so a tab that never saw the arm must not overwrite the club
 * another tab recorded (2 Nov: a preview tab erased 23 armed clubs). Columns
 * left out of an upsert keep their stored values, and supabase-js turns a key
 * missing from one row of a batch into NULL, so armed, shown-only (Looper's
 * pick, no club armed) and plain rows go in separate requests.
 */
export const shotUploadBatches = (
  round: ArchivedGsproRound,
  userId: string,
  preserveAttribution = false,
): Array<Array<Record<string, unknown>>> => {
  const now = new Date().toISOString()
  const baseRow = (shot: ArchivedGsproCourseShot): Record<string, unknown> => ({
    user_id: userId,
    gspro_round_id: round.roundId,
    shot_id: shot.shotId,
    course_key: shot.courseKey ?? round.courseKey,
    hole_number: shot.holeNumber,
    hole_shot: shot.holeShot,
    global_shot_number: shot.globalShotNumber,
    observed_at: shot.observedAt,
    starting_surface_raw: shot.startingSurfaceRaw,
    ending_surface_raw: shot.endingSurfaceRaw,
    distance_to_pin_yards: shot.distanceToPinYds,
    ball_speed_mph: shot.ballSpeedMph,
    carry_yards: shot.carryYards,
    total_yards: shot.totalYards,
    vertical_launch_angle_degrees: shot.verticalLaunchAngleDegrees,
    horizontal_launch_angle_degrees: shot.horizontalLaunchAngleDegrees,
    total_spin_rpm: shot.totalSpinRpm,
    spin_axis_degrees: shot.spinAxisDegrees,
    back_spin_rpm: shot.backSpinRpm,
    side_spin_rpm: shot.sideSpinRpm,
    gspro_club_index: shot.gsproClubIndex,
    raw_metrics: {
      ...shot.rawMetrics,
      ...(shot.shownCard ? { shownCard: shot.shownCard } : {}),
      ...(shot.looperLock ? { looperLock: shot.looperLock } : {}),
      ...(shot.smoothSwingYds != null ? { smoothSwingYds: shot.smoothSwingYds } : {}),
      ...(shot.gsproVersion ? { gsproVersion: shot.gsproVersion } : {}),
    },
    inferred_club: shot.clubInference?.predictedClub ?? null,
    inference_confidence: shot.clubInference?.confidence ?? null,
    inference_alternatives: shot.clubInference?.alternatives ?? [],
    inference_model_version: shot.clubInference?.modelVersion ?? null,
    inference_evaluated_at: shot.clubInference?.evaluatedAt ?? null,
    updated_at: now,
  })
  const attributed = preserveAttribution ? [] : round.shots.filter(isArmedAttribution)
  // No club armed, but Live Caddie was on screen: "Looper said X" (recorded since 20 Nov) goes up
  // too, without the club columns, so the round shows as a Live Caddie round and Caddie vs you can
  // use it (15 Dec: a player's 31 picks never reached his account). Only the tab that showed it.
  const shownOnly = preserveAttribution ? [] : round.shots.filter((shot) => !attributed.includes(shot) && shot.recommendedClub != null)
  const unattributed = round.shots.filter((shot) => !attributed.includes(shot) && !shownOnly.includes(shot))
  return [
    attributed.map((shot) => ({
      ...baseRow(shot),
      actual_club: shot.actualClub,
      recommended_club: shot.recommendedClub,
      club_source: shot.clubSource,
      include_in_analysis: shot.includeInAnalysis,
      attributed_at: shot.attributedAt,
      armed_expected_strokes: shot.armedExpectedStrokes ?? null,
      recommended_expected_strokes: shot.recommendedExpectedStrokes ?? null,
      paper_cost_strokes: shot.paperCostStrokes ?? null,
      model_basis: shot.modelBasis ?? null,
    })),
    shownOnly.map((shot) => ({
      ...baseRow(shot),
      recommended_club: shot.recommendedClub,
      recommended_expected_strokes: shot.recommendedExpectedStrokes ?? null,
      model_basis: shot.modelBasis ?? null,
    })),
    unattributed.map(baseRow),
  ].filter((rows) => rows.length > 0)
}

/** The player armed this club in Live Caddie on this browser. */
export const isArmedAttribution = (shot: Pick<ArchivedGsproCourseShot, 'actualClub' | 'clubSource'>) =>
  (shot.clubSource === 'user' || shot.clubSource === 'looper') && shot.actualClub != null

export const captureAndPersistLiveGsproCourseRound = async (
  observedAt = new Date().toISOString(),
) => {
  const wholeRound = await readBrowserGsproCourseRoundArchive()
  if (!wholeRound) return null
  // A shared sim: only this account's player. Waiting on "which one is you?" keeps nothing yet.
  // Linked players' shots go to their own accounts (multiplayer phase 2).
  void import('./linkedPlayerRounds').then((linked) => linked.syncLinkedPlayerRounds(wholeRound, observedAt)).catch((error) => {
    console.warn('[GSPro course archive] linked players\' shots not saved yet; will retry.', error)
  })
  const currentRound = (await myPartOfRound(wholeRound)).round
  if (!currentRound) return null

  const before = loadLiveGsproRoundArchive().rounds.find(
    (round) => round.roundId === currentRound.roundId,
  )
  const knownKeys = new Set(before?.shots.map((shot) => shot.key) ?? [])
  const newShots = currentRound.shots.filter((shot) => !knownKeys.has(shot.key))

  const result = upsertLiveGsproRoundArchive({
    roundId: currentRound.roundId,
    courseKey: currentRound.courseKey,
    shots: currentRound.shots,
    observedAt,
  })
  if (!result.round) return null
  void syncPuttDetailsToCloud(currentRound.puttDetails).catch((error) => {
    console.warn('[GSPro course archive] putt details not saved yet; will retry.', error)
  })

  const annotated = annotateNewShots({
    round: result.round,
    newShots,
    observedAt,
  })
  const finalRound = annotated.round

  if (result.changed || annotated.changed) {
    await syncRoundToCloud(finalRound).catch((error) => {
      console.warn('[GSPro course archive] cloud sync failed; local archive retained.', error)
    })
  }
  // After the round row exists: the conditions picked at Start a Round, from the browser that started it;
  // without one, what GSPro's own log says for the round being played.
  await syncRoundSettingsToCloud(finalRound.roundId, finalRound.firstObservedAt, finalRound.lastObservedAt,
    multiplayerOn() ? playedWithNames(wholeRound.players, new Set(currentRound.players.map((player) => player.key))) : []).catch((error) => {
    console.warn('[GSPro course archive] round settings not saved yet; will retry.', error)
  })
  // Conceded holes: the score GSPro's log gave them, so the round can count as a full one.
  await syncConcededHolesToCloud({
    roundId: finalRound.roundId,
    firstObservedAt: finalRound.firstObservedAt,
    lastObservedAt: finalRound.lastObservedAt,
    holes: [...new Set(finalRound.shots.map((shot) => shot.holeNumber).filter((hole): hole is number => typeof hole === 'number'))],
  }).catch((error) => {
    console.warn('[GSPro course archive] conceded holes not saved yet; will retry.', error)
  })

  return finalRound
}

const COMPANION_ROUND_CURSOR_PREFIX = 'looper-companion-round-cursor-v1:'
const ACTIVE_ROUND_QUIET_MS = 30 * 60 * 1000
const COMPANION_BACKLOG_INTERVAL_MS = 60 * 1000
const MAX_BACKLOG_PAGES = 50
let backlogBusy = false

const readBacklogCursor = (key: string) => {
  try {
    const value = Number(window.localStorage.getItem(key))
    return Number.isSafeInteger(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

const writeBacklogCursor = (key: string, value: number) => {
  try {
    window.localStorage.setItem(key, String(value))
  } catch {
    // Re-ingesting is idempotent; a lost cursor only costs a re-read.
  }
}

const recordNumber = (value: unknown) => {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : null
}

/**
 * The GSPro version the companion stamped on each shot when it was hit, put on the round's shots.
 * This page only knows the version from GSPro's latest opening, so a round uploaded days later had
 * none (23 Dec: 2,009 shots). A shot the companion didn't stamp is left as it was.
 */
export const withCompanionVersions = <T extends { shots: readonly BrowserGsproCourseArchiveShot[] }>(
  round: T,
  entries: readonly CompanionRoundRecordEntry[],
): T => {
  const versions = new Map<string, string>()
  for (const entry of entries) {
    if (typeof entry.gsproVersion !== 'string' || !entry.gsproVersion) continue
    const key = `${recordNumber(entry.record.RoundID)}:${String(entry.record.ShotID)}`
    if (!versions.has(key)) versions.set(key, entry.gsproVersion)
  }
  if (versions.size === 0) return round
  return {
    ...round,
    shots: round.shots.map((shot) => {
      const gsproVersion = versions.get(`${shot.roundId}:${shot.shotId}`)
      return gsproVersion ? { ...shot, rawMetrics: { ...shot.rawMetrics, gsproVersion } } : shot
    }),
  }
}

/**
 * Rounds the Looper Companion kept while this browser was closed.
 *
 * Idempotent: shots already archived are unchanged. The round GSPro may still
 * be playing is left to the live archiver, so arming keeps working there;
 * backlog rounds get club inference only and never touch the armed club.
 */
export const ingestCompanionRoundBacklog = async (nowMs = Date.now()) => {
  if (backlogBusy) return { rounds: 0 }
  backlogBusy = true
  try {
    if (!(await isCompanionGsproFilesAvailable())) return { rounds: 0 }
    // Which GSPro version is running and since when, before the shots are filed (each carries it).
    await refreshGsproVersion()
    const user = await getCurrentLooperUser()
    if (!user || !(await getAllowedUserRecord(user))) return { rounds: 0 }

    const cursorKey = `${COMPANION_ROUND_CURSOR_PREFIX}${user.id}`
    const startCursor = readBacklogCursor(cursorKey)
    let after = startCursor
    let activeRoundId: number | null = null
    const entries: CompanionRoundRecordEntry[] = []
    for (let page = 0; page < MAX_BACKLOG_PAGES; page += 1) {
      const result = await readCompanionRoundRecords(after, 1000)
      if (result.status !== 'ok') return { rounds: 0 }
      entries.push(...result.records)
      activeRoundId = recordNumber(result.activeRoundId)
      after = result.nextAfter
      if (!result.more) break
    }
    if (entries.length === 0) return { rounds: 0 }

    const entryRound = (entry: CompanionRoundRecordEntry) => recordNumber(entry.record.RoundID)
    const latestSeenByRound = new Map<number | null, number>()
    for (const entry of entries) {
      const round = entryRound(entry)
      latestSeenByRound.set(
        round,
        Math.max(latestSeenByRound.get(round) ?? 0, Date.parse(entry.observedAt) || 0),
      )
    }
    // Hold back the round GSPro may still be playing (the live archiver owns it,
    // so arming applies). If the companion can't say which one that is, hold any
    // round with a shot in the last 30 minutes.
    const held = new Set(
      [...latestSeenByRound.entries()]
        .filter(([round, seen]) => (
          nowMs - seen < ACTIVE_ROUND_QUIET_MS
          && (activeRoundId == null || round === activeRoundId)
        ))
        .map(([round]) => round),
    )
    const heldSeqs = entries.filter((entry) => held.has(entryRound(entry))).map((entry) => entry.seq)
    const usable = entries.filter((entry) => !held.has(entryRound(entry)))

    const firstSeen = new Map<string, string>()
    for (const entry of usable) {
      const key = `${entryRound(entry)}:${String(entry.record.ShotID)}`
      const prior = firstSeen.get(key)
      if (!prior || entry.observedAt < prior) firstSeen.set(key, entry.observedAt)
    }

    let rounds = 0
    const waitingRounds = new Set<number>()
    const gsproDbHandle = await loadGsproDirectoryHandle().catch(() => null)
    for (const parsed of archiveRoundsFromRecords(usable.map((entry) => entry.record))) {
      const whole = withCompanionVersions(parsed, usable)
      // A shared sim: only this account's player. A round waiting on "which one is you?" is re-read next time.
      // Linked players' shots hit while the page was closed still go to their accounts.
      void import('./linkedPlayerRounds').then((linked) => linked.syncLinkedPlayerRounds(whole, new Date().toISOString(), false)).catch(() => undefined)
      const part = await myPartOfRound(whole)
      if (part.waiting) waitingRounds.add(whole.roundId)
      const mine = part.round
      if (!mine) continue
      // Club data lives in GSPro.db, not the round file; attach it where a row matches.
      const incoming = { ...mine, shots: await withGsproClubData(gsproDbHandle, mine.shots) }
      const known = new Set(
        loadLiveGsproRoundArchive().rounds
          .find((round) => round.roundId === incoming.roundId)
          ?.shots.map((shot) => shot.key) ?? [],
      )
      const observedAtByKey = new Map(incoming.shots.flatMap((shot) => {
        const seen = firstSeen.get(`${shot.roundId}:${shot.shotId}`)
        return seen ? [[shot.key, seen] as const] : []
      }))
      const observedAt = [...observedAtByKey.values()].sort().at(-1) ?? new Date(nowMs).toISOString()
      const result = upsertLiveGsproRoundArchive({
        roundId: incoming.roundId,
        courseKey: incoming.courseKey,
        shots: incoming.shots,
        observedAt,
        observedAtByKey,
      })
      if (!result.round) continue
      await syncPuttDetailsToCloud(incoming.puttDetails).catch((error) => {
        console.warn('[GSPro course archive] backlog putt details not saved.', error)
      })
      const annotated = annotateNewShots({
        round: result.round,
        newShots: incoming.shots.filter((shot) => !known.has(shot.key)),
        observedAt,
        allowArm: false,
      })
      if (result.changed || annotated.changed) {
        await syncRoundToCloud(annotated.round, { preserveAttribution: true })
        rounds += 1
      }
    }

    for (const entry of usable) {
      const round = entryRound(entry)
      if (round != null && waitingRounds.has(round)) heldSeqs.push(entry.seq)
    }
    // Re-read a held round next time; everything before it is done.
    const nextCursor = heldSeqs.length > 0 ? Math.max(startCursor, Math.min(...heldSeqs) - 1) : after
    writeBacklogCursor(cursorKey, nextCursor)
    return { rounds }
  } catch (error) {
    console.warn('[GSPro course archive] companion backlog not ingested yet; will retry.', error)
    return { rounds: 0 }
  } finally {
    backlogBusy = false
  }
}

export const startLiveGsproCourseRoundArchiver = () => {
  let stopped = false
  let busy = false

  const poll = () => {
    if (stopped || busy) return
    busy = true
    void captureAndPersistLiveGsproCourseRound()
      .catch((error) => {
        console.warn('[GSPro course archive] capture attempt failed; will retry.', error)
      })
      .finally(() => {
        busy = false
      })
  }

  poll()
  const timer = window.setInterval(poll, ARCHIVE_POLL_INTERVAL_MS)
  const backlog = () => {
    if (!stopped) void ingestCompanionRoundBacklog()
  }
  backlog()
  const backlogTimer = window.setInterval(backlog, COMPANION_BACKLOG_INTERVAL_MS)

  return () => {
    if (stopped) return
    stopped = true
    window.clearInterval(timer)
    window.clearInterval(backlogTimer)
  }
}