import type { BrowserGsproCourseArchiveShot } from '../adapters/browserGsproCourseArchive'
import type { SavedSession, Shot } from '../types'
import {
  activeBagClubIds,
  loadBagConfig,
  type Club,
} from './bagConfig'
import { isShotIncludedInAnalysis } from './historicalModel'
import {
  LIVE_CADDIE_ARMED_CLUB_STORAGE_KEY,
  persistWorkingCacheValueForActiveUser,
} from './localUserScope'
import { buildShotProfilesForIdentity, type ShotProfileSnapshot } from './shotProfiles'
import type { QuickBagPrior } from './quickBag'
import { parseDecisionOptions, type DecisionOption } from '../liveCaddie/decisionOptions'

export const LIVE_CADDIE_ARMED_CLUB_UPDATED_EVENT = 'looper-live-caddie-armed-club-updated'
export const CLUB_INFERENCE_MODEL_VERSION = 'player-gaussian-v1'

export type ArmedLiveShotIntent = {
  /** Exact shot identity shown by Live Caddie when the club was armed. */
  variant: string | null
  /** Player baseline frozen at arm time, before wind/elevation/lie transforms. */
  stockCarryYds: number | null
  /** Swing/variant carry Looper asked the player to produce before environment transforms. */
  plannedCarryYds: number | null
  /** Condition-adjusted carry Looper modeled for the armed shot. */
  modeledCarryYds: number | null
  /** Where Looper modeled the ball to finish (carry plus roll) for the armed shot (17 Dec 2026). */
  modeledTotalYds?: number | null
  /** Player-facing aim instruction frozen at arm time. Negative = left, positive = right. */
  aimOffsetYds: number | null
  source: 'live-caddie-recommendation' | 'live-caddie-safe-pick' | 'manual-club-selection'
  /** The engine's numbers for its pick and the alternatives at arm time (caddie vs you). */
  options?: DecisionOption[] | null
}

/**
 * The Live Caddie spot a club was locked in on, noted just after the lock (shotLineageStore).
 * Null fields: not known; the club then goes on the next shot as before.
 */
export type ArmedLiveSpot = {
  holeNumber: number | null
  nextShotNumber: number | null
  /** GSPro's round id; null for a spot from Start a Round before GSPro's first record. */
  roundId: number | null
}

export type ArmedLiveClub = {
  club: Club
  armedAt: string
  recommendedClub: Club | null
  intent: ArmedLiveShotIntent | null
  spot?: ArmedLiveSpot | null
  /** Who locked it in: the player (absent, as every lock before 22 Dec), or Looper by itself ("Every shot"). */
  lockedBy?: 'looper'
  /** Multiplayer phase 2: the linked player's GSPro player the club was locked in for; absent for the host. */
  playerKey?: string | null
}

// Whose pick the card shows now (multiplayer phase 2): a linked player's GSPro player, or null for the host.
let caddiedPlayerKey: string | null = null
export const setCaddiedPlayerKey = (key: string | null) => { caddiedPlayerKey = key }

export type ClubInferenceAlternative = {
  club: Club
  probability: number
  score: number
  supportShots: number
}

export type ClubInferenceResult = {
  predictedClub: Club | null
  confidence: number | null
  alternatives: ClubInferenceAlternative[]
  modelVersion: typeof CLUB_INFERENCE_MODEL_VERSION
  evaluatedAt: string
  metricsUsed: string[]
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const configuredClubs = (): Club[] =>
  loadBagConfig()?.selectedClubs ?? [...activeBagClubIds]

const isClub = (value: unknown): value is Club =>
  typeof value === 'string' && configuredClubs().includes(value as Club)

const nullableFiniteNumber = (value: unknown) => finite(value) ? value : null

const parseIntent = (value: unknown): ArmedLiveShotIntent | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = value as Partial<ArmedLiveShotIntent>
  const source = candidate.source === 'live-caddie-recommendation'
    || candidate.source === 'live-caddie-safe-pick'
    || candidate.source === 'manual-club-selection'
    ? candidate.source
    : null
  if (!source) return null
  return {
    variant: typeof candidate.variant === 'string' ? candidate.variant : null,
    stockCarryYds: nullableFiniteNumber(candidate.stockCarryYds),
    plannedCarryYds: nullableFiniteNumber(candidate.plannedCarryYds),
    modeledCarryYds: nullableFiniteNumber(candidate.modeledCarryYds),
    modeledTotalYds: nullableFiniteNumber(candidate.modeledTotalYds),
    aimOffsetYds: nullableFiniteNumber(candidate.aimOffsetYds),
    source,
    options: parseDecisionOptions(candidate.options),
  }
}

/**
 * The armed club as last set in this page, for when the browser's storage is
 * full and the save below fails (Andrew, 14 to 20 Nov: every arm was lost).
 */
let armedInMemory: string | null = null

export const loadArmedLiveClub = (): ArmedLiveClub | null => {
  if (typeof window === 'undefined') return null
  try {
    let raw: string | null = null
    try {
      raw = window.localStorage.getItem(LIVE_CADDIE_ARMED_CLUB_STORAGE_KEY)
    } catch {
      raw = null
    }
    raw = raw ?? armedInMemory
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ArmedLiveClub>
    if (!isClub(parsed.club) || typeof parsed.armedAt !== 'string') return null
    return {
      club: parsed.club,
      armedAt: parsed.armedAt,
      recommendedClub: isClub(parsed.recommendedClub) ? parsed.recommendedClub : null,
      intent: parseIntent(parsed.intent),
      spot: parseSpot(parsed.spot),
      ...(parsed.lockedBy === 'looper' ? { lockedBy: 'looper' as const } : {}),
      // Whose lock it is. Dropped here until 23 Dec: a linked player's club never reached their shot,
      // and read as the host's own, so it could have gone on the host's.
      ...(typeof parsed.playerKey === 'string' && parsed.playerKey ? { playerKey: parsed.playerKey } : {}),
    }
  } catch {
    return null
  }
}

const parseSpot = (value: unknown): ArmedLiveSpot | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = value as Partial<ArmedLiveSpot>
  const spot = {
    holeNumber: nullableFiniteNumber(candidate.holeNumber),
    nextShotNumber: nullableFiniteNumber(candidate.nextShotNumber),
    roundId: nullableFiniteNumber(candidate.roundId),
  }
  return spot.holeNumber == null && spot.roundId == null ? null : spot
}

/**
 * Notes which spot the locked-in club is for. Writes quietly (no "armed club changed" event),
 * and only onto the same lock (`armedAt`), never onto a newer one.
 */
export const noteArmedLiveSpot = (armedAt: string, spot: ArmedLiveSpot) => {
  if (typeof window === 'undefined') return
  const armed = loadArmedLiveClub()
  if (!armed || armed.armedAt !== armedAt) return
  const serialized = JSON.stringify({ ...armed, spot })
  armedInMemory = serialized
  try {
    window.localStorage.setItem(LIVE_CADDIE_ARMED_CLUB_STORAGE_KEY, serialized)
    persistWorkingCacheValueForActiveUser(LIVE_CADDIE_ARMED_CLUB_STORAGE_KEY, serialized)
  } catch {
    // Kept in this page only, as with the lock itself.
  }
}

/**
 * Does the locked-in club belong to this GSPro shot? (Overnight fix, 9 Dec 2026.)
 * The lock used to go on the next shot GSPro recorded, whatever hole it was on. 3s Greenville,
 * 9 Dec: Start a Round put Live Caddie on hole 1 while GSPro was on hole 9; GW locked in for the
 * hole 1 tee (116 yd) was saved as the player's own club on the hole 9 tee shot, an 87 yd carry
 * at 72 mph that Looper guessed LW at 98%.
 *
 *   'apply' - this shot is the one: the same round and hole, or nothing known about the spot.
 *   'wait'  - an earlier shot reaching Looper late (an earlier hole, or an earlier stroke on the
 *             same hole): leave the lock for the shot it was made for.
 *   'stale' - a later hole or another GSPro round: the lock was for a spot the player never hit from.
 */
export const armedClubFitsShot = (
  spot: ArmedLiveSpot | null | undefined,
  shot: { roundId: number | null; holeNumber: number | null; holeShot: number | null },
): 'apply' | 'wait' | 'stale' => {
  if (!spot) return 'apply'
  if (spot.roundId != null && shot.roundId != null && spot.roundId !== shot.roundId) return 'stale'
  if (spot.holeNumber == null || shot.holeNumber == null) return 'apply'
  if (shot.holeNumber > spot.holeNumber) return 'stale'
  if (shot.holeNumber < spot.holeNumber) return 'wait'
  if (spot.nextShotNumber != null && shot.holeShot != null && shot.holeShot < spot.nextShotNumber) return 'wait'
  return 'apply'
}

export const armLiveClub = (
  club: Club,
  recommendedClub: Club | null = null,
  intent: ArmedLiveShotIntent | null = null,
  lockedBy: 'player' | 'looper' = 'player',
): ArmedLiveClub => {
  const armed: ArmedLiveClub = {
    club,
    armedAt: new Date().toISOString(),
    recommendedClub,
    intent,
    ...(lockedBy === 'looper' ? { lockedBy } : {}),
    ...(caddiedPlayerKey ? { playerKey: caddiedPlayerKey } : {}),
  }
  const serialized = JSON.stringify(armed)
  armedInMemory = serialized
  try {
    window.localStorage.setItem(LIVE_CADDIE_ARMED_CLUB_STORAGE_KEY, serialized)
    persistWorkingCacheValueForActiveUser(LIVE_CADDIE_ARMED_CLUB_STORAGE_KEY, serialized)
  } catch (error) {
    console.warn('[Live Caddie] browser storage is full; the armed club is kept in this page only.', error)
  }
  window.dispatchEvent(new Event(LIVE_CADDIE_ARMED_CLUB_UPDATED_EVENT))
  return armed
}

/** Lets go of a club Looper locked in by itself. A club the player locked in is left alone. */
export const releaseLooperLock = () => {
  if (loadArmedLiveClub()?.lockedBy === 'looper') clearArmedLiveClub()
}

export const clearArmedLiveClub = () => {
  if (typeof window === 'undefined') return
  armedInMemory = null
  try {
    window.localStorage.removeItem(LIVE_CADDIE_ARMED_CLUB_STORAGE_KEY)
    persistWorkingCacheValueForActiveUser(LIVE_CADDIE_ARMED_CLUB_STORAGE_KEY, null)
  } catch {
    // Removing never needs space; nothing to do if the browser refuses anyway.
  }
  window.dispatchEvent(new Event(LIVE_CADDIE_ARMED_CLUB_UPDATED_EVENT))
}

type MetricDefinition = {
  name: string
  observed: number | null
  mean: number | undefined
  sigma: number | undefined
  floorSigma: number
  weight: number
}

const inferenceScore = (metrics: readonly MetricDefinition[]) => {
  const usable = metrics.filter(
    (metric) => finite(metric.observed) && finite(metric.mean),
  )
  if (usable.length === 0) return null

  let weightedSquaredZ = 0
  let totalWeight = 0
  for (const metric of usable) {
    const sigma = Math.max(
      metric.floorSigma,
      finite(metric.sigma) ? Math.abs(metric.sigma) : 0,
    )
    const z = ((metric.observed as number) - (metric.mean as number)) / sigma
    weightedSquaredZ += metric.weight * z * z
    totalWeight += metric.weight
  }

  return {
    score: totalWeight > 0 ? weightedSquaredZ / totalWeight : Number.POSITIVE_INFINITY,
    metricsUsed: usable.map((metric) => metric.name),
  }
}

const sessionShotsForClub = (sessions: readonly SavedSession[], club: Club): Shot[] =>
  sessions
    .filter((session) => session.metadata?.includeInAnalysis !== false)
    .flatMap((session) => session.shots)
    .filter((shot) => shot.club === club && isShotIncludedInAnalysis(shot))

/**
 * Shadow-only club classifier. Manual attribution remains authoritative.
 *
 * This intentionally starts simple and player-specific: compare the observed
 * GSPro shot with each club's historical Stock profile using robust per-metric
 * spreads (plus conservative floors), then normalize the relative likelihoods.
 * The stored predictions give us labeled validation data before inference is
 * ever allowed to assign a club operationally.
 */
/**
 * GSPro takes speed and spin off a shot from rough, deep rough and sand before
 * it flies, and the log's ball speed, carry and spin are what was left. The
 * launch monitor's own speed is kept as `ballSpeedRaw`. Comparing what was left
 * with clean-lie stock numbers always guessed a shorter club: all 10 tagged
 * shots from deep rough and sand over 45 days were guessed short (5i and 6i as
 * PW, 3W as 6i, 7i as GW). Semi-rough takes 1.5%, so under 2% counts as clean.
 */
const LIE_PENALTY_SPEED_KEPT = 0.98

const rawLaunchSpeed = (shot: BrowserGsproCourseArchiveShot): number | null => {
  const raw = shot.rawMetrics?.ballSpeedRaw
  return finite(raw) && raw > 0 ? raw : null
}

/** The launch monitor's speed when GSPro cut it for the lie, else null. */
export const lieCutLaunchSpeed = (shot: BrowserGsproCourseArchiveShot): number | null => {
  const raw = rawLaunchSpeed(shot)
  if (raw == null || !finite(shot.ballSpeedMph)) return null
  return shot.ballSpeedMph / raw < LIE_PENALTY_SPEED_KEPT ? raw : null
}

const isPuttRecord = (shot: BrowserGsproCourseArchiveShot) => {
  const putt = shot.rawMetrics?.putt
  return Boolean(putt && typeof putt === 'object' && (putt as { isPutt?: unknown }).isPutt === true)
}

const emptyInference = (evaluatedAt: string): ClubInferenceResult => ({
  predictedClub: null,
  confidence: null,
  alternatives: [],
  modelVersion: CLUB_INFERENCE_MODEL_VERSION,
  evaluatedAt,
  metricsUsed: [],
})

/**
 * A bag club with too few shots of its own is compared with its Quick Bag
 * numbers, counted as this many shots (as the engine counts the prior).
 */
const QUICK_BAG_SUPPORT_SHOTS = 4

const quickBagProfile = (prior: QuickBagPrior | null, club: Club): ShotProfileSnapshot | null => {
  const clubPrior = prior?.clubs.find((candidate) => candidate.club === club)
  if (!clubPrior) return null
  return {
    key: 'likely',
    carry: clubPrior.carryYds,
    carryVariability: clubPrior.carrySigmaYds,
    total: clubPrior.totalYds,
    totalVariability: clubPrior.totalSigmaYds,
    ballSpeed: clubPrior.launch.ballSpeedMph,
    launch: clubPrior.launch.vlaDeg,
    spin: clubPrior.launch.totalSpinRpm,
  }
}

/**
 * `quickBag`: the player's Quick Bag. Without it, only clubs with 3+ shots of
 * their own could be guessed, so a player with history for 3 of 14 clubs had
 * every swing put on one of those 3 (29 Nov: Driver, 6i or GW for 458 shots,
 * GW for carries from 24 to 238 yd). With it, the other bag clubs compete on
 * their Quick Bag numbers.
 */
export const inferClubForGsproShot = (
  sessions: readonly SavedSession[],
  shot: BrowserGsproCourseArchiveShot,
  evaluatedAt = new Date().toISOString(),
  quickBag: QuickBagPrior | null = null,
): ClubInferenceResult => {
  // A putt is a putt; GSPro repeats the previous swing's numbers on its record,
  // which made a wedge the guess for every putt.
  if (isPuttRecord(shot)) return emptyInference(evaluatedAt)

  // Off a penalized lie only the swing itself compares with stock: the launch
  // monitor's speed and the launch angle. Carry, total and spin are GSPro's
  // after the lie and would point at a shorter club.
  const cutSpeed = lieCutLaunchSpeed(shot)
  const observedSpeed = cutSpeed ?? shot.ballSpeedMph
  const observedCarry = cutSpeed == null ? shot.carryYards : null
  const observedTotal = cutSpeed == null ? shot.totalYards : null
  const observedSpin = cutSpeed == null ? shot.totalSpinRpm : null

  const candidates = configuredClubs().flatMap((club) => {
    const historicalShots = sessionShotsForClub(sessions, club)
    const measured = historicalShots.length >= 3
    const profile = measured
      ? buildShotProfilesForIdentity({ shots: historicalShots, club }).mostLikely
      : quickBagProfile(quickBag, club)
    if (!profile) return []

    const result = inferenceScore([
      {
        name: 'carry',
        observed: observedCarry,
        mean: profile.carry,
        sigma: profile.carryVariability,
        floorSigma: 7,
        weight: 1.5,
      },
      {
        name: 'total',
        observed: observedTotal,
        mean: profile.total,
        sigma: profile.totalVariability,
        floorSigma: 9,
        weight: 0.8,
      },
      {
        name: 'ball_speed',
        observed: observedSpeed,
        mean: profile.ballSpeed,
        sigma: undefined,
        floorSigma: 5,
        weight: 1.25,
      },
      {
        name: 'launch',
        observed: shot.verticalLaunchAngleDegrees,
        mean: profile.launch,
        sigma: profile.launchVariability,
        floorSigma: 3.5,
        weight: 0.55,
      },
      {
        name: 'spin',
        observed: observedSpin,
        mean: profile.spin,
        sigma: profile.spinVariability,
        floorSigma: 800,
        weight: 0.45,
      },
    ])
    if (!result || result.metricsUsed.length < 2) return []

    // Slightly temper tiny historical samples without allowing support volume
    // to overwhelm the actual launch/distance similarity.
    const supportPrior = Math.min(1, Math.sqrt((measured ? historicalShots.length : QUICK_BAG_SUPPORT_SHOTS) / 10))
    const likelihood = Math.exp(-0.5 * result.score) * supportPrior
    return [{
      club,
      score: result.score,
      likelihood,
      supportShots: historicalShots.length,
      measured,
      metricsUsed: result.metricsUsed,
    }]
  })

  // The Quick Bag fills gaps between measured clubs; it doesn't start guessing
  // for a player with no shots of their own yet (unchanged).
  if (!candidates.some((candidate) => candidate.measured)) return emptyInference(evaluatedAt)

  const denominator = candidates.reduce((sum, candidate) => sum + candidate.likelihood, 0)
  const ranked = candidates
    .map((candidate) => ({
      ...candidate,
      probability: denominator > 0 ? candidate.likelihood / denominator : 0,
    }))
    .sort((left, right) => right.probability - left.probability)

  const top = ranked[0]
  return {
    predictedClub: top?.club ?? null,
    confidence: top?.probability ?? null,
    alternatives: ranked.slice(0, 3).map((candidate) => ({
      club: candidate.club,
      probability: candidate.probability,
      score: candidate.score,
      supportShots: candidate.supportShots,
    })),
    modelVersion: CLUB_INFERENCE_MODEL_VERSION,
    evaluatedAt,
    metricsUsed: top?.metricsUsed ?? [],
  }
}

const recommendedClubFromUi = (): Club | null => {
  const recommendationText = document
    .querySelector('.live-club-strip button.recommended strong')
    ?.textContent
    ?.trim()
  if (isClub(recommendationText)) return recommendationText
  // No marked club in the strip means Looper has no pick yet. The big club on the card is then
  // whatever the player tapped: it used to be read here and saved as Looper's recommendation
  // (30 Nov, Big Met 15 to 18: 17 arms before the pick was ready, each saved as agreeing with it).
  if (document.querySelector('.live-club-strip')) return null

  // Older Live Caddie markup with no club strip.
  const heroText = document.querySelector('.live-club-hero')?.textContent?.trim()
  return isClub(heroText) ? heroText : null
}

const datasetNumber = (element: HTMLElement | null, key: string) => {
  const raw = element?.dataset[key]
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : null
}

const aimOffsetFromUi = () => {
  const text = document.querySelector('.live-aim-hero')?.textContent?.trim().toLowerCase() ?? ''
  if (!text || text.includes('center')) return 0
  const match = text.match(/([0-9]+(?:\.[0-9]+)?)\s*yd\s*(left|right)/)
  if (!match) return null
  const amount = Number(match[1])
  if (!Number.isFinite(amount)) return null
  return match[2] === 'left' ? -amount : amount
}

const shotIntentFromUi = (
  source: ArmedLiveShotIntent['source'],
): ArmedLiveShotIntent | null => {
  const block = document.querySelector<HTMLElement>('.live-expected-shot-block')
  if (!block) return null
  const variant = block.dataset.shotVariant?.trim() || null
  const stockCarryYds = datasetNumber(block, 'stockCarryYds')
  const plannedCarryYds = datasetNumber(block, 'plannedCarryYds')
  const modeledCarryYds = datasetNumber(block, 'modeledCarryYds')
  const modeledTotalYds = datasetNumber(block, 'modeledTotalYds')
  const aimOffsetYds = aimOffsetFromUi()
  const options = parseDecisionOptions(block.dataset.decisionOptions)
  if (
    !variant
    && stockCarryYds == null
    && plannedCarryYds == null
    && modeledCarryYds == null
    && aimOffsetYds == null
    && !options
  ) return null
  return {
    variant,
    stockCarryYds,
    plannedCarryYds,
    modeledCarryYds,
    modeledTotalYds,
    aimOffsetYds,
    source,
    options,
  }
}

/**
 * The club the card is showing, from the same element whose numbers are saved with the arm
 * (`.live-expected-shot-block`), else the big club text. Only the big club's own text counts:
 * the card can add a tag after it ("Close call · 3W or Driver"), and the whole text then isn't a
 * club name. Overnight fix, 2 Dec 2026: 4 of 4 safe-play arms in 30 days were saved under
 * Looper's pick with the safe club's numbers (True Blue hole 5, 1 Dec: 6i safe play from 175 yd
 * saved and tagged as LW, and the 162-yd shot went into the bag as a LW).
 */
const clubOnCardFromUi = (): Club | null => {
  const blockClub = document.querySelector<HTMLElement>('.live-expected-shot-block')?.dataset.club?.trim()
  if (isClub(blockClub)) return blockClub
  const hero = document.querySelector('.live-club-hero')
  if (!hero) return null
  const leading = hero.firstChild && hero.firstChild.nodeType === 3 ? hero.firstChild.textContent?.trim() : null
  if (isClub(leading)) return leading
  const whole = hero.textContent?.trim()
  return isClub(whole) ? whole : null
}

const armFromCurrentUi = (
  club: Club,
  recommendedClub: Club | null,
  source: ArmedLiveShotIntent['source'],
  /** Re-read the club when the numbers are read, so the two always describe the same card. */
  clubAtCapture: (() => Club | null) | null = null,
  lockedBy: 'player' | 'looper' = 'player',
) => {
  // React updates the viewed alternate club before this task runs. Deferring the
  // capture prevents an alternate-club click from freezing the prior club's intent.
  window.setTimeout(() => {
    armLiveClub(clubAtCapture?.() ?? club, recommendedClub, shotIntentFromUi(source), lockedBy)
  }, 0)
}

// --------------------------------------------------------------------------
// What Live Caddie showed, for shots hit without arming a club (20 Nov: most
// players read the screen and swing, so their rounds had no "Looper said X").
// The page is sampled every SHOWN_SAMPLE_MS; a shot takes the last sample from
// before it was hit, if that sample is recent (the page was open and showing).
export type ShownRecommendation = {
  recommendedClub: Club
  intent: ArmedLiveShotIntent | null
  /**
   * The club the card's numbers (`intent`) are for. It can be an alternate the
   * player tapped to look at rather than the pick; null when the page didn't say.
   */
  shownClub?: Club | null
  /**
   * The hole Live Caddie was showing (overnight fix, 30 Dec). When GSPro's record for a shot arrives
   * after the page has moved on to the next tee, the last sample is the next hole's pick; this lets a
   * shot pass over it. Null or absent: not known (older samples), never filtered.
   */
  holeNumber?: number | null
  seenAt: string
}

export const SHOWN_SAMPLE_MS = 2000
/** A sample older than this before the shot says the page wasn't showing it. */
export const SHOWN_MAX_AGE_MS = 15_000
const SHOWN_KEEP = 90
const shownSamples: ShownRecommendation[] = []

export const noteShownRecommendation = (sample: ShownRecommendation) => {
  // A linked player's card (multiplayer phase 2) says nothing about this account's shots.
  if (caddiedPlayerKey) return
  shownSamples.push(sample)
  if (shownSamples.length > SHOWN_KEEP) shownSamples.splice(0, shownSamples.length - SHOWN_KEEP)
}

let shownHoleSource: (() => number | null) | null = null

/** Live Caddie registers the hole it is showing, so each sample says which hole its pick was for. */
export const setShownHoleSource = (source: (() => number | null) | null) => {
  shownHoleSource = source
}

/**
 * The recommendation on screen just before `observedAt`. `notBefore` (the time
 * the ball came to rest) rules out the previous position's recommendation.
 * `holeNumber` (the shot's hole) passes over a pick shown for another hole: with
 * gimmes or auto-putt GSPro writes an approach and its putts in the same second,
 * often after Live Caddie already shows the next tee, so the last sample was the
 * next tee's pick (29 Dec, FarmLinks HD h7: a GW approach from 100 yd saved as
 * "Looper said 5H", the h8 tee's 183 yd pick; 3 such in 30 days, 3 players).
 */
export const shownRecommendationBefore = (
  observedAt: string,
  notBefore: string | null = null,
  samples: readonly ShownRecommendation[] = shownSamples,
  holeNumber: number | null = null,
): ShownRecommendation | null => {
  const at = Date.parse(observedAt)
  if (!Number.isFinite(at)) return null
  const floor = notBefore ? Date.parse(notBefore) : Number.NEGATIVE_INFINITY
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const seen = Date.parse(samples[index].seenAt)
    if (!Number.isFinite(seen) || seen > at) continue
    if (at - seen > SHOWN_MAX_AGE_MS || seen < floor) return null
    const sampleHole = samples[index].holeNumber
    if (typeof holeNumber === 'number' && typeof sampleHole === 'number' && sampleHole !== holeNumber) continue
    return samples[index]
  }
  return null
}

// --------------------------------------------------------------------------
// The chip or wedge card on screen when a shot was hit (28 Nov): which flight it
// showed, and the carry and run it expected for every flight, so real chips can
// be checked against the card. Sampled with the recommendation above.
export type ShownShortGameOption = {
  type: string
  launchDeg: number
  carryYds: number
  levelCarryYds: number
  runYds: number
  landsOn: string
  verdict: string
  ballSpeedMph: number
  spinRpm: number
  ownFlight: boolean
  runGrade: number | null
}

export type ShownShortGameCard = {
  seenAt: string
  family: 'chip' | 'wedge'
  distanceYds: number
  /** The flight on show: the player's tap, else Looper's pick. */
  shown: string | null
  /** True when the player tapped that flight. */
  picked: boolean
  conditions: {
    courseType: string
    greenFirmness: string
    fairwayFirmness: string
    stimp: number | null
    fromRough: boolean
    fromSand: boolean
  }
  /** Wedges: the card's "plays like" over the real distance (wind, height, air); 1 for chips. */
  playsLikeRatio: number
  /** Pin above (+) the ball, feet, and where that came from. */
  riseFt: number | null
  riseSource: string | null
  /** The same height by Looper's map alone (feet), to check GSPro's against as chips accumulate. */
  mapRiseFt?: number | null
  greenEdgeUncertain: boolean
  options: ShownShortGameOption[]
}

let shortGameCardSource: (() => Omit<ShownShortGameCard, 'seenAt'> | null) | null = null
const shownCards: ShownShortGameCard[] = []

/** Live Caddie registers what its chip or wedge card shows; null when it isn't showing one. */
export const setShortGameCardSource = (source: (() => Omit<ShownShortGameCard, 'seenAt'> | null) | null) => {
  shortGameCardSource = source
}

export const noteShownShortGameCard = (card: ShownShortGameCard) => {
  if (caddiedPlayerKey) return
  shownCards.push(card)
  if (shownCards.length > SHOWN_KEEP) shownCards.splice(0, shownCards.length - SHOWN_KEEP)
}

/** How close (yd) a card's distance must be to a spot's distance to count as that spot's card. */
const CARD_SPOT_MATCH_YDS = 1.5

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/**
 * The chip or wedge card on screen just before `observedAt`, by the same rules as the recommendation.
 *
 * GSPro's shot record reaches Looper a second or two after the ball stops, and by then Live Caddie
 * may already show the card for the spot the ball came to rest on. Pass the shot's own distances
 * (`landedDistanceYds`: to the pin where it finished; `startDistanceYds`: where it was hit from, when
 * known) and a card for the finishing spot is passed over, so the shot keeps the card it was hit with
 * (4 Dec: about a third of saved cards were the next spot's, e.g. a 253 yd drive saved a 27 yd bump).
 */
export const shownShortGameCardBefore = (
  observedAt: string,
  notBefore: string | null = null,
  samples: readonly ShownShortGameCard[] = shownCards,
  shot: { landedDistanceYds?: number | null; startDistanceYds?: number | null } = {},
): ShownShortGameCard | null => {
  const at = Date.parse(observedAt)
  if (!Number.isFinite(at)) return null
  const floor = notBefore ? Date.parse(notBefore) : Number.NEGATIVE_INFINITY
  const landed = shot.landedDistanceYds
  const start = shot.startDistanceYds
  const isLandedSpotCard = (card: ShownShortGameCard) =>
    isFiniteNumber(landed) && isFiniteNumber(card.distanceYds)
    && Math.abs(card.distanceYds - landed) <= CARD_SPOT_MATCH_YDS
    && !(isFiniteNumber(start) && Math.abs(card.distanceYds - start) <= CARD_SPOT_MATCH_YDS)
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const seen = Date.parse(samples[index].seenAt)
    if (!Number.isFinite(seen) || seen > at) continue
    if (at - seen > SHOWN_MAX_AGE_MS || seen < floor) return null
    if (isLandedSpotCard(samples[index])) continue
    return samples[index]
  }
  return null
}

const sampleShortGameCard = () => {
  if (!shortGameCardSource) return
  try {
    const card = shortGameCardSource()
    if (card) noteShownShortGameCard({ ...card, seenAt: new Date().toISOString() })
  } catch {
    // A card that can't be read is simply not recorded.
  }
}

const shownHole = (): number | null => {
  try {
    const hole = shownHoleSource?.() ?? null
    return typeof hole === 'number' && Number.isFinite(hole) ? hole : null
  } catch {
    return null
  }
}

const sampleShownRecommendation = () => {
  if (typeof document === 'undefined' || document.visibilityState === 'hidden') return
  sampleShortGameCard()
  const recommendedClub = recommendedClubFromUi()
  if (!recommendedClub) return
  const shownClubText = document.querySelector<HTMLElement>('.live-expected-shot-block')?.dataset.club?.trim()
  noteShownRecommendation({
    recommendedClub,
    intent: shotIntentFromUi('live-caddie-recommendation'),
    shownClub: isClub(shownClubText) ? shownClubText : null,
    holeNumber: shownHole(),
    seenAt: new Date().toISOString(),
  })
}

/**
 * One arm state (15 Dec 2026). The club is saved as armed when Live Caddie itself says it is armed,
 * and dropped when the player drops it, by calls from the page:
 *   - armClubOnCard(): the arm button finished filling (a tap, "Looper, arm it", or a club tapped
 *     with Aim for me on "Every shot"); armClubOnCard('looper'): "Every shot" locked in Looper's own
 *     pick with no tap.
 *   - armPickedClub(club): a club tapped where there is no arm button (short of the shortest club).
 *   - dropArmedClub(): Clear (button or voice), or another club picked.
 * Until now a click listener saved the arm by watching the page. Anything that armed or cleared
 * without that exact click left the screen and the saved club disagreeing: voice arms never saved
 * (43 of 347 arms in 8 days), voice "clear" and a voice club change left the old club saved, a tap on
 * a club in the strip, or a fill cancelled halfway, saved a club the button never showed as armed
 * (17 shots), and "Every shot" showed a lock that was never saved (22 Dec). A new shot, hole or course
 * still doesn't drop the saved club here: the round archive uses it on the shot it was armed for, or
 * drops it (spot check, 30 minutes).
 */
export const armClubOnCard = (lockedBy: 'player' | 'looper' = 'player'): boolean => {
  if (typeof document === 'undefined') return false
  const recommendedClub = recommendedClubFromUi()
  const displayedClub = clubOnCardFromUi() ?? recommendedClub
  if (!displayedClub) return false
  // The safe play (a second option under the arm button) was chosen: tag the arm so
  // Rounds can compare safe picks with math picks.
  const safeChosen = document.querySelector('.live-safe-pick.is-chosen') != null
  armFromCurrentUi(
    displayedClub,
    recommendedClub,
    safeChosen ? 'live-caddie-safe-pick' : 'live-caddie-recommendation',
    clubOnCardFromUi,
    lockedBy,
  )
  return true
}

/** A club tapped as the club in hand where Live Caddie has no arm button (shot strategy). */
export const armPickedClub = (club: string) => {
  if (typeof document === 'undefined' || !isClub(club)) return
  armFromCurrentUi(club, recommendedClubFromUi(), 'manual-club-selection')
}

/** The player dropped the armed club: Clear, or another club picked. */
export const dropArmedClub = () => {
  clearArmedLiveClub()
}

/**
 * What Live Caddie shows is sampled for shots hit without arming (see ShownRecommendation). The
 * page renders its own armed state; nothing here writes to the page any more.
 */
const installShownRecommendationSampler = () => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const sampledWindow = window as Window & { __looperLiveClubClickBridge?: boolean }
  if (sampledWindow.__looperLiveClubClickBridge) return
  sampledWindow.__looperLiveClubClickBridge = true
  window.setInterval(sampleShownRecommendation, SHOWN_SAMPLE_MS)
}

installShownRecommendationSampler()
