import { MUNI_TEST_EMAIL, markMuniTestNoticeSeen, muniTestNoticeSeen } from '../muni/muniTestNotice'
import { noClubNumbers, planningInputsForSim, recordsForSim, sessionsAsSim, type BagSim } from '../lib/bagSim'
import { noteLiveAutoAim, noteLivePickInputs, noteLivePickTiming, noteLivePuttRise, noteLiveShotWind, setLineagePlayer, setLineageSim } from '../liveCaddie/shotLineageStore'
import { nextWindMemory, type WindMemory } from '../liveCaddie/windAnchor'
import { GIVE_UP_AFTER_MS, afterWindRead, directionOfFailedRead, roundWindMiddleMph, windReadFailed, noteRoundWindRead, startShotWindWait, windWaitOver, type ShotWindWait, type WindDirectionRead } from '../liveCaddie/windWait'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { armClubOnCard, armPickedClub, dropArmedClub, releaseLooperLock, setShortGameCardSource, type ShownShortGameCard } from '../lib/liveClubAttribution'
import {
  connectBrowserGsproCourseStateFolder,
  connectToBrowserGsproCourseState,
  prepareBrowserGsproCourseStateRuntime,
  type BrowserGsproCourseSnapshot,
  type BrowserGsproCourseStatus,
} from '../adapters/browserGsproCourseState'
import {
  connectToBrowserGsproVisualCapture,
  type BrowserGsproVisualCaptureConnection,
  type BrowserGsproVisualCaptureStatus,
} from '../adapters/browserGsproVisualCapture'
import {
  readLooperCompanionStatus,
  readLooperCompanionMuniScreen,
  readLooperCompanionObservations,
  connectToLooperNativeObservations,
  type LooperNativeObservationConnection,
  type LooperCompanionStatus,
  type LooperCompanionLiveObservations,
} from '../adapters/looperCompanion'
import { publishOneShotCompanionHud } from '../adapters/companionHudBridge'
import { learnedSurfaceFactors } from '../adapters/gsproPenaltyLog'
import { prepareReadOnlyNativeAimIntent } from '../adapters/looperCompanionAim'
import { prepareReadOnlyNativeAimPreview } from '../adapters/looperCompanionAimPreview'
import { connectToGsproLieObservation } from '../adapters/gsproLieObservation'
import { connectToGsproWindObservation, requestGsproWindRefresh } from '../adapters/gsproWindObservation'
import looperLogoWhite from '../assets/LooperLogo.webp'
import {
  courseRegistry,
  COURSES_UPDATED_EVENT,
  courseUsesGsproHoles,
  getCourseCatalogEntry,
  resolveCourseIdFromGsproName,
  UNSELECTED_COURSE_ID,
  type CourseId,
} from '../courseGeometry/courseCatalog'
import { loadCourseHoleGeometry } from '../courseGeometry/courseProvider'
import { gkdHazardSurfaces, layoutWithHazards, withGkdHazards, type GkdHazardSummary } from '../courseGeometry/nativeHazards'
import { anchorGreenToGkd, greenAnchorLine, greenShareOutsideDetail, type GreenAnchorSummary } from '../courseGeometry/nativeGreenAnchor'
import {
  loadCourseGreenDetail, sampleCourseGreenElevation, type CourseGreenDetail,
} from '../courseGeometry/courseGreenDetail'
import { greenDetailFromTerrain, greenRingsOf } from '../courseGeometry/greenDetailFromTerrain'
import { buildCourseGreenApproachTarget } from '../liveCaddie/greenTargeting'
import { analyzeGreen, greenReadLine } from '../liveCaddie/greenRead'
import { shotPlaysLongerYds } from '../liveCaddie/playsLike'
import { buildUnderRangeShotStrategy } from '../liveCaddie/shotStrategy'
import { chipPinNotes } from '../liveCaddie/shotStrategyTerrain'
import { pureFinishRead } from '../liveCaddie/pureFinishRead'
import { estimateProvisionalTee, readTeeBallPinDistanceYds } from '../courseGeometry/provisionalTeeEstimate'
import { practiceMinimapYds } from '../adapters/gsproPracticeMode'
import { refineTeeDistanceWithLayout } from '../adapters/gsproRoundLayoutDistance'
import { aimInGspro, aimInMuni, type AimInGsproResult } from '../liveCaddie/gsproAimClick'
import { gsproYardFactor, registrationForHole } from '../courseGeometry/nativeRegistration'
import { greenDetailInGsproYards, holeInGsproYards } from '../courseGeometry/gsproYards'
import { pinFromHudDistance } from '../liveCaddie/hudPin'
import TeeCheckBar, { type TeeAsk } from '../components/TeeCheckBar'
import { TEE_LOOK_SETTLED_MS, hudTeeRefused, refuseHudTee, sameLookTwice, teeFromHudDistance, type HudTee, type HudTeeLook } from '../liveCaddie/hudTee'
import { priceAimError } from '../liveCaddie/aimErrorCost'
import { estimatedPinAim, type EstimatedPinAim } from '../liveCaddie/pinUncertainty'
import { rerankClubs } from '../liveCaddie/clubRerank'
import { BasicCaddieChip } from '../components/BasicCaddieChip'
import { markWhatsNewSeen, whatsNewNote, type WhatsNewNote } from '../lib/whatsNew'
import { COURSE_SHOTS_TO_ASK, courseClubNumbers, splitsByTee } from '../lib/courseClubNumbers'
import { stockCarryLookup, withCourseSessions } from '../lib/courseSessions'
import type { RoundShotRecord } from '../lib/roundHistory'
import { LooperNoticeModal } from '../components/LooperNoticeModal'
import { markSeen, seenOnce } from '../lib/seenOnce'
import { BASIC_CADDIE_MISSING, BASIC_CADDIE_WORKS } from '../lib/basicCaddie'
import { matchProvisionalOsmTeeByDistance } from '../courseGeometry/liveSupportedTee'
import { liveBallForSnapshot, resolveLiveFirstTeeDisplay } from '../courseGeometry/liveFirstUseTeeState'
import { loadLiveTeeSessionAnchor, saveLiveTeeSessionAnchor } from '../courseGeometry/liveTeeSessionAnchor'
import {
  clearActiveLiveCaddieRound,
  loadActiveLiveCaddieRound,
  setActiveRoundTeeSet,
  LIVE_CADDIE_START_ROUND_EVENT,
  type LiveCaddieStartRoundDetail,
} from '../liveCaddie/roundRuntime'
import { fairwayRollModelOn } from '../liveCaddie/roundConditions'
import { loadPlayerShortGame, type PlayerShortGame } from '../liveCaddie/playerShortGame'
import { usePlayerKit } from '../liveCaddie/playerKit'
import { endLineup } from '../liveCaddie/roundLineup'
import { loadPlayerLinks } from '../cloud/playerLinks'
import { coursePracticeOn, multiplayerOn } from '../lib/experiments'
import { setCaddiedPlayerKey } from '../lib/liveClubAttribution'
import { useGsproRoundConditions } from '../liveCaddie/useGsproRoundConditions'
import {
  firstTeeCaptureKey,
  isNewLooperRoundForCapture,
  shouldHoldUnmatchedTeeRecommendation,
  captureStatusForKey,
  type TeeCaptureProgress,
} from '../liveCaddie/teeCaptureReadiness'
import { activeManualLieSurface, liveShotLieKey, type ManualLieSelection } from '../liveCaddie/currentShotLie'
import { clubEligibleForShot, type ShotOriginEligibility } from '../liveCaddie/clubShotEligibility'
import { recordGsproSurfaceHudConfirmation } from '../adapters/gsproSurfaceEvidenceStore'
import type { ManualLieSurface } from '../liveCaddie/currentShotLie'
import {
  COURSE_SELECTION_UPDATED_EVENT,
  loadLastSelectedCourseId,
  saveLastSelectedCourseId,
} from '../courseGeometry/courseSelection'
import { classifyPoint, fairwayCorridorAtForwardY } from '../courseGeometry/geometry'
import { estimateGreywolfTerrain as estimateCourseTerrain } from '../courseGeometry/lidar'
import type {
  CourseHoleGeometry,
  CoursePointYds,
  CoursePolygonYds,
  CourseSurface,
} from '../courseGeometry/types'
import { isNativePositionsEnabled, nativeCourseContextForLive } from '../courseGeometry/nativeCourseRuntime'
import {
  buildAimContextSentence,
  buildAimDescriptor,
} from '../liveCaddie/aimDescriptor'
import { describeMathPick, describeSafeAlternative, pickSafeAlternative } from '../liveCaddie/safeAlternative'
import { describeCloseCall, describeCloseCallPick, pickCloseCall } from '../liveCaddie/closeCall'
import { pickAimLineOptions } from '../liveCaddie/aimLineOptions'
import type { ClubAimEvaluation } from '../liveCaddie/aimOptimization'
import {
  loadCourseHoleHeadingDegreesTrue,
  localShotBearingDegrees,
  shotCompassBearingDegrees,
} from '../liveState/courseHeading'
import type { GsproLieObservation, WindObservation } from '../liveState/types'
import { projectWindObservation, windInTrueCompass } from '../liveState/windProjection'
import {
  activeBagClubIds,
  BAG_CONFIG_UPDATED_EVENT,
  refreshBagConfigState,
} from '../lib/bagConfig'
import {
  loadSavedSessions,
  SESSION_HISTORY_UPDATED_EVENT,
} from '../lib/sessions'
import type { SavedSession } from '../types'
import ConditionsMathPanel from './ConditionsMathPanel'
import ScreenOnlyCaddie from '../components/ScreenOnlyCaddie'
import MulliganButton from '../components/MulliganButton'
import { takeMulligan, undoMulligan, type TakeBackShot } from '../adapters/gsproMulligan'
import PlayersStack from '../components/PlayersStack'
import { getCurrentLooperUser } from '../cloud/supabaseClient'
import { GSPRO_PLAYER_EVENT, loadPlayerClaims, savePlayerVerdicts } from '../lib/gsproPlayers'
import { colorPlayers, demoPlayerCount, demoTurnPlayers, playersStackHeight } from '../liveCaddie/turnPlayers'
import { honorsUp, turnFromPlayerBox, turnKeyOf, setUpPlayerHint } from '../liveCaddie/roundPlayers'
import PuttReadCard from '../components/PuttReadCard'
import LaunchNotice from '../components/LaunchNotice'
import { gsproPuttRiseIn, readPutt, slopeFieldFromGreenRead } from '../liveCaddie/puttRead'
import NoBagYet from '../components/NoBagYet'
import ChipOptionsCard, { type ChipAimState } from '../components/ChipOptionsCard'
import { wedgeSwingYds, CHIP_LABEL, CHIP_ZONE_YDS, GREEN_EDGE_DOUBT_YDS, chipBreakAimFt, defaultChip, chipLieRead, chipOptions, type ChipType, type LandingSurface, type ShotFamily } from '../liveCaddie/chipOptions'
import { isChipLabEnabled } from '../liveCaddie/chipLabSwitch'
import { flightTreesFor } from '../liveCaddie/labTrees'
import { serializeDecisionOptions } from '../liveCaddie/decisionOptions'
import { useQuickBagPrior } from '../lib/useQuickBag'
import { startingBagClubs } from '../liveCaddie/quickBagProfiles'
import { ballInTrees, PUNCH_OUT_AIM_NOTE } from '../liveCaddie/punchOut'
import NativePositionsBetaPanel from '../components/NativePositionsBetaPanel'
import { ERROR_TEXT, courseStatusView, gsproWindowToken, ocrLetter, supportLine } from '../lib/supportCodes'
import { getNativeCourseStatus } from '../courseGeometry/nativeCourseRuntime'
import LiveCaddieMap from '../components/LiveCaddieMap'
import LiveDecisionDetails from './LiveDecisionDetails'
import {
  loadVoiceEnabled,
  saveVoiceEnabled,
  clubForNumber,
  startVoiceCommands,
  voiceReasonText,
  GSPRO_KEYS_NEEDING_CONFIRM,
  GSPRO_VIEW_LABELS,
  VOICE_MIN_CONFIDENCE,
  gsproKeyReasonText,
  MUNI_KEYS,
  MUNI_ONLY_KEYS,
  pressGsproKey,
  type VoiceCommand,
  type VoiceStatus,
} from '../liveCaddie/voiceCommands'
import LiveFollowDetails from './LiveFollowDetails'
import './LiveCaddiePage.css'
import { showLeftOverMuniRound, connectToMuniCourseState, muniRawLieForNextShot, type MuniCourseState } from '../muni/muniLiveState'
import { muniConditions, muniLieFactors, type MuniConditions } from '../muni/muniConditions'
import { muniGreenYards, muniLieObservation, muniScreenMissWords, muniScreenShowsLie, muniWindNow, type MuniScreenRead, type SimGreenYards } from '../muni/muniScreen'
import { noteMuniArm, noteMuniPick } from '../muni/muniPickLog'
import { mapLieSlope } from '../liveCaddie/mapLieSlope'
import { SIM_LABEL, loadLastSimSeen, loadSimChoice, noteSimSeen, resolveSim, saveSimChoice, type SimChoice } from '../muni/simChoice'
import { outcomeTiles } from '../liveCaddie/outcomeShares'
import { aimClickPoint } from '../liveCaddie/aimClickPoint'
import {
  CARD_VIEW_KEY, buildPickSpeech, buildPuttSpeech, buildShortGameSpeech, lastHoleResult, lastShotResult, loadCardView,
  loadSaidBanter, noteSaidBanter, puttForScore, saveCardView, sayLine, useCaddieSettings,
  type PickSpeech, type PuttSpeech, type ShortGameSpeech, type SpokenShotKind,
} from '../lib/caddieSettings'
import { dayPinRuledOut, reconcilePinWithHud } from '../liveCaddie/pinReconcile'
import { mapDistanceDisagrees } from '../liveCaddie/mapDistanceCheck'

const round1 = (value: number) => Math.round(value * 10) / 10

const AIM_WIDTH_FACT = /^(Fairway|Green) width: /

const OUTCOME_PLACEHOLDER = ['Success', 'Manageable', 'Trouble', 'Catastrophe']
  .map((label) => ({ label, percent: 0, text: '—' }))


type LiveCaddieWorkerMessage =
  | { type: 'success'; evaluations: ClubAimEvaluation[] }
  | { type: 'error'; error: string }

const pct = (value: number | null | undefined) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const percentage = value * 100
  if (percentage > 0 && percentage < 1) return '<1%'
  return `${Math.round(percentage)}%`
}

const signed = (value: number | null | undefined, digits = 1) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`
}

const aimLabel = (value: number | null | undefined) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) < 0.05) return 'Center line'
  return `${Math.abs(value).toFixed(Math.abs(value) >= 10 ? 0 : 1)} yd ${value < 0 ? 'left' : 'right'}`
}

/** The point `yds` from the pin on the line from the pin through `through` (or the tee when `through` is the pin). */
const pointAtDistanceFromPin = (
  pin: CoursePointYds, through: CoursePointYds, tee: CoursePointYds, yds: number,
): CoursePointYds => {
  let dx = through[0] - pin[0]
  let dy = through[1] - pin[1]
  if (Math.hypot(dx, dy) < 1) { dx = tee[0] - pin[0]; dy = tee[1] - pin[1] }
  const length = Math.hypot(dx, dy)
  if (length < 0.01) return [pin[0], pin[1] - yds]
  return [pin[0] + (dx / length) * yds, pin[1] + (dy / length) * yds]
}

const pointDistance = (a: CoursePointYds, b: CoursePointYds) =>
  Math.hypot(b[0] - a[0], b[1] - a[1])

const unitFromTo = (from: CoursePointYds, to: CoursePointYds): CoursePointYds => {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const length = Math.hypot(dx, dy)
  return length > 1e-9 ? [dx / length, dy / length] : [0, 1]
}

/** ?drop=tee looks at the tee shot; &hole=6 picks the hole. Preview links only, like ?drop=65. */
const previewParam = (name: string) => {
  try { return new URLSearchParams(window.location.search).get(name) } catch { return null }
}
const previewFromTee = () => previewParam('drop') === 'tee'
const previewHole = () => {
  const value = Number(previewParam('hole'))
  return (previewFromTee() || previewDropYds() != null) && Number.isInteger(value) && value >= 1 && value <= 18 ? value : null
}

/** &wind=12 (mph, &windfrom=90 for from the right) and &slope=4 (degrees, ball above or below feet) on a preview link. */
const previewNumber = (name: string) => {
  if (previewDropYds() == null && !previewFromTee()) return null
  const raw = previewParam(name)
  const value = raw == null || raw === '' ? Number.NaN : Number(raw)
  return Number.isFinite(value) ? value : null
}

/** ?drop=65 on the Live Caddie address: yards short of the pin to drop the ball, for looking at a card without GSPro. */
const previewDropYds = () => {
  try {
    const value = Number(new URLSearchParams(window.location.search).get('drop'))
    return Number.isFinite(value) && value >= 2 && value <= 300 ? value : null
  } catch {
    return null
  }
}

/** Wedge cards go at the pin: they show only when Shot Strategy's own target is this close to it. */
const WEDGE_TARGET_NEAR_PIN_YDS = 12

const defaultTarget = (hole: CourseHoleGeometry): CoursePointYds => {
  const pin = hole.markers.pin
  if (!pin) return [0, Math.min(220, hole.bounds.maxY)]
  const pinDistance = Math.hypot(pin[0], pin[1])
  if (pinDistance <= 260) return pin
  const landingY = Math.min(220, pinDistance * 0.65)
  const corridor = fairwayCorridorAtForwardY(hole, landingY)
  return [corridor?.centerRightYds ?? 0, landingY]
}

// Last GSPro player-box Shot 1 distance per course|hole|round.
const lastHudShotOneYds = new Map<string, number>()
const lastHudElevationFt = new Map<string, number>()

const estimatePinFromGsproDistance = (
  hole: CourseHoleGeometry,
  ball: CoursePointYds,
  distanceToPinYds: number | null,
): CoursePointYds | null => {
  const cachedPin = hole.markers.pin
  if (!cachedPin) return null
  if (distanceToPinYds == null || !Number.isFinite(distanceToPinYds) || distanceToPinYds <= 0) {
    return cachedPin
  }
  const forward = unitFromTo(ball, cachedPin)
  return [
    ball[0] + forward[0] * distanceToPinYds,
    ball[1] + forward[1] * distanceToPinYds,
  ]
}

const chooseLiveLandingTarget = (
  hole: CourseHoleGeometry,
  ball: CoursePointYds,
  pin: CoursePointYds | null,
): CoursePointYds => {
  if (!pin) return defaultTarget(hole)
  const distanceToPin = pointDistance(ball, pin)
  if (distanceToPin <= 260) return pin
  const landingDistance = Math.min(220, distanceToPin * 0.65)
  const forward = unitFromTo(ball, pin)
  const rawTarget: CoursePointYds = [
    ball[0] + forward[0] * landingDistance,
    ball[1] + forward[1] * landingDistance,
  ]
  const corridor = fairwayCorridorAtForwardY(hole, rawTarget[1])
  return corridor ? [corridor.centerRightYds, rawTarget[1]] : rawTarget
}

const LIVE_DIAGNOSTICS_KEY = 'looper.live-diagnostics.v1'
const LIVE_DEV_DIAGNOSTICS_KEY = 'looper.live-dev-diagnostics.v1'
const LABS_BETA_SEEN_KEY = 'looper.labs-beta-seen.v1'
const COURSE_FIDELITY_SEEN_KEY = 'looper.course-fidelity-seen.v1:'
// Lies GSPro's file code identifies reliably; anything else asks the golfer.
const KNOWN_LIES = new Set(['tee', 'fairway', 'rough', 'deep-rough', 'semi-rough', 'sand', 'green'])   // semi-rough: Muni's own lie (12 Dec)

// The header's connection chip, in plain words ("received-state" was the internal name).
const LIVE_STATUS_WORDS: Readonly<Record<BrowserGsproCourseStatus, string>> = {
  idle: 'not started',
  connecting: 'connecting',
  waiting: 'waiting for a round',
  'received-state': 'following',
  error: "can't be read",
  disconnected: 'disconnected',
}

export default function LiveCaddiePage() {
  const [hostSessions, setSessions] = useState<SavedSession[]>(() => loadSavedSessions())
  const [hostBagClubs, setBagClubs] = useState(() => [...activeBagClubIds])
  // The course is chosen in Round Setup (display only here); this page stays
  // mounted, so it follows Round Setup's selection event.
  const [courseId, setCourseId] = useState<CourseId>(() => loadLastSelectedCourseId())
  const [holeNumber, setHoleNumber] = useState(() => previewHole() ?? 1)
  const [loadedGreenDetail, setGreenDetail] = useState<CourseGreenDetail | null>(null)
  const [loadedHole, setHole] = useState<CourseHoleGeometry | null>(null)
  // Where GSPro's scene was built a little bigger or smaller than the ground (Calusa Pines 1.45%), the
  // map is brought to GSPro's yards, which the ball, pin and aim are already in (gsproYards.ts).
  const [yardFactor, setYardFactor] = useState<{ key: string; factor: number } | null>(null)
  const factorFor = (hole: number) => (yardFactor?.key === `${courseId}|${hole}` ? yardFactor.factor : 1)
  const holeFactor = loadedHole ? factorFor(loadedHole.holeNumber) : 1
  const greenFactor = loadedGreenDetail ? factorFor(loadedGreenDetail.holeNumber) : 1
  const rawHole = useMemo(() => (loadedHole ? holeInGsproYards(loadedHole, holeFactor) : null), [loadedHole, holeFactor])
  const packagedGreenDetail = useMemo(
    () => (loadedGreenDetail ? greenDetailInGsproYards(loadedGreenDetail, greenFactor) : null), [loadedGreenDetail, greenFactor])
  // GSPro's own penalty areas and OB, and the green anchored to GSPro's green
  // (both from the player's GKD through the registration), on this hole.
  const [gkdOverlay, setGkdOverlay] = useState<{
    key: string
    /** The hole object the overlay was computed for: a reloaded hole gets a new overlay. */
    source: CourseHoleGeometry
    hazardSurfaces: CourseSurface[]
    hazardSummary: GkdHazardSummary
    anchoredSurfaces: CourseSurface[] | null
    anchoredGreen: CoursePolygonYds | null
    greenSummary: GreenAnchorSummary
    /** How GSPro's scene is turned/mirrored against true north on this hole (wind). */
    sceneRotationDeg: number
    sceneMirrored: boolean
  } | null>(null)
  const gkdHazards = gkdOverlay
    ? { key: gkdOverlay.key, surfaces: gkdOverlay.hazardSurfaces, summary: gkdOverlay.hazardSummary }
    : null
  const hole = useMemo<CourseHoleGeometry | null>(() => {
    if (!rawHole || !gkdOverlay || gkdOverlay.source !== rawHole) return rawHole
    const base = gkdOverlay.anchoredSurfaces ? { ...rawHole, surfaces: gkdOverlay.anchoredSurfaces } : rawHole
    return withGkdHazards(base, gkdOverlay.hazardSurfaces)
  }, [rawHole, gkdOverlay])
  const [ball, setBall] = useState<CoursePointYds>([0, 0])
  const [target, setTarget] = useState<CoursePointYds>([0, 220])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [evaluationError, setEvaluationError] = useState<string | null>(null)
  const [evaluationPending, setEvaluationPending] = useState(false)
  const [evaluations, setEvaluations] = useState<ClubAimEvaluation[]>([])
  // The player's Quick Bag (handicap + three carries), laid under the range data.
  const hostQuickBagPrior = useQuickBagPrior()
  // Course type and firmness for the roll and green models: picked at Start a
  // Round, then GSPro's own once it has logged a shot of this round.
  const gsproRoundConditions = useGsproRoundConditions()
  const [applyFairwayRoll] = useState(() => fairwayRollModelOn())
  const [livePrepared, setLivePrepared] = useState(false)
  const [liveStatus, setLiveStatus] = useState<BrowserGsproCourseStatus>('idle')
  const [gsproSnapshot, setLiveSnapshot] = useState<BrowserGsproCourseSnapshot | null>(null)
  // On another tee than the one picked at Start a Round, by GSPro's own yardage (liveCaddie/hudTee). From here
  // down the ball, the yardage and the aim all start from that tee; from shot 2 the ball's real spot rules.
  const [hudTee, setHudTee] = useState<(HudTee & { key: string; distanceYds: number }) | null>(null)
  const teeHereKey = gsproSnapshot?.nextShotNumber === 1 && !gsproSnapshot.practice
    && gsproSnapshot.ballSource === 'native-gkd' && gsproSnapshot.ballLocalYds
    // GSPro has named the ball itself: nothing to work out.
    && !(gsproSnapshot.preShotStart?.world && gsproSnapshot.preShotStart.holeNumber === gsproSnapshot.holeNumber)
    ? `${courseId}|${gsproSnapshot.holeNumber}|${gsproSnapshot.roundId ?? 'round'}|${gsproSnapshot.multiplayer?.upKey ?? ''}|${gsproSnapshot.ballLocalYds.map((v) => v.toFixed(1)).join(',')}` : null
  const teeFound = hudTee && hudTee.key === teeHereKey ? hudTee : null
  const liveSnapshot = useMemo<BrowserGsproCourseSnapshot | null>(() => (gsproSnapshot && teeFound
    ? { ...gsproSnapshot, ballLocalYds: teeFound.teeLocal, distanceToPinYds: teeFound.distanceYds } : gsproSnapshot),
  [gsproSnapshot, teeFound])
  // A linked Looper player is up (multiplayer phase 2): their pick, from their own bag and shots.
  const followedPlayer = liveSnapshot?.multiplayer?.players.find((player) => player.key === liveSnapshot.multiplayer?.followKey) ?? null
  const followedLinkedId = followedPlayer?.linkedUserId ?? null
  const { kit: linkedKit, error: linkedKitError } = usePlayerKit(followedLinkedId)
  const waitingForKit = followedLinkedId != null && linkedKit == null && linkedKitError == null
  // Locked-in clubs and Live Caddie records go to whoever the pick is for.
  const followKey = liveSnapshot?.multiplayer?.followKey ?? null
  useEffect(() => {
    setCaddiedPlayerKey(followedLinkedId ? followKey : null)
    setLineagePlayer(followedLinkedId && followKey ? { userId: followedLinkedId, playerKey: followKey } : null)
  }, [followedLinkedId, followKey])
  useEffect(() => { if (multiplayerOn()) void loadPlayerLinks().catch(() => undefined) }, [])
  const sessions = followedLinkedId ? linkedKit?.sessions ?? [] : hostSessions
  const bagClubs = followedLinkedId ? linkedKit?.bagClubs ?? hostBagClubs : hostBagClubs
  const quickBagPrior = followedLinkedId ? linkedKit?.quickBagPrior ?? null : hostQuickBagPrior
  // GSPro's course key, once the live round reports it.
  const gkdCourseKey = liveSnapshot?.courseKey ?? null
  const [liveError, setLiveError] = useState<string | null>(null)
  const [connectionVersion, setConnectionVersion] = useState(0)
  const [windObservation, setWindObservation] = useState<WindObservation | null>(null)
  const [windRefreshing, setWindRefreshing] = useState(false)
  // "Refresh wind": GSPro's gusty wind swirls between shots (Brian, 11/4).
  const refreshWind = () => {
    if (windRefreshing) return
    if (simRef.current === 'muni') {
      // Muni moves the wind shot to shot: the speed on its screen right now, else the middle of the round's range.
      const conditions = muniConditionsRef.current
      if (!conditions?.wind) return
      setWindRefreshing(true)
      void readLooperCompanionMuniScreen(true)
        .catch(() => null)
        .then((read) => {
          const wind = muniWindNow(read as MuniScreenRead | null, conditions)
          if (wind) requestGsproWindRefresh({ status: 'READY', speedMph: wind.speedMph, directionDegrees: wind.fromDeg, convention: 'from', referenceFrame: 'compass' })
        })
        .finally(() => setWindRefreshing(false))
      return
    }
    if (simRef.current !== 'gspro') return
    setWindRefreshing(true)
    void readLooperCompanionObservations(45000)
      .then((obs) => {
        const wind = obs.status === 'ready' && obs.gspro?.status === 'connected' ? obs.ocr?.wind : null
        if (wind?.status === 'READY' && Number.isFinite(wind.speedMph) && Number.isFinite(wind.directionDegrees)) {
          requestGsproWindRefresh(wind)
        }
      })
      .catch((error: unknown) => console.warn('[Live Caddie] Wind refresh failed.', error))
      .finally(() => setWindRefreshing(false))
  }
  const [gsproLieObservation, setLieObservation] = useState<GsproLieObservation | null>(null)
  const [manualShotLie, setManualShotLie] = useState<ManualLieSelection | null>(null)
  const [visualCaptureStatus, setVisualCaptureStatus] = useState<BrowserGsproVisualCaptureStatus>('idle')
  const [visualCaptureError, setVisualCaptureError] = useState<string | null>(null)
  const [visualCaptureSource, setVisualCaptureSource] = useState<string | null>(null)
  const [companionStatus, setCompanionStatus] = useState<LooperCompanionStatus | null>(null)
  // Which sim Live Caddie is beside (EXPERIMENTAL, 29 Nov): the player's pick, else what the companion sees running.
  const [simChoice, setSimChoice] = useState<SimChoice>(() => loadSimChoice())
  // Both sims open at once is the only time there is anything to pick (Brian, 13 Dec: "why is that a
  // dropdown?"). Otherwise the sim is whichever one is running, and an old pick is not kept.
  const bothSimsRunning = companionStatus?.muniRunning === true && companionStatus?.gspro.status === 'connected'
  const sim = resolveSim(bothSimsRunning || !companionStatus ? simChoice : 'auto', {
    muniRunning: companionStatus?.muniRunning === true,
    gsproRunning: companionStatus?.gspro.status === 'connected',
    lastSeen: loadLastSimSeen(),
  })
  if (companionStatus) noteSimSeen({ muniRunning: companionStatus.muniRunning === true, gsproRunning: companionStatus.gspro.status === 'connected' })
  const simRef = useRef(sim)
  simRef.current = sim
  // Every record this page saves says which sim it was beside.
  setLineageSim(sim)
  const [muniCourse, setMuniCourse] = useState<MuniCourseState | null>(null)
  // Muni's own numbers for the round in progress, and its name for the lie the ball is in.
  const [muniRound, setMuniRound] = useState<{ conditions: MuniConditions | null; rawLie: string | null } | null>(null)
  const muniNow = sim === 'muni' ? muniRound : null
  // Muni's newest saved shot of the round, for the cheeky voice's word on the hole just played.
  const muniLastShotRef = useRef<{ hole: number; shot: number; toPinYds: number | null } | null>(null)
  const muniConditionsRef = useRef<MuniConditions | null>(null)
  muniConditionsRef.current = muniNow?.conditions ?? null
  // The slope under the ball, read off Muni's lie panel for the shot it belongs to (`shot`).
  const [muniScreenLie, setMuniScreenLie] = useState<{ shot: string; lie: GsproLieObservation } | null>(null)
  // Why Muni's lie box gave no slope for this shot, in plain words (shown on the Lie row and saved with the pick).
  const [muniScreenMiss, setMuniScreenMiss] = useState<{ shot: string; why: string } | null>(null)
  // Muni's FRONT / BACK under its minimap for this ball (tee shots too).
  const [muniScreenGreen, setMuniScreenGreen] = useState<{ shot: string; green: SimGreenYards } | null>(null)
  // Watching only (Brian, 12 Dec): how late the lie read lands, and the wind Muni shows next to the middle we use.
  const [muniReadStat, setMuniReadStat] = useState<{ shot: string; lieAfterMs: number | null; attempt: number; tookMs: Record<string, number> | null; windSeenMph: number | null } | null>(null)
  const muniPickRef = useRef<{ key: string; roundId: number | null; tee: boolean; detail: Record<string, unknown> } | null>(null)
  // Beside Muni the round's settings are Muni's own (green speed, firmness, altitude). Muni has no grass
  // type; Bermuda stands in. Beside GSPro: its log, or what was picked at Start a Round.
  const muniStimp = muniNow?.conditions?.stimp ?? null
  const muniGreenFirmness = muniNow?.conditions?.greenFirmness ?? null
  const muniFairwayFirmness = muniNow?.conditions?.fairwayFirmness ?? null
  const muniAltitudeFt = muniNow?.conditions?.altitudeFt ?? null
  const { fairwayConditions, greenConditions, gsproAltitudeFt } = useMemo(() => (sim === 'muni'
    ? {
        fairwayConditions: { courseType: 'medium' as const, fairwayFirmness: muniFairwayFirmness ?? 'medium' as const, sim: 'muni' as const },
        greenConditions: { courseType: 'medium' as const, greenFirmness: muniGreenFirmness ?? 'medium' as const, stimp: muniStimp, sim: 'muni' as const },
        gsproAltitudeFt: muniAltitudeFt,
      }
    : gsproRoundConditions),
  [sim, gsproRoundConditions, muniStimp, muniGreenFirmness, muniFairwayFirmness, muniAltitudeFt])
  const pickSim = (choice: SimChoice) => {
    saveSimChoice(choice)
    setSimChoice(choice)
    setLiveSnapshot(null)
    setMuniCourse(null)
    lastShotKeyRef.current = null
  }
  const [nativeVisualActive, setNativeVisualActive] = useState(false)
  const [nativeVisualMessage, setNativeVisualMessage] = useState<string | null>(null)
  const [gsproObservations, setNativeObservations] = useState<LooperCompanionLiveObservations | null>(null)
  // GSPro's screen says nothing about a Muni round (29 Nov: GSPro open behind Muni gave the tee shot
  // its own 250 yd for a 288 yd hole).
  const nativeObservations = sim === 'gspro' ? gsproObservations : null
  const nativeVisualRef = useRef<LooperNativeObservationConnection | null>(null)
  // The companion is required, so its wind/lie read starts on its own; only an
  // explicit "Stop Native Observations" (or a shared GSPro screen) keeps it off.
  const nativeStoppedByPlayerRef = useRef(false)
  const triedProvisionalTeeNative = useRef(new Set<string>())
  const triedShotHud = useRef(new Set<string>())
  // Status notes (yellow banners, raw codes, LiDAR internals) are for
  // troubleshooting; off by default. ?debug=1 / ?debug=0 sets it too.
  const [showDiagnostics, setShowDiagnostics] = useState(() => {
    try {
      const flag = new URLSearchParams(window.location.search).get('debug')
      if (flag === '1') window.localStorage.setItem(LIVE_DIAGNOSTICS_KEY, '1')
      if (flag === '0') window.localStorage.removeItem(LIVE_DIAGNOSTICS_KEY)
      return window.localStorage.getItem(LIVE_DIAGNOSTICS_KEY) === '1'
    } catch {
      return false
    }
  })
  // Details shows a support line players can read to us; the full technical
  // readout (OCR text, hazard counts, fit notes) is ours only: ?diag=1.
  const [devDiagnosticsFlag] = useState(() => {
    try {
      const flag = new URLSearchParams(window.location.search).get('diag')
      if (flag === '1') window.localStorage.setItem(LIVE_DEV_DIAGNOSTICS_KEY, '1')
      if (flag === '0') window.localStorage.removeItem(LIVE_DEV_DIAGNOSTICS_KEY)
      return window.localStorage.getItem(LIVE_DEV_DIAGNOSTICS_KEY) === '1'
    } catch {
      return false
    }
  })
  const devDiagnostics = showDiagnostics && devDiagnosticsFlag
  const toggleDiagnostics = () => setShowDiagnostics((value) => {
    try {
      if (value) window.localStorage.removeItem(LIVE_DIAGNOSTICS_KEY)
      else window.localStorage.setItem(LIVE_DIAGNOSTICS_KEY, '1')
    } catch {
      // per-page only
    }
    return !value
  })
  const [captureRoundId, setCaptureRoundId] = useState<string | null>(
    () => loadActiveLiveCaddieRound()?.id ?? null,
  )
  // End the round from here (Brian, 24 Nov: quitting meant going home and back). Two taps, no dialog.
  const [confirmEndRound, setConfirmEndRound] = useState(false)
  // Muni finished the round Looper was following: say so in the middle of the screen, then go to the
  // round by itself (Brian, 22 Dec: "we have nothing that automatically takes you to your round").
  const [muniRoundOver, setMuniRoundOver] = useState(false)
  const [muniOverSeconds, setMuniOverSeconds] = useState(8)
  const finishedRoundIdRef = useRef<number | null>(null)
  const openFinishedRound = () => {
    const roundId = finishedRoundIdRef.current
    clearActiveLiveCaddieRound()
    window.location.assign(roundId != null ? `/rounds/${roundId}` : '/rounds')
  }
  useEffect(() => {
    if (!muniRoundOver) { setMuniOverSeconds(8); return undefined }
    if (muniOverSeconds <= 0) { openFinishedRound(); return undefined }
    const timer = window.setTimeout(() => setMuniOverSeconds((seconds) => seconds - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [muniRoundOver, muniOverSeconds])
  useEffect(() => {
    if (!confirmEndRound) return undefined
    const timer = window.setTimeout(() => setConfirmEndRound(false), 6000)
    return () => window.clearTimeout(timer)
  }, [confirmEndRound])
  const endRound = () => {
    const wasPractice = Boolean(liveSnapshot?.practice) || loadActiveLiveCaddieRound()?.onCoursePractice === true
    clearActiveLiveCaddieRound()
    endLineup()
    // A practice session isn't a round: back to the bag, where its locked-in swings went.
    window.location.assign(wasPractice ? '/bag' : '/rounds')
  }
  const lastCaptureRoundIdRef = useRef(captureRoundId)
  const [teeCaptureProgress, setTeeCaptureProgress] = useState<TeeCaptureProgress | null>(null)
  const [fallbackApprovedKey, setFallbackApprovedKey] = useState<string | null>(null)
  const [captureRetryNonce, setCaptureRetryNonce] = useState(0)
  const [holeHeadingDegreesTrue, setHoleHeadingDegreesTrue] = useState<number | null>(null)
  const [show95, setShow95] = useState(false)
  const [showRiskTail, setShowRiskTail] = useState(false)
  const [showPracticeShots, setShowPracticeShots] = useState(false)
  const [inspectedAimOffset, setInspectedAimOffset] = useState<number | null>(null)
  const [armedClub, setArmedClub] = useState<string | null>(null)
  const [chipLabOn] = useState(() => isChipLabEnabled())
  const [armedChip, setArmedChip] = useState<{ shot: string; type: ChipType } | null>(null)
  // The player's own chips and part wedges (launch and spin per flight), from their rounds.
  const [hostShortGame, setPlayerShortGame] = useState<PlayerShortGame | null>(null)
  useEffect(() => {
    let alive = true
    void loadPlayerShortGame().then((fit) => { if (alive) setPlayerShortGame(fit) })
    return () => { alive = false }
  }, [])
  const playerShortGame = followedLinkedId ? linkedKit?.shortGame ?? null : hostShortGame
  const [chipAim, setChipAim] = useState<{ shot: string; type: ChipType; state: ChipAimState; message: string } | null>(null)
  // Clicking a club only previews it; Arm commits (fills, then aims in GSPro).
  const [previewClub, setPreviewClub] = useState<string | null>(null)
  const [armPhase, setArmPhase] = useState<'idle' | 'filling' | 'aiming' | 'armed'>('idle')
  const [muniNoticeOpen, setMuniNoticeOpen] = useState(() => !muniTestNoticeSeen())
  const closeMuniNotice = useCallback(() => { markMuniTestNoticeSeen(); setMuniNoticeOpen(false) }, [])
  const [aimResult, setAimResult] = useState<AimInGsproResult | null>(null)
  const [armedAimKey, setArmedAimKey] = useState<string | null>(null)
  // The aim line that was armed (yards off the club's centre line), so the page can mark it.
  const [armedAimOffsetYds, setArmedAimOffsetYds] = useState<number | null>(null)
  const latestAimOffsetRef = useRef<number | null>(null)
  const armTimerRef = useRef<number | null>(null)
  const armRunRef = useRef(0)
  // Live Caddie opens with nothing armed, so a club saved before a reload must not ride along
  // unseen onto the next shot (one arm state, 15 Dec).
  useEffect(() => { dropArmedClub() }, [])
  // Who locked in the club on the card: Looper by itself ("Every shot") or the player's own tap.
  const [lockedByLooper, setLockedByLooper] = useState(false)
  // The shot it locked in by itself, so a later change of its mind undoes only its own lock.
  const autoArmedRef = useRef<{ shotKey: string; club: string } | null>(null)
  // A club (and line) to arm once the screen shows it: a voice arm, or a club tapped on "Every shot".
  // Dropped with everything else on a new shot, so it can never arm the next one.
  const [armRequest, setArmRequest] = useState<{
    club: string | null
    /** Wait until this aim is the one on screen (undefined: whatever is shown). */
    aimOffsetYds?: number | null
    id: number
  } | null>(null)
  const resetArm = () => {
    setArmRequest(null)
    setLockedByLooper(false)
    autoArmedRef.current = null
    if (armTimerRef.current != null) window.clearTimeout(armTimerRef.current)
    armTimerRef.current = null
    armRunRef.current += 1 // drop any aim result still in flight
    setPreviewClub(null)
    setArmPhase('idle')
    setAimResult(null)
    setArmedAimKey(null)
    setArmedAimOffsetYds(null)
  }
  const lastShotKeyRef = useRef<string | null>(null)
  // On Course Practice: the hole GSPro's own screen shows (the companion reads the box at the top
  // right). GSPro's files only name a hole after a swing there, so while this is fresh it wins.
  const practiceScreenHoleRef = useRef<{ hole: number; at: number } | null>(null)
  const visualCaptureRef = useRef<BrowserGsproVisualCaptureConnection | null>(null)

  const selectedCourse = courseId === UNSELECTED_COURSE_ID ? null : getCourseCatalogEntry(courseId)
  // Map-area courses have no green package, but their 2-yd LiDAR covers the greens: build the same
  // 1-yd green grid here (Brian, 24 Nov, 3s Greenville: "no green map here").
  // tools/test-area-green-detail.mjs checks it against the packaged greens.
  const areaGreenDetail = useMemo(() => (
    selectedCourse?.packageKind === 'area' && hole && hole.holeNumber === holeNumber
      ? greenDetailFromTerrain(holeNumber, hole.terrain, greenRingsOf(hole.surfaces))
      : null
  ), [selectedCourse?.packageKind, hole, holeNumber])
  const greenDetail = packagedGreenDetail ?? areaGreenDetail
  // Holes from GSPro's course file (GSPro-only or a map area): ground the map
  // doesn't cover is unmapped, not trouble.
  const gsproOnlyCourse = selectedCourse?.source === 'gspro-only' || selectedCourse?.packageKind === 'area'
  // What to expect on a course with less than a full map, once per course (Brian, 28 Nov). Full maps say nothing.
  const fidelity = selectedCourse?.source === 'gspro-only' ? 'basic' : selectedCourse?.packageKind === 'area' ? 'area' : null
  const [fidelityOpen, setFidelityOpen] = useState<string | null>(null)
  // The note, once per browser (lib/whatsNew.ts). 14 Dec: arming, for new players too.
  // The player's saved course shots, for the count beside a locked-in club.
  const [hostCourseRecords, setCourseRecords] = useState<readonly RoundShotRecord[]>([])
  const [courseRecordsReady, setCourseRecordsReady] = useState(false)
  useEffect(() => {
    let active = true
    void import('../lib/roundHistoryData')
      .then((data) => data.loadCountedCourseRecords())
      .then((records) => { if (active) { setCourseRecords(records); setCourseRecordsReady(true) } })
      .catch(() => undefined)
    return () => { active = false }
  }, [])
  const courseRecords = followedLinkedId ? linkedKit?.courseRecords ?? [] : hostCourseRecords
  // What Looper plans with: range sessions plus course full swings, counted the same way (Brian, 9 Dec).
  // The bag of the sim Live Caddie is beside (lib/bagSim, 13 Dec): Muni picks from the Muni bag.
  const bagSim: BagSim = sim === 'muni' ? 'muni' : 'gspro'
  // A club with too few swings in this sim plans from the other sim's swings (lib/bagSim).
  const planningSessions = useMemo(() => {
    const inputs = planningInputsForSim(sessions, courseRecords, bagSim)
    // Borrowed swings are carried the way this sim flies them (muni/muniFlight).
    return sessionsAsSim(withCourseSessions(inputs.sessions, inputs.records, stockCarryLookup(inputs.sessions, quickBagPrior), quickBagPrior?.input.rescale?.kept ?? []), bagSim)
  }, [sessions, courseRecords, quickBagPrior, bagSim])
  // ?whatsnew=1 shows what's new, ?whatsnew=arm the arming note.
  const [whatsNewOpen, setWhatsNewOpen] = useState<WhatsNewNote | null>(() => (
    previewParam('whatsnew') === '1' ? 'new' : previewParam('whatsnew') === 'arm' ? 'arm' : whatsNewNote()))
  const closeWhatsNew = useCallback(() => {
    if (whatsNewOpen) markWhatsNewSeen(whatsNewOpen)
    setWhatsNewOpen(null)
  }, [whatsNewOpen])
  useEffect(() => {
    if (fidelity && selectedCourse && !seenOnce(`${COURSE_FIDELITY_SEEN_KEY}${selectedCourse.id}`)) setFidelityOpen(selectedCourse.id)
  }, [fidelity, selectedCourse])
  const closeFidelity = useCallback(() => {
    if (fidelityOpen) markSeen(`${COURSE_FIDELITY_SEEN_KEY}${fidelityOpen}`)
    setFidelityOpen(null)
  }, [fidelityOpen])

  // The Live Caddie page stays mounted while navigating. Start Round emits
  // several bootstrap events for the same Looper round, so reset ONLY when
  // the stable Looper round ID actually changes. GSPro's stale RoundID is not
  // an adequate identity for manual first-tee calibration.
  useEffect(() => {
    const onStartRound = (event: Event) => {
      const detail = (event as CustomEvent<LiveCaddieStartRoundDetail>).detail
      const id = detail?.round?.id
      if (!isNewLooperRoundForCapture(lastCaptureRoundIdRef.current, id)) return
      lastCaptureRoundIdRef.current = id
      triedProvisionalTeeNative.current.clear()
      triedShotHud.current.clear()
      setCaptureRoundId(id)
      setTeeCaptureProgress(null)
      setFallbackApprovedKey(null)
      setNativeObservations(null)
      setLiveSnapshot(null)
      setManualShotLie(null)
      setArmedClub(null)
      resetArm()
    }
    window.addEventListener(LIVE_CADDIE_START_ROUND_EVENT, onStartRound)
    return () => window.removeEventListener(LIVE_CADDIE_START_ROUND_EVENT, onStartRound)
  }, [])

  // ?drop=65 with no course picked on this site yet (a preview has its own memory): take one, so the
  // link works on its own. &course=briarwood asks for one by name; otherwise the first with a map.
  useEffect(() => {
    if ((previewDropYds() == null && !previewFromTee()) || courseId !== UNSELECTED_COURSE_ID) return
    const pick = () => {
      let wanted = ''
      try { wanted = (new URLSearchParams(window.location.search).get('course') ?? '').trim().toLowerCase() } catch { /* no address */ }
      const mapped = courseRegistry.filter((entry) => entry.source !== 'gspro-only')
      const course = (wanted ? mapped.find((entry) => entry.name.toLowerCase().includes(wanted)) : null) ?? mapped[0]
      if (course) setCourseId(course.id)
    }
    pick()
    window.addEventListener(COURSES_UPDATED_EVENT, pick)
    return () => window.removeEventListener(COURSES_UPDATED_EVENT, pick)
  }, [courseId])

  const courseIdRef = useRef(courseId)
  courseIdRef.current = courseId
  useEffect(() => {
    const onCourseSelected = (event: Event) => {
      const next = (event as CustomEvent<{ courseId?: CourseId }>).detail?.courseId ?? loadLastSelectedCourseId()
      if (next === courseIdRef.current) return
      setCourseId(next)
      setHoleNumber(1)
      setLiveSnapshot(null)
      setNativeObservations(null)
      setArmedClub(null)
      resetArm()
      lastShotKeyRef.current = null
    }
    window.addEventListener(COURSE_SELECTION_UPDATED_EVENT, onCourseSelected)
    return () => window.removeEventListener(COURSE_SELECTION_UPDATED_EVENT, onCourseSelected)
  // resetArm only touches refs and setters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Background discovery only. Existing browser data/visual connections remain
  // authoritative until companion data + capture parity has passed sim tests.
  useEffect(() => {
    let alive = true
    let pending = false
    // Every 3 s until GSPro or Muni is running, then every 8 s (20 Dec: opening Looper before the
    // sim showed "not connected" for up to a full wait).
    let simRunning = false
    let timer = 0
    const refresh = async () => {
      if (pending || !alive || document.hidden) return
      const pathname = window.location.pathname.endsWith('/')
        ? window.location.pathname.slice(0, -1)
        : window.location.pathname
      if (!['/live-caddie', '/caddie', '/dev/live-caddie'].includes(pathname)) return
      pending = true
      try {
        const status = await readLooperCompanionStatus(2000)
        simRunning = status != null && (status.muniRunning === true || status.gspro.status === 'connected')
        if (alive) setCompanionStatus(status)
      } catch {
        simRunning = false
        if (alive) setCompanionStatus(null)
      } finally {
        pending = false
      }
    }
    const loop = async () => {
      await refresh()
      if (alive) timer = window.setTimeout(() => { void loop() }, simRunning ? 8000 : 3000)
    }
    void loop()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [])

  useEffect(() => {
    const refreshSessions = () => setSessions(loadSavedSessions())
    const refreshBag = () => {
      refreshBagConfigState()
      setBagClubs([...activeBagClubIds])
    }
    window.addEventListener(SESSION_HISTORY_UPDATED_EVENT, refreshSessions)
    window.addEventListener(BAG_CONFIG_UPDATED_EVENT, refreshBag)
    window.addEventListener('storage', refreshSessions)
    window.addEventListener('storage', refreshBag)
    return () => {
      window.removeEventListener(SESSION_HISTORY_UPDATED_EVENT, refreshSessions)
      window.removeEventListener(BAG_CONFIG_UPDATED_EVENT, refreshBag)
      window.removeEventListener('storage', refreshSessions)
      window.removeEventListener('storage', refreshBag)
    }
  }, [])

  useEffect(() => {
    if (courseId !== UNSELECTED_COURSE_ID) saveLastSelectedCourseId(courseId)
  }, [courseId])

  useEffect(() => {
    const windConnection = connectToGsproWindObservation({
      onObservation: setWindObservation,
      onError: () => setWindObservation(null),
    })
    const lieConnection = connectToGsproLieObservation({
      onObservation: setLieObservation,
      onError: () => setLieObservation(null),
    })
    return () => {
      windConnection.disconnect()
      lieConnection.disconnect()
    }
  }, [])

  useEffect(() => () => {
    visualCaptureRef.current?.disconnect()
    visualCaptureRef.current = null
    nativeVisualRef.current?.disconnect()
    nativeVisualRef.current = null
  }, [])

  useEffect(() => {
    let active = true
    setHoleHeadingDegreesTrue(null)
    if (courseId === UNSELECTED_COURSE_ID) return () => { active = false }
    // With GSPro's course key: on map-area courses the heading comes from GSPro's course
    // file, and a lookup with no key could miss it, leaving every wind read unusable
    // (Cape Kidnappers and Grey Wolf: wind read on 87 shots, used on 0; Brian, 5 Dec).
    void loadCourseHoleHeadingDegreesTrue(courseId, holeNumber, gkdCourseKey).then((heading) => {
      if (active) setHoleHeadingDegreesTrue((current) => heading ?? current)
    })
    return () => {
      active = false
    }
  }, [courseId, holeNumber, gkdCourseKey])

  useEffect(() => {
    let active = true
    void prepareBrowserGsproCourseStateRuntime()
      .then((prepared) => {
        if (!active) return
        setLivePrepared(prepared)
        if (prepared) setLiveStatus('waiting')
      })
      .catch((error) => {
        if (!active) return
        // Beside Muni, GSPro's files aren't the feed: a failure here isn't a shot-feed error (12 Dec: red E2 all round).
        if (simRef.current === 'muni') return
        setLiveError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (sim !== 'gspro' || !livePrepared || courseId === UNSELECTED_COURSE_ID) return
    setLiveError(null)
    const connection = connectToBrowserGsproCourseState({
      onStatusChange: setLiveStatus,
      onError: (error) => setLiveError(error instanceof Error ? error.message : String(error)),
      onSnapshot: (snapshot) => {
        setLiveSnapshot(snapshot)
        // In practice the player can jump to another hole and GSPro's files still name the last
        // one hit on. The hole on GSPro's screen wins until a new shot says otherwise.
        const onScreen = practiceScreenHoleRef.current
        const screenHoleHolds = onScreen != null && Date.now() - onScreen.at < 45_000
          && onScreen.hole !== snapshot.holeNumber && snapshot.latestShotKey === lastShotKeyRef.current
        if (snapshot.holeNumber && snapshot.holeNumber !== holeNumber && !screenHoleHolds) {
          setHoleNumber(snapshot.holeNumber)
        }
        if (snapshot.latestShotKey) {
          if (lastShotKeyRef.current && lastShotKeyRef.current !== snapshot.latestShotKey) {
            setArmedClub(null)
            resetArm()
          }
          lastShotKeyRef.current = snapshot.latestShotKey
        }
      },
    })
    return () => connection.disconnect()
  }, [sim, livePrepared, connectionVersion, courseId, holeNumber])

  // Muni Golf: the companion's reading of Muni's round in progress, placed on the player's own load
  // of the same course (muniLiveState.ts). Same snapshot as GSPro's, so the rest of the page is shared.
  const holeNumberRef = useRef(holeNumber)
  holeNumberRef.current = holeNumber
  useEffect(() => {
    if (sim !== 'muni') return
    setLiveError(null)
    let windSent: string | null = null
    let roundSeen: string | null = null
    const connection = connectToMuniCourseState({
      onRoundOver: () => setMuniRoundOver(true),
      onStatusChange: setLiveStatus,
      onError: (error) => setLiveError(error instanceof Error ? error.message : String(error)),
      onCourse: (state) => {
        setMuniCourse(state)
        if (state.status === 'matched' && state.looperCourseId && state.looperCourseId !== courseIdRef.current) {
          saveLastSelectedCourseId(state.looperCourseId)
        }
      },
      onLive: (payload) => {
        // A good read ends an earlier feed error (it used to stay up for the whole round).
        setLiveError(null)
        const last = payload.lastShot as { hole_number?: unknown; shot_number?: unknown; distance_to_pin_after?: unknown } | null | undefined
        muniLastShotRef.current = payload.status === 'live' && last && typeof last.hole_number === 'number' && typeof last.shot_number === 'number'
          ? { hole: last.hole_number, shot: last.shot_number, toPinYds: typeof last.distance_to_pin_after === 'number' ? last.distance_to_pin_after : null }
          : null
        const conditions = muniConditions(payload)
        const rawLie = payload.status === 'live' ? muniRawLieForNextShot(payload) : null
        const seen = JSON.stringify([conditions, rawLie])
        if (seen !== roundSeen) {
          roundSeen = seen
          setMuniRound({ conditions, rawLie })
        }
        // Muni's wind for the round (the middle of its range): the card doesn't wait on a screen read.
        const wind = conditions?.wind
        const windKey = wind ? `${wind.speedMph}|${wind.fromDeg}` : null
        if (wind && windKey !== windSent) {
          windSent = windKey
          requestGsproWindRefresh({ status: 'READY', speedMph: wind.speedMph, directionDegrees: wind.fromDeg, convention: 'from', referenceFrame: 'compass' })
        }
      },
      onSnapshot: (snapshot) => {
        if (courseIdRef.current === UNSELECTED_COURSE_ID) return
        setMuniRoundOver(false)
        if (typeof snapshot.roundId === 'number') finishedRoundIdRef.current = snapshot.roundId
        setLiveSnapshot(snapshot)
        if (snapshot.holeNumber && snapshot.holeNumber !== holeNumberRef.current) setHoleNumber(snapshot.holeNumber)
        if (snapshot.latestShotKey) {
          if (lastShotKeyRef.current && lastShotKeyRef.current !== snapshot.latestShotKey) {
            setArmedClub(null)
            resetArm()
          }
          lastShotKeyRef.current = snapshot.latestShotKey
        }
      },
    })
    return () => connection.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim, connectionVersion])

  useEffect(() => {
    let active = true
    setLoadError(null)
    if (courseId === UNSELECTED_COURSE_ID) {
      setHole(null)
      return () => { active = false }
    }

    setHole(null)

    void loadCourseHoleGeometry(courseId, holeNumber)
      .then((loaded) => {
        if (!active) return
        setHole(loaded)
        // ?drop=65: look at a card without GSPro, the ball dropped that many yards short of the pin
        // on the tee's line. A live GSPro position replaces it as soon as one arrives.
        const dropYds = previewDropYds()
        const dropPin = loaded.markers.pin ?? defaultTarget(loaded)
        const teeToPin = pointDistance(loaded.markers.tee, dropPin)
        const dropped: CoursePointYds | null = dropYds != null && teeToPin > dropYds
          ? [dropPin[0] + (loaded.markers.tee[0] - dropPin[0]) * (dropYds / teeToPin),
            dropPin[1] + (loaded.markers.tee[1] - dropPin[1]) * (dropYds / teeToPin)]
          : null
        setBall(dropped ?? loaded.markers.tee)
        // A dropped ball is going at the pin, not at the tee shot's landing area.
        setTarget(dropped ? chooseLiveLandingTarget(loaded, dropped, dropPin) : defaultTarget(loaded))
      })
      .catch((error) => {
        if (!active) return
        setLoadError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      active = false
    }
  }, [courseId, holeNumber, captureRoundId])

  // GSPro's penalty areas and OB for this hole, through the course registration.
  // Keyed by course|hole; the GSPro key arrives with the live round, so the
  // effect also re-runs once it's known.
  useEffect(() => {
    if (!rawHole || !(isNativePositionsEnabled() || courseUsesGsproHoles(courseId))) {
      setGkdOverlay(null)
      return
    }
    const key = `${rawHole.courseId}|${rawHole.holeNumber}`
    let alive = true
    void nativeCourseContextForLive(courseId, gkdCourseKey)
      .then((context) => {
        if (!alive) return
        if (!context) {
          setYardFactor(null)
          setGkdOverlay(null)
          return
        }
        // The map first in GSPro's yards; this runs again with the hole in them. Beside Muni the ball
        // comes from Muni's own match to the map, so the map stays as it is.
        const factor = sim === 'muni' || !context.registration.inGsproYards ? 1 : gsproYardFactor(context.registration, rawHole.holeNumber)
        const registration = sim === 'muni' ? { ...context.registration, inGsproYards: false } : context.registration
        if (factor !== holeFactor) {
          setYardFactor({ key: `${courseId}|${rawHole.holeNumber}`, factor })
          return
        }
        // Greens and pins are shared by every layout of the scene: use the active one.
        // Anchor the green first, so island-green cut-outs follow GSPro's green.
        const anchor = anchorGreenToGkd(rawHole, context.layout, registration)
        const anchoredHole = anchor.surfaces ? { ...rawHole, surfaces: anchor.surfaces } : rawHole
        const layout = layoutWithHazards(context.layouts.map((l) => l.layout))
        const hazards = layout
          ? gkdHazardSurfaces(layout, registration, anchoredHole)
          : { surfaces: [], summary: { penaltyAreas: 0, innerOob: 0, obMode: null, obOnHole: false } }
        const placed = registrationForHole(context.registration, rawHole.holeNumber)
        // The same course file gives the hole's true heading: fill it in if the
        // heading lookup came back empty, so GSPro's compass wind can be used.
        const nativeHeading = context.registration.holes[String(rawHole.holeNumber)]?.headingDegreesTrue
        if (courseUsesGsproHoles(courseId) && typeof nativeHeading === 'number' && Number.isFinite(nativeHeading)) {
          setHoleHeadingDegreesTrue((current) => current ?? nativeHeading)
        }
        setGkdOverlay({
          key,
          source: rawHole,
          sceneRotationDeg: placed.rotationDeg ?? 0,
          sceneMirrored: placed.mirrored === true,
          hazardSurfaces: hazards.surfaces,
          hazardSummary: hazards.summary,
          anchoredSurfaces: anchor.surfaces,
          anchoredGreen: anchor.green,
          greenSummary: anchor.summary,
        })
      })
      .catch(() => undefined)
    return () => { alive = false }
  }, [rawHole, courseId, gkdCourseKey, holeFactor, sim])

  // Preserve production's detailed green terrain loading and exact-pin
  // approach targeting; do not assert exact targeting from provisional frames.
  useEffect(() => {
    let active = true
    setGreenDetail(null)
    // GSPro-only and map-area courses have no packaged green slopes.
    if (!selectedCourse || selectedCourse.source === 'gspro-only' || selectedCourse.packageKind === 'area') {
      return () => { active = false }
    }
    void loadCourseGreenDetail(selectedCourse.slug, holeNumber)
      .then(detail => { if (active) setGreenDetail(detail) })
      .catch(error => {
        if (active) console.warn('[Live Caddie] Green detail unavailable.', error)
      })
    return () => { active = false }
  }, [selectedCourse?.slug, holeNumber])

  const teeCaptureKey = firstTeeCaptureKey(captureRoundId, courseId, holeNumber)
  const teeCaptureStatus = captureStatusForKey(teeCaptureProgress, teeCaptureKey)
  const retryTeeCapture = () => {
    triedProvisionalTeeNative.current.delete(teeCaptureKey)
    setNativeObservations(null)
    setTeeCaptureProgress(null)
    setFallbackApprovedKey(null)
    setCaptureRetryNonce(value => value + 1)
  }

  // A single, bounded native observation is read for each Looper *round* and
  // hole, regardless of stale/unknown GSPro RoundID. A cancelled fetch must
  // not burn the sole attempt. An explicit retry does not enable polling.
  useEffect(() => {
    if (!hole || !liveSnapshot || liveSnapshot.holeNumber !== holeNumber
      || liveSnapshot.teePlacement !== 'provisional'
      || liveSnapshot.nextShotNumber !== 1
      || sim !== 'gspro'
      || companionStatus?.gspro.status !== 'connected'
      || nativeVisualActive
      // Someone else is on the tee: GSPro's minimap shows their ball. Take the one read on your turn.
      || (liveSnapshot.multiplayer?.turn === 'other' && !liveSnapshot.multiplayer.followKey)) return
    const key = teeCaptureKey
    if (triedProvisionalTeeNative.current.has(key)) return
    triedProvisionalTeeNative.current.add(key)
    let cancelled = false
    let pending = true
    setTeeCaptureProgress({ key, status: 'capturing' })
    void readLooperCompanionObservations(45000)
      .then(obs => {
        if (cancelled) return
        setNativeObservations(obs)
        publishOneShotCompanionHud(obs)
        setTeeCaptureProgress({
          key, status: obs.status === 'ready' ? 'complete' : 'failed',
          note: obs.status === 'ready' ? undefined : 'Companion could not read the GSPro minimap.',
        })
      })
      .catch(error => {
        if (!cancelled) setTeeCaptureProgress({
          key, status: 'failed',
          note: error instanceof Error ? error.message : 'Native tee capture failed.',
        })
      })
      .finally(() => { pending = false })
    return () => {
      cancelled = true
      if (pending) triedProvisionalTeeNative.current.delete(key)
    }
  }, [
    hole, courseId, holeNumber, liveSnapshot?.holeNumber,
    liveSnapshot?.nextShotNumber, liveSnapshot?.teePlacement,
    companionStatus?.gspro.status, nativeVisualActive,
    teeCaptureKey, captureRetryNonce, liveSnapshot?.multiplayer?.turn, sim,
  ])

  // Wind and lie for every other shot. The tee capture above only runs for a
  // provisional first tee, so after shot 1 (and on tees placed by native
  // positions) nothing refreshed wind or lie unless the golfer started the
  // 16-second polling or browser visuals. Read the companion HUD once per
  // shot, a few seconds after GSPro moves on so the HUD shows the new lie.
  const hudShotNumber = liveSnapshot?.nextShotNumber ?? null
  useEffect(() => {
    if (!liveSnapshot || liveSnapshot.holeNumber !== holeNumber || hudShotNumber == null
      || sim !== 'gspro'
      || companionStatus?.gspro.status !== 'connected'
      || nativeVisualActive || visualCaptureStatus === 'connected') return
    // The provisional first-tee capture above covers that case.
    if (liveSnapshot.teePlacement === 'provisional' && hudShotNumber === 1) return
    const key = `${captureRoundId ?? 'round'}|${courseId}|${holeNumber}|${hudShotNumber}`
    if (triedShotHud.current.has(key)) return
    triedShotHud.current.add(key)
    // GSPro may still be on the previous green, scorecard or flyover when the
    // next tee or shot is detected, so retry a few times until wind reads.
    const MAX_ATTEMPTS = 5
    let cancelled = false
    let done = false
    let timer: number | null = null
    const attempt = (n: number) => {
      timer = null
      void readLooperCompanionObservations(45000)
        .then(obs => {
          if (cancelled) return
          const published = publishOneShotCompanionHud(obs)
          if (published.wind) done = true
          else if (n < MAX_ATTEMPTS) timer = window.setTimeout(() => attempt(n + 1), 4000)
          else done = true
        })
        .catch(error => {
          console.warn('[Live Caddie] Companion wind/lie read failed.', error)
          if (!cancelled && n < MAX_ATTEMPTS) timer = window.setTimeout(() => attempt(n + 1), 4000)
        })
    }
    timer = window.setTimeout(() => attempt(1), hudShotNumber === 1 ? 2500 : 3000)
    return () => {
      cancelled = true
      if (timer != null) window.clearTimeout(timer)
      // Interrupted before wind was read: allow the next render to try again.
      if (!done) triedShotHud.current.delete(key)
    }
  }, [
    liveSnapshot?.holeNumber, liveSnapshot?.teePlacement, holeNumber, hudShotNumber,
    companionStatus?.gspro.status, nativeVisualActive, visualCaptureStatus, captureRoundId, courseId, sim,
  ])

  // The ball and pin plus a native waypoint scale produce a STRAIGHT distance,
  // not an absolute tee X or Y. Never use screenshot left/right framing as a
  // geospatial measurement; mirror/rotation/cropping remain unproven.
  const nativeProvisionalTee = useMemo(() => {
    if (!hole || !liveSnapshot || liveSnapshot.teePlacement !== 'provisional'
      || liveSnapshot.holeNumber !== hole.holeNumber
      || liveSnapshot.nextShotNumber !== 1
      || !nativeObservations || nativeObservations.status !== 'ready'
      || nativeObservations.gspro?.status !== 'connected'
      || nativeObservations.gspro.window?.minimized !== false) return null
    const seenAt = Date.parse(nativeObservations.observedAt ?? '')
    if (!Number.isFinite(seenAt) || Math.abs(Date.now()-seenAt)>30000) return null
    const shot = nativeObservations.structured?.shot
    // A completed Greywolf record left in currentRound.dat overnight must not
    // stop a user who explicitly armed FarmLinks H1 from reading CURRENT pixels.
    // Conversely, reject fresh contradictory GSPro course evidence.
    const isManuallyArmedHoleOne = hole.holeNumber === 1 && liveSnapshot.roundId == null
    const staleOldRecord = shot?.status === 'stale'
      && (nativeObservations.structured?.fileAgeMs ?? 0) > 5 * 60_000
    const seenCourse = shot?.courseKey ? resolveCourseIdFromGsproName(shot.courseKey) : null
    if (seenCourse && seenCourse !== courseId
      && !(isManuallyArmedHoleOne && staleOldRecord)) return null
    const nativeHasThisTee = shot?.kind === 'pre_shot'
      && shot?.status === 'ready'
      && shot.holeNumber === hole.holeNumber && shot.shotNumber === 1
    // Only the fresh captured native minimap supplies the distance here; no
    // world position or physical shot identity is taken from a stale record.
    if (!nativeHasThisTee && !isManuallyArmedHoleOne) return null
    const mini = nativeObservations.minimap
    const roiHeight = mini?.minimapRoiWindowPixels?.[3]
    if (!mini?.ballPixel || !Number.isFinite(roiHeight) || roiHeight! <= 0
      || mini.ballPixel.y < roiHeight! * 0.70) return null
    const rulerDistance = readTeeBallPinDistanceYds({
      ballPixel: mini.ballPixel, pinPixel: mini.pinPixel,
      yardsPerPixel: mini.scale?.yardsPerPixel,
      waypointCount: mini.scale?.waypointCount,
      scaleStatus: mini.scale?.status, markerStatus: mini.status,
    })
    // GSPro's own player box ("Shot 1  492.6 YDS") is exact; the ruler is
    // pixel-measured (FarmLinks H1: 497 vs 492.6).
    const hud = nativeObservations.ocr?.hud
    const hudYds = hud?.status === 'READY' && hud.shotNumber === 1 && hud.distanceToPinYds != null
      && hud.distanceToPinYds > 45 ? hud.distanceToPinYds : null
    if (rulerDistance == null && hudYds == null) return null
    const distance = hudYds ?? refineTeeDistanceWithLayout(
      rulerDistance!, liveSnapshot.gsproLayoutTee, hole.holeNumber, hole.par,
    ).distanceYds
    // Use the real imported OSM tee *polygon* when it is uniquely consistent
    // with the live GSPro ruler; only if not, project along the approximate
    // route-start-to-green axis. White remains White, not permanently Tee 3.
    const matched = matchProvisionalOsmTeeByDistance(hole, distance)
    return matched ? {
      status: 'provisional' as const,
      point: matched.candidate.coursePoint,
      source: 'distance-matched-osm-tee' as const,
      uncertaintyRadiusYds: 25,
      distanceInputYds: distance,
      adjustmentYds: 0,
      note: 'GSPro live multi-waypoint ruler suggests mapped ' +
        (matched.candidate.teeSet ?? 'OSM tee') + ' (' +
        matched.residualYds.toFixed(1) +
        ' yd from OSM green-center distance); tee label, actual pin and hazards are unverified.',
      usableForExactHazardCarry: false as const,
      authorizesNativeAim: false as const,
      locksTeeCalibration: false as const,
    } : estimateProvisionalTee(hole, distance)
  }, [hole, liveSnapshot, nativeObservations, courseId])

  // One pre-shot tee is authoritative for BOTH on-map ball placement AND
  // displayed distance. The browser's manual Shot 1 snapshot may still hold
  // the older 572-yard route anchor. Never let that stale estimate overwrite
  // a successful native two-waypoint tee measurement.
  const savedPreShotTee = liveSnapshot?.holeNumber === holeNumber
    && liveSnapshot.nextShotNumber === 1
    && liveSnapshot.teePlacement === 'provisional'
    ? loadLiveTeeSessionAnchor(loadActiveLiveCaddieRound(), holeNumber)
    : null
  const firstTeeDisplay = resolveLiveFirstTeeDisplay(
    liveSnapshot, holeNumber,
    nativeProvisionalTee?.status === 'provisional' && nativeProvisionalTee.distanceInputYds != null
      ? {
          point: nativeProvisionalTee.point,
          distanceYds: nativeProvisionalTee.distanceInputYds,
          uncertaintyYds: nativeProvisionalTee.uncertaintyRadiusYds,
          source: nativeProvisionalTee.source,
        }
      : null,
    savedPreShotTee ? {
      point: savedPreShotTee.point,
      distanceYds: savedPreShotTee.measuredStraightToPinYds,
      uncertaintyYds: savedPreShotTee.uncertaintyRadiusYds,
      source: savedPreShotTee.source,
    } : null,
  )
  const measuredPreShotTee = firstTeeDisplay.measured
  const activeRoundForCapture = loadActiveLiveCaddieRound()
  const waitingForNewRoundSnapshot = activeRoundForCapture?.id === captureRoundId
    && activeRoundForCapture.phase === 'armed'
    && activeRoundForCapture.courseId === courseId
    && holeNumber === 1
    && (!liveSnapshot || liveSnapshot.holeNumber !== holeNumber)
  const holdFirstTeeRecommendation = waitingForNewRoundSnapshot
    || shouldHoldUnmatchedTeeRecommendation({
      matchesCurrentHole: liveSnapshot?.holeNumber === holeNumber,
      nextShotNumber: liveSnapshot?.nextShotNumber ?? null,
      teePlacement: liveSnapshot?.teePlacement,
      calibrated: measuredPreShotTee !== null,
      fallbackApproved: fallbackApprovedKey === teeCaptureKey,
    })

  useEffect(() => {
    if (nativeProvisionalTee?.status !== 'provisional') return
    const round = loadActiveLiveCaddieRound()
    // Save a per-round, source-labeled assumption only. Never upgrade a
    // measured distance into an absolute confirmed tee or permanent cache.
    if (round?.courseId === courseId && hole
      && nativeProvisionalTee.distanceInputYds != null) {
      saveLiveTeeSessionAnchor(round, {
        holeNumber: hole.holeNumber,
        point: nativeProvisionalTee.point,
        source: nativeProvisionalTee.source === 'distance-matched-osm-tee'
          ? 'native-distance-matched-osm-tee'
          : 'native-distance-route-estimate',
        measuredStraightToPinYds: nativeProvisionalTee.distanceInputYds,
        uncertaintyRadiusYds: nativeProvisionalTee.uncertaintyRadiusYds,
      })
    }
    // Do not also setBall/setTarget here. The single Shot 1 authority effect
    // below owns BOTH together. Two competing target calculations used to
    // repeatedly cancel and restart the expensive decision worker.
  }, [nativeProvisionalTee, hole, courseId])

  const liveMatchesHole = Boolean(liveSnapshot?.holeNumber === holeNumber)
  // Whose turn, with others in the round (multiplayer phase 1). Looper follows this account's ball
  // and waits while someone else is up: GSPro's screen (lie box, player box, minimap) then shows
  // their ball, so it isn't read and Auto Aim doesn't click. Solo: none of this, as before.
  // ?players=2 to 4 shows made-up players, for the layout.
  const [demoPlayers] = useState(() => demoTurnPlayers(typeof window === 'undefined' ? null : demoPlayerCount(window.location.search)))
  const roundPlayers = liveSnapshot?.multiplayer ?? null
  const turnPlayers = useMemo(() => roundPlayers
    ? colorPlayers(roundPlayers.players.map((player) => ({ id: player.key, name: player.name ?? 'Player', kind: player.host ? 'you' as const : player.linkedUserId ? 'linked' as const : 'guest' as const })))
    : demoPlayers, [roundPlayers, demoPlayers])
  // A tap on a player says it's their turn, until GSPro's turn moves on.
  // Any shot by anyone moves the turn on, so a tap or a box read never outlives the shot after it
  // (Brian, 9 Dec: it stayed on Miranda after her tee shot).
  const roundShotCount = roundPlayers?.players.reduce((sum, player) => sum + player.shots, 0) ?? 0
  const turnKey = turnKeyOf(roundPlayers, holeNumber, liveSnapshot?.latestShotKey ?? null)
  const [upOverride, setUpOverride] = useState<{ id: string; turnKey: string } | null>(null)
  const multiplayer = roundPlayers != null || turnPlayers.length > 1
  const hostPlayer = turnPlayers.find((player) => player.kind === 'you') ?? null
  // GSPro's player box always shows whoever is up; the round file only says so when its next shot
  // names a player (on Brian's sim it doesn't: "cur none"), and not before a player's first shot
  // (Brian, 9 Dec: Miranda on the tee while Looper showed his shot 2). A fresh box read, taken after
  // the latest shot landed, settles whose turn it is.
  const lastShotSeen = useRef<{ key: string | null; at: number }>({ key: null, at: 0 })
  const boxNamedRef = useRef<{ turnKey: string; key: string } | null>(null)
  if (lastShotSeen.current.key !== turnKey) {
    lastShotSeen.current = { key: turnKey, at: Date.now() }
  }
  const boxRead = nativeObservations?.ocr?.hud
  const boxAt = Date.parse(nativeObservations?.observedAt ?? '')
  // Off the green only: near and on the green the box reads short distances unevenly.
  const boxYds = liveMatchesHole && boxRead?.status === 'READY' && boxRead.distanceToPinYds != null && boxRead.distanceToPinYds > 30
    && Number.isFinite(boxAt) && Date.now() - boxAt < 45_000 && boxAt > lastShotSeen.current.at + 4_000
    ? boxRead.distanceToPinYds : null
  const ownBallYds = liveMatchesHole && liveSnapshot?.nextShotNumber !== 1 ? liveSnapshot?.distanceToPinYds ?? null : null
  // GSPro's Player.log, or golf's order from where the balls lie, already said whose turn it is: the box is
  // only a backup (right after a shot it can still show the player who just hit).
  const turnFromLog = roundPlayers?.turnSource != null
  const boxTurn = boxYds != null && !turnFromLog ? turnFromPlayerBox(roundPlayers, boxYds, holeNumber, ownBallYds) : null
  // Everyone on the same tee, nobody hit yet: the box's distance is the same for all, so honors says
  // who's first (lowest score on the hole before; a tie keeps the order from that tee). Brian, 9 Dec.
  // Once the box has named someone it holds until the next shot: one missed read isn't a new turn.
  if (boxTurn?.kind === 'player') boxNamedRef.current = { turnKey, key: boxTurn.key }
  const boxNamed = !turnFromLog && boxNamedRef.current?.turnKey === turnKey ? boxNamedRef.current.key : null
  const boxUpKey = boxNamed != null ? boxNamed
    : roundPlayers?.turn === 'unknown' ? honorsUp(roundPlayers, holeNumber) : null
  const [boxMeKey, setBoxMeKey] = useState<string | null>(null)
  const [, setTurnClock] = useState(0)
  const boxSaysNotYou = boxTurn?.kind === 'not-you' && boxMeKey !== turnKey
  const upPlayerId = upOverride?.turnKey === turnKey ? upOverride.id
    : boxUpKey ?? (roundPlayers ? (roundPlayers.turn === 'unknown' ? hostPlayer?.id ?? roundPlayers.upKey : roundPlayers.upKey)
      : null)
  const upPlayer = multiplayer
    ? turnPlayers.find((player) => player.id === upPlayerId) ?? (roundPlayers ? null : turnPlayers[0])
    : null
  // Tell the round reader who is up when a tap or the player box says so, so a linked player's ball
  // and bag are followed (and yours again on "It's me").
  const hintKey = roundPlayers && upPlayer && upPlayer.id !== roundPlayers.upKey ? upPlayer.id : null
  const hintBy = upOverride?.turnKey === turnKey ? 'tap' : boxNamed != null ? 'box' : 'honors'
  useEffect(() => {
    setUpPlayerHint(hintKey ? { key: hintKey, shots: roundShotCount, by: hintBy } : null)
  }, [hintKey, roundShotCount, hintBy])
  // Right after any shot with others in the round, whose turn it is waits for the player box (Brian,
  // 9 Dec: "worked the shot out first, then found Miranda; that's backwards"). The box is read a few
  // seconds after the ball lands (below); until then the card says it's checking and Auto Aim waits.
  const turnPending = roundPlayers != null && boxYds == null && upOverride?.turnKey !== turnKey
    && lastShotSeen.current.at > 0 && Date.now() - lastShotSeen.current.at < 25_000
    && roundPlayers.turn === 'unknown' && honorsUp(roundPlayers, holeNumber) == null
  // The log says it isn't you but not who (the first tee, before everyone has hit).
  const logSaysNotYou = turnFromLog && roundPlayers?.turn === 'other' && roundPlayers.upKey == null
  const someoneElseUp = (upPlayer != null && upPlayer.kind === 'guest') || ((boxSaysNotYou || logSaysNotYou) && upPlayer?.kind !== 'guest')
  // Who to name on the waiting line when the box says it isn't you but not who (one other player: them).
  const waitingName = upPlayer?.kind === 'guest' ? upPlayer.name
    : turnPlayers.filter((player) => player.kind === 'guest').length === 1
      ? turnPlayers.find((player) => player.kind === 'guest')!.name : 'Someone else'
  const askWhichPlayer = roundPlayers?.askWhichPlayer === true
  // "Which one is you?" on Live Caddie: the same claim Rounds uses (gspro_players), so this round's
  // saved shots and every later round on this sim know too.
  const claimRoundPlayer = async (key: string) => {
    const player = roundPlayers?.players.find((candidate) => candidate.key === key)
    const user = await getCurrentLooperUser().catch(() => null)
    if (!player || !user) return
    await savePlayerVerdicts(user.id, [{ player: { key: player.key, name: player.name }, verdict: 'mine' }])
      .catch((error) => console.warn('[Live Caddie] could not save which player is you', error))
  }
  // This account's GSPro players, fresh from the cloud, before the round is read with them
  // (multiplayer: which ball is yours). The round follow reads them again when they arrive.
  useEffect(() => {
    if (!multiplayerOn()) return undefined
    let active = true
    void getCurrentLooperUser()
      .then((user) => (user ? loadPlayerClaims(user.id) : null))
      .then((claims) => {
        if (active && claims) window.dispatchEvent(new Event(GSPRO_PLAYER_EVENT))
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [])
  const someoneElseUpRef = useRef(false)
  someoneElseUpRef.current = someoneElseUp
  const newestShotRef = useRef<TakeBackShot | null>(null)
  newestShotRef.current = liveSnapshot?.mulligan?.newest ?? null
  // With others in the round and GSPro not saying whose turn it is (a tee, if its next shot has no
  // name), a click could move someone else's aim: Auto Aim waits until you tap your name.
  const turnUncertainRef = useRef(false)
  const turnUncertain = turnPending || (roundPlayers != null && roundPlayers.turn === 'unknown' && boxUpKey == null
    && !(upOverride?.turnKey === turnKey && upOverride.id === hostPlayer?.id))
  turnUncertainRef.current = turnUncertain
  // Read the player box soon after any shot, not on the 16 s cycle: about when GSPro has moved on.
  useEffect(() => {
    if (!roundPlayers) return
    const reads = [4_500, 9_000, 15_000].map((ms) => window.setTimeout(() => nativeVisualRef.current?.refreshNow(), ms))
    // And look again when the wait runs out, so the card doesn't sit on "checking".
    const done = window.setTimeout(() => setTurnClock((value) => value + 1), 25_500)
    return () => { reads.forEach((id) => window.clearTimeout(id)); window.clearTimeout(done) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnKey])
  const provisionalTeeRadiusYds = liveMatchesHole && liveSnapshot?.teePlacement === 'provisional'
    && liveSnapshot.nextShotNumber === 1
    ? measuredPreShotTee?.uncertaintyYds ?? liveSnapshot.teeUncertaintyYds ?? 50
    : null
  // GSPro's own "Shot 1  492.6 YDS" before the first shot (companion HUD read).
  const hudReading = nativeObservations?.ocr?.hud?.status === 'READY'
    && Math.abs(Date.now() - Date.parse(nativeObservations.observedAt ?? '')) < 45_000
    ? nativeObservations.ocr.hud : null
  // On-course practice (22 Dec): the sim puts the ball back where the last shot was hit from, or the
  // player drops it. Its shots are numbered their own way, so "shot 1" there needn't be a tee shot.
  const practiceOn = liveMatchesHole && liveSnapshot?.practice != null
  // Picked "On Course Practice" at the start (Brian, 22 Dec): Looper knows before the first swing.
  // GSPro's own mark on each shot still decides what counts as a round.
  const [practiceDeclared] = useState(() => coursePracticeOn() && loadActiveLiveCaddieRound()?.onCoursePractice === true)
  const practiceShown = practiceOn || practiceDeclared
  // Before the first swing GSPro writes nothing at all in practice: no hole, no ball (Brian's sim
  // test, 22 Dec: "I moved the ball to start and it doesn't know it and isn't looking for it").
  // So with practice picked at the start, Looper watches GSPro's screen from the off, the hole is
  // the player's to pick, and the ball goes to the measured yardage on the tee's line to the pin.
  const practiceEarly = practiceDeclared && !practiceOn && sim !== 'muni'
  const practiceActive = practiceOn || practiceEarly
  // A ball dropped somewhere new in practice (sim test, 22 Dec): GSPro writes nothing about it
  // until a shot is hit from there. What changes at once is the yardage on GSPro's own screen. So
  // the ball is moved to that yardage from the pin, on the line it was already on: the distance is
  // right, the side of the hole is a guess until one shot is hit there (then GSPro's record says).
  // From the companion's read of the screen when two reads agree, or from the player's own number.
  const practiceSpotKey = practiceOn && liveSnapshot ? `${holeNumber}|${liveSnapshot.latestShotKey ?? 'none'}`
    : practiceEarly ? `${holeNumber}|before-first-swing` : null
  const [practiceMove, setPracticeMove] = useState<{ key: string; yds: number; from: 'gspro-screen' | 'gspro-minimap' } | null>(null)
  const practiceMoveYds = practiceMove && practiceMove.key === practiceSpotKey ? practiceMove.yds : null
  // A ball on a spot, not on a tee: GSPro says so after a swing; before one, a moved ball is one too.
  const practiceSpot = (liveMatchesHole && liveSnapshot?.practice?.ball === 'spot') || (practiceEarly && practiceMoveYds != null)
  const practiceEarlyTeeYds = practiceEarly && hole
    ? pointDistance(hole.markers.tee, hole.markers.pin ?? defaultTarget(hole)) : null
  const practiceSpotYds = practiceOn ? liveSnapshot?.distanceToPinYds ?? null
    : practiceEarly ? (liveMatchesHole ? liveSnapshot?.distanceToPinYds ?? null : null) ?? practiceEarlyTeeYds
      : null
  // Where the yardage on GSPro's screen is read from. In On Course Practice the box at the top left
  // (name, shot, yards) isn't shown (Brian, 22 Dec), but the minimap is the same as in a round. The
  // minimap is turned so the pin is straight above the ball, so its two dots give the DISTANCE once
  // the map's scale is known (from its yardage markers), and say nothing about which side of the
  // hole the ball is on. The box is exact when it is there; the minimap is good to about 1%.
  const practiceScreenFresh = practiceActive && nativeObservations != null
    && Math.abs(Date.now() - Date.parse(nativeObservations.observedAt ?? '')) < 30_000
  // ...and GSPro's practice screen has its own: the tag over the pin (yards; feet on the green) and
  // the hole box at the top right. A newer companion reads both (Brian's frames of 22 Dec).
  const practiceRead = practiceScreenFresh ? nativeObservations?.ocr?.practice ?? null : null
  const practiceTagYds = practiceRead?.status === 'READY' && practiceRead.distanceToPinYds != null
    && practiceRead.distanceToPinYds > 0 ? practiceRead.distanceToPinYds : null
  const practiceBoxYds = practiceActive && hudReading?.distanceToPinYds != null && hudReading.distanceToPinYds > 0
    ? hudReading.distanceToPinYds : practiceActive ? practiceTagYds : null
  const practiceMapYds = practiceScreenFresh ? practiceMinimapYds(nativeObservations?.minimap) : null
  const practiceHudYds = practiceBoxYds ?? practiceMapYds
  const practiceHudFrom: 'gspro-screen' | 'gspro-minimap' = practiceBoxYds != null ? 'gspro-screen' : 'gspro-minimap'
  // How far apart two yardages must be to count as a different spot: the box is exact, the map isn't.
  // The tag is whole yards (inches on the green); a number taken from the aim tag is the least sure.
  const practiceHudSlackYds = practiceBoxYds == null ? Math.max(6, (practiceHudYds ?? 0) * 0.05)
    : practiceBoxYds === practiceTagYds && practiceRead?.distanceFrom === 'aim-tag-on-pin' ? 6
      : practiceBoxYds === practiceTagYds && practiceRead?.distanceUnit === 'feet' ? 1.5 : 3
  const practiceHudAt = nativeObservations?.observedAt ?? null
  const practiceHudSeenRef = useRef<{ key: string; yds: number; at: string | null } | null>(null)
  const practiceSpotSinceRef = useRef<{ key: string | null; at: number }>({ key: null, at: 0 })
  // The Refresh button: the player asked, so the next look at GSPro's screen is taken at its word
  // (no waiting for a second look to agree) and they are told what it found.
  // The hole, off GSPro's screen: read, never picked. Two looks in a row must agree.
  const practiceScreenHole = practiceDeclared && sim !== 'muni' ? practiceRead?.holeNumber ?? null : null
  const practiceScreenHoleSeenRef = useRef<{ hole: number; at: string | null } | null>(null)
  useEffect(() => {
    if (practiceScreenHole == null) return
    const before = practiceScreenHoleSeenRef.current
    practiceScreenHoleSeenRef.current = { hole: practiceScreenHole, at: practiceHudAt }
    if (!before || before.hole !== practiceScreenHole || before.at === practiceHudAt) return
    practiceScreenHoleRef.current = { hole: practiceScreenHole, at: Date.now() }
    if (practiceScreenHole !== holeNumber) {
      setPracticeMove(null)
      setHoleNumber(practiceScreenHole)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [practiceScreenHole, practiceHudAt])
  const [practiceRefresh, setPracticeRefresh] = useState<{ state: 'reading' | 'none' | 'same'; askedAt: string | null; yds?: number } | null>(null)
  useEffect(() => {
    if (!practiceRefresh) return undefined
    // What a Refresh found is news for a few seconds, not a standing notice: it stayed up after the
    // next shot, when GSPro's record had the yardage right (Brian, 22 Dec: "it still throws the error").
    if (practiceRefresh.state !== 'reading') {
      const fade = window.setTimeout(() => setPracticeRefresh(null), 8000)
      return () => window.clearTimeout(fade)
    }
    const giveUp = window.setTimeout(() => setPracticeRefresh((now) => (now?.state === 'reading' ? { state: 'none', askedAt: null } : now)), 12_000)
    return () => window.clearTimeout(giveUp)
  }, [practiceRefresh])
  // A new shot or a new hole: whatever the last Refresh said is about somewhere else.
  useEffect(() => { setPracticeRefresh(null) }, [practiceSpotKey])
  useEffect(() => {
    if (practiceSpotSinceRef.current.key !== practiceSpotKey) practiceSpotSinceRef.current = { key: practiceSpotKey, at: Date.now() }
    const asked = practiceRefresh?.state === 'reading' && practiceHudAt != null && practiceHudAt !== practiceRefresh.askedAt
    if (asked && practiceSpotKey && practiceSpotYds != null) {
      if (practiceHudYds == null) { setPracticeRefresh({ state: 'none', askedAt: null }); return }
      practiceHudSeenRef.current = { key: practiceSpotKey, yds: practiceHudYds, at: practiceHudAt }
      const shownNow = practiceMoveYds ?? practiceSpotYds
      if (Math.abs(practiceHudYds - shownNow) < practiceHudSlackYds) { setPracticeRefresh({ state: 'same', askedAt: null, yds: practiceHudYds }); return }
      setPracticeRefresh(null)
      setPracticeMove(Math.abs(practiceHudYds - practiceSpotYds) < practiceHudSlackYds
        ? null : { key: practiceSpotKey, yds: practiceHudYds, from: practiceHudFrom })
      return
    }
    if (!practiceSpotKey || practiceHudYds == null || practiceSpotYds == null) { practiceHudSeenRef.current = null; return }
    const before = practiceHudSeenRef.current
    practiceHudSeenRef.current = { key: practiceSpotKey, yds: practiceHudYds, at: practiceHudAt }
    // Right after a shot GSPro's screen still shows the ball that was just hit: wait for it to settle.
    if (Date.now() - practiceSpotSinceRef.current.at < 12_000) return
    // Two different reads in a row that agree, so one misread never moves the ball.
    if (!before || before.key !== practiceSpotKey || before.at === practiceHudAt
      || Math.abs(before.yds - practiceHudYds) > Math.max(1, practiceHudSlackYds / 3)) return
    const shown = practiceMoveYds ?? practiceSpotYds
    if (Math.abs(practiceHudYds - shown) < practiceHudSlackYds) return
    // Back at the spot the last shot was hit from: GSPro's record is exact again.
    if (Math.abs(practiceHudYds - practiceSpotYds) < practiceHudSlackYds) { setPracticeMove(null); return }
    setPracticeMove({ key: practiceSpotKey, yds: practiceHudYds, from: practiceHudFrom })
  }, [practiceSpotKey, practiceHudYds, practiceHudFrom, practiceHudSlackYds, practiceHudAt, practiceSpotYds, practiceMoveYds, practiceMove, practiceRefresh])
  const effectiveDistanceToPinYds = practiceMoveYds ?? (liveMatchesHole
    ? firstTeeDisplay.distanceToPinYds
    : null)
  const freshHudShotOneYds = liveMatchesHole && !someoneElseUp && liveSnapshot?.nextShotNumber === 1 && !practiceSpot
    && hudReading?.shotNumber === 1 && hudReading.distanceToPinYds != null
    ? hudReading.distanceToPinYds : null
  // Keep the last reading for this tee: the player box can drop out of a
  // screenshot for a moment, and the pin must not flip back and forth.
  const hudTeeKey = liveMatchesHole && liveSnapshot?.nextShotNumber === 1 && !practiceSpot
    ? `${courseId}|${holeNumber}|${liveSnapshot.roundId ?? 'round'}` : null
  if (hudTeeKey && freshHudShotOneYds != null) lastHudShotOneYds.set(hudTeeKey, freshHudShotOneYds)
  const hudShotOneYds = freshHudShotOneYds ?? (hudTeeKey ? lastHudShotOneYds.get(hudTeeKey) ?? null : null)
  // GSPro 4 also shows the pin's height (▼ 10ft 11): it tells apart pin slots at the same distance.
  const freshHudElevationFt = freshHudShotOneYds != null && Number.isFinite(hudReading?.elevationFt)
    ? hudReading!.elevationFt! : null
  if (hudTeeKey && freshHudElevationFt != null) lastHudElevationFt.set(hudTeeKey, freshHudElevationFt)
  const hudElevationFt = freshHudElevationFt ?? (hudTeeKey ? lastHudElevationFt.get(hudTeeKey) ?? null : null)
  // GSPro's yardage doesn't fit the tee Looper has: is the player on another one? Two readings have to say so,
  // the second one not as the hole changes, when GSPro's screen can still show the last one. The first is enough
  // to hold the pick and look again straight away: waiting for the next routine look took 20 seconds (26 Dec).
  const hudTeeLookRef = useRef<HudTeeLook | null>(null)
  const teeHereSinceRef = useRef<{ key: string | null; at: number }>({ key: null, at: 0 })
  const [teeDoubt, setTeeDoubt] = useState<string | null>(null)
  const [teeAsk, setTeeAsk] = useState<TeeAsk | null>(null)
  const answerTeeAsk = (yes: boolean) => {
    if (!teeAsk) return
    if (yes) setActiveRoundTeeSet(teeAsk.roundId, teeAsk.teeName)
    else {
      refuseHudTee(teeAsk.roundId)
      setHudTee(null)
    }
    setTeeAsk(null)
  }
  const teeLookAt = freshHudShotOneYds != null ? nativeObservations?.observedAt ?? null : null
  useEffect(() => {
    if (teeHereSinceRef.current.key !== teeHereKey) teeHereSinceRef.current = { key: teeHereKey, at: Date.now() }
    const round = loadActiveLiveCaddieRound()
    if (sim !== 'gspro' || !teeHereKey || teeFound || hudTeeRefused(round?.id ?? null) || freshHudShotOneYds == null || !teeLookAt || !gsproSnapshot?.ballLocalYds || !liveMatchesHole) return
    const now: HudTeeLook = { key: teeHereKey, yds: freshHudShotOneYds, at: teeLookAt }
    const before = hudTeeLookRef.current
    if (before?.key === now.key && before.at === now.at) return
    hudTeeLookRef.current = now
    let alive = true
    void teeFromHudDistance({
      courseId, courseKey: gsproSnapshot.courseKey ?? null, holeNumber, teeLocal: gsproSnapshot.ballLocalYds,
      pinLocal: gsproSnapshot.pinSource === 'unavailable' ? null : gsproSnapshot.pinLocalYds ?? null, distanceYds: now.yds,
    }).then((found) => {
      if (!alive) return
      if (!found) { setTeeDoubt(null); return }
      if (sameLookTwice(before, now) && Date.parse(now.at) - teeHereSinceRef.current.at >= TEE_LOOK_SETTLED_MS) {
        setHudTee({ ...found, key: now.key, distanceYds: now.yds })
        setTeeDoubt(null)
        if (round && !gsproSnapshot.multiplayer) {
          setTeeAsk({ roundId: round.id, holeNumber, yds: now.yds, teeName: found.teeName, wasName: found.wasName })
        }
        return
      }
      setTeeDoubt(now.key)
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teeHereKey, teeLookAt, freshHudShotOneYds, liveMatchesHole])
  // Nothing is said or locked in while the second look is on its way, for fifteen seconds at most.
  const checkingTee = teeDoubt != null && teeDoubt === teeHereKey && !teeFound
  useEffect(() => {
    if (!teeDoubt) return undefined
    const again = window.setInterval(() => nativeVisualRef.current?.refreshNow(), 1_500)
    const giveUp = window.setTimeout(() => setTeeDoubt(null), 15_000)
    return () => { window.clearInterval(again); window.clearTimeout(giveUp) }
  }, [teeDoubt])
  const hudPinKey = liveMatchesHole && liveSnapshot?.ballSource === 'native-gkd'
    && liveSnapshot.ballLocalYds && hudShotOneYds != null
    ? `${courseId}|${holeNumber}|${liveSnapshot.roundId ?? 'round'}|${hudShotOneYds}|${hudElevationFt ?? '-'}|${liveSnapshot.ballLocalYds[0].toFixed(0)},${liveSnapshot.ballLocalYds[1].toFixed(0)}` : null
  const [hudPin, setHudPin] = useState<{
    key: string; pinLocal: CoursePointYds | null; note: string; aimPointsLocal: readonly CoursePointYds[]
    candidatesLocal: readonly CoursePointYds[]
  } | null>(null)
  useEffect(() => {
    if (!hudPinKey || hudPin?.key === hudPinKey || !liveSnapshot?.ballLocalYds || hudShotOneYds == null) return
    let alive = true
    void pinFromHudDistance({
      courseId, courseKey: liveSnapshot.courseKey ?? null, holeNumber,
      roundId: liveSnapshot.roundId ?? null, teeLocal: liveSnapshot.ballLocalYds, distanceYds: hudShotOneYds,
      elevationFt: hudElevationFt,
    }).then((found) => {
      if (alive) {
        setHudPin({
          key: hudPinKey,
          pinLocal: found?.pinLocal ?? null,
          note: found?.note ?? 'native course not ready',
          aimPointsLocal: found?.aimPointsLocal ?? [],
          candidatesLocal: found?.candidatesLocal ?? [],
        })
      }
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hudPinKey])
  // Before Shot 1 GSPro's player box is the truth about the pin in play: a
  // pin that disagrees with it (RNK 3: 15 yd deep) is replaced.
  const snapshotExactPin = liveMatchesHole && liveSnapshot && liveSnapshot.pinSource !== 'unavailable'
    ? liveSnapshot.pinLocalYds ?? null : null
  // With a pin day picked in Start Round the pin comes from the course file
  // and the distance/height guess never names it (Brian, 11/9: few layers).
  // The lookup still runs for the hole's aim route, which the distance check
  // needs on doglegs.
  const pinDayPicked = Boolean(loadActiveLiveCaddieRound()?.pinDay)
  // One exception: on a straight hole the day's pin can't be right when GSPro's yardage says otherwise and
  // another of the hole's pins fits it (Brian, 26 Dec: "wrong pin I put in"). Round a bend, the box's yardage
  // isn't the straight line, so there the day picked stands.
  const dayPinIsWrong = pinDayPicked && hudPin?.pinLocal != null && snapshotExactPin != null && hudShotOneYds != null
    && liveSnapshot?.ballLocalYds != null
    && dayPinRuledOut({ ball: liveSnapshot.ballLocalYds, dayPin: snapshotExactPin, hudPin: hudPin.pinLocal,
      hudYds: hudShotOneYds, aimPoints: hudPin.aimPointsLocal })
  const hudGuess = hudPin && hudPin.key === hudPinKey && (!pinDayPicked || dayPinIsWrong) ? hudPin : null
  const pinCheck = reconcilePinWithHud({
    snapshotPin: snapshotExactPin,
    // Only against an exact ball: a provisional tee can be yards off itself.
    ball: liveSnapshot?.ballSource === 'native-gkd' ? liveSnapshot.ballLocalYds ?? null : null,
    hudYds: hudShotOneYds,
    hudPin: hudGuess?.pinLocal ?? null,
    aimPoints: hudPin && hudPin.key === hudPinKey ? hudPin.aimPointsLocal : [],
    hudLookupDone: Boolean(hudPin && hudPin.key === hudPinKey),
  })
  const resolvedPinX = pinCheck.pin?.[0] ?? null
  const resolvedPinY = pinCheck.pin?.[1] ?? null
  const resolvedExactPin = useMemo<CoursePointYds | null>(() =>
    resolvedPinX != null && resolvedPinY != null ? [resolvedPinX, resolvedPinY] : null,
  [resolvedPinX, resolvedPinY])
  useEffect(() => {
    if (!hole || !liveSnapshot || liveSnapshot.holeNumber !== hole.holeNumber) return
    // Keep browser GSPro authoritative on hole/shot identity, but give the
    // bounded *fresh native measurement* priority over the initial approximate
    // tee marker on shot 1 only. After shot 1, actual ending coordinates win.
    // Before shot 1 with no ball named, the tee: never the last hole's ball (Old Town, 13 Dec).
    const spotBall = liveBallForSnapshot(liveSnapshot, firstTeeDisplay.ball, hole.markers.tee)
    if (!spotBall) return
    // Exact pins: GSPro output_log layout, or the GKD pin slot (native beta).
    const exactPin = resolvedExactPin
    const nextPin = exactPin ?? estimatePinFromGsproDistance(
      hole, spotBall, hudShotOneYds ?? firstTeeDisplay.distanceToPinYds,
    )
    // Practice, ball dropped somewhere new: the same line from the pin, at the new yardage.
    const nextBall = practiceMoveYds != null && nextPin
      ? pointAtDistanceFromPin(nextPin, spotBall, hole.markers.tee, practiceMoveYds) : spotBall
    const baselineTarget = chooseLiveLandingTarget(hole, nextBall, nextPin)
    const refinedGreenTarget = greenDetail && exactPin
      && Math.hypot(exactPin[0] - nextBall[0], exactPin[1] - nextBall[1]) <= 260
      && liveSnapshot.ballSource !== 'world-provisional'
      ? buildCourseGreenApproachTarget({
          hole, ball: nextBall, pin: exactPin, detail: greenDetail, exactPin: true,
        })
      : null
    const nextTarget = refinedGreenTarget?.target ?? baselineTarget
    // GSPro can rewrite output_log / currentRound while the golfer waits.
    // Identical physical coordinates must never create new array identities
    // that restart the 2,048-sample-per-candidate recommendation worker.
    setBall(previous => Math.hypot(previous[0] - nextBall[0], previous[1] - nextBall[1]) < 0.05
      ? previous : [nextBall[0], nextBall[1]])
    setTarget(previous => Math.hypot(previous[0] - nextTarget[0], previous[1] - nextTarget[1]) < 0.05
      ? previous : [nextTarget[0], nextTarget[1]])
  }, [
    hole, liveSnapshot,
    measuredPreShotTee?.point[0], measuredPreShotTee?.point[1],
    measuredPreShotTee?.distanceYds,
    greenDetail, resolvedExactPin, hudShotOneYds, practiceMoveYds,
  ])
  // Practice before the first swing, and GSPro has named no ball on this hole: the tee, or the
  // measured yardage from the pin on the tee's line. The first swing's record then says where it was.
  const practiceEarlyBall = practiceEarly && !liveMatchesHole
  useEffect(() => {
    if (!practiceEarlyBall || !hole) return
    const pin = hole.markers.pin ?? defaultTarget(hole)
    const nextBall = practiceMoveYds != null
      ? pointAtDistanceFromPin(pin, hole.markers.tee, hole.markers.tee, practiceMoveYds) : hole.markers.tee
    const nextTarget = practiceMoveYds != null ? chooseLiveLandingTarget(hole, nextBall, pin) : defaultTarget(hole)
    setBall(previous => Math.hypot(previous[0] - nextBall[0], previous[1] - nextBall[1]) < 0.05
      ? previous : [nextBall[0], nextBall[1]])
    setTarget(previous => Math.hypot(previous[0] - nextTarget[0], previous[1] - nextTarget[1]) < 0.05
      ? previous : [nextTarget[0], nextTarget[1]])
  }, [practiceEarlyBall, hole, practiceMoveYds])

  const trustedLivePin = resolvedExactPin
  const pinEstimate = hole
    ? trustedLivePin ?? estimatePinFromGsproDistance(hole, ball, hudShotOneYds ?? effectiveDistanceToPinYds)
    : null
  // Clubs that can't reach the green plan around the fairway centre at their
  // own carry toward this pin (the engine decides per club).
  const layupPinX = pinEstimate?.[0] ?? null
  const layupPinY = pinEstimate?.[1] ?? null
  const layupPin = useMemo<CoursePointYds | null>(() =>
    layupPinX != null && layupPinY != null ? [layupPinX, layupPinY] : null,
  [layupPinX, layupPinY, ball])
  // Beside Muni the slope under the ball is on its screen only (the lie panel). The save lands before
  // the camera reaches the ball, so the first read waits, the panel must name the lie Muni saved, and
  // a second read confirms. Tee and green take none. Beside GSPro: its own lie read, as before.
  const muniPinYdsRef = useRef<number | null>(null)
  muniPinYdsRef.current = liveMatchesHole ? liveSnapshot?.distanceToPinYds ?? (pinEstimate ? pointDistance(ball, pinEstimate) : null) : null
  const muniSurface = (liveSnapshot?.surface ?? '').trim().toLowerCase()
  const muniBallKey = sim === 'muni' && liveMatchesHole && liveSnapshot?.nextShotNumber != null && muniSurface !== 'green'
    ? `${holeNumber}|${liveSnapshot.nextShotNumber}|${Math.round(ball[0])}|${Math.round(ball[1])}` : null
  const muniShot = muniBallKey && muniSurface !== 'tee' ? muniBallKey : null
  const muniSavedLie = muniNow?.rawLie ?? null
  useEffect(() => {
    if (!muniBallKey) return
    const wantsLie = muniShot === muniBallKey
    let active = true
    let timer = 0
    let good = 0
    let greenRead = false
    let windSeen: number | null = null
    const startedAt = Date.now()
    const read = (attempt: number) => {
      void readLooperCompanionMuniScreen(windSeen == null)
        .catch(() => null)
        .then((data) => {
          if (!active) return
          const screen = data as MuniScreenRead | null
          const green = muniGreenYards(screen, muniPinYdsRef.current)
          if (windSeen == null && screen?.wind?.status === 'READY' && Number.isFinite(screen.wind.speedMph)) windSeen = screen.wind.speedMph as number
          if (green) {
            greenRead = true
            setMuniScreenGreen((held) => (held && held.shot === muniBallKey && held.green.frontYds === green.frontYds
              && held.green.backYds === green.backYds ? held : { shot: muniBallKey, green }))
          }
          if (wantsLie) {
            const lie = muniScreenShowsLie(screen, muniSavedLie) ? muniLieObservation(screen, muniConditionsRef.current) : null
            if (!lie) setMuniScreenMiss({ shot: muniBallKey, why: muniScreenMissWords(screen, muniSavedLie) })
            if (lie) {
              good += 1
              if (good === 1) setMuniReadStat({ shot: muniBallKey, lieAfterMs: Date.now() - startedAt, attempt, tookMs: screen?.tookMs ? { ...screen.tookMs } : null, windSeenMph: windSeen })
              setMuniScreenLie((held) => (held && held.shot === muniBallKey && held.lie.upDownDegrees === lie.upDownDegrees
                && held.lie.leftRightDegrees === lie.leftRightDegrees ? held : { shot: muniBallKey, lie }))
            }
          }
          if (!wantsLie && greenRead) setMuniReadStat((held) => (held?.shot === muniBallKey ? held : { shot: muniBallKey, lieAfterMs: null, attempt, tookMs: screen?.tookMs ? { ...screen.tookMs } : null, windSeenMph: windSeen }))
          const done = (!wantsLie || good >= 2) && greenRead
          // 12 Dec: 2.5 s then every 4 s put the lie on the pick 8 to 18 s late. Sooner and closer together now;
          // a read taken before the camera settles is still refused (the box must name the lie Muni saved).
          if (!done && attempt < 12) timer = window.setTimeout(() => read(attempt + 1), 1200)
        })
    }
    timer = window.setTimeout(() => read(1), 900)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [muniBallKey, muniShot, muniSavedLie])
  const simGreenYards = muniBallKey && muniScreenGreen?.shot === muniBallKey ? muniScreenGreen.green : null
  // A wind read off the screen belongs to one shot: the next starts from the middle of the round's range again.
  const muniWindShot = sim === 'muni' && liveMatchesHole ? `${holeNumber}|${liveSnapshot?.nextShotNumber ?? ''}` : null
  useEffect(() => {
    const wind = muniWindShot ? muniConditionsRef.current?.wind : null
    if (wind) requestGsproWindRefresh({ status: 'READY', speedMph: wind.speedMph, directionDegrees: wind.fromDeg, convention: 'from', referenceFrame: 'compass' })
  }, [muniWindShot])
  // GSPro's lie box shows whoever is up: not your ball while someone else is (multiplayer).
  const lieObservation: GsproLieObservation | null = sim !== 'muni' ? (someoneElseUp ? null : gsproLieObservation)
    : muniShot && muniScreenLie && muniScreenLie.shot === muniShot ? muniScreenLie.lie : null
  const liveLieSurface = lieObservation?.status === 'READY' && lieObservation.surface?.trim()
    ? lieObservation.surface.trim()
    : null
  const currentShotLieKey = liveShotLieKey(
    courseId, holeNumber, liveSnapshot?.roundId ?? null,
    liveSnapshot?.nextShotNumber ?? null, liveSnapshot?.latestShotKey ?? null,
  )
  const confirmedCurrentLie = activeManualLieSurface(currentShotLieKey, manualShotLie)
  const surface = confirmedCurrentLie ?? liveLieSurface
    ?? (liveMatchesHole && liveSnapshot?.surface
      ? liveSnapshot.surface
      : hole
        // A dropped ball (?drop=) is never a tee shot, even when it sits on a forward tee box.
        ? (previewDropYds() != null && classifyPoint(hole, ball).kind === 'tee' ? 'fairway' : classifyPoint(hole, ball).kind)
        : 'unknown')
  const nextShotNumber = liveMatchesHole
    ? liveSnapshot?.nextShotNumber ?? (surface === 'tee' ? 1 : null)
    : surface === 'tee'
      ? 1
      : null
  const shotContext = practiceOn
    ? `Practice · ${surface}`
    : nextShotNumber != null
      ? `Shot ${nextShotNumber} · ${surface}`
      : surface
  // The final surface code belongs to the COMPLETED prior shot. Never pair a
  // screen label with an old round, another hole or another shot.
  const latestShot = liveMatchesHole ? liveSnapshot?.latestShot : null
  const matchedPreviousShot = latestShot?.holeNumber === holeNumber
    && latestShot?.roundId === liveSnapshot?.roundId
    && nextShotNumber != null
    && latestShot?.holeShot === nextShotNumber - 1
    // A practice shot's finish isn't where the next one is played from.
    && !latestShot?.practice
  const currentRawEndingSurface = matchedPreviousShot
    && Number.isInteger(latestShot?.endingSurfaceRaw)
    ? latestShot?.endingSurfaceRaw ?? null : null
  const confirmGsproHudLie = (confirmed: ManualLieSurface) => {
    setManualShotLie({ shotKey: currentShotLieKey, surface: confirmed })
    if (matchedPreviousShot && latestShot && currentRawEndingSurface != null
      && latestShot.roundId != null && latestShot.holeShot != null) {
      recordGsproSurfaceHudConfirmation({
        shotKey: currentShotLieKey,
        shotId: latestShot.shotId,
        courseId,
        holeNumber,
        roundId: latestShot.roundId,
        completedHoleShot: latestShot.holeShot,
        endingSurfaceRaw: currentRawEndingSurface,
        gsproHudLabel: confirmed,
        observedAt: new Date().toISOString(),
        source: 'golfer-confirmed-visible-gspro-hud',
      })
    }
  }
  // The original tee is NOT the next physical ball location. Imported GSPro
  // shot files can contain true distances/lie while lacking a validated map
  // transform. Never recommend Driver/hazard lines using the previous tee.
  // A tee shot where GSPro's own start distance is far from Looper's ball-to-pin
  // distance: the tee or pin is from another layout, so no club is ranked from it.
  const teeMapPin = trustedLivePin ?? pinEstimate
  const teeMapMismatch = liveMatchesHole
    && liveSnapshot?.nextShotNumber === 1
    && liveSnapshot.surfaceSource === 'gspro-startingpos'
    && teeMapPin != null
    && mapDistanceDisagrees(
      Math.hypot(teeMapPin[0] - ball[0], teeMapPin[1] - ball[1]),
      liveSnapshot.distanceToPinYds ?? null,
    )
  const spatialPositionUnavailable = teeMapMismatch || (liveMatchesHole
    && nextShotNumber != null && (nextShotNumber > 1 || practiceSpot)
    && !liveSnapshot?.ballLocalYds
    && liveSnapshot?.ballSource !== 'cached-tee')
  const spatialPositionProvisional = liveMatchesHole
    && liveSnapshot?.ballSource === 'world-provisional'
  const savedNativeTee = liveMatchesHole
    ? loadLiveTeeSessionAnchor(loadActiveLiveCaddieRound(), holeNumber) : null
  const provisionalPositionRadiusYds = spatialPositionProvisional
    ? Math.max(40, savedNativeTee?.uncertaintyRadiusYds ?? 50)
    : null
  const greenBallElevationFt = greenDetail ? sampleCourseGreenElevation(greenDetail, ball) : null
  const ballTerrain = greenBallElevationFt != null
    ? {
        elevationFt: greenBallElevationFt,
        source: 'lidar-dem' as const,
        confidence: 'high' as const,
        gridSpacingYds: greenDetail?.grid.spacingYds ?? 1,
        note: 'High-resolution course green terrain sample.',
      }
    : hole ? estimateCourseTerrain(hole, ball) : null
  const greenTargetElevationFt = greenDetail ? sampleCourseGreenElevation(greenDetail, target) : null
  const targetTerrain = greenTargetElevationFt != null
    ? {
        elevationFt: greenTargetElevationFt,
        source: 'lidar-dem' as const,
        confidence: 'high' as const,
        gridSpacingYds: greenDetail?.grid.spacingYds ?? 1,
        note: 'High-resolution course green terrain sample.',
      }
    : hole ? estimateCourseTerrain(hole, target) : null
  const elevationDeltaFt = ballTerrain && targetTerrain
    ? targetTerrain.elevationFt - ballTerrain.elevationFt
    : null
  const elevationSource = ballTerrain && targetTerrain
    ? ballTerrain.source === 'lidar-dem' && targetTerrain.source === 'lidar-dem'
      ? `${selectedCourse?.name ?? 'Course'} direct LiDAR DEM`
      : ballTerrain.source === 'gspro-heights'
        ? "GSPro course-file heights (coarse)"
        : ballTerrain.source === 'global-dem'
          ? "30 m global terrain fitted to GSPro's heights (coarse)"
          : `${selectedCourse?.name ?? 'Course'} terrain proxy`
    : 'No terrain model'
  // GSPro logs the altitude it flies the ball at; that beats any terrain estimate.
  const airAltitudeFt = gsproAltitudeFt ?? ballTerrain?.elevationFt ?? null
  const airAltitudeSource = gsproAltitudeFt != null
    ? "GSPro's own altitude for this round"
    : ballTerrain
    ? ballTerrain.source === 'lidar-dem'
      ? `${selectedCourse?.name ?? 'Course'} direct LiDAR DEM`
      : ballTerrain.source === 'gspro-heights'
        ? `GSPro course altitude${selectedCourse?.altitudeFt != null ? '' : ' unknown (sea level)'}`
        : ballTerrain.source === 'global-dem'
          ? `${selectedCourse?.name ?? 'Course'} 30 m global terrain`
          : `${selectedCourse?.name ?? 'Course'} terrain proxy`
    : 'No absolute terrain elevation'
  const surfaceOverride = confirmedCurrentLie ?? liveLieSurface
    ?? (liveMatchesHole ? liveSnapshot?.surface ?? null : null)
    // A ball dropped for a look at the card (?drop=) sits on the fairway. With no lie at all the
    // trees beside the hole count in full and the card shows a layup no real shot would get.
    ?? (!liveMatchesHole && previewDropYds() != null ? 'fairway' : null)
  // Muni's own penalty for the lie the ball is in (what it keeps of speed and spin this round), unless
  // the player corrected the lie on the card.
  const muniToPinYds = liveMatchesHole ? liveSnapshot?.distanceToPinYds ?? (pinEstimate ? pointDistance(ball, pinEstimate) : null) : null
  const muniLie = confirmedCurrentLie ? null : muniLieFactors(muniNow?.conditions ?? null, muniNow?.rawLie, muniToPinYds)
  const muniLieSpeed = muniLie?.speed ?? null
  const muniLieSpin = muniLie?.spin ?? null
  const surfaceLaunchFactors = useMemo(() => (muniLieSpeed != null && muniLieSpin != null
    ? { speed: muniLieSpeed, spin: muniLieSpin, source: "Muni Golf's lie penalty for this round" } : null),
  [muniLieSpeed, muniLieSpin])
  const localAimBearingDeg = localShotBearingDegrees(ball, target)
  const currentShotCompassBearingDeg = shotCompassBearingDegrees(
    holeHeadingDegreesTrue,
    localAimBearingDeg,
  )
  // GSPro's wind compass is the scene's: turn it by the course match for the
  // hole on screen. Not the live snapshot's turn: a tee reached by conceding
  // the last hole has no GSPro shot yet, so it had none and the wind came out
  // 180 degrees wrong on Kiawah (scene turned 179 deg; 11/4 holes 6 and 7).
  const sceneTurn = gkdOverlay && gkdOverlay.source === rawHole
    ? { rotationDeg: gkdOverlay.sceneRotationDeg, mirrored: gkdOverlay.sceneMirrored }
    : liveMatchesHole && liveSnapshot?.gsproSceneRotationDeg != null
      ? { rotationDeg: liveSnapshot.gsproSceneRotationDeg, mirrored: liveSnapshot.gsproSceneMirrored === true }
      : null
  // The wind for this shot: this shot's own read, or until it comes in, the last read on this
  // hole (windAnchor.ts). A tee shot waits for its own read, as before.
  const freshTrueWind = useMemo(
    () => windInTrueCompass(windObservation, sceneTurn?.rotationDeg ?? null, sceneTurn?.mirrored === true),
    [windObservation, sceneTurn?.rotationDeg, sceneTurn?.mirrored],
  )
  const windShotKey = liveMatchesHole
    ? `${captureRoundId ?? 'round'}|${courseId}|${holeNumber}|${nextShotNumber ?? '?'}|${liveSnapshot?.latestShotKey ?? 'start'}`
    : null
  const windHoleKey = liveMatchesHole ? `${captureRoundId ?? 'round'}|${courseId}|${holeNumber}` : null
  const windIsTee = (nextShotNumber == null || nextShotNumber <= 1) && !practiceSpot
  const windCanAnchor = sceneTurn != null
  const [windMemory, setWindMemory] = useState<WindMemory>({ shot: null, hole: null })
  // A shot in a Calm-wind round (1 to 3 mph) that went ahead without waiting for its wind: the pick
  // stays as it is, so a 2 mph read landing a moment later doesn't blank the card and redo it.
  const [lightWindShot, setLightWindShot] = useState<string | null>(null)
  useEffect(() => {
    setWindMemory((memory) => nextWindMemory(memory, {
      shotKey: windShotKey, holeKey: windHoleKey, fresh: freshTrueWind, isTee: windIsTee, canAnchor: windCanAnchor, nowMs: Date.now(),
      shotBearingDegTrue: currentShotCompassBearingDeg,
    }))
  }, [windShotKey, windHoleKey, freshTrueWind, windIsTee, windCanAnchor, currentShotCompassBearingDeg])
  const shotWind = windMemory.shot?.key === windShotKey ? windMemory.shot : null
  const windFromLastShot = shotWind?.basis === 'same-hole'
  // Following GSPro: only the wind kept for this shot. Not following: the read as it is (as before).
  const windForPick = windShotKey ? (lightWindShot === windShotKey ? null : shotWind?.wind ?? null) : freshTrueWind
  const projectedWind = projectWindObservation(
    windForPick,
    localAimBearingDeg,
    currentShotCompassBearingDeg,
  )
  const previewWindMph = liveMatchesHole ? null : previewNumber('wind')
  const hasLiveWind = projectedWind.projection !== null || previewWindMph != null
  const windMph = previewWindMph ?? (hasLiveWind && windForPick?.speedMph != null ? windForPick.speedMph : 0)
  // At 0 mph the direction means nothing: keep it 0 so a calm read arriving after a calm pick changes nothing.
  const windRelativeDeg = windMph > 0 ? (previewWindMph != null ? previewNumber('windfrom') ?? 90 : projectedWind.projection?.relativeFromDegrees ?? 0) : 0
  const authoritativeGsproSurface = liveMatchesHole ? liveSnapshot?.surface ?? null : null
  const normalizedCurrentSurface = (authoritativeGsproSurface ?? surface).trim().toLowerCase()
  const isGreenSurface = normalizedCurrentSurface === 'green'
  // On the green: the putt's length and its rise or fall, ball to hole, for the putt card. This is
  // never the tee read: the HUD's tee-to-pin height says nothing about a putt. Until GSPro's putting
  // HUD (or the sign over the pin) is confirmed to give ball-to-hole height, only the green map does.
  // GSPro's own distance to the hole after the shot that reached the green (the round file): the number
  // on its flag (19 Dec, Calusa 3: 24'1" on the flag, 24.10 ft in the record, 25 ft off Looper's map).
  // The map's ball-to-pin distance fills in when that record isn't the shot before this putt.
  const puttGsproDistanceFt = (() => {
    const last = liveSnapshot?.latestShot
    // Muni: its own ball-to-hole distance, measured in its own world, the number on its flag (22 Dec,
    // Jefferson District: 22'1" on the flag, 23 ft off Looper's map).
    if (sim === 'muni') {
      const feet = isGreenSurface && liveMatchesHole && liveSnapshot?.distanceToPinYds != null ? liveSnapshot.distanceToPinYds * 3 : null
      return feet != null && Number.isFinite(feet) && feet > 0 && feet < 300 ? feet : null
    }
    if (sim !== 'gspro' || !isGreenSurface || !liveMatchesHole || last?.distanceToPinYds == null) return null
    if (last.holeNumber !== holeNumber || last.holeShot == null || liveSnapshot?.nextShotNumber !== last.holeShot + 1) return null
    if (liveSnapshot.practice?.from === 'sim-current-shot') return null
    const feet = last.distanceToPinYds * 3
    return Number.isFinite(feet) && feet > 0 && feet < 300 ? feet : null
  })()
  const puttDistanceFt = isGreenSurface
    ? puttGsproDistanceFt ?? (pinEstimate ? pointDistance(ball, pinEstimate) * 3 : null)
    : null
  const puttMapRiseIn = (() => {
    if (!isGreenSurface || !greenDetail || !pinEstimate) return null
    const at = sampleCourseGreenElevation(greenDetail, ball)
    const hole = sampleCourseGreenElevation(greenDetail, pinEstimate)
    return at != null && hole != null ? (hole - at) * 12 : null
  })()
  // GSPro's own heights: where the last shot stopped (the round file) against the pin (the course
  // file on this PC). Works on any course, map or not. Only when that shot is the one before this
  // putt on this hole.
  const puttGsproRiseIn = (() => {
    const last = liveSnapshot?.latestShot
    const pinY = liveSnapshot?.pinWorldYM
    // Muni: the ball and pin heights in its own world, as its elevation readout shows them
    // (8 Dec, Pebble: 4.5 in down where Muni showed 0'4" down and the map 1 in).
    const ballY = liveSnapshot?.ballWorldYM
    if (sim === 'muni') {
      if (!isGreenSurface || !liveMatchesHole || typeof pinY !== 'number' || typeof ballY !== 'number') return null
      const rise = (pinY - ballY) * 39.3701
      return Number.isFinite(rise) && Math.abs(rise) <= 96 ? rise : null
    }
    // Where the ball is now: where that shot stopped, or in practice where it was hit from.
    const lastSpot = last?.practice ? last.startWorld : last?.endWorld
    if (!isGreenSurface || !liveMatchesHole || !last || !lastSpot || typeof pinY !== 'number') return null
    if (last.holeNumber !== holeNumber || liveSnapshot?.pinSource !== 'native-gkd') return null
    if (last.holeShot == null || liveSnapshot.nextShotNumber !== last.holeShot + 1) return null
    if (liveSnapshot.practice?.from === 'sim-current-shot') return null
    const rise = gsproPuttRiseIn(lastSpot.y, pinY)
    // A putt doesn't climb or drop more than a few feet: anything else is a mismatched pin or ball.
    return Number.isFinite(rise) && Math.abs(rise) <= 96 ? rise : null
  })()
  // GSPro's own heights first: they are the green the ball actually rolls on. The green map is a
  // survey of the real course, and GSPro's green isn't always shaped the same (Pasatiempo 1, 5 Dec:
  // the map read 2 in uphill on a putt GSPro had 1 in downhill; Greywolf 1, 7 Dec: the map read 5 in
  // downhill and warned the putt wouldn't stop where GSPro had 1 in). The map fills in when GSPro's
  // heights aren't there. Both are still saved with every putt.
  const puttRiseIn = puttGsproRiseIn ?? puttMapRiseIn
  const puttElevationSource = puttGsproRiseIn != null ? (sim === 'muni' ? 'Muni' as const : 'GSPro' as const)
    : puttMapRiseIn != null ? 'green map' as const : null
  useEffect(() => {
    if (!isGreenSurface || (puttMapRiseIn == null && puttGsproRiseIn == null)) return
    noteLivePuttRise({ mapIn: puttMapRiseIn, gsproIn: puttGsproRiseIn, shown: puttElevationSource, lengthFt: puttDistanceFt })
  }, [isGreenSurface, puttMapRiseIn, puttGsproRiseIn, puttElevationSource, puttDistanceFt])
  // Chip lab (on unless ?chipLab=off): around the green, the four chip options in place of the shot card.
  // Not from deep rough (GSPro's chips were measured from clean lies). From sand only the pitch and
  // flop are offered, sized for what GSPro's sand takes off (Brian, 21 Nov).
  const chipLie = !/deep/.test(normalizedCurrentSurface)
  const chipFromSand = /sand|bunker/.test(normalizedCurrentSurface)
  const chipDistanceYds = !isGreenSurface && pinEstimate ? pointDistance(ball, pinEstimate) : null
  // A tapped chip belongs to one ball position; the next shot starts on Looper's pick again.
  const chipShotKey = `${holeNumber}|${Math.round(ball[0])}|${Math.round(ball[1])}`
  // GSPro's lie under the ball, read here because the chips are sized before the card's own lie values.
  const chipLieUpDownDeg = lieObservation?.status === 'READY'
    && typeof lieObservation.upDownDegrees === 'number' && Number.isFinite(lieObservation.upDownDegrees)
    ? lieObservation.upDownDegrees : null
  // The same card serves the chips (inside 40 yd) and the partial wedges (40 yd to the shortest full club).
  const buildShortGame = (family: ShotFamily, hole: CourseHoleGeometry, pinEstimate: CoursePointYds, chipDistanceYds: number) => {
        const dx = (pinEstimate[0] - ball[0]) / chipDistanceYds
        const dy = (pinEstimate[1] - ball[1]) / chipDistanceYds
        const along = (carry: number): CoursePointYds => [ball[0] + dx * carry, ball[1] + dy * carry]
        const surfaceAt = (carry: number): LandingSurface => {
          const kind = classifyPoint(hole, along(carry)).kind
          if (kind === 'green' || kind === 'fairway' || kind === 'rough' || kind === 'deep-rough' || kind === 'bunker') return kind
          if (kind === 'tee') return 'fairway'
          if (kind === 'water' || kind === 'penalty') return 'water'
          return 'other'
        }
        const pinElevation = greenDetail ? sampleCourseGreenElevation(greenDetail, pinEstimate) : null
        // GSPro's own ball-to-pin height (the player box, top left; the pin sign shows the same number).
        // Only this shot's reading, and only when its distance agrees with ours (Brian, 21 Nov).
        // Muni: the ball and pin heights in its own world (its elevation readout).
        const muniRiseFt = sim === 'muni' && liveMatchesHole && typeof liveSnapshot?.pinWorldYM === 'number'
          && typeof liveSnapshot.ballWorldYM === 'number'
          ? (liveSnapshot.pinWorldYM - liveSnapshot.ballWorldYM) * 3.28084 : null
        const hudRiseFt = sim === 'muni' ? (muniRiseFt != null && Math.abs(muniRiseFt) <= 60 ? muniRiseFt : null) : hudReading && liveMatchesHole && hudReading.shotNumber === liveSnapshot?.nextShotNumber
          && hudReading.distanceToPinYds != null && Math.abs(hudReading.distanceToPinYds - chipDistanceYds) <= 2.5
          && typeof hudReading.elevationFt === 'number' && Number.isFinite(hudReading.elevationFt)
          ? hudReading.elevationFt : null
        const mapRiseFt = pinElevation != null && ballTerrain ? pinElevation - ballTerrain.elevationFt : null
        const riseFt = hudRiseFt ?? mapRiseFt
        // A wedge's height is in its "plays like" number (with the wind and the air), not here.
        const sizeForHeight = family === 'chip'
        // GSPro's green against Looper's map on the same line: where the map is steeper than GSPro's
        // green (Royal New Kent 2, 21 Nov: 2.5 times), its break is too big by about the same share.
        const heightScale = hudRiseFt != null && mapRiseFt != null && Math.abs(mapRiseFt) >= 0.3 && Math.sign(hudRiseFt) === Math.sign(mapRiseFt)
          ? Math.min(1.5, Math.max(0.35, hudRiseFt / mapRiseFt)) : 1
        // How far above (+) the ball the landing spot is: the map's shape, held to GSPro's height;
        // with no map there, GSPro's height spread evenly along the line.
        const landingRiseFt = (carry: number): number | null => {
          const z = greenDetail ? sampleCourseGreenElevation(greenDetail, along(carry)) : null
          if (z != null && ballTerrain) return (z - ballTerrain.elevationFt) * heightScale
          return riseFt != null ? riseFt * (carry / chipDistanceYds) : null
        }
        const gradeToHole = (carry: number) => {
          // No green map: GSPro's height spread evenly along the line is the best there is.
          if ((!greenDetail || pinElevation == null) && hudRiseFt != null) return hudRiseFt / (chipDistanceYds * 3)
          if (!greenDetail || pinElevation == null) return null
          const at = sampleCourseGreenElevation(greenDetail, along(carry))
          const runFt = (chipDistanceYds - carry) * 3
          // Held to GSPro's height like the landing: Looper's map had 13% down on a green GSPro had falling
          // 6 ft, not 10, and the chips "ran" 35 to 90 yd (Sanctuary 13, 28 Dec).
          return at != null && runFt > 1 ? ((pinElevation - at) * heightScale) / runFt : null
        }
        let greenStarts: number | null = null
        for (let carry = 0; carry <= chipDistanceYds; carry += 0.5) {
          if (surfaceAt(carry) === 'green') { greenStarts = carry; break }
        }
        const green = { courseType: greenConditions?.courseType ?? 'medium', greenFirmness: greenConditions?.greenFirmness ?? 'medium', stimp: greenConditions?.stimp ?? null }
        const fairway = { courseType: fairwayConditions?.courseType ?? green.courseType, fairwayFirmness: fairwayConditions?.fairwayFirmness ?? 'medium' }
        const fromRough = !chipFromSand && normalizedCurrentSurface.includes('rough')
        // Sand or water within 3 yd either side of a landing spot: a short landing there is a gamble.
        const sideTrouble = (carry: number): LandingSurface | null => {
          const [x, y] = along(carry)
          for (const offset of [-3, -1.5, 1.5, 3]) {
            const kind = classifyPoint(hole, [x - dy * offset, y + dx * offset]).kind
            if (kind === 'bunker') return 'bunker'
            if (kind === 'water' || kind === 'penalty') return 'water'
          }
          return null
        }
        const options = chipOptions(
          chipDistanceYds,
          (carry) => ({ surface: surfaceAt(carry), gradeToHole: gradeToHole(carry), sideTrouble: sideTrouble(carry), riseFt: sizeForHeight ? landingRiseFt(carry) : null }),
          {
            green, fairway, fromRough: muniLie ? false : fromRough, fromSand: chipFromSand, lieUpDownDeg: chipLieUpDownDeg,
            lieFactors: muniLie,
            player: playerShortGame?.[family] ?? null,
            ...(family === 'wedge' ? { flightTrees: flightTreesFor(hole, ball, pinEstimate) } : {}),
          },
          greenStarts == null ? null : chipDistanceYds - greenStarts,
          family,
        )
        const grass = { soft: 'Bentgrass', medium: 'Bermuda', firm: 'Links' }[green.courseType]
        const conditions = `${grass} · ${green.greenFirmness} green, ${fairway.fairwayFirmness} fairway`
          + `${green.stimp ? ` · stimp ${green.stimp}` : ''}${fromRough ? ' · from the rough' : ''}${chipFromSand ? ' · from sand' : ''}`
        // The chip on show: the player's pick, else the one Looper would point to first.
        const shown = options.find((o) => armedChip?.shot === chipShotKey && o.type === armedChip.type)
          ?? defaultChip(options, chipDistanceYds)
        return {
          options,
          conditions,
          // The pin is always on GSPro's green. When Looper's green (OpenStreetMap's outline) ends within
          // a few yards of it on the ball's side, or misses it, the outline is likely short (Shinnecock 6,
          // 21 Nov: GSPro's green starts 13 yd in front of the pin, Looper's 3 to 5).
          greenEdgeUncertain: greenStarts == null || chipDistanceYds - greenStarts < GREEN_EDGE_DOUBT_YDS,
          shown: shown?.type ?? null,
          landingPoint: shown ? along(shown.flight.carryYds) : null,
          hasGreenMap: Boolean(greenDetail),
          riseFt,
          breakScale: heightScale,
          riseSource: hudRiseFt != null ? (sim === 'muni' ? 'Muni' as const : 'GSPro' as const) : mapRiseFt != null ? 'green map' as const : null,
          // Saved beside GSPro's height so the two can be checked against how chips really ran.
          mapRiseFt,
          family,
          // In mapped trees: the card says so and leaves the line out to the player.
          inTrees: ballInTrees(hole, ball, pinEstimate),
        }
  }
  const chipZoneLab = chipLabOn && chipLie && hole && pinEstimate && chipDistanceYds != null && chipDistanceYds <= CHIP_ZONE_YDS && chipDistanceYds > 1
    ? buildShortGame('chip', hole, pinEstimate, chipDistanceYds)
    : null
  const greenGuidance = !isGreenSurface && hole && greenDetail && trustedLivePin
    && liveMatchesHole && liveSnapshot?.ballSource !== 'world-provisional'
    && Math.hypot(ball[0] - trustedLivePin[0], ball[1] - trustedLivePin[1]) <= 260
      ? buildCourseGreenApproachTarget({
          hole, ball, pin: trustedLivePin, detail: greenDetail, exactPin: true,
        })
      : null
  const isTeeSurface = typeof authoritativeGsproSurface === 'string'
    && authoritativeGsproSurface.trim().toLowerCase() === 'tee'
  const hasOcrLie = lieObservation?.status === 'READY' && (
    (typeof lieObservation.upDownDegrees === 'number' && Number.isFinite(lieObservation.upDownDegrees))
    || (typeof lieObservation.leftRightDegrees === 'number' && Number.isFinite(lieObservation.leftRightDegrees))
  )
  // Only an explicit GSPro Shot 1 + TEE state may authorize tee-only
  // clubs. Unknown/unsynchronized live state is NOT a tee authorization.
  const shotOrigin: ShotOriginEligibility = liveMatchesHole
    // In practice every ball on a tee box is a tee shot, whatever number the sim gives it.
    && (nextShotNumber === 1 || practiceOn) && isTeeSurface
      ? 'tee'
      : liveMatchesHole && nextShotNumber != null
        ? 'non-tee' : 'unknown'
  const previewSlopeDeg = liveMatchesHole ? null : previewNumber('slope')
  // Beside Muni the slope is on its screen only, and that read can miss (the panel can be moved or
  // restyled). Looper's own height map fills in on fine LiDAR maps, scaled by Muni's lie strength.
  const muniLieStrength = muniNow?.conditions?.lieAngleStrength ?? 1
  const ballX = ball[0], ballY = ball[1], targetX = target[0], targetY = target[1]
  const muniMapLie = useMemo(() => (sim === 'muni' && liveMatchesHole && !isTeeSurface && !isGreenSurface && !hasOcrLie
    ? mapLieSlope(hole, [ballX, ballY], [targetX, targetY]) : null),
  [sim, liveMatchesHole, isTeeSurface, isGreenSurface, hasOcrLie, hole, ballX, ballY, targetX, targetY])
  const muniLieMiss = muniShot && muniScreenMiss && muniScreenMiss.shot === muniShot ? muniScreenMiss.why : null
  const hasLiveLie = isTeeSurface || hasOcrLie || muniMapLie != null || previewSlopeDeg != null
  const lieUpDownDeg = isTeeSurface
    ? 0
    : hasOcrLie
      && typeof lieObservation?.upDownDegrees === 'number'
      && Number.isFinite(lieObservation.upDownDegrees)
      ? lieObservation.upDownDegrees
      : muniMapLie ? Math.round(muniMapLie.upDownDeg * muniLieStrength * 10) / 10
        : previewSlopeDeg != null ? 0 : null
  const lieLeftRightDeg = isTeeSurface
    ? 0
    : hasOcrLie
      && typeof lieObservation?.leftRightDegrees === 'number'
      && Number.isFinite(lieObservation.leftRightDegrees)
      ? -lieObservation.leftRightDegrees
      : muniMapLie ? Math.round(muniMapLie.leftRightDeg * muniLieStrength * 10) / 10
        : previewSlopeDeg
  const lieSource = isTeeSurface
    ? (sim === 'muni' ? 'Tee: flat (0.0° / 0.0°)' : 'GSPro tee invariant (0.0° / 0.0°)')
    : hasOcrLie
      ? lieObservation?.source ?? 'GSPro lie OCR'
      : muniMapLie ? `Looper's map (${muniLieMiss ?? "Muni's lie box wasn't read"})` : undefined

  // What only a Muni round knows, for the pick saved while the round is on (muniPickLog).
  muniPickRef.current = sim === 'muni' && liveMatchesHole && liveSnapshot?.nextShotNumber != null
    ? {
        key: `${holeNumber}|${liveSnapshot.nextShotNumber}|${Math.round(ball[0])}|${Math.round(ball[1])}`,
        roundId: liveSnapshot.roundId ?? null, tee: muniSurface === 'tee',
        detail: {
          shot: liveSnapshot.nextShotNumber, toPinYds: muniToPinYds, savedLie: muniNow?.rawLie ?? null,
          lieKeeps: muniLie, lieBoxMiss: muniLieMiss, slopeFromMap: muniMapLie != null, greenYards: simGreenYards,
          screenRead: muniReadStat && muniReadStat.shot === `${holeNumber}|${liveSnapshot.nextShotNumber}|${Math.round(ball[0])}|${Math.round(ball[1])}` ? { lieAfterMs: muniReadStat.lieAfterMs, attempt: muniReadStat.attempt, tookMs: muniReadStat.tookMs, windSeenMph: muniReadStat.windSeenMph } : null,
          windSetting: muniNow?.conditions?.wind ? { usedMph: muniNow.conditions.wind.speedMph, rangeMph: muniNow.conditions.wind.speedRangeMph ?? null } : null,
          settings: muniNow?.conditions ? {
            stimp: muniNow.conditions.stimp, altitudeFt: muniNow.conditions.altitudeFt, lieStrength: muniNow.conditions.lieAngleStrength,
            penaltiesOn: muniNow.conditions.liePenaltiesOn, sandYds: [muniNow.conditions.bunkerGreensideYds, muniNow.conditions.bunkerFairwayYds],
          } : null,
        },
      }
    : null
  useEffect(() => {
    if (isGreenSurface) {
      setArmedClub(null)
      resetArm()
      setInspectedAimOffset(null)
    }
  }, [isGreenSurface])

  // Wind and lie arrive a few seconds after a shot becomes current (companion
  // HUD read). Calculating before then produced a calm/flat recommendation that
  // was replaced moments later. Hold the first calculation for each shot until
  // both are read, or CONDITIONS_WAIT_MS passes (then go without them).
  const CONDITIONS_WAIT_MS = 12_000
  // With others in the round, your shot starts afresh when your turn comes: GSPro's screen was someone
  // else's until then, and a linked player on the same tee is a different shot. Solo: the key as before.
  const linkedTurnKey = followedLinkedId ? followKey : null
  const turnPart = someoneElseUp ? '|not-up' : linkedTurnKey ? `|${linkedTurnKey}` : ''
  const shotConditionsKey = liveMatchesHole
    ? `${captureRoundId ?? 'round'}|${courseId}|${holeNumber}|${nextShotNumber ?? '?'}|${liveSnapshot?.latestShotKey ?? 'start'}${turnPart}`
    : null
  const [conditionsWait, setConditionsWait] = useState<{ key: string; expired: boolean } | null>(null)
  useEffect(() => {
    if (!shotConditionsKey) return
    setConditionsWait({ key: shotConditionsKey, expired: false })
    const timer = window.setTimeout(
      () => setConditionsWait({ key: shotConditionsKey, expired: true }), CONDITIONS_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [shotConditionsKey])
  const companionReadsConditions = Boolean(companionStatus?.capabilities?.liveObservations)
    && companionStatus?.gspro.status === 'connected'
  // Two ways to stop waiting for the wind (see windWait.ts): the round has none, or the
  // companion has twice said it can't read it for this shot. Reads carry on in the background.
  const [windWait, setWindWait] = useState<ShotWindWait>({ key: null, failed: 0, calmRound: false })
  // Simple view (Brian, 6 Dec): to the pin, the adjustment, plays like, the club, the odds. The
  // full page is one tap away ("Why?"). ?view=simple|full sets it for a preview.
  const [simpleView, setSimpleView] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    const asked = new URLSearchParams(window.location.search).get('view')
    if (asked === 'simple' || asked === 'full') return asked === 'simple'
    return loadCardView() === 'simple'
  })
  const chooseSimpleView = (simple: boolean) => {
    setSimpleView(simple)
    saveCardView(simple ? 'simple' : 'full')
  }
  // The base view is also set in Settings (opened in another tab from the account menu).
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === CARD_VIEW_KEY) setSimpleView(loadCardView() === 'simple') }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const [windMinWaitKey, setWindMinWaitKey] = useState<string | null>(null)
  const [windReadReadyKey, setWindReadReadyKey] = useState<string | null>(null)
  const windWaitStartRef = useRef<{ key: string | null; atMs: number }>({ key: null, atMs: 0 })
  if (windWaitStartRef.current.key !== shotConditionsKey) windWaitStartRef.current = { key: shotConditionsKey, atMs: Date.now() }
  useEffect(() => {
    setWindWait(startShotWindWait(captureRoundId ?? null, shotConditionsKey))
    if (!shotConditionsKey) return
    const timer = window.setTimeout(() => setWindMinWaitKey(shotConditionsKey), GIVE_UP_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [shotConditionsKey, captureRoundId])
  // A tee where GSPro's files gave no ball (14 Dec): one player's every tee, cause not known. Record
  // what GSPro sent, once per hole, so the cause can be read from his next round. Nothing a player
  // sees changes, and it never fires on a normal tee (those have a ball).
  const teeNoBallLogRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (sim === 'muni' || !liveSnapshot || liveSnapshot.nextShotNumber !== 1 || liveSnapshot.ballSource !== 'unavailable') return
    // A dropped ball in practice that couldn't be placed is not a tee with no ball.
    if (liveSnapshot.practice?.ball === 'spot') return
    const key = `${liveSnapshot.roundId ?? ''}|${liveSnapshot.holeNumber ?? ''}|${liveSnapshot.preShotStart?.recordKey ?? ''}`
    if (teeNoBallLogRef.current.has(key) || teeNoBallLogRef.current.size >= 40) return
    teeNoBallLogRef.current.add(key)
    const pre = liveSnapshot.preShotStart
    void import('../cloud/cloudPersistence')
      .then((cloud) => cloud.writeDiagnosticEventToCloud({
        courseKey: liveSnapshot.courseKey ?? undefined,
        holeNumber: liveSnapshot.holeNumber ?? undefined,
        component: 'tee-no-ball',
        modelVersion: 'tee-no-ball-v1',
        result: `hole ${liveSnapshot.holeNumber ?? '?'} shown ${hole?.holeNumber ?? '?'}`,
        reason: (liveSnapshot.warnings ?? []).join(' | ').slice(0, 600),
        metadata: {
          snapshot: {
            hole: liveSnapshot.holeNumber, shot: liveSnapshot.nextShotNumber, roundId: liveSnapshot.roundId,
            surface: liveSnapshot.surface, surfaceSource: liveSnapshot.surfaceSource,
            distanceToPinYds: liveSnapshot.distanceToPinYds, pinSource: liveSnapshot.pinSource ?? null,
            latestShot: liveSnapshot.latestShot ? { hole: liveSnapshot.latestShot.holeNumber, shot: liveSnapshot.latestShot.holeShot } : null,
          },
          preShot: pre ? {
            hole: pre.holeNumber, shot: pre.shotNumber, roundId: pre.roundId, courseKey: pre.courseKey,
            surface: pre.surface, surfaceRaw: pre.surfaceRaw, distanceToPinYds: pre.distanceToPinYds, hasShotId: pre.shotId != null,
          } : null,
          page: { hole: hole?.holeNumber ?? null, courseId, hudYds: hudShotOneYds ?? null, teeSet: loadActiveLiveCaddieRound()?.normalizedTeeSet ?? null },
          warnings: liveSnapshot.warnings ?? [],
        },
      }))
      .catch(() => undefined)
  }, [liveSnapshot, hole, sim, courseId, hudShotOneYds])
  const windMissLogRef = useRef<{ count: number; seen: Set<string> }>({ count: 0, seen: new Set() })
  const windDirectionOnlyRef = useRef<{ key: string; direction: WindDirectionRead } | null>(null)
  // The shot whose wind speed is the round's band middle, with its own direction (14 Dec).
  const [bandWindKey, setBandWindKey] = useState<string | null>(null)
  useEffect(() => {
    if (!nativeObservations || !shotConditionsKey) return
    // A read taken before this shot became current says nothing about this shot's wind.
    const seenAt = Date.parse(nativeObservations.observedAt ?? '')
    if (!Number.isFinite(seenAt) || seenAt < windWaitStartRef.current.atMs) return
    const read = nativeObservations.ocr?.wind ?? null
    if (read) noteRoundWindRead(captureRoundId ?? null, shotConditionsKey, read)
    if (read?.status === 'READY' && Number.isFinite(read.speedMph)) setWindReadReadyKey(shotConditionsKey)
    setWindWait((current) => afterWindRead(current, shotConditionsKey, read))
    // The arrow (or compass letters) of a read whose number couldn't be read: kept for this shot.
    const direction = directionOfFailedRead(read)
    if (direction) windDirectionOnlyRef.current = { key: shotConditionsKey, direction }
    // Why a wind read failed (11 Dec): the companion's own words for it (what the text read as,
    // whether the arrow was found), never pixels. Once per shot and wording, 40 a visit at most.
    if (read && windReadFailed(read) && windMissLogRef.current.count < 40) {
      const extra = read as Record<string, unknown>
      const logKey = `${shotConditionsKey}|${read.rawText ?? ''}|${read.note ?? ''}`
      if (!windMissLogRef.current.seen.has(logKey)) {
        windMissLogRef.current.seen.add(logKey)
        windMissLogRef.current.count += 1
        void import('../cloud/cloudPersistence')
          .then((cloud) => cloud.writeDiagnosticEventToCloud({
            component: 'wind-read',
            modelVersion: 'wind-miss-v1',
            result: String(read.status ?? 'UNKNOWN'),
            reason: String(read.note ?? '').slice(0, 300),
            metadata: {
              rawText: read.rawText ?? null, hudLayout: extra.hudLayout ?? null, speedMph: read.speedMph ?? null,
              arrowScreenDegrees: extra.arrowScreenDegrees ?? null, shot: shotConditionsKey,
              // The window itself: a player whose window is never seen (27 Dec) had no wind, lie or aim, and nothing said why.
              capture: nativeObservations.minimap ? `${nativeObservations.minimap.status}${nativeObservations.minimap.reason ? `: ${nativeObservations.minimap.reason}` : ''}` : null,
              window: nativeObservations.gspro?.window?.bounds ? `${nativeObservations.gspro.window.bounds.width}x${nativeObservations.gspro.window.bounds.height}` : null,
            },
          }))
          .catch(() => undefined)
      }
    }
  }, [nativeObservations, shotConditionsKey, captureRoundId])
  const calmRound = windWait.key === shotConditionsKey && windWait.calmRound
  // GSPro's Calm setting, as far as this round has shown (windWait.ts): no wind wait, no wind in the pick.
  const lightRound = sim === 'gspro' && windWait.key === shotConditionsKey && windWait.lightRound === true
  useEffect(() => {
    if (!windShotKey) return
    if (!lightRound) { setLightWindShot((current) => (current === windShotKey ? null : current)); return }
    // Only a shot with no wind of its own yet; one that starts from the last wind on the hole keeps it.
    if (!hasLiveWind) setLightWindShot(windShotKey)
  }, [windShotKey, lightRound, hasLiveWind])
  // The wind's direction was read but its speed wasn't (GSPro 4's wind box: the arrow reads, the
  // number doesn't; more than half of one player's shots played as no wind). GSPro's wind stays in
  // one band all round, so at the moment Looper would go ahead with no wind, it uses the middle of
  // this round's band with this shot's own direction instead. A real read still replaces it.
  useEffect(() => {
    if (sim !== 'gspro' || !shotConditionsKey || hasLiveWind || calmRound || lightRound) return
    if (!windWaitOver(windWait, shotConditionsKey, windMinWaitKey === shotConditionsKey)) return
    const kept = windDirectionOnlyRef.current
    if (!kept || kept.key !== shotConditionsKey) return
    const middle = roundWindMiddleMph(captureRoundId ?? null)
    if (middle == null || middle <= 0) return
    setBandWindKey(shotConditionsKey)
    requestGsproWindRefresh({
      status: 'READY', speedMph: middle, directionDegrees: kept.direction.directionDegrees,
      convention: kept.direction.convention, referenceFrame: kept.direction.referenceFrame,
      rawText: `band middle ${middle} mph`,
    })
  }, [sim, shotConditionsKey, hasLiveWind, calmRound, lightRound, windWait, windMinWaitKey, captureRoundId])
  const windFromBand = bandWindKey === shotConditionsKey && windReadReadyKey !== shotConditionsKey
  // The wind was read but Looper can't use it for this shot: waiting longer won't change
  // that, so go ahead after the minimum wait instead of the 12 s cap (Brian, 5 Dec).
  const windReadButUnused = windReadReadyKey === shotConditionsKey && windMinWaitKey === shotConditionsKey
  const windWaitDone = windReadButUnused || windWaitOver(windWait, shotConditionsKey, windMinWaitKey === shotConditionsKey)
  // Someone else is up: GSPro's screen is theirs, so don't wait on it; the pick shows now and
  // takes your wind and lie when it's your turn.
  const waitingForConditions = companionReadsConditions
    && !someoneElseUp
    && shotConditionsKey != null
    && !(conditionsWait?.key === shotConditionsKey && conditionsWait.expired)
    && !((hasLiveWind || windWaitDone) && hasLiveLie)
  // Saved with the shot that's hit next: the wind the pick had, and whether GSPro's was read.
  useEffect(() => {
    if (!shotConditionsKey || waitingForConditions || isGreenSurface) return
    noteLiveShotWind({
      mph: windMph,
      relativeFromDeg: hasLiveWind && windMph > 0 ? windRelativeDeg : null,
      basis: hasLiveWind ? (windFromLastShot ? 'same-hole' : windFromBand ? 'band' : 'read') : calmRound ? 'calm-round' : lightRound ? 'light-round' : 'not-read',
    })
  }, [shotConditionsKey, waitingForConditions, isGreenSurface, hasLiveWind, windMph, windRelativeDeg, calmRound, lightRound, windFromLastShot, windFromBand])

  // For the saved pick timing: the companion's latest read and how many came back for this shot.
  const pickReadRef = useRef<{ key: string | null; reads: number; observation: LooperCompanionLiveObservations | null; hadWind: boolean; hadLie: boolean }>(
    { key: null, reads: 0, observation: null, hadWind: false, hadLie: false })
  if (pickReadRef.current.key !== shotConditionsKey) pickReadRef.current = { key: shotConditionsKey, reads: 0, observation: null, hadWind: false, hadLie: false }
  pickReadRef.current.hadWind = hasLiveWind
  pickReadRef.current.hadLie = hasLiveLie
  useEffect(() => {
    if (!nativeObservations) return
    pickReadRef.current.reads += 1
    pickReadRef.current.observation = nativeObservations
  }, [nativeObservations])

  const needsWaypointsRef = useRef(true)
  needsWaypointsRef.current = !liveSnapshot
    || (liveSnapshot.teePlacement === 'provisional' && liveSnapshot.nextShotNumber === 1)
    // On Course Practice with no yardage box on screen: the minimap's yardage markers are the only
    // ruler. Not on the first read at a spot, so the wind and lie still come back fast.
    || (practiceActive && practiceBoxYds == null && pickReadRef.current.reads >= 1)
    || practiceRefresh?.state === 'reading'
  // ...and look more often than the usual 16 s, so a dropped ball is noticed sooner.
  const practiceWatchMap = practiceActive && nativeVisualActive
  useEffect(() => {
    if (!practiceWatchMap) return undefined
    const timer = window.setInterval(() => nativeVisualRef.current?.refreshNow(), 8000)
    return () => window.clearInterval(timer)
  }, [practiceWatchMap])

  // A new shot: read GSPro now (not at the next 16 s poll), and again every
  // 3 s while wind or lie is still missing.
  useEffect(() => {
    if (!shotConditionsKey) return
    const first = window.setTimeout(() => nativeVisualRef.current?.refreshNow(), 800)
    return () => window.clearTimeout(first)
  }, [shotConditionsKey])
  useEffect(() => {
    if (!waitingForConditions) return
    const retry = window.setInterval(() => nativeVisualRef.current?.refreshNow(), 3000)
    return () => window.clearInterval(retry)
  }, [waitingForConditions, shotConditionsKey])

  // How long each step took for this shot (shown under Details).
  const shotTimingRef = useRef<{ key: string | null; shotAt: number; conditionsAt: number | null; recStartAt: number | null; recorded: boolean }>(
    { key: null, shotAt: 0, conditionsAt: null, recStartAt: null, recorded: false })
  const [recTiming, setRecTiming] = useState<{ conditionsMs: number | null; recMs: number; totalMs: number; workers: number } | null>(null)
  if (shotConditionsKey && shotTimingRef.current.key !== shotConditionsKey) {
    shotTimingRef.current = { key: shotConditionsKey, shotAt: performance.now(), conditionsAt: null, recStartAt: null, recorded: false }
  }
  if (shotConditionsKey && !waitingForConditions && shotTimingRef.current.conditionsAt == null) {
    shotTimingRef.current.conditionsAt = performance.now()
  }

  // Where the pin came from, for the saved pick inputs (read when a pick lands).
  const pickPinStoryRef = useRef<Record<string, unknown>>({})
  pickPinStoryRef.current = {
    source: liveSnapshot?.pinSource ?? null,
    snapshotPin: snapshotExactPin,
    snapshotPinErrorYds: liveSnapshot?.pinDistanceValidationErrorYds ?? null,
    pinDayPicked,
    playerBoxYds: hudShotOneYds,
    playerBoxHeightFt: hudElevationFt,
    courseFilePin: hudGuess?.pinLocal ?? null,
    courseFilePinNote: hudGuess?.note ?? null,
    replaced: pinCheck.overridden,
    note: pinCheck.note,
    gsproDistanceYds: liveSnapshot?.distanceToPinYds ?? null,
    shownDistanceYds: effectiveDistanceToPinYds,
    ballSource: liveSnapshot?.ballSource ?? null,
    teePlacement: liveSnapshot?.teePlacement ?? null,
    liveHole: liveSnapshot?.holeNumber ?? null,
    liveShot: liveSnapshot?.nextShotNumber ?? null,
    gsproHazards: gkdOverlay && gkdOverlay.source === rawHole ? gkdOverlay.hazardSummary ?? null : null,
    greenMovedToGspro: Boolean(gkdOverlay && gkdOverlay.source === rawHole && gkdOverlay.anchoredSurfaces),
  }

  useEffect(() => {
    if (!hole || isGreenSurface || spatialPositionUnavailable || holdFirstTeeRecommendation) {
      setEvaluations([])
      setEvaluationError(null)
      setEvaluationPending(false)
      return
    }
    if (waitingForConditions || waitingForKit) {
      setEvaluations([])
      setEvaluationError(null)
      setEvaluationPending(true)
      return
    }

    let cancelled = false
    const recStartAt = performance.now()
    shotTimingRef.current.recStartAt = recStartAt
    setEvaluations([])
    setEvaluationError(null)
    setEvaluationPending(true)

    // Each club's evaluation is independent, so the bag is split across a few
    // workers (one per spare core, up to 4) and ranked once here. Same result
    // as one worker, a fraction of the wait (5.9 s single-threaded on the sim).
    const clubIds = Array.from(new Set([
      ...sessions.flatMap((session) => session.shots.map((shot) => shot.club)),
      // Quick Bag clubs have numbers without range shots; they need a worker too.
      ...startingBagClubs(quickBagPrior),
    ]))
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2
    const parallelism = Math.max(1, Math.min(4, cores - 1, clubIds.length))
    const groups: (string[] | undefined)[] = parallelism > 1
      ? Array.from({ length: parallelism }, (_, g) => clubIds.filter((_, i) => i % parallelism === g))
      : [undefined]
    const workers = groups.map(() => new Worker(new URL('./LiveCaddieWorker.ts', import.meta.url), {
      type: 'module',
    }))
    const parts: ClubAimEvaluation[][] = []
    let remaining = groups.length
    const stopAll = () => workers.forEach((worker) => worker.terminate())
    const fail = (error: string) => {
      if (cancelled) return
      cancelled = true
      stopAll()
      setEvaluations([])
      setEvaluationError(error)
      setEvaluationPending(false)
    }
    const finish = (evaluations: ClubAimEvaluation[]) => {
      setEvaluations(evaluations)
      setEvaluationError(null)
      const done = performance.now()
      const t = shotTimingRef.current
      // The first recommendation for a shot is the one that matters; later
      // recalculations (another aim inspected) don't reset the clock.
      if (!t.recorded) {
        const timing = {
          conditionsMs: t.conditionsAt != null ? t.conditionsAt - t.shotAt : null,
          recMs: done - recStartAt,
          totalMs: done - t.shotAt,
          workers: groups.length,
        }
        setRecTiming(timing)
        // Which read was missing, and how long the companion's read takes on this PC.
        const seen = pickReadRef.current
        const ms = seen.observation?.timingMs
        const read = {
          wind: seen.observation?.ocr?.wind?.status ?? null,
          lie: seen.observation?.ocr?.lie?.status ?? null,
          hadWind: seen.hadWind,
          hadLie: seen.hadLie,
          reads: seen.reads,
          companionMs: ms?.total ?? null,
          captureMs: ms?.nativeCapture ?? null,
          minimapMs: ms?.minimapTotal ?? null,
          windMs: ms?.windOcr ?? null,
          hudMs: ms?.hudOcr ?? null,
          lieMs: ms?.lieOcr ?? null,
        }
        // Saved with the shot that's hit next, so the wait can be measured on real rounds.
        noteLivePickTiming({ ...timing, read })
      }
      t.recorded = true
      // Every pick, not only the first: the last one before the shot is what was on screen.
      const best = evaluations.find((evaluation) => evaluation.decisionRank === 1) ?? null
      const surfaceCounts: Record<string, number> = {}
      for (const surface of hole.surfaces) surfaceCounts[surface.kind] = (surfaceCounts[surface.kind] ?? 0) + 1
      const pickInputs = {
        courseId, hole: hole.holeNumber,
        ball, target,
        pinUsed: request.environment.exactPinLocalYds,
        layupPin: request.environment.layupPin ?? null,
        mapPin: hole.markers.pin,
        pin: pickPinStoryRef.current,
        surface: surfaceOverride, shotOrigin,
        heightFt: elevationDeltaFt, heightSource: elevationSource,
        airFt: airAltitudeFt, airSource: airAltitudeSource,
        lieUpDownDeg, lieLeftRightDeg, lieSource,
        windMph, windRelativeDeg,
        fairways: fairwayConditions ?? null, greens: greenConditions ?? null, roll: applyFairwayRoll,
        greenDetail: request.environment.greenDetail != null,
        learnedLies: request.learnedSurfaceFactors,
        groundSource: hole.terrain?.source ?? null,
        surfaces: surfaceCounts,
        clubs: clubIds.length, workers: groups.length,
        topClub: best?.club ?? null,
      }
      noteLivePickInputs(pickInputs)
      const muni = muniPickRef.current
      if (muni) {
        const options = evaluations.filter((evaluation) => evaluation.decisionRank != null)
          .sort((a, b) => (a.decisionRank ?? 99) - (b.decisionRank ?? 99)).slice(0, 4)
          .map((evaluation) => ({
            club: evaluation.club, rank: evaluation.decisionRank, carry: Math.round(evaluation.modeledCarryYds), total: Math.round(evaluation.modeledTotalYds),
            aim: evaluation.bestCandidate?.aimOffsetYds ?? null, surface: evaluation.surfaceLabel,
          }))
        noteMuniPick(muni.key, {
          courseKey: courseId, holeNumber: hole.holeNumber, topClub: best?.club ?? null,
          // Around the green the chip or wedge card shows in place of these club options (14 Dec: an
          // 11-yard chip's log read "LW, 86 yd carry", which the player never saw). Say which card was up.
          metadata: { ...pickInputs, options, muni: muni.detail, shortGameCard: shownShortGameCardRef.current
            ? { family: shownShortGameCardRef.current.family, distanceYds: shownShortGameCardRef.current.distanceYds, shown: shownShortGameCardRef.current.shown }
            : null },
          from: { roundId: muni.roundId, toPinYds: typeof muni.detail.toPinYds === 'number' ? muni.detail.toPinYds : null, tee: muni.tee },
        }, JSON.stringify([best?.club ?? null, lieUpDownDeg, lieLeftRightDeg, lieSource ?? null, surfaceOverride ?? null]))
      }
      setEvaluationPending(false)
    }
    const request = {
      learnedSurfaceFactors: learnedSurfaceFactors(),
      sessions: planningSessions,
      hole,
      ball,
      target,
      environment: {
        quickBag: quickBagPrior,
        windMph,
        windRelativeDeg,
        elevationDeltaFt,
        elevationSource,
        airAltitudeFt,
        airAltitudeSource,
        surfaceOverride,
        surfaceLaunchFactors,
        shotOrigin,
        lieUpDownDeg,
        lieLeftRightDeg,
        lieSource,
        exactPinLocalYds: trustedLivePin,
        fairwayConditions,
        greenConditions,
        applyFairwayRoll,
        layupPin,
        greenDetail: trustedLivePin && liveSnapshot?.ballSource !== 'world-provisional'
          ? greenDetail : null,
      },
      nowMs: Date.now(),
    }
    workers.forEach((worker, index) => {
      worker.onmessage = (event: MessageEvent<LiveCaddieWorkerMessage>) => {
        if (cancelled) return
        const message = event.data
        worker.terminate()
        if (message.type !== 'success') { fail(message.error); return }
        parts[index] = message.evaluations
        remaining -= 1
        if (remaining > 0) return
        finish(groups[0] ? rerankClubs(parts.flat()) : parts[0])
      }
      worker.onerror = (event) => fail(event.message || 'Live Caddie decision worker failed.')
      worker.postMessage({ ...request, onlyClubs: groups[index] })
    })

    return () => {
      cancelled = true
      stopAll()
    }
  }, [
    planningSessions,
    hole,
    ball,
    target,
    isGreenSurface,
    spatialPositionUnavailable,
    holdFirstTeeRecommendation,
    waitingForConditions,
    waitingForKit,
    windMph,
    windRelativeDeg,
    elevationDeltaFt,
    elevationSource,
    airAltitudeFt,
    airAltitudeSource,
    surfaceOverride,
    surfaceLaunchFactors,
    shotOrigin,
    lieUpDownDeg,
    lieLeftRightDeg,
    lieSource,
    trustedLivePin, greenDetail, layupPin, quickBagPrior, fairwayConditions, greenConditions, applyFairwayRoll,
  ])

  // GSPro's own ball-to-pin height for this shot when it was read, for a shot going at the pin; else Looper's map.
  const strategyTargetNearPin = pinEstimate != null && pointDistance(target, pinEstimate) <= WEDGE_TARGET_NEAR_PIN_YDS
  const strategyRiseFt = strategyTargetNearPin && hudReading && liveMatchesHole
    && hudReading.shotNumber === liveSnapshot?.nextShotNumber && pinEstimate
    && hudReading.distanceToPinYds != null && Math.abs(hudReading.distanceToPinYds - pointDistance(ball, pinEstimate)) <= 2.5
    && typeof hudReading.elevationFt === 'number' && Number.isFinite(hudReading.elevationFt)
    ? hudReading.elevationFt : elevationDeltaFt
  const shotStrategy = hole && !isGreenSurface && !holdFirstTeeRecommendation
    && !spatialPositionUnavailable && !evaluationPending
    ? buildUnderRangeShotStrategy({
        evaluations,
        hole,
        ball,
        target,
        pin: trustedLivePin ?? pinEstimate,
        greenDetail: trustedLivePin && liveSnapshot?.ballSource !== 'world-provisional'
          ? greenDetail : null,
        trustedPin: Boolean(trustedLivePin && liveSnapshot?.ballSource !== 'world-provisional'),
        // Checked against real GSPro wedges only, so Muni keeps the share of the full club.
        conditions: sim === 'muni' ? null : {
          riseFt: strategyRiseFt, altitudeFt: airAltitudeFt, windMph, windRelativeDeg,
          surface: normalizedCurrentSurface, lieLeftRightDeg: lieObservation?.status === 'READY' ? lieLeftRightDeg : null,
        },
      })
    : null
  const isShotStrategy = Boolean(shotStrategy)
  // Partial wedges: where Shot Strategy shows (under the shortest full club), past the chip zone,
  // going at the pin. Deep rough keeps the Shot Strategy card: not measured. Sand joined on 28 Dec, once the
  // swing it takes was checked on real shots (partialSwing.ts).
  const wedgeLab = chipLabOn && !chipZoneLab && shotStrategy && hole && pinEstimate && chipLie && (!chipFromSand || shotStrategy.partial != null)
    && chipDistanceYds != null && chipDistanceYds > CHIP_ZONE_YDS
    && pointDistance(shotStrategy.target, pinEstimate) <= WEDGE_TARGET_NEAR_PIN_YDS
    ? buildShortGame('wedge', hole, pinEstimate, chipDistanceYds)
    : null
  const chipLab = chipZoneLab ?? wedgeLab
  // The labs are beta (Brian, 28 Nov): say so the first time a player reaches one, and keep a tag on the card.
  const [labsInfoOpen, setLabsInfoOpen] = useState(false)
  const inLab = chipLab != null
  useEffect(() => {
    if (inLab && !seenOnce(LABS_BETA_SEEN_KEY)) setLabsInfoOpen(true)
  }, [inLab])
  const closeLabsInfo = useCallback(() => { markSeen(LABS_BETA_SEEN_KEY); setLabsInfoOpen(false) }, [])
  const isWedgeLab = chipLab?.family === 'wedge'
  // Wind, height and air, from the same ledger Shot Strategy shows: the carry to swing for, and the aim.
  const wedgePlayRatio = isWedgeLab && shotStrategy && shotStrategy.targetDistanceYds > 1
    ? shotStrategy.effectiveDistanceYds / shotStrategy.targetDistanceYds : 1
  // The wind only: the card adds the side slope itself, and counted it twice until 28 Dec.
  const wedgeWindAimLeftFt = isWedgeLab && shotStrategy ? (shotStrategy.partial?.windDriftYds ?? shotStrategy.effectiveLateralChangeYds) * 3 : 0
  const wedgeLieYds = isWedgeLab ? shotStrategy?.partial?.surfaceYds ?? null : null
  // What the chip or wedge card shows, sampled with the recommendation so each real chip keeps the
  // carry and run the card expected next to what GSPro did (28 Nov).
  const shownShortGameCard: Omit<ShownShortGameCard, 'seenAt'> | null = chipLab && chipDistanceYds != null ? {
    family: chipLab.family,
    distanceYds: round1(chipDistanceYds),
    shown: chipLab.shown,
    picked: Boolean(armedChip && armedChip.shot === chipShotKey && armedChip.type === chipLab.shown),
    conditions: {
      courseType: greenConditions?.courseType ?? 'medium',
      greenFirmness: greenConditions?.greenFirmness ?? 'medium',
      fairwayFirmness: fairwayConditions?.fairwayFirmness ?? 'medium',
      stimp: greenConditions?.stimp ?? null,
      fromRough: !chipFromSand && normalizedCurrentSurface.includes('rough'),
      fromSand: chipFromSand,
    },
    playsLikeRatio: round1(wedgePlayRatio * 100) / 100,
    riseFt: chipLab.riseFt == null ? null : round1(chipLab.riseFt),
    riseSource: chipLab.riseSource,
    mapRiseFt: chipLab.mapRiseFt == null ? null : round1(chipLab.mapRiseFt),
    greenEdgeUncertain: chipLab.greenEdgeUncertain,
    options: chipLab.options.map((o) => ({
      type: o.type,
      launchDeg: round1(o.launchDeg),
      carryYds: round1(o.flight.carryYds),
      levelCarryYds: round1(o.levelCarryYds),
      runYds: round1(o.runYds),
      landsOn: o.landsOn,
      verdict: o.verdict,
      ballSpeedMph: round1(o.swingFlight.ballSpeedMph),
      spinRpm: Math.round(o.swingFlight.spinRpm),
      ownFlight: o.ownFlight,
      runGrade: o.runGrade == null ? null : Math.round(o.runGrade * 1000) / 1000,
    })),
  } : null
  const shownShortGameCardRef = useRef(shownShortGameCard)
  useEffect(() => { shownShortGameCardRef.current = shownShortGameCard })
  useEffect(() => {
    setShortGameCardSource(() => shownShortGameCardRef.current)
    return () => setShortGameCardSource(null)
  }, [])
  const recommendation = isShotStrategy ? null : evaluations[0] ?? null
  // Caddie vs you: what the engine saw for its pick and the alternatives, kept
  // with the Arm so Rounds can price a club change in strokes, not just name it.
  const decisionOptionsJson = useMemo(
    () => (isShotStrategy ? null : serializeDecisionOptions(evaluations, previewClub)),
    [evaluations, previewClub, isShotStrategy],
  )
  // A user-selected club is metadata in Partial Shot Strategy, never a
  // modeled partial-flight recommendation; tee-only clubs remain prohibited.
  const eligibleArmedClub = armedClub && clubEligibleForShot(armedClub, shotOrigin)
    ? armedClub : null
  const eligiblePreviewClub = previewClub && clubEligibleForShot(previewClub, shotOrigin)
    ? previewClub : null
  const chosenClub = eligibleArmedClub ?? eligiblePreviewClub
  const viewedEvaluation = isShotStrategy
    ? shotStrategy?.referenceEvaluation ?? null
    : chosenClub
      ? evaluations.find((evaluation) => evaluation.club === chosenClub) ?? null
      : recommendation
  const viewedBestCandidate = viewedEvaluation?.bestCandidate ?? null
  const inspectedCandidate = !isShotStrategy && viewedEvaluation
    ? viewedEvaluation.candidates.find((candidate) => candidate.aimOffsetYds === inspectedAimOffset)
      ?? viewedBestCandidate
      ?? null
    : null
  const risk = isShotStrategy ? null : inspectedCandidate?.riskProfile ?? null
  // Aim line pills on the map: same club, three lines to choose between.
  const aimLineOptions = useMemo(
    () => (isShotStrategy || !viewedEvaluation ? [] : pickAimLineOptions(viewedEvaluation.candidates, viewedBestCandidate)),
    [isShotStrategy, viewedEvaluation, viewedBestCandidate],
  )
  // The safe play: shown under the arm button only when the math pick carries
  // real risk and a safer club or line costs little (display only; the
  // headline is unchanged). Tapping it switches the card to that pick.
  const safePick = useMemo(() => (isShotStrategy || evaluations.length === 0 ? null : pickSafeAlternative(evaluations)), [evaluations, isShotStrategy])
  const safePickChosen = safePick != null && viewedEvaluation?.club === safePick.club
    && inspectedCandidate?.aimOffsetYds === safePick.candidate.aimOffsetYds
  // The close call: the next club is as good within a few hundredths of a stroke (Tobacco Road 14:
  // 7i over 8i by 0.01). Shares the slot with the safe play; display only.
  const closeCall = useMemo(() => (isShotStrategy || evaluations.length === 0 ? null : pickCloseCall(evaluations, safePick)), [evaluations, isShotStrategy, safePick])
  // "Lands 2 short" means something only when both clubs go at the pin, not off a tee or on a layup.
  const closeCallAtPin = closeCall != null && !isTeeSurface && pinEstimate != null
    && pointDistance(closeCall.evaluation.planningTarget, pinEstimate) <= 8
    && pointDistance(closeCall.pick.candidate.aimPoint ?? closeCall.evaluation.planningTarget, pinEstimate) <= 25
  const closeCallChosen = closeCall != null && viewedEvaluation?.club === closeCall.club
  // Green read (steepness, tilt, tiers, spines). Shown only when this shot can
  // actually get to the green: the expected finish reaches the front of the
  // green, or comes up no more than ~20 yd short. Tee shots on par 4s and 5s
  // and lay-ups stay clean.
  const greenReadAnalysis = useMemo(() => {
    if (!hole || !greenDetail) return null
    const greens = hole.surfaces.filter((s) => s.kind === 'green').flatMap((s) => s.polygons)
    return analyzeGreen(greenDetail, greens)
  }, [hole, greenDetail])
  // Chip lab: the aim that lets each chip's run break to the hole, from the green map's slope.
  const chipBreakKey = chipLab ? `${chipShotKey}|${chipLab.breakScale.toFixed(2)}|${chipLab.options.map((o) => `${o.flight.carryYds.toFixed(1)}/${o.runYds.toFixed(1)}`).join(',')}` : null
  const chipBreak = useMemo(() => {
    if (!chipLab || !greenReadAnalysis || !pinEstimate) return null
    const slope = slopeFieldFromGreenRead(greenReadAnalysis)
    return Object.fromEntries(chipLab.options.map((o) => {
      const aim = chipBreakAimFt(slope, ball, pinEstimate, o, greenConditions?.stimp ?? null)
      return [o.type, aim == null ? null : aim * chipLab.breakScale]
    })) as Record<ChipType, number | null>
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chipBreakKey, greenReadAnalysis])
  const greenReachable = (() => {
    if (!hole || isGreenSurface || !pinEstimate) return false
    if (isShotStrategy) return true
    const finish = inspectedCandidate?.meanLanding
    if (!finish) return false
    const d = Math.hypot(pinEstimate[0] - ball[0], pinEstimate[1] - ball[1]) || 1
    const ux = (pinEstimate[0] - ball[0]) / d
    const uy = (pinEstimate[1] - ball[1]) / d
    const greenPts = hole.surfaces.filter((s) => s.kind === 'green').flatMap((s) => s.polygons).flat()
    if (!greenPts.length) return false
    const front = Math.min(...greenPts.map((p) => (p[0] - ball[0]) * ux + (p[1] - ball[1]) * uy))
    const reach = (finish[0] - ball[0]) * ux + (finish[1] - ball[1]) * uy
    return reach >= front - 20
  })()
  const shownGreenRead = greenReachable ? greenReadAnalysis : null
  // An anchored green that sits partly outside the packaged slope grid gets a
  // partial read: say so rather than present it as the whole green.
  const anchoredGreenOutside = useMemo(() => {
    if (!hole || !greenDetail || gkdOverlay?.greenSummary.status !== 'anchored') return null
    if (gkdOverlay.source !== rawHole) return null
    const { minX, minY, spacingYds, width, height } = greenDetail.grid
    const ring = gkdOverlay.anchoredGreen
    return ring
      ? greenShareOutsideDetail(ring, [minX, minX + (width - 1) * spacingYds, minY, minY + (height - 1) * spacingYds])
      : null
  }, [hole, rawHole, greenDetail, gkdOverlay])
  const greenReadText = shownGreenRead && pinEstimate
    ? greenReadLine(shownGreenRead, ball, pinEstimate, Boolean(trustedLivePin))
      + (anchoredGreenOutside != null && anchoredGreenOutside > 0.15 ? ' (partial read: slope data covers part of the green)' : '')
    : null
  const displayedClub = isShotStrategy
    ? eligibleArmedClub
    : chosenClub ?? viewedEvaluation?.club ?? recommendation?.club ?? null
  // Looper hasn't produced a pick for this shot yet (reading wind and lie, or calculating).
  // No club has enough swings to plan with and there's no starting bag: say so and how to fix it. The card
  // used to read "RECOMMENDED · #1 CLUB" over a dash (27 Dec: a new player's first 8 holes had no pick).
  const noBagYet = !isShotStrategy && !recommendation && !waitingForKit && courseRecordsReady && noClubNumbers(planningSessions, quickBagPrior)
  const pickPending = evaluationPending && !isShotStrategy && !recommendation && !noBagYet
  // How long the last pick took, rounded up, so the wait has an end in sight.
  const usualPickSeconds = recTiming && recTiming.totalMs >= 1500 ? Math.min(30, Math.ceil(recTiming.totalMs / 1000)) : null
  const isAlternateClub = Boolean(
    !isShotStrategy && chosenClub && recommendation?.club
      && chosenClub !== recommendation.club,
  )
  const viewedClubRank = isShotStrategy ? null : viewedEvaluation?.decisionRank ?? null

  // ---- Arm: a half-second fill (let go of the mouse), then aim in GSPro ----
  const ARM_FILL_MS = 600
  const aimPin = trustedLivePin ?? (liveMatchesHole ? pinEstimate : null)
  // Simple view: full shots only (not Shot Strategy, the chip lab or the wedge lab).
  const simpleShot = simpleView && !isShotStrategy && !chipLab && !!displayedClub
  const simpleRow = (() => {
    // Worked out for both views: Details shows the plays-like number beside the club too (Brian, 7 Dec).
    if (isShotStrategy || chipLab || !displayedClub || !viewedEvaluation || viewedEvaluation.club !== displayedClub) return null
    const toPinYds = hudShotOneYds ?? (pinEstimate ? pointDistance(ball, pinEstimate) : null)
    if (toPinYds == null) return null
    const ev = viewedEvaluation
    // One number for the shot, whichever club is tapped (playsLike.ts). A tee shot or lay-up nothing reaches
    // with keeps what the day does to the club shown.
    const shotLonger = shotPlaysLongerYds(evaluations, toPinYds)
    const playsLonger = shotLonger ?? Math.round((ev.smooth?.swingCarryYds ?? ev.stockCarryYds) - ev.modeledCarryYds)
    const totalYds = ev.expectedTotalYds ?? ev.modeledTotalYds
    // A club that isn't meant to reach (tee shots, layups): what it leaves, not what the pin plays like.
    const leavesYds = inspectedCandidate && aimPin
      ? Math.hypot(inspectedCandidate.meanLanding[0] - aimPin[0], inspectedCandidate.meanLanding[1] - aimPin[1])
      : null
    const reaching = leavesYds != null ? leavesYds <= 40 : totalYds >= toPinYds - 40
    // A missing wind read is the one thing this view still says in words.
    const reason = !hasLiveWind && !calmRound && !lightRound ? 'No wind read' : windFromBand ? 'Wind speed estimated' : null
    const signed = (yds: number) => (yds === 0 ? '0' : `${yds > 0 ? '+' : '−'}${Math.abs(yds)}`)
    // Left or right: what wind, slope and lie move the ball, already allowed for in the aim.
    const sideYds = Math.round(ev.modeledLateralBiasYds - ev.lateralBiasYds)
    return {
      // Less than a full swing (smoothSwing.ts): said against today's full carry, so the numbers on the card subtract.
      smooth: ev.smooth ? { less: ev.smooth.lessYds } : null,
      side: sideYds === 0 ? null : `${Math.abs(sideYds)} ${sideYds > 0 ? 'R' : 'L'}`,
      toPin: `${Math.round(toPinYds)}`,
      adjust: signed(playsLonger),
      playsLike: shotLonger != null && (reaching || ev.decisionRank !== 1) ? `${Math.round(toPinYds) + shotLonger}` : null,
      // What this club is expected to do today, so "plays like 155" is never read as "this club goes 155".
      carry: Math.round(ev.modeledCarryYds),
      roll: Math.round(totalYds) - Math.round(ev.modeledCarryYds),
      total: Math.round(totalYds),
      // "Leaves" is only ever a small cell beside To pin, and "Plays like" only the big number, so each word means one thing
      // on every shot (Brian, 7 Dec).
      finishShort: (leavesYds ?? toPinYds - totalYds) >= 15 ? Math.round(leavesYds ?? toPinYds - totalYds) : null,
      reason,
    }
  })()
  // Punch-out mode: in the trees, Looper says so and leaves the aim to the player.
  const inTrees = useMemo(
    () => (shotOrigin === 'non-tee' && !isShotStrategy ? ballInTrees(hole, ball, aimPin) : false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hole, ball[0], ball[1], aimPin?.[0], aimPin?.[1], shotOrigin, isShotStrategy],
  )
  // Yellow aim = GSPro click: on the aim line at the expected carry.
  const aimClick = !isShotStrategy && inspectedCandidate
    ? aimClickPoint(ball, inspectedCandidate.aimPoint, inspectedCandidate.meanCarryLanding, aimPin)
    : null
  const aimTarget = isShotStrategy ? shotStrategy?.target ?? null : aimClick
  // Before the first shot the pin is often only estimated. Auto Aim lines the
  // minimap up on ball and pin, so the pin's uncertainty moves the click in
  // proportion to target distance over pin distance: a lot on a par 3 (Kiawah
  // 3, 11/4: 178 yd for 188), a few yards off a par-4 tee. Click only when the
  // worst case stays within one aim step (3 yd); otherwise ask for a hand aim.
  // The pin is exact from the first shot on either way.
  const estimatedPinCheck: EstimatedPinAim | null = !trustedLivePin && hole && aimPin && aimTarget
    ? estimatedPinAim({
        hole, ball, pin: aimPin, target: aimTarget,
        pinSlotsLocal: hudGuess?.candidatesLocal ?? null,
        distanceKnown: (hudShotOneYds ?? effectiveDistanceToPinYds) != null,
      })
    : null
  const currentAimKey = displayedClub && aimTarget
    ? `${shotConditionsKey ?? 'shot'}|${displayedClub}|${aimTarget[0].toFixed(0)},${aimTarget[1].toFixed(0)}`
    : null
  // Muni (EXPERIMENTAL): a companion that can click Muni's minimap, with Muni's window open.
  const companionCanAim = sim === 'muni'
    ? Boolean(companionStatus?.capabilities?.muniAimClick) && companionStatus?.muniRunning === true
    : Boolean(companionStatus?.capabilities?.aimClick) && companionStatus?.gspro.status === 'connected'
  const latestAimRef = useRef({
    club: displayedClub, aimKey: currentAimKey, ball, pin: aimPin, pinExact: trustedLivePin != null, target: aimTarget,
    estimatedPin: estimatedPinCheck,
    aimCandidates: viewedEvaluation?.candidates ?? null, chosenAimOffsetYds: inspectedCandidate?.aimOffsetYds ?? null,
    sim, companionCanAim, companionConnected: companionStatus?.gspro.status === 'connected',
    courseId, courseKey: liveSnapshot?.courseKey ?? null, holeNumber, shotKey: shotConditionsKey, inTrees,
  })
  latestAimRef.current = {
    club: displayedClub, aimKey: currentAimKey, ball, pin: aimPin, pinExact: trustedLivePin != null, target: aimTarget,
    estimatedPin: estimatedPinCheck,
    aimCandidates: viewedEvaluation?.candidates ?? null, chosenAimOffsetYds: inspectedCandidate?.aimOffsetYds ?? null,
    sim, companionCanAim, companionConnected: companionStatus?.gspro.status === 'connected',
    courseId, courseKey: liveSnapshot?.courseKey ?? null, holeNumber, shotKey: shotConditionsKey, inTrees,
  }
  latestAimOffsetRef.current = (inspectedCandidate ?? viewedBestCandidate)?.aimOffsetYds ?? null
  const armedHere = armPhase === 'armed' && eligibleArmedClub != null && eligibleArmedClub === displayedClub
  // Beside Muni, the armed club is kept for the shot it was armed for and saved with it at sync
  // (muniPickLog): that is what lets Muni course swings build the Muni bag (13 Dec).
  const muniArmKey = sim === 'muni' && armPhase === 'armed' && eligibleArmedClub ? `${muniPickRef.current?.key ?? ''}|${eligibleArmedClub}|${lockedByLooper ? 'looper' : 'tap'}` : null
  useEffect(() => {
    const muni = muniPickRef.current
    if (!muniArmKey || !muni || !eligibleArmedClub) return
    noteMuniArm({ roundId: muni.roundId, holeNumber, toPinYds: typeof muni.detail.toPinYds === 'number' ? muni.detail.toPinYds : null, tee: muni.tee }, eligibleArmedClub, lockedByLooper)
  }, [muniArmKey, eligibleArmedClub, holeNumber, lockedByLooper])
  // "Use real course shots", step 1: with a club locked in, how many of the player's full swings
  // on the course already count toward its number. Shown, never used for the pick.
  const courseShotsLine = useMemo(() => {
    if (!armedHere || !displayedClub || isShotStrategy) return null
    const stock = new Map(evaluations.map((evaluation) => [evaluation.club as string, evaluation.stockCarryYds]))
    const club = courseClubNumbers(recordsForSim(courseRecords, bagSim), (name) => stock.get(name) ?? null).get(displayedClub)
    // A wood or hybrid keeps two numbers; this shot counts toward the one for where the ball is.
    const split = splitsByTee(displayedClub)
    const number = split && isTeeSurface ? club?.tee : club
    const where = split ? (isTeeSurface ? ' off the tee' : ' off the ground') : ''
    const shots = number?.shots ?? 0
    if (shots >= COURSE_SHOTS_TO_ASK && number?.carryYds != null) return `Your ${displayedClub}${where} on the course: ${number.carryYds}, from ${shots} full swings.`
    return `Full swings with a club locked in teach Looper your real ${displayedClub}${where}: ${shots} of ${COURSE_SHOTS_TO_ASK} so far.`
  }, [armedHere, displayedClub, isShotStrategy, isTeeSurface, evaluations, courseRecords, bagSim])
  /** The armed line, when the club on screen is the armed one. */
  const armedOffsetHere = armedHere ? armedAimOffsetYds : null
  const shownAimOffset = (inspectedCandidate ?? viewedBestCandidate)?.aimOffsetYds ?? null
  const aimChanged = armedHere && aimResult?.outcome !== 'not-sent'
    && armedAimKey != null && currentAimKey != null && armedAimKey !== currentAimKey

  // Settings (21 Dec): Looper's voice, and whether it aims every shot, only on Arm, or never.
  const [caddieSettings] = useCaddieSettings()
  const autoAimSetting = caddieSettings.autoAim
  // "Every shot": the aim Looper made for this shot without an Arm, so Arm on the same aim doesn't click twice.
  const everyShotAimRef = useRef<{ shotKey: string; aimKey: string | null; result: AimInGsproResult } | null>(null)
  const [everyShotAim, setEveryShotAim] = useState<{ shotKey: string; result: AimInGsproResult } | null>(null)

  const practiceAimHeld = practiceMoveYds != null && aimTarget != null && aimPin != null
    && pointDistance(aimTarget, aimPin) > 15
  const practiceAimHeldRef = useRef(practiceAimHeld)
  practiceAimHeldRef.current = practiceAimHeld
  const refreshPractice = () => {
    setPracticeRefresh({ state: 'reading', askedAt: nativeObservations?.observedAt ?? null })
    needsWaypointsRef.current = true
    nativeVisualRef.current?.refreshNow()
  }
  const pressArm = () => {
    if (isShotStrategy || !displayedClub) return
    if (armPhase === 'aiming') return
    if (armPhase === 'filling') {
      if (armTimerRef.current != null) window.clearTimeout(armTimerRef.current)
      armTimerRef.current = null
      armRunRef.current += 1
      setArmPhase(eligibleArmedClub ? 'armed' : 'idle')
      return
    }
    const run = ++armRunRef.current
    setArmPhase('filling')
    armTimerRef.current = window.setTimeout(() => {
      armTimerRef.current = null
      if (run !== armRunRef.current) return
      const snap = latestAimRef.current
      const armedOffset = latestAimOffsetRef.current
      if (!snap.club) { setArmPhase('idle'); return }
      setArmedClub(snap.club)
      // The button is full: this is the moment the club is armed, on screen and saved (a tap or voice).
      armClubOnCard()
      setLockedByLooper(false)
      autoArmedRef.current = null
      setPreviewClub(snap.club)
      setArmPhase('aiming')
      const finish = (result: AimInGsproResult) => {
        if (run !== armRunRef.current) return
        // Saved with the shot: did Looper aim GSPro for it, and did the aim land?
        noteLiveAutoAim({ outcome: result.outcome, kind: 'full-shot', reason: result.outcome === 'aimed' ? null : result.reason ?? null, detail: result.detail })
        setAimResult(result)
        setArmedAimKey(snap.aimKey)
        setArmedAimOffsetYds(armedOffset)
        setArmPhase('armed')
      }
      if (snap.inTrees) {
        finish({ outcome: 'not-sent', message: PUNCH_OUT_AIM_NOTE, reason: 'punch-out' })
        return
      }
      // Settings → Aim for me → Never: Arm locks in the club and nothing is clicked.
      if (autoAimSetting === 'never') {
        finish({ outcome: 'not-sent', message: 'Club locked in. Aim for me is off in Settings.', reason: 'aim-off' })
        return
      }
      // Already aimed for this exact pick on "every shot": keep that aim, don't click again.
      const already = everyShotAimRef.current
      if (already && already.shotKey === snap.shotKey && already.aimKey === snap.aimKey && already.result.outcome !== 'not-sent') {
        finish(already.result)
        return
      }
      // Practice, ball moved by yardage: Looper is guessing which side of the hole it is on. An aim
      // by the pin barely changes with that; a lay-up target would be clicked in the wrong place.
      if (practiceAimHeldRef.current) {
        finish({ outcome: 'not-sent', message: 'Club locked in. Aim this one yourself: Looper knows the yardage but not which side you dropped on.', reason: 'practice-moved' })
        return
      }
      // Auto Aim lines GSPro's minimap up on the ball and the pin. A pin Looper
      // only estimated turns and shrinks the click; refuse when that could
      // move this click by more than one aim step.
      const estimated = snap.pinExact ? null : snap.estimatedPin
      // Over one aim step, the engine says whether the error matters for this
      // shot: a drive to a wide fairway shrugs off 5 yd, an approach over water
      // doesn't (Brian, 11/9: an uncertain pin must not cost a tee shot).
      const priced = estimated && !estimated.allowed && snap.aimCandidates && snap.chosenAimOffsetYds != null
        ? priceAimError({ candidates: snap.aimCandidates, chosenOffsetYds: snap.chosenAimOffsetYds, errorYds: estimated.errorYds })
        : null
      const aimErrorAffordable = estimated != null && (estimated.allowed || priced?.affordable === true)
      if (snap.sim === 'muni') {
        // Muni saves the pin with the round, so there's no estimated pin to price.
        if (!snap.companionCanAim) {
          finish({
            outcome: 'not-sent',
            message: 'Aim by hand: update the Looper Companion so Looper can aim in Muni Golf.',
            reason: 'companion-needs-update',
          })
          return
        }
        void aimInMuni({
          ball: snap.ball, pin: snap.pin, target: snap.target,
          shotKey: snap.shotKey ?? `${snap.courseId}|${snap.holeNumber}`,
        }).then(finish)
        return
      }
      if (!snap.pinExact && !aimErrorAffordable) {
        const spread = estimated && Number.isFinite(estimated.errorYds) ? Math.ceil(estimated.errorYds) : null
        const cost = priced?.reason === 'too-costly' && Number.isFinite(priced.strokes)
          ? ` That would cost about ${priced.strokes.toFixed(2)} strokes on this shot.` : ''
        finish({
          outcome: 'not-sent',
          message: spread != null
            ? `Aim by hand: GSPro hasn't reported this pin yet (it does after your first shot), and an estimated pin could put this aim ${spread} yd off.${cost}`
            : "Aim by hand: GSPro hasn't reported this hole's pin yet (it does after your first shot).",
          reason: 'pin-not-reported',
        })
        return
      }
      if (!snap.companionCanAim) {
        finish({
          outcome: 'not-sent',
          message: snap.companionConnected
            ? 'Aim by hand: update the Looper Companion so Looper can aim for you.'
            : 'Aim by hand: Looper Companion or GSPro not connected.',
          reason: snap.companionConnected ? 'companion-needs-update' : 'companion-not-connected',
        })
        return
      }
      // Someone else is up: GSPro's minimap is theirs, and a click would move their aim.
      if (someoneElseUpRef.current) {
        finish({ outcome: 'not-sent', message: "Aim by hand: it's someone else's turn in GSPro.", reason: 'not-your-turn' })
        return
      }
      if (turnUncertainRef.current) {
        finish({ outcome: 'not-sent', message: "Aim by hand: Looper can't tell whose turn it is. Tap your name if it's yours.", reason: 'turn-unknown' })
        return
      }
      void aimInGspro({
        courseId: snap.courseId, courseKey: snap.courseKey, holeNumber: snap.holeNumber,
        ball: snap.ball, pin: snap.pin, target: snap.target,
        shotKey: snap.shotKey ?? `${snap.courseId}|${snap.holeNumber}`,
      }).then((result) => finish(
        estimated && result.outcome !== 'not-sent'
          ? { ...result, message: `${result.message} Pin estimated until your first shot; this aim is good to about ${Math.max(1, Math.ceil(estimated.errorYds))} yd.` }
          : result,
      ))
    }, ARM_FILL_MS)
  }

  // Settings → Aim for me → Every shot: Looper aims its own pick AND locks it in, once a shot, with
  // no tap. Brian, 22 Dec: "we have the option in settings now. I think we allow it. People know the
  // choice they are getting into... make it work for both on course and real." (On 21 Dec it only
  // aimed, and the Arm button sat hollow beside "Aimed GSPro for Looper's pick".)
  // A full shot only (not Shot Strategy or the chip and wedge labs), and only while the player
  // isn't looking at another club. It waits for the pick to sit still for 1.5 s. The aim is clicked
  // when it can be (an exact pin, out of the trees, a companion that aims); the club is locked in
  // either way, with the same words Arm gives when it can't aim.
  // With others in the round: only once Looper knows it's the turn of someone it is caddying.
  const everyShotTrigger = autoAimSetting === 'every-shot' && !someoneElseUp && !turnUncertain && !checkingTee && !isShotStrategy && !chipLab && !pickPending
    && !evaluationPending && recommendation != null && !chosenClub && armPhase === 'idle'
    && shotConditionsKey != null && currentAimKey != null
    ? `${shotConditionsKey}#${currentAimKey}` : null
  const everyShotCanAim = !inTrees && (sim === 'muni' || trustedLivePin != null) && companionCanAim
    // Practice, ball moved by yardage: a lay-up aim would be clicked in the wrong place.
    && !practiceAimHeld
  const everyShotCanAimRef = useRef(everyShotCanAim)
  everyShotCanAimRef.current = everyShotCanAim
  useEffect(() => {
    if (!everyShotTrigger) return
    const timer = window.setTimeout(() => {
      const snap = latestAimRef.current
      const shotKey = snap.shotKey
      if (!shotKey || !snap.club || everyShotAimRef.current?.shotKey === shotKey) return
      const aimKey = snap.aimKey
      const armedOffset = latestAimOffsetRef.current
      const club = snap.club
      const run = armRunRef.current
      everyShotAimRef.current = { shotKey, aimKey, result: { outcome: 'not-sent', message: 'Aiming…', reason: 'pending' } }
      const done = (result: AimInGsproResult) => {
        everyShotAimRef.current = { shotKey, aimKey, result }
        noteLiveAutoAim({ outcome: result.outcome, kind: 'every-shot', reason: result.outcome === 'aimed' ? null : result.reason ?? null, detail: result.detail })
        setEveryShotAim({ shotKey, result })
        // Lock it in, exactly as Arm does, unless the player armed or picked a club meanwhile or
        // the shot has moved on.
        const now = latestAimRef.current
        if (run !== armRunRef.current || now.shotKey !== shotKey || now.club !== club) return
        autoArmedRef.current = { shotKey, club }
        // Save the lock with the shot (the first cut only filled the button, and no swing kept its
        // club: 22 Dec, 30 shots). Marked as Looper's own, so a ball that doesn't look like the club never reaches the bag.
        armClubOnCard('looper')
        setLockedByLooper(true)
        setArmedClub(club)
        setPreviewClub(club)
        setAimResult(result)
        setArmedAimKey(aimKey)
        setArmedAimOffsetYds(armedOffset)
        setArmPhase('armed')
      }
      if (snap.inTrees) { done({ outcome: 'not-sent', message: PUNCH_OUT_AIM_NOTE, reason: 'punch-out' }); return }
      if (!everyShotCanAimRef.current || !snap.ball || !snap.pin || !snap.target) {
        done({
          outcome: 'not-sent', reason: 'cannot-aim',
          message: 'Club locked in. Aim by hand: Looper can\u2019t aim this one (no exact pin yet, or the companion can\u2019t click).',
        })
        return
      }
      const aiming = snap.sim === 'muni'
        ? aimInMuni({ ball: snap.ball, pin: snap.pin, target: snap.target, shotKey })
        : aimInGspro({
          courseId: snap.courseId, courseKey: snap.courseKey, holeNumber: snap.holeNumber,
          ball: snap.ball, pin: snap.pin, target: snap.target, shotKey,
        })
      void aiming.then(done, () => done({ outcome: 'not-sent', message: 'Aim by hand: the companion did not answer.', reason: 'companion-error' }))
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [everyShotTrigger])
  // Looper changed its mind after locking in by itself (a late wind or lie read): let go of its own
  // lock, so it locks and aims the new pick. A club the player armed is never touched here.
  const recommendedClub = recommendation?.club ?? null
  useEffect(() => {
    const auto = autoArmedRef.current
    if (!auto || autoAimSetting !== 'every-shot' || armPhase !== 'armed' || armedClub !== auto.club) return
    if (auto.shotKey !== shotConditionsKey || !recommendedClub || recommendedClub === auto.club) return
    if (isShotStrategy || chipLab || pickPending || evaluationPending) return
    autoArmedRef.current = null
    everyShotAimRef.current = null
    releaseLooperLock()
    armRunRef.current += 1
    setArmedClub(null)
    setPreviewClub(null)
    setArmPhase('idle')
    setAimResult(null)
    setArmedAimKey(null)
    setArmedAimOffsetYds(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recommendedClub, armPhase, armedClub, shotConditionsKey, autoAimSetting, pickPending, evaluationPending])
  const everyShotNote = everyShotAim && everyShotAim.shotKey === shotConditionsKey && !armedHere && !chipLab
    ? everyShotAim.result : null

  // Chip lab: aim GSPro for the chip on show. The line is the pin, moved to cancel a side slope
  // under the ball. Break on the green isn't in it yet.
  const aimChip = (type: ChipType) => {
    const option = chipLab?.options.find((o) => o.type === type)
    if (!option || !pinEstimate || chipDistanceYds == null) return
    const fail = (message: string, reason: string) => {
      noteLiveAutoAim({ outcome: 'not-sent', kind: 'chip', reason })
      setChipAim({ shot: chipShotKey, type, state: 'not-aimed', message })
    }
    const lieOnly = chipLieRead(option, chipDistanceYds, hasLiveLie ? lieLeftRightDeg : null, hasLiveLie ? lieUpDownDeg : null)
    const lieRead = { ...lieOnly, aimLeftFt: lieOnly.aimLeftFt + (chipBreak?.[type] ?? 0) + wedgeWindAimLeftFt }
    // Always click, even for a straight line: GSPro's aim may not be on the pin.
    if (someoneElseUpRef.current) return fail("Aim by hand: it's someone else's turn in GSPro.", 'not-your-turn')
    if (turnUncertainRef.current) return fail("Aim by hand: Looper can't tell whose turn it is. Tap your name if it's yours.", 'turn-unknown')
    if (!trustedLivePin) return fail("Aim by hand: GSPro hasn't reported this pin yet (it does after your first shot).", 'pin-not-reported')
    if (!companionCanAim) {
      return fail(companionStatus?.gspro.status === 'connected'
        ? 'Aim by hand: update the Looper Companion so Looper can aim for you.'
        : 'Aim by hand: Looper Companion or GSPro not connected.', companionStatus?.gspro.status === 'connected' ? 'companion-needs-update' : 'companion-not-connected')
    }
    const read = lieRead
    const fx = (trustedLivePin[0] - ball[0]) / chipDistanceYds
    const fy = (trustedLivePin[1] - ball[1]) / chipDistanceYds
    const rightYds = -read.aimLeftFt / 3
    const target: CoursePointYds = [trustedLivePin[0] + fy * rightYds, trustedLivePin[1] - fx * rightYds]
    setChipAim({ shot: chipShotKey, type, state: 'aiming', message: 'Aiming on the minimap…' })
    const shotKey = shotConditionsKey ?? `${courseId}|${holeNumber}`
    void (sim === 'muni'
      ? aimInMuni({ ball, pin: trustedLivePin, target, shotKey })
      : aimInGspro({ courseId, courseKey: liveSnapshot?.courseKey ?? null, holeNumber, ball, pin: trustedLivePin, target, shotKey })
    ).then((result) => {
      noteLiveAutoAim({ outcome: result.outcome, kind: 'chip', reason: result.outcome === 'aimed' ? null : result.reason ?? null, detail: result.detail })
      setChipAim({
      shot: chipShotKey, type,
      state: result.outcome === 'aimed' ? 'aimed' : result.outcome === 'clicked-unverified' ? 'unconfirmed'
        : result.outcome === 'clicked-mismatch' ? 'mismatch' : 'not-aimed',
      message: result.message,
      })
    })
  }

  const pickClub = (club: string) => {
    if (isShotStrategy) { setArmedClub(club); armPickedClub(club); return }
    setPreviewClub(club)
    if (eligibleArmedClub && eligibleArmedClub !== club) {
      dropArmedClub()
      setLockedByLooper(false)
      autoArmedRef.current = null
      if (armTimerRef.current != null) window.clearTimeout(armTimerRef.current)
      armTimerRef.current = null
      armRunRef.current += 1
      setArmedClub(null)
      setArmPhase('idle')
      setAimResult(null)
      setArmedAimKey(null)
      setArmedAimOffsetYds(null)
    }
  }
  // A club tapped on the page: the strip, the safe play or the close call. Settings → Aim for me
  // decides what that does (Brian, 22 Dec: "it should arm and auto aim if that's what their setting
  // is"). "Every shot": it is armed and aimed, with no second tap. Otherwise it is only shown, and
  // filling the button arms it.
  const tapHint = autoAimSetting === 'every-shot' ? 'Tap to arm it and aim.' : 'Tap to switch the card to it, then arm as usual.'
  const tapClub = (club: string, aimOffsetYds?: number) => {
    // Looper had locked in this very club: the tap says yes, so it is the player's own from here.
    if (lockedByLooper && armPhase === 'armed' && eligibleArmedClub === club && aimOffsetYds == null) {
      armClubOnCard()
      setLockedByLooper(false)
      autoArmedRef.current = null
      return
    }
    const alreadyArmed = armPhase === 'armed' && eligibleArmedClub === club && aimOffsetYds == null
    pickClub(club)
    if (autoAimSetting === 'every-shot' && !isShotStrategy && !alreadyArmed) setArmRequest({ club, aimOffsetYds, id: 0 })
  }

  // EXPERIMENTAL voice commands: "Looper, arm three wood". The companion hears
  // the command; arming goes through pickClub/pressArm, exactly like the buttons.
  const voiceSupported = companionStatus?.capabilities.voice === true
  const [voiceEnabled, setVoiceEnabled] = useState(() => loadVoiceEnabled())
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>({ state: 'off' })
  const [voiceNote, setVoiceNote] = useState<string | null>(null)
  // A command that didn't land (misheard, not in the bag, nothing to arm): the
  // Voice button flashes red briefly, then goes back to listening.
  const [voiceMiss, setVoiceMiss] = useState(false)
  const voiceMissLogRef = useRef(0)
  const voiceMissed = (text: string, heard?: { text: string; conf: number | null }) => {
    setVoiceMiss(true)
    setVoiceNote(text)
    // Keep a short record of misses on the account (words and confidence only,
    // never audio) so the phrase list and the cut-off can be tuned.
    if (voiceMissLogRef.current >= 30) return
    voiceMissLogRef.current += 1
    void import('../cloud/cloudPersistence')
      .then((cloud) => cloud.writeDiagnosticEventToCloud({
        component: 'voice',
        modelVersion: 'voice-v2',
        result: 'miss',
        reason: text.slice(0, 200),
        metadata: { heard: heard?.text ?? null, conf: heard?.conf ?? null },
      }))
      .catch(() => undefined)
  }
  const voiceDid = (text: string) => { setVoiceMiss(false); setVoiceNote(text) }
  const voiceDetailsOpenRef = useRef(showDiagnostics)
  voiceDetailsOpenRef.current = showDiagnostics
  const voicePendingKeyRef = useRef<{ key: string; until: number } | null>(null)
  const voiceCommandRef = useRef<(command: VoiceCommand) => void>(() => {})
  voiceCommandRef.current = (command) => {
    const heard = { text: command.heard, conf: command.conf }
    if (command.conf != null && command.conf < VOICE_MIN_CONFIDENCE) {
      voiceMissed("Didn't catch that", heard)
      return
    }
    // The card's Simple / Details switch. An older companion only says "details": a toggle.
    if (command.action === 'view' || command.action === 'details') {
      const simple = command.action === 'view' ? command.view === 'simple' : !simpleView
      chooseSimpleView(simple)
      voiceDid(simple ? 'Simple view' : 'Details view')
      return
    }
    if (command.action === 'diagnostics') { toggleDiagnostics(); voiceDid(showDiagnostics ? 'Hide details' : 'Details'); return }
    if (command.action === 'map') {
      if (command.layer === '95') { setShow95((value) => !value); voiceDid(show95 ? '95% off' : '95% on'); return }
      if (command.layer === 'practice') { setShowPracticeShots((value) => !value); voiceDid(showPracticeShots ? 'Practice shots off' : 'Practice shots on'); return }
      if (command.layer === 'risk') { setShowRiskTail((value) => !value); voiceDid(showRiskTail ? 'Risk tail off' : 'Risk tail on'); return }
      voiceMissed("Didn't catch that", heard)
      return
    }
    // Marking a shot is for the Practice Range; here it must never fall through to "arm it".
    if (command.action === 'shot') { voiceMissed('That one is for the Practice Range', heard); return }
    // "Refresh" alone: in on-course practice the card's Refresh (the yardage after a drop), in a round the wind.
    if (command.action === 'refresh' && practiceActive && sim === 'gspro') {
      refreshPractice()
      voiceDid('Reading the yardage')
      return
    }
    if (command.action === 'wind' || command.action === 'refresh') {
      if (companionStatus?.gspro.status !== 'connected') { voiceMissed('GSPro is not connected', heard); return }
      refreshWind()
      voiceDid('Refreshing wind')
      return
    }
    if (command.action === 'gspro' || command.action === 'confirm') {
      let key = command.key ?? null
      if (command.action === 'confirm') {
        const pending = voicePendingKeyRef.current
        voicePendingKeyRef.current = null
        if (!pending || Date.now() > pending.until) { voiceMissed('Nothing to confirm', heard); return }
        key = pending.key
      } else if (key && GSPRO_KEYS_NEEDING_CONFIRM.has(key)) {
        // A mulligan changes the round: it takes a second, deliberate command.
        voicePendingKeyRef.current = { key, until: Date.now() + 8000 }
        voiceDid(`${GSPRO_VIEW_LABELS[key] ?? key}? Say "Looper, confirm"`)
        return
      }
      if (!key) { voiceMissed("Didn't catch that", heard); return }
      const label = GSPRO_VIEW_LABELS[key] ?? key
      const keySim = simRef.current === 'muni' ? 'muni' : 'gspro'
      if (keySim === 'muni' && !MUNI_KEYS.has(key)) { voiceMissed(`${label}: Muni Golf has no key for that`, heard); return }
      if (keySim === 'gspro' && MUNI_ONLY_KEYS.has(key)) { voiceMissed(`${label}: GSPro has no key for that`, heard); return }
      // The shot GSPro is about to take back: the key's answer can come after the round has moved on.
      const takeBack = key === 'mulligan' && keySim === 'gspro' ? newestShotRef.current : null
      void pressGsproKey(key, keySim).then((result) => {
        if (result.status === 'sent' && takeBack) takeMulligan(takeBack)
        if (result.status === 'sent') voiceDid(label)
        else voiceMissed(`${label}: ${gsproKeyReasonText(result.reason, keySim)}`, heard)
      })
      return
    }
    if (command.action === 'clear') {
      setArmedClub(null)
      resetArm()
      dropArmedClub()
      voicePendingKeyRef.current = null
      // "Reset" and "disarm" also put the sim's own aim back, with its reset key (Brian, 23 Dec).
      if (command.aim !== 'reset') { voiceDid('Cleared'); return }
      // "Every shot" leaves this one alone from here: it was asked to let go.
      const shotKey = latestAimRef.current.shotKey
      if (shotKey) {
        everyShotAimRef.current = { shotKey, aimKey: latestAimRef.current.aimKey, result: { outcome: 'not-sent', message: 'Aim reset.', reason: 'reset' } }
        setEveryShotAim(null)
      }
      if (someoneElseUpRef.current) { voiceMissed("Club unlocked. It's someone else's turn, so the aim is left alone", heard); return }
      const keySim = simRef.current === 'muni' ? 'muni' : 'gspro'
      const simName = keySim === 'muni' ? 'Muni' : 'GSPro'
      void pressGsproKey('aimreset', keySim).then((result) => {
        if (result.status === 'sent') voiceDid(`Club unlocked, aim back to ${simName}'s`)
        else voiceMissed(`Club unlocked. Aim not reset: ${gsproKeyReasonText(result.reason, keySim)}`, heard)
      })
      return
    }
    // Around the green: "Looper, pitch" / "show me the flop" shows that chip; "arm" (or
    // "arm the pitch") aims the one on screen, exactly as its button does (Brian, 21 Nov).
    if (command.action === 'chip') {
      const type = command.shot as ChipType | undefined
      if (!chipLab) { voiceMissed('Shot options show when you are closer than your shortest club.', heard); return }
      const option = chipLab.options.find((o) => o.type === type)
      if (!type || !option) { voiceMissed(isWedgeLab ? 'From here say runner, flighted, standard or high.' : type ? 'Inside 40 yards say bump, chip, pitch or flop.' : "Didn't catch which chip", heard); return }
      setArmedChip({ shot: chipShotKey, type })
      if (command.arm) {
        aimChip(type)
        voiceDid(`Aim the ${CHIP_LABEL[type].toLowerCase()}`)
      } else voiceDid(`Show the ${CHIP_LABEL[type].toLowerCase()}`)
      return
    }
    // "Looper, retry": the same aim again, for whatever is on screen (Brian, 21 Nov). It is the
    // button's "tap to retry", so it does exactly what arming the shown chip or club does.
    if (command.action === 'retry') command = { ...command, action: 'arm-shown' }
    if (chipLab && (command.action === 'arm-shown' || command.action === 'arm-recommended')) {
      const type = command.action === 'arm-recommended' ? defaultChip(chipLab.options, chipDistanceYds ?? undefined)?.type ?? null : chipLab.shown
      const option = chipLab.options.find((o) => o.type === type)
      if (!type || !option) { voiceMissed('No chip to aim yet', heard); return }
      setArmedChip({ shot: chipShotKey, type })
      aimChip(type)
      voiceDid(`Aim the ${CHIP_LABEL[type].toLowerCase()}`)
      return
    }
    if (isShotStrategy) { voiceMissed('Voice arming works in club mode.', heard); return }
    if (command.action === 'arm-recommended') {
      const pick = recommendation?.club ?? null
      if (!pick) { voiceMissed('No recommendation to arm yet.', heard); return }
      pickClub(pick)
      setArmRequest({ club: pick, id: command.seq })
      voiceDid(`Arm ${pick} (Looper's pick)`)
      return
    }
    if (command.action === 'arm' && !command.club && typeof command.number === 'number') {
      const { club, choices } = clubForNumber(bagClubs as string[], command.number)
      if (!club) {
        voiceMissed(choices.length ? `Say which: ${choices.join(' or ')}` : `No ${command.number} in your bag`, heard)
        return
      }
      command = { ...command, club }
    }
    if (command.action === 'arm' && command.club) {
      if (!(bagClubs as string[]).includes(command.club)) {
        voiceMissed(`${command.club} isn't in your bag`, heard)
        return
      }
      pickClub(command.club)
      setArmRequest({ club: command.club, id: command.seq })
      voiceDid(`Arm ${command.club}`)
      return
    }
    if (command.action === 'club-step') {
      const clubs = bagClubs as string[]
      const at = displayedClub ? clubs.indexOf(displayedClub) : -1
      // The bag runs longest to shortest: "club up" is more club.
      const next = at < 0 ? null : clubs[at + (command.direction === 'up' ? -1 : 1)] ?? null
      if (!next) { voiceMissed(at < 0 ? 'No club to step from yet' : `No club ${command.direction} from ${displayedClub}`, heard); return }
      pickClub(next)
      setArmRequest({ club: next, id: command.seq })
      voiceDid(`Arm ${next}`)
      return
    }
    if (command.action === 'aim-line') {
      // The three lines on the map, for the club on screen.
      if (!displayedClub || !aimLineOptions.length) { voiceMissed('No aim lines for this shot yet', heard); return }
      const name = command.line === 'second' ? '2nd best' : command.line === 'safest' ? 'Safest' : 'Best'
      const option = command.line === 'safest'
        ? aimLineOptions.find((candidate) => candidate.key === 'safest') ?? aimLineOptions.find((candidate) => candidate.alsoSafest)
        : aimLineOptions.find((candidate) => candidate.key === (command.line === 'second' ? 'second' : 'best'))
      if (!option) { voiceMissed(`${displayedClub} has no ${name.toLowerCase()} line here`, heard); return }
      setInspectedAimOffset(option.key === 'best' ? null : option.aimOffsetYds)
      if (command.arm) setArmRequest({ club: null, aimOffsetYds: option.aimOffsetYds, id: command.seq })
      voiceDid(`${command.arm ? 'Arm' : 'Show'} ${displayedClub} ${name}: ${aimLabel(option.aimOffsetYds)}`)
      return
    }
    if (command.action === 'aim' || command.action === 'aim-reset') {
      // Looper scores a fixed set of aims per club. A spoken move goes to the
      // nearest one, so the numbers on screen are for the aim GSPro gets.
      const offsets = (viewedEvaluation?.candidates ?? []).map((candidate) => candidate.aimOffsetYds)
      const current = inspectedCandidate?.aimOffsetYds
      if (!offsets.length || current == null) { voiceMissed('No aim to move yet', heard); return }
      if (command.action === 'aim-reset') {
        const best = viewedBestCandidate?.aimOffsetYds ?? current
        setInspectedAimOffset(null)
        setArmRequest({ club: null, aimOffsetYds: best, id: command.seq })
        voiceDid(`Aim: ${aimLabel(best)} (Looper's line)`)
        return
      }
      const wanted = current + (command.direction === 'left' ? -1 : 1) * (command.yards ?? 3)
      const nearest = offsets.reduce((best, offset) =>
        Math.abs(offset - wanted) < Math.abs(best - wanted) ? offset : best, offsets[0])
      if (nearest === current) {
        const atEdge = wanted < Math.min(...offsets) || wanted > Math.max(...offsets)
        voiceMissed(atEdge
          ? `Already as far ${command.direction} as Looper scored`
          : 'Aims move in steps: say a bigger number', heard)
        return
      }
      setInspectedAimOffset(nearest)
      setArmRequest({ club: null, aimOffsetYds: nearest, id: command.seq })
      voiceDid(`Aim: ${aimLabel(nearest)}`)
      return
    }
    setArmRequest({ club: null, id: command.seq })
    voiceDid('Arm it')
  }
  const pressArmRef = useRef(pressArm)
  pressArmRef.current = pressArm
  const voiceShownAimOffset = inspectedCandidate?.aimOffsetYds ?? null
  useEffect(() => {
    if (!armRequest) return
    // Wait until the screen shows the club and aim that were asked for, and
    // never press while an arm is already filling or aiming (a second press
    // would cancel it).
    if (armRequest.club && displayedClub !== armRequest.club) return
    if (armRequest.aimOffsetYds != null && voiceShownAimOffset !== armRequest.aimOffsetYds) return
    if (armPhase === 'filling' || armPhase === 'aiming') return
    setArmRequest(null)
    if (!displayedClub) { setVoiceMiss(true); setVoiceNote('Nothing to arm yet.'); return }
    pressArmRef.current()
  }, [armRequest, displayedClub, voiceShownAimOffset, armPhase])
  const voiceBagRef = useRef<string[]>([])
  voiceBagRef.current = bagClubs as string[]
  useEffect(() => {
    if (!voiceSupported || !voiceEnabled) return
    // The companion is polled twice a second; only re-render when something a
    // player can see changed (the mic level only matters while Details is open).
    const onStatus = (next: VoiceStatus) => setVoiceStatus((previous) => {
      if (previous.state !== next.state) return next
      if (previous.state === 'unavailable' && next.state === 'unavailable') {
        return previous.reason === next.reason ? previous : next
      }
      if (previous.state === 'listening' && next.state === 'listening') {
        const sameLevel = !voiceDetailsOpenRef.current
          || Math.round(previous.level * 20) === Math.round(next.level * 20)
        return previous.device === next.device && sameLevel && previous.awake === next.awake
          && (previous.lastHeard?.at ?? null) === (next.lastHeard?.at ?? null) ? previous : next
      }
      return previous
    })
    return startVoiceCommands((command) => voiceCommandRef.current(command), onStatus, () => voiceBagRef.current)
  }, [voiceSupported, voiceEnabled])
  // A wake word with nothing usable after it: say so, or silence looks like deafness.
  const voiceHeard = voiceStatus.state === 'listening' ? voiceStatus.lastHeard : null
  const voiceHeardAt = voiceHeard?.at ?? null
  const voiceStartedAtRef = useRef(Date.now())
  useEffect(() => {
    if (voiceEnabled) voiceStartedAtRef.current = Date.now()
  }, [voiceEnabled])
  useEffect(() => {
    if (!voiceHeard || voiceHeard.command || voiceHeard.at < voiceStartedAtRef.current) return
    if (voiceHeard.waiting) { voiceDid('Go ahead…'); return }
    voiceMissed("Didn't catch that", { text: voiceHeard.text, conf: voiceHeard.conf })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceHeardAt])
  useEffect(() => {
    if (!voiceNote) return
    const timer = window.setTimeout(() => { setVoiceNote(null); setVoiceMiss(false) }, voiceMiss ? 2500 : 5000)
    return () => window.clearTimeout(timer)
  }, [voiceNote, voiceMiss])
  const toggleVoice = () => {
    setVoiceEnabled((current) => {
      saveVoiceEnabled(!current)
      return !current
    })
  }
  // Light green while it is taking a command: from the wake word to the end of the sentence, or
  // the few seconds after "Looper" alone (an older companion only knows the second). Brian, 9 Dec.
  const voiceAwake = voiceEnabled && voiceStatus.state === 'listening'
    && (voiceStatus.awake || voiceNote === 'Go ahead…') && !voiceMiss
  const voiceLabel = !voiceEnabled ? 'Voice off'
    : voiceAwake ? 'I\u2019m listening'
    : voiceStatus.state === 'listening' ? 'Voice on'
      : voiceStatus.state === 'unavailable' ? 'Voice unavailable'
        : 'Voice starting'

  const aimShort = aimResult?.outcome === 'aimed' ? 'AIMED'
    // Clicked, marker not seen: armed, with no claim about the aim and nothing to do.
    : aimResult?.outcome === 'clicked-unverified' ? null
      : aimResult?.outcome === 'clicked-mismatch' ? 'AIM IS OFF · CHECK IT'
        : 'AIM BY HAND'
  // The armed button's colour says how the aim went (Brian, 21 Nov): solid gold = GSPro's aim marker
  // seen where Looper clicked, or just not seen (26 Dec); red = the player has to do something.
  const aimStateClass = !aimResult ? ''
    : aimResult.outcome === 'aimed' || aimResult.outcome === 'clicked-unverified' ? '' : ' aim-failed'
  const aimDescriptor = !isShotStrategy && hole && viewedEvaluation && inspectedCandidate
    ? buildAimDescriptor({
        hole,
        ball,
        target: viewedEvaluation.planningTarget,
        aimPoint: inspectedCandidate.aimPoint,
        aimOffsetYds: inspectedCandidate.aimOffsetYds,
        pin: pinEstimate,
      })
    : null
  const safeAimText = safePick && hole
    ? buildAimDescriptor({
        hole, ball, target: safePick.evaluation.planningTarget, aimPoint: safePick.candidate.aimPoint,
        aimOffsetYds: safePick.candidate.aimOffsetYds, pin: pinEstimate,
      }).text
    : null
  const mathEvaluation = safePick ? evaluations.find((evaluation) => evaluation.club === safePick.math.club) ?? null : null
  const mathAimText = safePick && hole && mathEvaluation
    ? buildAimDescriptor({
        hole, ball, target: mathEvaluation.planningTarget, aimPoint: safePick.math.candidate.aimPoint,
        aimOffsetYds: safePick.math.candidate.aimOffsetYds, pin: pinEstimate,
      }).text
    : null
  // A short-game tactical point must NEVER be formatted as a native full-shot
  // aim command. Native aim remains read-only and has no shot-strategy intent.
  const nativeAimIntent = prepareReadOnlyNativeAimIntent({
    snapshot: liveMatchesHole ? liveSnapshot : null,
    courseId,
    holeNumber,
    club: isShotStrategy ? null : displayedClub,
    teeLocalYds: hole?.markers.tee ?? null,
    targetLocalYds: isShotStrategy ? null : aimClick,
  })
  const nativeAimPreview = !isShotStrategy && nativeVisualActive
    ? prepareReadOnlyNativeAimPreview(nativeAimIntent, nativeObservations)
    : null
  const playerFacingAim = isShotStrategy
    ? shotStrategy?.aimInstruction ?? 'target line'
    : aimDescriptor?.text
      ?? (viewedEvaluation ? aimLabel(inspectedCandidate?.aimOffsetYds) : 'No modeled line')
  // Header status sits on the account-chip row, just left of the chip.
  useEffect(() => {
    const chip = document.querySelector('.looper-account-control')
    if (!chip) return
    const apply = () => document.documentElement.style.setProperty(
      '--looper-account-w', `${Math.ceil(chip.getBoundingClientRect().width)}px`)
    apply()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null
    observer?.observe(chip)
    return () => observer?.disconnect()
  }, [])

  // "Fairway width: 26 yd" sits right under the aim line; any other fact
  // (hazard start) stays in the reason line below.
  const aimWidthFact = aimDescriptor && aimDescriptor.confidence !== 'low'
    ? aimDescriptor.contextFacts.find((fact) => AIM_WIDTH_FACT.test(fact)) ?? null
    : null
  const otherAimFacts = aimDescriptor?.contextFacts.filter((fact) => !AIM_WIDTH_FACT.test(fact)) ?? []
  const flushedRead = !isShotStrategy
    ? pureFinishRead({ club: displayedClub, pureFinish: inspectedCandidate?.pureFinish })
    : null
  const aimContext = !aimDescriptor
    ? null
    : aimWidthFact && otherAimFacts.length === 0
      ? ''
      : buildAimContextSentence({ ...aimDescriptor, contextFacts: otherAimFacts })

  // Settings → Voice (21 Dec): Looper says its pick once a shot, when the pick first shows.
  // Only Looper's own pick for this player's ball; a club the player is looking at isn't read out.
  // How much it explains is the player's choice: what it says comes from the same numbers as the card
  // (plays like, the "Why this shot" rows, the aim line), never a second opinion.
  // 22 Dec: also around the green (the chip or part-wedge card) and on it (the putt card, pace only).
  const companionCanSpeak = companionStatus?.capabilities?.speak === true
  const voiceOn = caddieSettings.voice !== 'off'
  const speechOn = voiceOn && !isShotStrategy && !chipLab && !pickPending && !evaluationPending
    && shotConditionsKey != null && recommendation != null && displayedClub === recommendation.club
    && viewedEvaluation?.club === recommendation.club
  const lieNow = normalizedCurrentSurface === 'sand' ? 'sand'
    : normalizedCurrentSurface === 'deep-rough' ? 'deep rough'
      : normalizedCurrentSurface === 'rough' || normalizedCurrentSurface === 'semi-rough' ? 'rough' : null
  const speechPick: PickSpeech | null = speechOn && viewedEvaluation ? {
    club: viewedEvaluation.club,
    toPinYds: simpleRow ? Number(simpleRow.toPin) : null,
    playsLikeYds: simpleRow?.playsLike != null ? Number(simpleRow.playsLike) : null,
    leavesYds: simpleRow?.finishShort ?? null,
    smooth: simpleRow?.smooth ? { carryYds: simpleRow.carry, lessYds: simpleRow.smooth.less } : null,
    aimSideYds: (inspectedCandidate ?? viewedBestCandidate)?.aimOffsetYds ?? null,
    aimText: aimDescriptor && aimDescriptor.confidence !== 'low' ? aimDescriptor.text : null,
    inTrees,
    carry: {
      wind: hasLiveWind ? viewedEvaluation.windCarryDeltaYds ?? 0 : 0,
      // The same split as the card's Elevation row: what's left of the flight change after the wind.
      elevation: viewedEvaluation.airborneCarryDeltaYds - (viewedEvaluation.windCarryDeltaYds ?? 0),
      altitude: viewedEvaluation.altitudeCarryDeltaYds,
      lie: viewedEvaluation.surfaceCarryDeltaYds,
    },
    side: {
      wind: hasLiveWind ? viewedEvaluation.windLateralDeltaYds ?? 0 : 0,
      lie: viewedEvaluation.surfaceLateralDeltaYds,
      shape: viewedEvaluation.lateralBiasYds,
    },
    lie: lieNow,
    waterShare: viewedBestCandidate?.riskProfile?.bySurface.water ?? null,
    teeShot: shotOrigin === 'tee',
    par: hole?.par ?? null,
  } : null
  // Around the green: the chip or part wedge on the card. In mapped trees the card leaves the line to the player, so nothing is said.
  const shownChip = chipLab && !chipLab.inTrees ? chipLab.options.find((option) => option.type === chipLab.shown) ?? null : null
  // Not before the lie is read: a 10 degree uphill lie turned "carry 11, runs 8" into carry 15, runs 7 after it
  // was said (Brian, 26 Dec). A part wedge waits for the wind too. Twelve seconds at most, like the pick.
  const shortLieReady = !companionReadsConditions || hasLiveLie || (conditionsWait?.key === shotConditionsKey && conditionsWait.expired)
  const shortReady = chipLab?.family === 'chip' ? shortLieReady : !waitingForConditions
  // Aim for me → Every shot, inside full-club range (Brian, 29 Dec: "if someone says auto aim for me, we auto
  // aim for them"): the chip and part-wedge cards, and the PLAY card (sand and deep rough past the chips).
  // Aimed once the lie and wind are in and the card has sat still for 1.5 s, and again when the player
  // shows another flight. No club is locked in: these cards don't name one.
  const shortAimTrigger = (() => {
    if (autoAimSetting !== 'every-shot' || shotConditionsKey == null || !shortReady || someoneElseUp || turnUncertain
      || checkingTee || inTrees || isGreenSurface || !trustedLivePin || !companionCanAim) return null
    if (chipLab) return chipLab.inTrees || chipDistanceYds == null || !chipLab.shown ? null : `${shotConditionsKey}#${chipLab.shown}`
    return isShotStrategy && shotStrategy && !evaluationPending ? `${shotConditionsKey}#play` : null
  })()
  const shortAimedRef = useRef<Set<string>>(new Set())
  const shortAimRef = useRef<() => void>(() => {})
  shortAimRef.current = () => {
    if (!shortAimTrigger || shortAimedRef.current.has(shortAimTrigger)) return
    shortAimedRef.current.add(shortAimTrigger)
    if (chipLab) { if (chipLab.shown) aimChip(chipLab.shown); return }
    if (!shotStrategy || !trustedLivePin || !shotConditionsKey) return
    // The card's own aim: its target, moved against what pushes the ball sideways.
    const span = pointDistance(ball, shotStrategy.target) || 1
    const away = [(shotStrategy.target[0] - ball[0]) / span, (shotStrategy.target[1] - ball[1]) / span]
    const drift = shotStrategy.partial ? shotStrategy.effectiveLateralChangeYds : 0
    const target: CoursePointYds = [shotStrategy.target[0] - away[1] * drift, shotStrategy.target[1] + away[0] * drift]
    const shotKey = shotConditionsKey
    const done = (result: AimInGsproResult) => {
      noteLiveAutoAim({ outcome: result.outcome, kind: 'chip', reason: result.outcome === 'aimed' ? null : result.reason ?? null, detail: result.detail })
      setEveryShotAim({ shotKey, result })
    }
    void (sim === 'muni'
      ? aimInMuni({ ball, pin: trustedLivePin, target, shotKey })
      : aimInGspro({ courseId, courseKey: liveSnapshot?.courseKey ?? null, holeNumber, ball, pin: trustedLivePin, target, shotKey })
    ).then(done, () => done({ outcome: 'not-sent', message: 'Aim by hand: the companion did not answer.', reason: 'companion-error' }))
  }
  useEffect(() => {
    if (!shortAimTrigger) return
    const timer = window.setTimeout(() => shortAimRef.current(), 1500)
    return () => window.clearTimeout(timer)
  }, [shortAimTrigger])
  const speechShort: ShortGameSpeech | null = !voiceOn || shotConditionsKey == null || !shortReady ? null
    : shownChip && chipDistanceYds != null ? {
      type: shownChip.type,
      toPinYds: chipDistanceYds,
      carryYds: shownChip.flight.carryYds,
      swingYds: isWedgeLab ? wedgeSwingYds(shownChip, wedgePlayRatio, wedgeLieYds != null) : null,
      runYds: shownChip.runYds,
      fromSand: chipFromSand,
    }
      // The card with a distance to play and no named shot (sand and deep rough past the chips).
      : shotStrategy && !chipLab && !inTrees && !evaluationPending ? {
        type: 'feel',
        toPinYds: shotStrategy.targetDistanceYds,
        carryYds: shotStrategy.targetDistanceYds,
        runYds: 0,
        fromSand: chipFromSand,
        playsLikeYds: shotStrategy.effectiveDistanceYds,
        lie: lieNow,
      } : null
  // 18 is done. With others in the round, not while one of them still has a shot.
  const roundFinished = isGreenSurface && liveMatchesHole && !followedLinkedId && liveSnapshot?.multiplayer?.turn !== 'other'
    ? liveSnapshot?.roundFinished ?? null : null
  // On the green: the putt card's numbers. Pace only, as on the card.
  const speechPutt: PuttSpeech | null = (() => {
    if (!voiceOn || roundFinished || shotConditionsKey == null || !isGreenSurface || puttDistanceFt == null || !(puttDistanceFt > 0)) return null
    const read = readPutt(puttDistanceFt, puttRiseIn ?? 0, greenConditions?.stimp ?? null)
    return { distanceFt: puttDistanceFt, playsLikeFt: puttRiseIn != null ? read.playsLikeFt : null, riseIn: puttRiseIn, runaway: read.runaway }
  })()
  // For the cheeky voice's word on the last shot: what Looper said about each shot on this hole.
  const shotNumberNow = liveMatchesHole ? liveSnapshot?.nextShotNumber ?? null : null
  const lastGsproShot = liveMatchesHole ? liveSnapshot?.latestShot ?? null : null
  const shotExpectRef = useRef<{
    hole: number; shot: number; kind: SpokenShotKind; toPinYds: number; expectedYds: number | null
    inTrees: boolean; drive: boolean; aimedAtPin: boolean
  }[]>([])
  // Each hole's par as it is played, and the holes where a ball was seen to finish in water (the
  // count of strokes on those isn't trusted for "that was a birdie").
  const parByHoleRef = useRef<Record<number, number>>({})
  const waterHolesRef = useRef<Set<number>>(new Set())
  useEffect(() => { if (hole?.par) parByHoleRef.current[holeNumber] = hole.par }, [hole, holeNumber])
  const spokeThisVisitRef = useRef(false)
  const speechKind: SpokenShotKind | null = speechPick ? 'full' : speechShort ? 'short' : speechPutt ? 'putt' : null
  // Nothing is said on someone else's turn, or before Looper knows whose turn it is.
  const speechNow = speechKind && shotNumberNow != null && !someoneElseUp && !turnUncertain && !checkingTee ? {
    kind: speechKind, pick: speechPick, short: speechShort, putt: speechPutt,
    hole: holeNumber, shot: shotNumberNow, par: hole?.par ?? null,
    practice: practiceOn,
    toPinYds: speechPick ? speechPick.toPinYds ?? null : speechShort ? speechShort.toPinYds : speechPutt ? speechPutt.distanceFt / 3 : null,
    expectedYds: speechPick ? simpleRow?.total ?? null : null,
    onFairway: normalizedCurrentSurface === 'fairway',
    lie: lieNow,
    // The last shot on this hole came to rest in water or a penalty area on Looper's map.
    finishedInWater: Boolean(hole && lastGsproShot && lastGsproShot.holeNumber === holeNumber && lastGsproShot.endLocalYds
      && ['water', 'penalty'].includes(classifyPoint(hole, lastGsproShot.endLocalYds).kind)),
    // The newest shot the sim has saved, when it was on another hole: how that hole ended.
    previousHole: sim === 'muni'
      ? (muniLastShotRef.current && muniLastShotRef.current.hole !== holeNumber
        ? { hole: muniLastShotRef.current.hole, shot: muniLastShotRef.current.shot, toPinYds: muniLastShotRef.current.toPinYds, onGreen: true } : null)
      : (lastGsproShot && lastGsproShot.holeNumber !== holeNumber && lastGsproShot.holeShot != null
        && lastGsproShot.roundId != null && lastGsproShot.roundId === liveSnapshot?.roundId
        ? { hole: lastGsproShot.holeNumber, shot: lastGsproShot.holeShot, toPinYds: lastGsproShot.distanceToPinYds, onGreen: /green/i.test(lastGsproShot.endingSurface ?? '') } : null),
  } : null
  const speechNowRef = useRef(speechNow)
  useEffect(() => { speechNowRef.current = speechNow })
  // Two Live Caddie tabs both spoke, so every line came twice (a tester, 22 Dec: Settings had opened a
  // second tab). Only one tab speaks: the first one open; another takes over when that one closes.
  const voiceMineRef = useRef(typeof navigator === 'undefined' || !('locks' in navigator))
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('locks' in navigator)) return undefined
    let release: (() => void) | null = null
    let gone = false
    void navigator.locks.request('looper-live-caddie-voice', () => new Promise<void>((resolve) => {
      if (gone) { resolve(); return }
      voiceMineRef.current = true
      release = resolve
    })).catch(() => { voiceMineRef.current = true })
    return () => { gone = true; voiceMineRef.current = false; release?.() }
  }, [])
  const spokenShotRef = useRef<string | null>(null)
  const lastSpokenFactsRef = useRef<string | null>(null)
  const [spokenShot, setSpokenShot] = useState<string | null>(null)
  // The tee was wrong, so whatever was said or locked in for this shot was too: do both again.
  useEffect(() => {
    if (!teeFound) return
    spokenShotRef.current = null
    setSpokenShot(null)
    everyShotAimRef.current = null
  }, [teeFound])
  const speakTrigger = speechNow && shotConditionsKey && spokenShot !== shotConditionsKey ? shotConditionsKey : null
  // What would be said now. While it's still changing the wait below starts again, for five seconds at most.
  const speakFacts = !speakTrigger || !speechNow ? null
    : speechNow.kind === 'full' && speechNow.pick ? buildPickSpeech(speechNow.pick, caddieSettings.voiceDetail, 'facts').line
      : speechNow.kind === 'short' && speechNow.short ? buildShortGameSpeech(speechNow.short, caddieSettings.voiceDetail, 'facts').line
        : speechNow.putt ? buildPuttSpeech(speechNow.putt, caddieSettings.voiceDetail, 'facts').line : null
  const speakSinceRef = useRef<{ key: string | null; at: number }>({ key: null, at: 0 })
  useEffect(() => {
    if (!speakTrigger) return
    if (speakSinceRef.current.key !== speakTrigger) speakSinceRef.current = { key: speakTrigger, at: Date.now() }
    const settle = Math.max(0, Math.min(900, speakSinceRef.current.at + 5_000 - Date.now()))
    // A short wait so a pick that settles in the first second is said once, in its final form.
    const timer = window.setTimeout(() => {
      const now = speechNowRef.current
      if (!now || spokenShotRef.current === speakTrigger) return
      spokenShotRef.current = speakTrigger
      setSpokenShot(speakTrigger)
      if (now.finishedInWater) waterHolesRef.current.add(now.hole)
      const before = shotExpectRef.current.find((row) => row.hole === now.hole && row.shot === now.shot - 1) ?? null
      // In practice the ball goes back to the same spot, so "the last one went nowhere" means nothing.
      const lastShot = now.practice ? null : lastShotResult({
        finishedInWater: now.finishedInWater,
        lie: now.lie,
        onFairway: now.onFairway,
        shotNumber: now.shot,
        kind: now.kind,
        toPinYds: now.toPinYds,
        before: before && !before.inTrees ? before : null,
      })
      // On the tee: how the hole just played ended. Holed with that stroke, or left on the green
      // inside gimme range and conceded (one more). Anything else, and nothing is said about it.
      const teeShot = !now.practice && now.kind === 'full' && now.pick?.teeShot === true && now.shot === 1
      const previous = teeShot ? now.previousHole : null
      const strokes = !previous || waterHolesRef.current.has(previous.hole) || previous.toPinYds == null ? null
        : previous.toPinYds <= 0.6 ? previous.shot
          : previous.onGreen && previous.toPinYds <= 7 ? previous.shot + 1 : null
      const lastHole = previous ? lastHoleResult(strokes, parByHoleRef.current[previous.hole] ?? null) : null
      const firstTee = teeShot && !previous && !spokeThisVisitRef.current
      spokeThisVisitRef.current = true
      if (now.toPinYds != null) {
        const drive = now.kind === 'full' && now.pick?.teeShot === true && (now.par != null ? now.par >= 4 : now.toPinYds > 250)
        shotExpectRef.current = [
          ...shotExpectRef.current.filter((row) => row.hole === now.hole && row.shot !== now.shot).slice(-8),
          {
            hole: now.hole, shot: now.shot, kind: now.kind, toPinYds: now.toPinYds, expectedYds: now.expectedYds,
            inTrees: now.pick?.inTrees === true, drive, aimedAtPin: now.pick?.playsLikeYds != null,
          },
        ]
      }
      if (!voiceMineRef.current) return
      // In practice the same ball from the same spot gets the same pick: say it once, not after every swing.
      // (Compared on the facts alone, so a new jab isn't a new line.)
      const spokenFacts = now.kind === 'full' && now.pick ? buildPickSpeech(now.pick, caddieSettings.voiceDetail, 'facts').line
        : now.kind === 'short' && now.short ? buildShortGameSpeech(now.short, caddieSettings.voiceDetail, 'facts').line
          : now.putt ? buildPuttSpeech(now.putt, caddieSettings.voiceDetail, 'facts').line : ''
      if (now.practice && lastSpokenFactsRef.current === `${now.hole}|${spokenFacts}`) return
      lastSpokenFactsRef.current = `${now.hole}|${spokenFacts}`
      const said = caddieSettings.voiceStyle === 'cheeky' ? loadSaidBanter() : []
      const built = now.kind === 'full' && now.pick
        ? buildPickSpeech({ ...now.pick, lastShot, lastHole, firstTee }, caddieSettings.voiceDetail, caddieSettings.voiceStyle, speakTrigger, said, caddieSettings.voice)
        : now.kind === 'short' && now.short
          ? buildShortGameSpeech({ ...now.short, lastShot }, caddieSettings.voiceDetail, caddieSettings.voiceStyle, speakTrigger, said, caddieSettings.voice)
          : now.putt
            ? buildPuttSpeech({
              ...now.putt, lastShot,
              // What holing it would be, unless a ball went in the water on this hole (the count isn't trusted then).
              forScore: waterHolesRef.current.has(now.hole) ? null : puttForScore(now.shot, now.par),
            }, caddieSettings.voiceDetail, caddieSettings.voiceStyle, speakTrigger, said, caddieSettings.voice)
            : null
      if (!built) return
      noteSaidBanter(built.banter)
      void sayLine(built.line, caddieSettings.voice, companionCanSpeak, caddieSettings.voiceSpeed)
    }, settle)
    return () => window.clearTimeout(timer)
  }, [speakTrigger, speakFacts, caddieSettings.voice, caddieSettings.voiceDetail, caddieSettings.voiceStyle, caddieSettings.voiceSpeed, companionCanSpeak])

  useEffect(() => {
    setInspectedAimOffset(null)
  }, [courseId, holeNumber, viewedEvaluation?.club, isShotStrategy])

  // A new physical shot must never inherit a previous club's "armed" state.
  useEffect(() => {
    setArmedClub(null)
    resetArm()
    // Nor another player's: a linked player's turn starts with nothing locked in.
  }, [courseId, holeNumber, liveSnapshot?.roundId, liveSnapshot?.nextShotNumber, linkedTurnKey])

  const connectGspro = async () => {
    setLiveError(null)
    try {
      await connectBrowserGsproCourseStateFolder()
      setLivePrepared(true)
      setConnectionVersion((value) => value + 1)
    } catch (error) {
      setLiveError(error instanceof Error ? error.message : String(error))
    }
  }

  const connectGsproVisuals = async () => {
    nativeVisualRef.current?.disconnect()
    nativeVisualRef.current = null
    setNativeVisualActive(false)
    setNativeVisualMessage(null)
    setNativeObservations(null)
    setVisualCaptureError(null)
    setVisualCaptureSource(null)
    visualCaptureRef.current?.disconnect()
    visualCaptureRef.current = null
    try {
      const connection = await connectToBrowserGsproVisualCapture({
        onStatusChange: setVisualCaptureStatus,
        onError: (error) => setVisualCaptureError(
          error instanceof Error ? error.message : String(error),
        ),
        initiallyPaused: isGreenSurface,
      })
      visualCaptureRef.current = connection
      setVisualCaptureSource(connection.sourceLabel ?? connection.displaySurface)
    } catch (error) {
      setVisualCaptureError(error instanceof Error ? error.message : String(error))
    }
  }

  const toggleNativeVisuals = () => {
    if (nativeVisualRef.current) {
      nativeStoppedByPlayerRef.current = true
      nativeVisualRef.current.disconnect()
      nativeVisualRef.current = null
      setNativeVisualActive(false)
      setNativeObservations(null)
        setNativeVisualMessage('Native observation polling stopped.')
      return
    }
    visualCaptureRef.current?.disconnect()
    visualCaptureRef.current = null
    setVisualCaptureStatus('stopped')
    setVisualCaptureError(null)
    setNativeVisualActive(true)
    setNativeVisualMessage('Requesting a fresh read-only companion snapshot…')
    nativeVisualRef.current = connectToLooperNativeObservations({
      // Waypoint OCR only measures a tee Looper can't place yet (~3.4 s per read).
      includeWaypoints: () => needsWaypointsRef.current,
      onObservation: (data) => {
        setNativeObservations(data)
        const wind = data.ocr?.wind?.status ?? 'UNAVAILABLE'
        const lie = data.ocr?.lie?.status ?? 'UNAVAILABLE'
        const map = data.minimap?.status ?? 'unavailable'
        setNativeVisualMessage(`Native observations: wind ${wind}, lie ${lie}, minimap ${map}. Ball/pin still diagnostic-only.`)
      },
      onError: (error) => setNativeVisualMessage(
        `Native observation error: ${error instanceof Error ? error.message : String(error)}`,
      ),
    })
  }

  useEffect(() => {
    if (nativeVisualRef.current || nativeStoppedByPlayerRef.current) return
    if (!companionStatus?.capabilities?.liveObservations) return
    if (companionStatus.gspro.status !== 'connected') return
    if (visualCaptureStatus === 'connected' || visualCaptureStatus === 'requesting'
      || visualCaptureStatus === 'loading-ocr') return
    toggleNativeVisuals()
    // toggleNativeVisuals only reads refs and setters; re-running on its identity is not wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companionStatus?.capabilities?.liveObservations, companionStatus?.gspro.status, visualCaptureStatus])

  const outcomeDetails = risk ? [
    ['Bunker', risk.bySurface.bunker ?? 0],
    ['Deep rough / woods', risk.bySurface['deep-rough'] ?? 0],
    ['Outside Map Area', risk.unknown],
    ['Water', risk.bySurface.water ?? 0],
    ['Penalty', risk.bySurface.penalty ?? 0],
  ].filter(([, value]) => typeof value === 'number' && value > 0.002) as Array<[string, number]> : []

  // Details: one line a player can read or send us. Tokens are ours to decode
  // (lib/supportCodes.ts): course code, GSPro feed, ball source, pin, screen
  // reads (hud-lie-wind), engine, starting bag, companion build, hole.
  const supportCode = supportLine({
    '': courseId === UNSELECTED_COURSE_ID ? 'C-' : courseStatusView(getNativeCourseStatus()).code,
    G: livePrepared ? String(liveStatus).slice(0, 3) : 'off',
    W: gsproWindowToken(companionStatus?.gspro),
    B: liveSnapshot?.ballSource ? String(liveSnapshot.ballSource).replace(/^native-/, '').slice(0, 6) : '-',
    P: trustedLivePin ? 'x' : estimatedPinCheck ? (estimatedPinCheck.allowed ? 'e+' : 'e-') : '-',
    O: [nativeObservations?.ocr?.hud?.status, nativeObservations?.ocr?.lie?.status, nativeObservations?.ocr?.wind?.status]
      .map(ocrLetter).join(''),
    E: evaluationError ? 'err' : String(evaluations.length),
    Q: quickBagPrior ? 'qb' : null,
    v: companionStatus?.version ?? null,
    H: holeNumber,
  })

  // GSPro says nothing about a mulligan until the replay is hit: a tap puts the ball back now (Brian, 26 Dec).
  const mulliganState = sim === 'gspro' && liveMatchesHole ? liveSnapshot?.mulligan : null
  const mulliganButton = mulliganState?.taken || mulliganState?.newest ? (
    <MulliganButton state={mulliganState} showName={multiplayer} onTake={takeMulligan} onUndo={undoMulligan} />
  ) : null

  // Players and whose turn: on the shot card and on the putt card alike (Brian, 9 Dec: the putt card
  // showed his putt while Miranda was up in the sand).
  const turnUi = (
    <>
      {multiplayer ? (
        <PlayersStack players={turnPlayers} upId={askWhichPlayer ? null : upPlayer?.id ?? null} ask={askWhichPlayer}
          onPick={(id) => (askWhichPlayer ? void claimRoundPlayer(id) : setUpOverride({ id, turnKey }))} />
      ) : null}
      {/* A GSPro name the lineup doesn't have: say so, plainly (Brian, 9 Dec). */}
      {roundPlayers?.lineupStrays?.length ? (
        <div className="live-lineup-warn" role="status">
          GSPro has <strong>{roundPlayers.lineupStrays.join(', ')}</strong>, but your Start a Round lineup doesn&apos;t.
          Names must match GSPro exactly. Looper is following GSPro&apos;s turns without the lineup this round.
        </div>
      ) : null}
      {/* A linked player is up: this pick is from their bag, and their shot goes to their account. */}
      {followedLinkedId && upPlayer?.kind === 'linked' ? (
        <div className="live-linked-bag" style={{ color: upPlayer.color }}>
          {linkedKitError ? `Couldn't load ${upPlayer.name}'s bag: ${linkedKitError}`
            : waitingForKit ? `Loading ${upPlayer.name}'s bag…` : `${upPlayer.name}'s bag`}
        </div>
      ) : null}
      {/* Someone else is up at your sim: just their name. Your next shot is worked out behind it
          and shows the moment it's your turn (Brian, 9 Dec). */}
      {someoneElseUp || turnPending ? (
        <div className="live-turn-screen" role="status">
          {turnPending && !someoneElseUp
            ? <span className="live-turn-screen__note">Checking whose turn&hellip;</span>
            : multiplayer ? null : <span className="live-turn-screen__pill">{waitingName} is up</span>}
          <button type="button" className="live-turn-me" onClick={() => {
            if (upPlayer?.kind === 'guest' && askWhichPlayer) void claimRoundPlayer(upPlayer.id)
            else if (hostPlayer) setUpOverride({ id: hostPlayer.id, turnKey })
            else setBoxMeKey(turnKey)
          }}>It&apos;s me</button>
        </div>
      ) : null}
    </>
  )

  return (
    <main className="live-caddie-page">
      <div className="live-caddie-backdrop" />
      {/* Muni Golf is still being tested (13 Dec): once per browser, if Start a Round didn't show it. */}
      {sim === 'muni' && muniNoticeOpen ? (
        <LooperNoticeModal tone="beta" title="Muni Golf is still being tested" action="Got it" onClose={closeMuniNotice} onAction={closeMuniNotice}>
          <p>Looper beside Muni Golf is new and still being tested. Picks, lies and rounds may have rough edges, and Muni's ball flight and rollout are still being tuned, so short-game distances may be off.</p>
          <p>If something looks wrong, email us at <a href={`mailto:${MUNI_TEST_EMAIL}`}>{MUNI_TEST_EMAIL}</a>. A screenshot helps.</p>
        </LooperNoticeModal>
      ) : null}
      {labsInfoOpen ? (
        <LooperNoticeModal tone="beta" title="Chipping and Wedge Labs are in beta" onClose={closeLabsInfo}>
          <p>Inside about 40 yards, the labs pick your shot: which flight, where to land it and how far it runs.</p>
          <p>These are the hardest shots to get right. <strong>Spin changes everything</strong>: how high it flies, how far it carries and how much it releases. I'm still improving the labs, so treat a pick as a strong starting point.</p>
          <p><strong>They adapt to you.</strong> After a couple of rounds, the labs use your own wedge launch angle, spin and carry instead of averages, and the picks get sharper.</p>
        </LooperNoticeModal>
      ) : null}
      {/* End round asks in the middle of the screen (Brian, 29 Nov: the small header prompt read as "nothing happened"). */}
      {confirmEndRound ? (
        <LooperNoticeModal title={practiceShown ? 'Done practicing?' : 'End this round?'} action={practiceShown ? 'Done' : 'End round'}
          cancel={practiceShown ? 'Keep practicing' : 'Keep playing'}
          onAction={endRound} onClose={() => setConfirmEndRound(false)}>
          <p>{practiceShown
            ? 'Your shots are saved. You\u2019ll go to your bag. Practice doesn\u2019t show in Rounds.'
            : 'Your shots are saved. You\u2019ll go to Rounds, where this round is ready to review.'}</p>
        </LooperNoticeModal>
      ) : null}
      {muniRoundOver && !confirmEndRound ? (
        <LooperNoticeModal title="Round finished" action="Open it now" cancel="Stay here"
          onAction={openFinishedRound} onClose={() => setMuniRoundOver(false)}>
          <p>Muni Golf has finished this round and your shots are saved. Opening your round{muniOverSeconds > 0 ? ` in ${muniOverSeconds}` : ''}…</p>
        </LooperNoticeModal>
      ) : null}
      {/* One pop-up at a time: a course heads-up goes first. */}
      {whatsNewOpen === 'new' && !fidelityOpen ? <LaunchNotice onClose={closeWhatsNew} /> : null}
      {whatsNewOpen === 'arm' && !fidelityOpen ? (
        <LooperNoticeModal title="Arm your club before every swing" onClose={closeWhatsNew}>
          <p className="looper-notice__why">
            GSPro doesn't tell Looper which club is in your hands. Arming is how Looper knows.
          </p>
          {/* The real button's two looks, drawn here so the card stands on its own. */}
          <div className="looper-notice__arm" aria-hidden="true">
            <div className="looper-notice__arm-row">
              <span className="looper-notice__arm-button">HITTING 7i · TAP TO ARM</span>
              <span className="looper-notice__arm-says"><strong>Not armed.</strong> Tap it.</span>
            </div>
            <div className="looper-notice__arm-row">
              <span className="looper-notice__arm-button is-armed">7i ARMED · AIMED</span>
              <span className="looper-notice__arm-says"><strong>Armed.</strong> Filled yellow: now swing.</span>
            </div>
          </div>
          <p>
            The button under the club fills with yellow when you tap it. <strong>The club isn't armed until it's
            filled all the way.</strong> Swing before that and the shot doesn't count for the club.
          </p>
          <ul className="looper-notice__list">
            <li>Hitting a different club? Tap that club first, then arm.</li>
            {voiceSupported || previewParam('whatsnew') === 'arm' ? <li>Or say <strong>{'"Looper, arm it"'}</strong>.</li> : null}
          </ul>
          <p><strong>What you get:</strong> Looper aims the shot in GSPro, and the swing counts toward that club's real distance
            in your <a href="/bag" target="_blank" rel="noreferrer">Bag</a>, so picks fit how you actually hit it.</p>
          <p className="looper-notice__aside">A swing you don't arm still counts for your score and round review. It just teaches Looper nothing about your clubs.</p>
        </LooperNoticeModal>
      ) : null}
      {fidelityOpen && fidelity === 'basic' ? (
        <LooperNoticeModal tone="basic" title="Basic caddie on this course" onClose={closeFidelity}>
          <p className="looper-notice__why">
            {/\bfictional\b/i.test(selectedCourse?.location ?? '')
              ? "This course was designed for GSPro and doesn't exist in the real world, so there's no real place to map. "
              : "Nobody has mapped this course yet, so Looper has no map of its fairways, bunkers, trees or green slopes. "}
            The caddie works from what GSPro itself knows.
          </p>
          <div className="looper-notice__cols">
            <div><strong>What you get</strong><ul>{BASIC_CADDIE_WORKS.map((line) => <li key={line}>{line}</li>)}</ul></div>
            <div><strong>What's missing</strong><ul className="is-missing">{BASIC_CADDIE_MISSING.map((line) => <li key={line}>{line}</li>)}</ul></div>
          </div>
          <p><strong>How to use it:</strong> trust the yardage and the club, and pick your own line around bunkers and trees.</p>
          <p>Every shot is still saved: strokes gained, club stats and your round review work the same as on any course.</p>
        </LooperNoticeModal>
      ) : null}
      {fidelityOpen && fidelity === 'area' ? (
        <LooperNoticeModal tone="basic" title="Lighter course map" onClose={closeFidelity}>
          <p>
            Club picks and distances work like any course. A hazard can occasionally be missing.
            Your shots and stats save as normal.
          </p>
        </LooperNoticeModal>
      ) : null}
      <div
        className={`live-caddie-shell${upPlayer ? ' multiplayer' : ''}${someoneElseUp || turnPending ? ' guest-up' : ''}`}
        style={upPlayer ? { '--turn-color': upPlayer.color } as CSSProperties : undefined}
      >
        <header className="live-caddie-header">
          <a className="live-caddie-logo-link" href="/bag" aria-label="Looper dashboard">
            <img src={looperLogoWhite} className="live-caddie-logo" alt="Looper" />
          </a>

          <div className="live-caddie-course-context">
            <div>
              {/* Said where nobody can miss it (Brian, 22 Dec: "nothing on this page knows it"). */}
              <span className={`live-kicker${practiceShown ? ' is-practice' : ''}`}>{practiceShown ? 'ON COURSE PRACTICE' : 'LIVE CADDIE'}</span>
              <strong>{selectedCourse?.name ?? 'Choose a course'}</strong>
            </div>
            {selectedCourse ? <span>Hole {holeNumber}</span> : null}
            {/* Which sim this is, quiet on purpose (Brian, 29 Nov): also where it is changed. */}
            {bothSimsRunning ? (
              <label className="live-sim-tag" title="GSPro and Muni Golf are both open: which one is Live Caddie following?">
                <select aria-label="Sim" value={simChoice === 'muni' ? 'muni' : 'gspro'} onChange={(event) => pickSim(event.target.value as SimChoice)}>
                  <option value="gspro">GSPro</option>
                  <option value="muni">Muni Golf</option>
                </select>
              </label>
            ) : (
              <span className="live-sim-tag" title="The sim Live Caddie is following: the one that's running.">{SIM_LABEL[sim]}{sim === 'muni' ? ' · Experimental' : ''}</span>
            )}
          </div>

          <div className="live-caddie-header-actions">
            {/* A course played from GSPro's own file with no Looper map (fictional, or not mapped yet):
                bright and first, so nobody misses that they're not getting everything (Brian, 25 Nov). */}
            {selectedCourse?.source === 'gspro-only' ? (
              <BasicCaddieChip fictional={/\bfictional\b/i.test(selectedCourse.location ?? '')} />
            ) : null}
            <div className={`live-connection-state state-${sim === 'muni' || livePrepared ? liveStatus : 'offline'}`}>
              <i />
              <span>{sim === 'muni' ? `Muni Golf ${LIVE_STATUS_WORDS[liveStatus]}` : livePrepared
                // GSPro never starts a "round" in practice, so "waiting for a round" read as broken.
                ? (practiceShown && (liveStatus === 'waiting' || liveStatus === 'received-state') ? 'GSPro practice' : `GSPro ${LIVE_STATUS_WORDS[liveStatus]}`) : 'GSPro not connected'}</span>
            </div>
            {companionStatus?.gspro.status === 'connected' ? (
              <div className="live-connection-state state-connected"
                title={`Looper Companion ${companionStatus.version}`}
                data-aim-intent={nativeAimIntent ? 'read-only-unverified' : 'blocked'}>
                <i />
                <span>Companion connected</span>
              </div>
            ) : null}
            {voiceSupported ? (
              <button type="button" className="live-diagnostics-toggle" onClick={toggleVoice}
                aria-pressed={voiceEnabled} data-voice-state={voiceEnabled ? voiceStatus.state : 'off'}
                data-voice-miss={voiceEnabled && voiceMiss ? 'true' : undefined}
                data-voice-awake={voiceAwake ? 'true' : undefined}
                title={voiceEnabled && voiceStatus.state === 'unavailable'
                  ? voiceReasonText(voiceStatus.reason)
                  : 'Say "Looper" or "Caddie", then: "lock seven", "lock it in", "three wood", "clear", "aim left five", "reset aim", "club up", "refresh wind", "pitch" or "flop" around the green, "standard" or "flighted" on a part wedge, "details" or "simple", "flyover", "scorecard", "green grid"'}>
                {voiceAwake ? voiceLabel : voiceNote ?? voiceLabel}
              </button>
            ) : null}
            {/* The list is needed while talking to it, not only in a pop-up seen once. */}
            {/* Beside Muni there is no Start Round step, so no Looper round id: the button shows whenever
                Muni has a round going (Brian, 13 Dec: it was missing on the Muni preview). */}
            {captureRoundId || (sim === 'muni' && liveSnapshot) ? (
              <button type="button" className="live-diagnostics-toggle" onClick={() => setConfirmEndRound(true)}
                title={practiceShown ? 'Finish practicing. Your shots are saved and you go to your bag.' : 'Stop this round. Your shots are saved and it shows in Rounds.'}>
                {practiceShown ? 'Done' : 'End round'}
              </button>
            ) : null}
            {/* Diagnostics remain available at /dev/aim-lab, without a primary Live Caddie header link. */}
            <button type="button" className="live-diagnostics-toggle" onClick={toggleDiagnostics}
              aria-pressed={showDiagnostics}>
              {showDiagnostics ? 'Hide details' : 'Details'}
            </button>
          </div>
        </header>

        <section className="live-caddie-setup-row">
          {/* Course and hole are chosen in Round Setup and by GSPro; here they
              are display only. */}
          <strong className="live-caddie-course-name">{selectedCourse?.name ?? 'No course'}</strong>
          {/* The hole is read, never picked (Brian, 22 Dec: "we read it. we don't let them select it").
              In practice GSPro names it after a swing; before one, the companion reads GSPro's hole box. */}
          <span className="live-caddie-hole-name">Hole {holeNumber}</span>
          {sim === 'gspro' && !livePrepared ? <button type="button" onClick={() => void connectGspro()}>Connect GSPro</button> : null}
          {sim === 'gspro' && liveStatus === 'error' ? <button type="button" onClick={() => void connectGspro()}>Reconnect</button> : null}
          {sim === 'muni' && muniCourse && muniCourse.status !== 'matched' ? (
            <span className="live-muni-course-note" role="status">
              {muniCourse.detail}{muniCourse.status === 'not-loaded'
                ? <> <a href={`/load-course${muniCourse.muniCourseName ? `?q=${encodeURIComponent(muniCourse.muniCourseName)}` : ''}`}>Load {muniCourse.muniCourseName ?? 'a course'}</a></> : null}
              {muniCourse.leftOverSessionId ? (
                <> Resuming {muniCourse.muniCourseName ?? 'your last round'}{muniCourse.leftOverHole ? `, hole ${muniCourse.leftOverHole}` : ''}?{' '}
                  <button type="button" onClick={() => showLeftOverMuniRound(muniCourse.leftOverSessionId as string)}>Show it</button></>
              ) : null}
            </span>
          ) : null}
          {companionStatus?.capabilities?.liveObservations ? (
            <button type="button" onClick={toggleNativeVisuals}>
              {nativeVisualActive ? 'Stop Native Observations' : 'Use Native Wind / Lie'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void connectGsproVisuals()}
            disabled={visualCaptureStatus === 'requesting' || visualCaptureStatus === 'loading-ocr'}
            title="Share the GSPro application window. If window capture is blank, reconnect and share the full GSPro display instead."
          >
            {visualCaptureStatus === 'connected'
              ? 'Reconnect GSPro Visuals'
              : visualCaptureStatus === 'requesting'
                ? 'Choose GSPro Window…'
                : visualCaptureStatus === 'loading-ocr'
                  ? 'Loading Visual OCR…'
                  : 'Connect GSPro Visuals'}
          </button>
          <div className="live-caddie-secondary-context">
            {devDiagnostics && nativeVisualMessage ? <span>{nativeVisualMessage}</span> : null}
            <span>{shotContext}</span>
            {hudShotOneYds != null
              ? <span>{Math.round(hudShotOneYds)} yd to pin</span>
              : pinEstimate ? <span>{Math.round(pointDistance(ball, pinEstimate))} yd to pin</span> : null}
            {devDiagnostics && greenGuidance ? <span>Green LiDAR · {greenGuidance.reason}</span> : null}
            {!isGreenSurface && elevationDeltaFt != null ? <span>{signed(elevationDeltaFt, 0)} ft to target</span> : null}
            {airAltitudeFt != null && Math.abs(airAltitudeFt) >= 500
              ? <span>{Math.round(airAltitudeFt).toLocaleString()} ft ASL</span>
              : null}
            {visualCaptureStatus === 'connected' ? (
              <>
                <span>Visual capture connected{visualCaptureSource ? ` · ${visualCaptureSource}` : ''}</span>
                <span>{isGreenSurface
                  ? 'Visual OCR paused on green'
                  : `Wind OCR ${windObservation?.status ?? 'WAITING'} · ${isTeeSurface
                    ? 'Lie 0/0 (TEE)'
                    : `Lie OCR ${lieObservation?.status ?? 'WAITING'}`}`}</span>
              </>
            ) : null}
          </div>
        </section>
        {/* GSPro's course-file status: nothing to say beside another sim. */}
        {courseId !== UNSELECTED_COURSE_ID && sim === 'gspro' ? (
          <NativePositionsBetaPanel
            courseId={courseId}
            courseKey={liveSnapshot?.courseKey ?? null}
            quietWhenFull={!showDiagnostics}
          />
        ) : null}
        {showDiagnostics ? (
          <div className="live-support-line" data-support-line>
            <span>Support code</span>
            <code>{supportCode}</code>
            <button type="button" onClick={() => { void navigator.clipboard?.writeText(supportCode).catch(() => {}) }}>Copy</button>
          </div>
        ) : null}
        {showDiagnostics ? <LiveFollowDetails /> : null}
        {showDiagnostics ? (
          <div className="live-support-line" data-players-line>
            <span>Players</span>
            <code>{roundPlayers ? roundPlayers.players.map((player) => `${player.name ?? '?'}${player.host ? ' (you)' : player.linkedUserId ? ' (linked)' : ''}`).join(', ') : 'solo'}</code>
          </div>
        ) : null}

        {showDiagnostics && voiceSupported && voiceEnabled ? (
          <div className="live-support-line" data-voice-line>
            <span>Voice</span>
            <code>
              {voiceStatus.state === 'listening'
                ? `listening | mic ${voiceStatus.device ?? '?'} | level ${Math.round(voiceStatus.level * 100)}% | last heard ${voiceStatus.lastHeard ? `"${voiceStatus.lastHeard.text}"${voiceStatus.lastHeard.conf != null ? ` conf ${Math.round(voiceStatus.lastHeard.conf * 100)}%` : ''}${voiceStatus.lastHeard.command ? '' : ' (no command)'}` : 'nothing yet'}`
                : voiceStatus.state === 'unavailable' ? `unavailable | ${voiceStatus.reason}` : voiceStatus.state}
            </code>
          </div>
        ) : null}

        {/* Developer readout for the native aim pipeline; the floating
            "Show where Looper would click" preview is the player-facing one. */}
        {nativeVisualActive && devDiagnostics ? (
          <section className="live-native-aim-diagnostic" data-native-input-authorized="false">
            <div className="live-native-aim-diagnostic-heading">
              <span className="live-kicker">READ-ONLY NATIVE AIM CHECK</span>
              <strong>{nativeAimPreview?.status === 'candidate-unverified'
                ? 'Pixel candidate — not verified'
                : 'Preview blocked'}</strong>
            </div>
            <p>{nativeAimPreview?.reason ?? 'Waiting for the first native observation.'}</p>
            {nativeAimPreview?.targetPixel && nativeAimPreview.roiWidthPx && nativeAimPreview.roiHeightPx
                && nativeObservations?.minimap?.ballPixel && nativeObservations.minimap.pinPixel ? (
              <div className="live-native-preview-layout">
                <svg
                  role="img"
                  aria-label="Schematic minimap preview showing native ball, pin, and proposed aim. No screenshot and no desktop click."
                  viewBox={['0', '0', nativeAimPreview.roiWidthPx, nativeAimPreview.roiHeightPx].join(' ')}
                  preserveAspectRatio="xMidYMid meet"
                  className="live-native-preview-schematic"
                >
                  <rect x="0" y="0" width={nativeAimPreview.roiWidthPx} height={nativeAimPreview.roiHeightPx}
                    fill="rgba(24, 52, 34, 0.95)" rx="15" />
                  <line x1={nativeObservations.minimap.ballPixel.x}
                    y1={nativeObservations.minimap.ballPixel.y}
                    x2={nativeAimPreview.targetPixel.x}
                    y2={nativeAimPreview.targetPixel.y}
                    stroke="#d8ed96" strokeDasharray="10 8" strokeWidth="3" />
                  <circle cx={nativeObservations.minimap.pinPixel.x} cy={nativeObservations.minimap.pinPixel.y}
                    r="9" fill="#fff" stroke="#173b29" strokeWidth="3" />
                  <circle cx={nativeObservations.minimap.ballPixel.x} cy={nativeObservations.minimap.ballPixel.y}
                    r="10" fill="#e7605b" stroke="#fff" strokeWidth="2.5" />
                  <circle cx={nativeAimPreview.targetPixel.x} cy={nativeAimPreview.targetPixel.y}
                    r="13" fill="none" stroke="#d9f886" strokeWidth="3" />
                  <line x1={nativeAimPreview.targetPixel.x - 18} x2={nativeAimPreview.targetPixel.x + 18}
                    y1={nativeAimPreview.targetPixel.y} y2={nativeAimPreview.targetPixel.y}
                    stroke="#d9f886" strokeWidth="2.5" />
                  <line y1={nativeAimPreview.targetPixel.y - 18} y2={nativeAimPreview.targetPixel.y + 18}
                    x1={nativeAimPreview.targetPixel.x} x2={nativeAimPreview.targetPixel.x}
                    stroke="#d9f886" strokeWidth="2.5" />
                </svg>
                <span className="live-native-preview-legend">
                  <span><b className="dot-ball" /> Native ball</span>
                  <span><b className="dot-pin" /> Native pin</span>
                  <span><b className="dot-target" /> Looper preview</span>
                  <small>Schematic pixel positions only; not actual GSPro imagery or a Set Aim control.</small>
                </span>
              </div>
            ) : null}
            {nativeAimPreview?.targetPixel ? (
              <p>Looper target → GSPro minimap ROI
                <strong> ({nativeAimPreview.targetPixel.x}, {nativeAimPreview.targetPixel.y}) px</strong>
                {' · '}tee/pin anchor difference {nativeAimPreview.teePinAnchorErrorYds} yd
                {' · '}current ball residual {nativeAimPreview.projectedBallErrorYds} yd
                {' · '}shot match {nativeAimPreview.shotMatch}
              </p>
            ) : null}
            {nativeObservations?.timingMs ? (
              <p className="live-native-timings">
                Native timings (ms):
                {' '}folder/state {nativeObservations.timingMs.structuredDiscovery ?? '—'}
                {' · '}capture {nativeObservations.timingMs.nativeCapture ?? '—'}
                {' · '}markers {nativeObservations.timingMs.markerDetection ?? '—'}
                {' · '}waypoint OCR {nativeObservations.timingMs.waypointOcr ?? '—'}
                {' · '}zoom register {nativeObservations.timingMs.zoomRegistration ?? '—'}
                {' · '}wind {nativeObservations.timingMs.windOcr ?? '—'}
                {' · '}lie {nativeObservations.timingMs.lieOcr ?? '—'}
                {' · '}total {nativeObservations.timingMs.total ?? '—'}
              </p>
            ) : null}
            <small>Looper-local preview geometry is NOT GSPro/world registration. No Set Aim command or mouse input is available.</small>
          </section>
        ) : null}

        {liveMatchesHole && nextShotNumber != null && nextShotNumber > 1 && !isGreenSurface
          && (showDiagnostics || !KNOWN_LIES.has(normalizedCurrentSurface)) ? (
          <div className="live-caddie-alert live-lie-confirmation" data-lie-source={confirmedCurrentLie ? 'manual-gspro-hud' : 'unverified'}>
            {KNOWN_LIES.has(normalizedCurrentSurface) || confirmedCurrentLie ? (
              <span>Current lie: <strong>{surface === 'deep-rough' ? 'Deep Rough' : surface}</strong>
                {confirmedCurrentLie ? ' — set by you for this shot.' : sim === 'muni' ? ' — from Muni Golf.' : ' — from GSPro.'}
                {currentRawEndingSurface != null ? ` GSPro code ${currentRawEndingSurface}.` : ''}
              </span>
            ) : (
              <span>Looper doesn't recognise this lie yet
                {currentRawEndingSurface != null ? ` (GSPro code ${currentRawEndingSurface})` : ''}.
                {' '}Which lie does {sim === 'muni' ? 'Muni Golf' : 'GSPro'} show?
              </span>
            )}
            <span className="live-lie-confirmation-actions">
              <button type="button"
                className={confirmedCurrentLie === 'deep-rough' ? 'selected' : ''}
                onClick={() => confirmGsproHudLie('deep-rough')}>
                Use Deep Rough
              </button>
              <button type="button"
                className={confirmedCurrentLie === 'rough' ? 'selected' : ''}
                onClick={() => confirmGsproHudLie('rough')}>
                Rough
              </button>
              <button type="button"
                className={confirmedCurrentLie === 'sand' ? 'selected' : ''}
                onClick={() => confirmGsproHudLie('sand')}>
                Sand
              </button>
              {confirmedCurrentLie ? (
                <button type="button" onClick={() => setManualShotLie(null)}>Reset to detected</button>
              ) : null}
            </span>
          </div>
        ) : null}
        {devDiagnostics && spatialPositionProvisional ? (
          <div className="live-caddie-alert" data-spatial-position="provisional">
            Imported-course ball placement uses the actual GSPro shot movement and a
            provisional OSM tee anchor/true-north heading. The position and displayed
            club are planning estimates, not verified exact hazard carries, odds,
            elevation or a native aim target. Approximate map uncertainty is at least
            ±{provisionalPositionRadiusYds ?? 50} yards.
          </div>
        ) : null}
        {spatialPositionUnavailable && !teeMapMismatch ? (
          <div className="live-caddie-alert bad" data-spatial-position="unavailable" data-error-code="E1">
            {ERROR_TEXT.E1} <span className="live-error-code">E1</span>
          </div>
        ) : null}
        {liveError ? (
          <div className="live-caddie-alert bad" data-error-code="E2">
            {sim === 'muni' ? "Looper isn't getting Muni Golf's shots. Check the Looper Companion is running." : ERROR_TEXT.E2} <span className="live-error-code">E2</span>
            {devDiagnostics ? <small> {liveError}</small> : null}
          </div>
        ) : null}
        {visualCaptureError ? (
          <div className="live-caddie-alert bad" data-error-code="E3">
            {ERROR_TEXT.E3} <span className="live-error-code">E3</span>
            {devDiagnostics ? <small> {visualCaptureError}</small> : null}
          </div>
        ) : null}
        {devDiagnostics && visualCaptureStatus === 'stopped' && !visualCaptureError ? (
          <div className="live-caddie-alert">GSPro visual capture stopped. Reconnect visuals for live wind and lie.</div>
        ) : null}
        {devDiagnostics && liveSnapshot?.teePlacement === 'provisional'
          && liveSnapshot.holeNumber === holeNumber
          && liveSnapshot.nextShotNumber === 1 ? (
          <div className="live-caddie-alert" data-tee-quality="provisional">
            Provisional first-use tee — about ±{provisionalTeeRadiusYds ?? 50} yards.
            {measuredPreShotTee
              ? (measuredPreShotTee.source === 'distance-matched-osm-tee'
                  || measuredPreShotTee.source === 'native-distance-matched-osm-tee')
                ? ' Native two-waypoint ruler matched an existing OSM tee polygon; that position now drives the map, yardage and recommendation. Tee identity and exact hazard accuracy remain unverified.'
                : ' Native ball/pin ruler constrained the forward tee estimate; lateral position remains unknown.'
              : ' Using approximate OSM route start until a reliable GSPro ball/pin ruler is available.'}
            {' '}Club choice is preliminary; exact forced carries, hazard margins, elevation at tee
            and native aim are not verified. Do not save this as a confirmed tee.
          </div>
        ) : null}
        {checkingTee && hudShotOneYds != null ? (
          <div className="live-caddie-alert" role="status" data-tee-check="looking">
            GSPro shows {Math.round(hudShotOneYds)} yd, which doesn&rsquo;t fit the tees you picked. Checking which ones you&rsquo;re on. Wait for the club.
          </div>
        ) : null}
        {teeAsk && teeAsk.roundId === loadActiveLiveCaddieRound()?.id ? <TeeCheckBar ask={teeAsk} onAnswer={answerTeeAsk} />
          // Several players can each be on their own tees: put right hole by hole, nothing to ask.
          : teeFound ? (
            <div className="live-caddie-alert" data-tee-from-gspro={teeFound.teeName}>
              GSPro shows {Math.round(teeFound.distanceYds)} yd: that&rsquo;s the {teeFound.teeName} tees. Looper is using them here.
            </div>
          ) : null}
        {hudGuess && dayPinIsWrong && liveSnapshot?.nextShotNumber === 1 ? (
          <div className="live-caddie-alert" data-pin-from-gspro="day-pin-wrong">
            GSPro&rsquo;s yardage doesn&rsquo;t fit the pin day you picked. Looper is using the pin that fits.
          </div>
        ) : null}
        {loadError ? (
          <div className="live-caddie-alert bad" data-error-code="E4">
            {ERROR_TEXT.E4} <span className="live-error-code">E4</span>
            {devDiagnostics ? <small> {loadError}</small> : null}
          </div>
        ) : null}
        {evaluationError ? (
          <div className="live-caddie-alert bad" data-error-code="E5">
            {ERROR_TEXT.E5} <span className="live-error-code">E5</span>
            {devDiagnostics || /\.vercel\.app$/.test(window.location.hostname) ? <small> {evaluationError}</small> : null}
          </div>
        ) : null}
        {devDiagnostics && nativeObservations?.ocr?.wind?.status ? (
          <div className="live-caddie-alert">
            Wind OCR {nativeObservations.ocr.wind.status}: {nativeObservations.ocr.wind.rawText ?? 'nothing'}{nativeObservations.ocr.wind.note ? ` · ${nativeObservations.ocr.wind.note}` : ''}
            {` · Looper uses ${windObservation?.status ?? 'no wind'}`
              + (windObservation?.speedMph != null ? ` ${windObservation.speedMph} mph` : '')
              + (windObservation?.directionDegrees != null
                ? windObservation.referenceFrame === 'shot-relative'
                  ? ` toward ${Math.round(windObservation.directionDegrees)}° from your aim line (GSPro 4 arrow)`
                  : ` from ${Math.round(windObservation.directionDegrees)}° (GSPro compass)`
                : '')
              + (sceneTurn?.rotationDeg ? `, course turned ${sceneTurn.rotationDeg.toFixed(1)}°` : '')
              + (windFromLastShot ? ` · pick uses the last wind on this hole (${windForPick?.speedMph} mph) until this shot's read` : '')}
          </div>
        ) : null}
        {devDiagnostics && recTiming ? (
          <div className="live-caddie-alert">
            Timing this shot: {recTiming.conditionsMs != null ? `wind & lie ${(recTiming.conditionsMs / 1000).toFixed(1)} s · ` : ''}
            recommendation {(recTiming.recMs / 1000).toFixed(1)} s ({recTiming.workers} worker{recTiming.workers === 1 ? '' : 's'}) · total {(recTiming.totalMs / 1000).toFixed(1)} s
            {nativeObservations?.timingMs ? ` · last GSPro read ${((nativeObservations.timingMs.total ?? 0) / 1000).toFixed(1)} s`
              + ` (capture ${((nativeObservations.timingMs.nativeCapture ?? 0) / 1000).toFixed(1)}`
              + `, waypoints ${((nativeObservations.timingMs.waypointOcr ?? 0) / 1000).toFixed(1)}`
              + `, wind ${((nativeObservations.timingMs.windOcr ?? 0) / 1000).toFixed(1)}`
              + `, lie ${((nativeObservations.timingMs.lieOcr ?? 0) / 1000).toFixed(1)})` : ''}
          </div>
        ) : null}
        {devDiagnostics ? (
          <div className="live-caddie-alert">
            GSPro player box: {nativeObservations?.ocr?.hud
              ? `${nativeObservations.ocr.hud.status}${nativeObservations.ocr.hud.shotNumber != null ? ` · Shot ${nativeObservations.ocr.hud.shotNumber}` : ''}${nativeObservations.ocr.hud.distanceToPinYds != null ? ` · ${nativeObservations.ocr.hud.distanceToPinYds} yd` : ''} · read "${nativeObservations.ocr.hud.rawText ?? ''}"`
              : 'not read (companion older than aim-click.5?)'}
            {hudPin ? ` · ${hudPin.note}` : ''}
            {pinCheck.note ? ` · ${pinCheck.note}` : ''}
          </div>
        ) : null}
        {devDiagnostics ? (
          <div className="live-caddie-alert">
            GSPro hazards on this hole: {gkdHazards && gkdOverlay?.source === rawHole
              ? `${gkdHazards.summary.penaltyAreas} penalty area${gkdHazards.summary.penaltyAreas === 1 ? '' : 's'}`
                + (gkdHazards.summary.innerOob ? `, ${gkdHazards.summary.innerOob} internal OB` : '')
                + (gkdHazards.summary.obMode
                  ? ` · OB ${gkdHazards.summary.obMode === 'boundary' ? 'beyond the course boundary' : 'region'}${gkdHazards.summary.obOnHole ? '' : ' (not near this hole)'}`
                  : ' · no OB polygon in the course file')
                + (gkdHazards.summary.obSkipped ? ' · OB left off: it would have covered the tee or green' : '')
              : 'not loaded (needs the GSPro course file and a registration)'}
            {gkdOverlay && gkdOverlay.source === rawHole
              ? ` · Green: ${greenAnchorLine({ ...gkdOverlay.greenSummary, outsideDetail: anchoredGreenOutside })}` : ''}
          </div>
        ) : null}
        {devDiagnostics && inspectedCandidate?.modeledSamples?.length ? (() => {
          const samples = inspectedCandidate.modeledSamples
          const early = samples.filter((q) => q.flightTag === 'trees-early').length / samples.length
          const mid = samples.filter((q) => q.flightTag === 'trees-mid').length / samples.length
          const late = samples.filter((q) => q.flightTag === 'trees-late').length / samples.length
          // Balls stopped by trees didn't roll: leave them out of the roll figure.
          const flown = samples.filter((q) => !q.flightTag)
          const roll = flown.length ? flown.reduce((a, q) => a + Math.hypot(q.landing[0] - q.carryLanding[0], q.landing[1] - q.carryLanding[1]), 0) / flown.length : 0
          const stock = flown.length ? flown.reduce((a, q) => a + (q.stockRollYds ?? 0), 0) / flown.length : 0
          return (
            <div className="live-caddie-alert">
              Flight: {early || mid || late
                ? `${Math.round((early + mid + late) * 100)}% of outcomes hit trees (${Math.round(early * 100)}% after launch, ${Math.round(mid * 100)}% in flight, ${Math.round(late * 100)}% coming down)`
                : 'clear of trees'}
              {` · roll ${roll.toFixed(1)} yd of ${stock.toFixed(1)} stock (surface and slope)`}
            </div>
          )
        })() : null}
        {devDiagnostics && aimResult ? (
          <div className="live-caddie-alert">Last Arm: {aimResult.message}</div>
        ) : null}
        {devDiagnostics && liveSnapshot?.warnings
          .filter(warning => !(measuredPreShotTee
            && warning.startsWith('Provisional Hole ')
            && (warning.includes('existing-map-tee-anchor') || warning.includes('osm-route-start'))))
          .map((warning) => <div className="live-caddie-alert" key={warning}>{warning}</div>)}

        {courseId === UNSELECTED_COURSE_ID ? (
          <section className="live-empty-state">
            <span className="live-kicker">READY WHEN YOU ARE</span>
            <h1>Select the course Looper should play.</h1>
            <p>The playing surface will use the same course geometry, player model and decision engine as Aim Lab.</p>
            <ScreenOnlyCaddie companionConnected={companionStatus?.gspro.status === 'connected'} />
          </section>
        ) : !hole ? (
          <section className="live-empty-state">
            <span className="live-kicker">{loadError ? 'NO MAP FOR THIS HOLE' : 'LOADING COURSE'}</span>
            <h1>{selectedCourse?.name} · Hole {holeNumber}</h1>
            {loadError ? <ScreenOnlyCaddie companionConnected={companionStatus?.gspro.status === 'connected'} /> : null}
          </section>
        ) : roundFinished ? (
          <section className="live-empty-state" data-round-finished>
            <span className="live-kicker">ROUND FINISHED</span>
            <h1>{roundFinished.holes === 18 ? `You shot ${roundFinished.strokes}` : 'Nice playing'}</h1>
            <p>Your shots are saved.</p>
            <button type="button" className="live-no-bag-button live-round-done" onClick={() => {
              finishedRoundIdRef.current = typeof liveSnapshot?.roundId === 'number' ? liveSnapshot.roundId : null
              endLineup()
              openFinishedRound()
            }}>See your round</button>
          </section>
        ) : isGreenSurface ? (
          <div className="live-putt-wrap">
            {turnUi}
            <PuttReadCard
              distanceFt={puttDistanceFt}
              riseIn={puttRiseIn}
              stimp={greenConditions?.stimp ?? null}
              elevationSource={puttElevationSource}
            />
            {mulliganButton ? <div className="live-mulligan-on-green">{mulliganButton}</div> : null}
          </div>
        ) : holdFirstTeeRecommendation ? (
          <section className="live-empty-state" data-recommendation-gate="first-tee-capture">
            <span className="live-kicker">PROVISIONAL TEE · NOT YET MEASURED</span>
            <h1>{teeCaptureStatus === 'capturing'
              ? 'Locating tee and reading conditions…'
              : 'Tee measurement needed.'}</h1>
            <p>
              This hole's initial OSM position is only an estimate. Looper will
              not rank a club or aim line from that unmeasured tee.
              {teeCaptureStatus === 'failed' ? ' The last native attempt did not complete.' : ''}
              {teeCaptureStatus === 'complete'
                ? ' Native capture returned, but the waypoint scale did not establish a matching tee.'
                : null}
              {teeCaptureStatus === 'not-started'
                ? ' Waiting for a connected Windows Companion or an explicit fallback choice.'
                : null}
            </p>
            {teeCaptureProgress?.key === teeCaptureKey && teeCaptureProgress.note
              ? <p>{teeCaptureProgress.note}</p> : null}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
              <button type="button" onClick={retryTeeCapture}
                disabled={teeCaptureStatus === 'capturing'}>
                {teeCaptureStatus === 'capturing' ? 'Reading GSPro…' : 'Retry tee measurement'}
              </button>
              <button type="button" onClick={() => setFallbackApprovedKey(teeCaptureKey)}>
                Use approximate OSM tee instead
              </button>
            </div>
            <p>Approximate fallback will display a provisional club estimate, not verified hazard carries or an exact tee position.</p>
          </section>
        ) : spatialPositionUnavailable ? (
          <section className="live-empty-state" data-recommendation-gate="unregistered-ball">
            <span className="live-kicker">{teeMapMismatch ? 'MAP DOESN’T MATCH GSPRO' : 'POSITION NOT REGISTERED'}</span>
            <h1>{teeMapMismatch
              ? `GSPro has ${liveSnapshot?.distanceToPinYds != null ? Math.round(liveSnapshot.distanceToPinYds) : '—'} yd to the pin.`
              : `Shot ${nextShotNumber} recognized. Mapping pending.`}</h1>
            {teeMapMismatch ? (
              <p>Looper’s map has this hole at a different length (other tees or another layout), so it
                won’t pick a club or an aim here. Play GSPro’s distance. Your shots are still tracked.</p>
            ) : (
            <p>GSPro distance to pin: {liveSnapshot?.distanceToPinYds != null
              ? `${Math.round(liveSnapshot.distanceToPinYds)} yd` : 'unavailable'}.
              We will not reuse the old tee point to calculate a misleading club or aim.
              Physical shot tracking remains active.</p>
            )}
          </section>
        ) : (
          <>
            <section className="live-caddie-main-grid">
              <aside className="live-decision-column">
                <article
                  className={`live-decision-card${isShotStrategy && !chipLab ? ' strategy-mode' : ''}${simpleShot || (simpleView && !isShotStrategy && !chipLab && pickPending) ? ' is-simple' : ''}${upPlayer ? ' has-players' : ''}`}
                  style={upPlayer ? { '--players-stack-space': `${playersStackHeight(turnPlayers.length)}px` } as CSSProperties : undefined}
                >
                  <div className={`live-decision-label-row${!inTrees && !chipLab && !evaluationPending && !noBagYet && !isShotStrategy && !spatialPositionProvisional && !isAlternateClub ? ' is-plain' : ''}`}>
                    {/* The view switch sits on the card, above the club, where the eye already is, and is a
                        two-part toggle so it reads as something to press (Brian, 7 Dec). */}
                    {!isShotStrategy ? (
                      <div className="live-view-switch" role="group" aria-label="Card view">
                        <button type="button" aria-pressed={simpleView} onClick={() => chooseSimpleView(true)}
                          title="Only the club, the number to play and the odds.">Simple</button>
                        <button type="button" aria-pressed={!simpleView} onClick={() => chooseSimpleView(false)}
                          title="The full card, with the reasons behind the pick.">Details</button>
                      </div>
                    ) : null}
                    <span className="live-recommended-pill">
                      {inTrees
                        ? 'IN THE TREES'
                        : chipLab
                        ? isWedgeLab ? 'WEDGE LAB · 40 YD TO YOUR SHORTEST CLUB' : 'CHIPPING LAB · INSIDE 40 YD'
                        : noBagYet
                        ? 'NO PICK YET'
                        : evaluationPending
                        ? waitingForConditions ? 'READING WIND & LIE' : 'CALCULATING'
                        : isShotStrategy
                          ? 'SHOT STRATEGY'
                        : spatialPositionProvisional
                          ? 'PROVISIONAL · CLUB ESTIMATE'
                        : isAlternateClub
                          ? `USER SELECTED${viewedClubRank ? ` · #${viewedClubRank} CLUB` : ''}`
                          : 'RECOMMENDED · #1 CLUB'}
                    </span>
                    {chipLab ? (
                      <button type="button" className="live-beta-tag" onClick={() => setLabsInfoOpen(true)} title="The chipping and wedge labs are in beta. What that means">
                        Beta
                      </button>
                    ) : !isShotStrategy && isAlternateClub && recommendation ? (
                      <span className="live-recommends-note">
                        Looper recommends <b>{recommendation.club}</b>
                      </span>
                    ) : inspectedCandidate && viewedBestCandidate && inspectedCandidate !== viewedBestCandidate ? (
                      <button className="live-reset-inspection" type="button" onClick={() => setInspectedAimOffset(null)}>
                        Viewing alternate · reset
                      </button>
                    ) : null}
                    {/* On-course practice: a small Refresh at the end of this row, on every card (full
                        shot, chips, the wedge lab). It was a wide bar under the header, and before that
                        a big button inside the full-shot card only (Brian, 22 Dec: "this ribbon is nuts",
                        "tuck it in the spot above the adjustments"). No box to type a yardage in: Looper
                        should read it, not ask for it. */}
                    {practiceActive ? (
                      <span className="live-practice-inline" data-practice-move={practiceMoveYds != null ? practiceMove?.from : 'spot'}>
                        <small className={practiceRefresh?.state === 'none' ? 'is-failed' : ''}>
                          {practiceRefresh?.state === 'none'
                            // Say the way out (Brian, 22 Dec: one shot fixed it, "but the error never told me that").
                            ? (nativeVisualActive
                              ? 'Couldn\u2019t find your ball. Hit one shot and Looper will know where you are.'
                              : 'Looper can\u2019t see GSPro\u2019s screen right now. Hit one shot and it will know where you are.')
                            : practiceRefresh?.state === 'same' && practiceRefresh.yds != null
                              ? `About ${Math.round(practiceRefresh.yds)} yd. No change.`
                              : practiceMoveYds != null
                                ? `Ball moved to about ${Math.round(practiceMoveYds)} yd.`
                                : ''}
                        </small>
                        <button type="button" disabled={practiceRefresh?.state === 'reading'} onClick={refreshPractice}>
                          {practiceRefresh?.state === 'reading' ? 'Reading\u2026' : '\u21bb Refresh'}
                        </button>
                      </span>
                    ) : null}
                  </div>

                  {turnUi}

                  {/* Around the green the chip options take the shot card's place; the map and the club rail stay. */}
                  {chipLab && chipDistanceYds != null ? (
                    <ChipOptionsCard
                      distanceYds={chipDistanceYds}
                      options={chipLab.options}
                      shown={chipLab.shown}
                      onShow={(type) => setArmedChip({ shot: chipShotKey, type })}
                      conditions={chipLab.conditions}
                      hasGreenMap={chipLab.hasGreenMap}
                      fromSand={chipFromSand}
                      lieFactors={muniLie}
                      lieLeftRightDeg={hasLiveLie ? lieLeftRightDeg : null}
                      lieUpDownDeg={hasLiveLie ? lieUpDownDeg : null}
                      surface={normalizedCurrentSurface}
                      breakLeftFt={chipBreak}
                      breakScaled={chipLab.breakScale !== 1}
                      riseFt={chipLab.riseFt}
                      riseSource={chipLab.riseSource}
                      onAim={aimChip}
                      aim={chipAim && chipAim.shot === chipShotKey ? chipAim : null}
                      pinNotes={shotStrategy ? chipPinNotes(shotStrategy) : []}
                      greenEdgeUncertain={chipLab.greenEdgeUncertain}
                      inTrees={chipLab.inTrees}
                      playRatio={wedgePlayRatio}
                      windAimLeftFt={wedgeWindAimLeftFt}
                      lieYds={wedgeLieYds}
                    />
                  ) : noBagYet ? (
                    <NoBagYet chosenClub={chosenClub} playerName={followedLinkedId ? upPlayer?.name ?? 'This player' : null} />
                  ) : (<>
                  {/* Still working (1 Dec): nothing here may look like a pick. A club the player tapped while
                      waiting used to fill this spot in the same big type as a recommendation. */}
                  {pickPending ? (
                    <div className="live-pick-waiting" role="status" aria-live="polite">
                      <strong>{waitingForConditions ? 'Reading wind and lie…' : 'Working out your pick…'}</strong>
                      <span className="live-pick-waiting-bar" aria-hidden="true"><i /></span>
                      <span>
                        {usualPickSeconds ? `Usually about ${usualPickSeconds} seconds. ` : ''}
                        {chosenClub ? <>You chose <b>{chosenClub}</b>. That&rsquo;s your pick, not Looper&rsquo;s.</> : 'No pick yet.'}
                      </span>
                    </div>
                  ) : null}
                  {simpleShot && simpleRow ? (
                    <div className="live-simple" hidden={pickPending}>
                      {/* The club, what the shot plays like, then how Looper got there (Brian, 6 Dec). */}
                      <div className="live-simple-row">
                        <div className="is-club"><span>Club</span><strong>{displayedClub}</strong></div>
                        {/* To pin, then what it comes to: plays like on a shot at the green, leaves on one that
                            isn't meant to reach (Brian, 7 Dec). */}
                        <div className="is-how"><span>To pin</span><strong>{simpleRow.toPin}</strong></div>
                        {simpleRow.playsLike != null ? (
                          <>
                            <span className="live-simple-arrow" aria-hidden="true">→</span>
                            <div className="is-plays"><span>Plays like</span><strong>{simpleRow.playsLike}</strong></div>
                          </>
                        ) : simpleRow.finishShort != null ? (
                          <>
                            <span className="live-simple-arrow" aria-hidden="true">→</span>
                            <div className="is-how is-leaves"><span>Leaves</span><strong>{simpleRow.finishShort}</strong></div>
                          </>
                        ) : null}
                        <div className="is-how">
                          <span>Adjustments</span>
                          {/* Distance, then left or right when there is any (Brian, 7 Dec): "+5  2L". */}
                          <strong>
                            {simpleRow.adjust}
                            {simpleRow.side ? <i className="live-simple-side">{simpleRow.side}</i> : null}
                          </strong>
                        </div>
                        {simpleRow.reason ? <span className="live-simple-flag">{simpleRow.reason}</span> : null}
                      </div>
                      {/* Not a full swing: one line that can't be missed, in place of the quiet one. */}
                      {simpleRow.smooth ? (
                        <p className="live-smooth"><b>Smooth: carry {simpleRow.carry}</b><i>{simpleRow.smooth.less} less than full</i></p>
                      ) : <p className="live-simple-shot">
                        <span>Your {displayedClub} today</span>
                        <b>Carry {simpleRow.carry}</b>
                        <b>Roll {simpleRow.roll}</b>
                        <b>Total {simpleRow.total}</b>
                      </p>}
                    </div>
                  ) : null}
                  <div className="live-club-hero" hidden={pickPending}>{isShotStrategy && shotStrategy
                    ? `PLAY ${Math.round(shotStrategy.effectiveDistanceYds)} YDS`
                    : displayedClub ?? '—'}
                    {!simpleView && simpleRow?.playsLike != null ? (
                      <>
                        <span className="live-club-plays-like is-pin"><small>Pin</small>{simpleRow.toPin}</span>
                        <span className="live-club-plays-arrow" aria-hidden="true">→</span>
                        <span className="live-club-plays-like"><small>Plays like</small>{simpleRow.playsLike}</span>
                      </>
                    ) : null}
                    {!simpleView && simpleRow?.smooth ? <span className="live-smooth"><b>Smooth: carry {simpleRow.carry}</b><i>{simpleRow.smooth.less} less than full</i></span> : null}
                    {closeCall && !isShotStrategy && (displayedClub === closeCall.club || displayedClub === closeCall.pick.club) ? (
                      <span className="live-close-call-tag" title={`${closeCall.pick.club} and ${closeCall.club} are within ${closeCall.gapStrokes < 0.005 ? 'a hundredth' : `${closeCall.gapStrokes.toFixed(2)}`} of a stroke. A couple of yards either way would flip it.`}>
                        Close call · {closeCall.pick.club} or {closeCall.club}
                      </span>
                    ) : null}
                    {/* 40 to 90 yd: PLAY is the carry to the target; the window is where it can land and be on the green. */}
                    {isShotStrategy && shotStrategy?.carryWindow ? (
                      <span className="live-carry-window">
                        {shotStrategy.carryWindow.fromYds == null
                          ? 'Carry window: check where GSPro’s green starts.'
                          : Math.round(shotStrategy.carryWindow.toYds) - Math.round(shotStrategy.carryWindow.fromYds) < 2
                            ? `Carry it all ${Math.round(shotStrategy.carryWindow.toYds)}: no green to land on short of the target.`
                            : <>Carry window <b>{Math.round(shotStrategy.carryWindow.fromYds)}–{Math.round(shotStrategy.carryWindow.toYds)}</b> · {shotStrategy.carryWindow.pastTrouble ? `past the ${shotStrategy.carryWindow.pastTrouble}` : 'front of the green'} to the target</>}
                      </span>
                    ) : null}
                  </div>
                  <div className="live-aim-hero">
                    {armedOffsetHere != null ? (
                      <span className={`live-armed-tag${armedOffsetHere === shownAimOffset ? '' : ' elsewhere'}`}>
                        {armedOffsetHere === shownAimOffset ? 'ARMED' : `ARMED ON ${aimLabel(armedOffsetHere).toUpperCase()}`}
                      </span>
                    ) : null}
                    {/* Simple view: the label already says "Aim", so the call drops its own (Brian, 7 Dec). */}
                    {simpleShot
                      ? playerFacingAim.replace(/^aim\s+(?:at\s+|for\s+)?(?:the\s+)?/i, '').replace(/^./, (c) => c.toUpperCase())
                      : playerFacingAim}
                    {aimWidthFact && !isShotStrategy ? <span className="live-aim-width">{aimWidthFact}</span> : null}
                  </div>
                  {isShotStrategy && shotStrategy ? (
                    <div className="live-strategy-read">
                      <div><span>GREEN TERRAIN</span><strong>{shotStrategy.terrain}</strong></div>
                      {shotStrategy.hazard ? (
                        <div><span>HAZARD</span><strong>{shotStrategy.hazard}</strong></div>
                      ) : null}
                      <div><span>SAFE MISS</span><strong>{shotStrategy.safeMiss}</strong></div>
                      {!trustedLivePin ? (
                        <div><span>POSITION CONFIDENCE</span>
                          <strong>Estimated pin — green contours and precise hazard margins are unverified.</strong>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                  <p className="live-decision-reason">
                    {inTrees ? (
                    <span className="live-punch-out" role="status">
                      <strong>PUNCH OUT</strong>
                      {/* One line only (Brian, 12 Dec: the card was too tight beside the expected shot). */}
                      <span>You pick the line: Looper can&rsquo;t see the gaps between the trees.</span>
                    </span>
                    ) : null}
                    {greenReadText ? (
                      <span className="live-green-read"><strong>Green:</strong> {greenReadText}</span>
                    ) : null}
                    {flushedRead ? (
                      <span className="live-green-read"><strong>Flushed:</strong> {flushedRead}</span>
                    ) : null}
                    {aimContext
                      ?? inspectedCandidate?.decisionReason
                      ?? viewedEvaluation?.decisionReason
                      ?? (evaluationPending
                        ? 'Looper is calculating the club, aim and next-shot value in the background.'
                        : displayedClub
                          ? `Looper does not yet have enough modeled support to rank a ${displayedClub} line for this shot.`
                          : 'Looper is waiting for enough player data to rank this shot.')}
                  </p>
                  )}

                  <ConditionsMathPanel
                    evaluation={viewedEvaluation}
                    windMph={windMph}
                    windRelativeDeg={windRelativeDeg}
                    hasLiveWind={hasLiveWind}
                    elevationDeltaFt={elevationDeltaFt}
                    lieUpDownDeg={hasLiveLie ? lieUpDownDeg : null}
                    lieLeftRightDeg={hasLiveLie ? lieLeftRightDeg : null}
                    lieDetail={sim === 'muni' ? lieSource ?? `No slope: ${muniLieMiss ?? "Muni's lie box wasn't read"}, and this map is too coarse to tell` : null}
                    strategyMode={isShotStrategy}
                    strategyEffectiveDistanceYds={shotStrategy?.effectiveDistanceYds ?? null}
                    strategyEffectiveLateralYds={shotStrategy?.effectiveLateralChangeYds ?? null}
                    strategyAdjustmentScale={shotStrategy?.adjustmentScale ?? 1}
                    strategyParts={shotStrategy?.partial ?? null}
                    strategyRiseFt={shotStrategy?.partial ? strategyRiseFt : null}
                    unmappedInPlay={gsproOnlyCourse}
                    leavesYds={inspectedCandidate && aimPin
                      ? Math.hypot(inspectedCandidate.meanLanding[0] - aimPin[0], inspectedCandidate.meanLanding[1] - aimPin[1])
                      : null}
                    onRefreshWind={companionStatus?.gspro.status === 'connected' || (sim === 'muni' && muniNow?.conditions?.wind) ? refreshWind : undefined}
                    windRefreshing={windRefreshing}
                    decisionOptions={decisionOptionsJson}
                    altitudeSource={gsproAltitudeFt != null ? (sim === 'muni' ? 'muni' : 'gspro') : airAltitudeFt != null ? 'map' : null}
                  />
                  </>)}

                  {chipLab ? null : (
                  <button
                    type="button"
                    className={`live-arm-recommendation${inTrees ? ' no-auto-aim' : ''}${armedHere && !aimChanged ? ` armed${inTrees ? '' : aimStateClass}` : ''}${armPhase === 'filling' ? ' filling' : ''}${armPhase === 'aiming' ? ' aiming' : ''}${aimChanged ? ' aim-changed' : ''}${isShotStrategy ? ' strategy-mode' : ''}`}
                    style={{ '--arm-fill-ms': `${ARM_FILL_MS}ms` } as CSSProperties}
                    disabled={isShotStrategy || !displayedClub}
                    onClick={pressArm}
                  >
                    <span className="live-arm-label">
                      {isShotStrategy
                        ? eligibleArmedClub ? `${eligibleArmedClub} PLAYER SELECTION` : 'CHOOSE ACTUAL CLUB BELOW'
                        : armPhase === 'filling'
                          ? `ARMING ${displayedClub}… TAP TO CANCEL`
                          : armPhase === 'aiming'
                            ? `${displayedClub} ARMED · AIMING ON THE MINIMAP…`
                            : aimChanged
                              ? `${displayedClub} ARMED · AIM CHANGED, TAP TO RE-AIM`
                              : armedHere && inTrees
                                ? `${displayedClub} RECORDED · AIM IT YOURSELF`
                              : armedHere
                                ? `${displayedClub} ARMED${aimShort ? ` · ${aimShort}` : ''}`
                                : displayedClub && inTrees
                                  ? `HITTING ${displayedClub} · AUTO AIM OFF · TAP TO RECORD`
                                : displayedClub && pickPending
                                  ? `YOUR PICK ${displayedClub} · LOOPER STILL WORKING · TAP TO ARM`
                                : displayedClub
                                  ? `HITTING ${simpleRow?.smooth ? 'SMOOTH ' : ''}${displayedClub} · TAP TO ARM`
                                  : noBagYet
                                    ? 'TAP THE CLUB YOU\u2019RE HITTING BELOW'
                                  : evaluationPending
                                    ? 'CALCULATING RECOMMENDATION…'
                                    : 'WAITING FOR RECOMMENDATION'}
                    </span>
                  </button>
                  )}
                  {everyShotNote && everyShotNote.reason !== 'pending' && (everyShotNote.outcome === 'aimed' || everyShotNote.message) ? (
                    <p className={`live-arm-note${everyShotNote.outcome === 'not-sent' || everyShotNote.outcome === 'clicked-mismatch' ? ' is-failed' : ''}`}
                      data-every-shot-aim={everyShotNote.outcome}>
                      {everyShotNote.outcome === 'aimed' ? `Aimed ${sim === 'muni' ? 'Muni' : 'GSPro'} for Looper’s pick.` : everyShotNote.message}
                    </p>
                  ) : null}
                  {!chipLab && armedHere && aimResult && aimResult.outcome !== 'aimed' && aimResult.message ? (
                    <p className={`live-arm-note${aimResult.outcome === 'not-sent' || aimResult.outcome === 'clicked-mismatch' ? ' is-failed' : ''}`}>{aimResult.message}</p>
                  ) : null}
                  {/* One note at a time: both sit in the card's note slot (Brian, 8 and 9 Dec: they overlapped). */}
                  {!chipLab && courseShotsLine && !(armedHere && aimResult && aimResult.outcome !== 'aimed')
                    ? <p className="live-arm-note live-arm-course">{courseShotsLine}</p> : null}
                  {safePick && !armedHere && !chipLab ? (
                    // One line, two states. Before the tap it offers the safe play; after
                    // the tap the card shows the safe play, so the line offers the way back.
                    <button
                      type="button"
                      className={`live-safe-pick${safePickChosen ? ' is-chosen' : ''}`}
                      aria-pressed={safePickChosen}
                      title={safePickChosen
                        ? 'Back to Looper\u2019s pick (lowest expected strokes).'
                        : safePick.differsBy === 'club'
                          ? `${safePick.club} instead of ${safePick.math.club}. ${tapHint}`
                          : `Same club, a different line. ${tapHint}`}
                      onClick={() => {
                        if (safePickChosen) {
                          setPreviewClub(null)
                          setInspectedAimOffset(null)
                          return
                        }
                        tapClub(safePick.club, safePick.candidate.aimOffsetYds)
                        setInspectedAimOffset(safePick.candidate.aimOffsetYds)
                      }}
                    >
                      {safePickChosen ? (
                        <>
                          <span className="live-safe-pick-label">Showing the safe play</span>
                          <span className="live-safe-pick-what">
                            Back to <strong>{safePick.math.club}</strong>{mathAimText ? ` · ${mathAimText.replace(/^Aim\s+/i, 'aim ')}` : ''}
                          </span>
                          <span className="live-safe-pick-why">Looper’s pick: lowest expected strokes · {describeMathPick(safePick)}</span>
                        </>
                      ) : (
                        <>
                          <span className="live-safe-pick-label">Safe play</span>
                          <span className="live-safe-pick-what">
                            <strong>{safePick.club}</strong>{safeAimText ? ` · ${safeAimText.replace(/^Aim\s+/i, 'aim ')}` : ''}
                          </span>
                          <span className="live-safe-pick-why">{describeSafeAlternative(safePick)}</span>
                        </>
                      )}
                    </button>
                  ) : null}
                  {closeCall && !safePick && !armedHere && !chipLab ? (
                    // Same slot as the safe play: before the tap it offers the other club; after, the way back.
                    <button
                      type="button"
                      className={`live-safe-pick live-close-call${closeCallChosen ? ' is-chosen' : ''}`}
                      aria-pressed={closeCallChosen}
                      title={closeCallChosen
                        ? `Back to ${closeCall.pick.club}, Looper\u2019s pick by a hair.`
                        : `${closeCall.club} instead of ${closeCall.pick.club}. ${tapHint}`}
                      onClick={() => {
                        if (closeCallChosen) {
                          setPreviewClub(null)
                          setInspectedAimOffset(null)
                          return
                        }
                        tapClub(closeCall.club, closeCall.candidate.aimOffsetYds)
                        setInspectedAimOffset(closeCall.candidate.aimOffsetYds)
                      }}
                    >
                      {closeCallChosen ? (
                        <>
                          <span className="live-safe-pick-label">Showing the close call</span>
                          <span className="live-safe-pick-what">Back to <strong>{closeCall.pick.club}</strong></span>
                          <span className="live-safe-pick-why">Looper’s pick by a hair{describeCloseCallPick(closeCall, closeCallAtPin) ? ` · ${describeCloseCallPick(closeCall, closeCallAtPin)}` : ''}</span>
                        </>
                      ) : (
                        <>
                          <span className="live-safe-pick-label">Close call</span>
                          <span className="live-safe-pick-what"><strong>{closeCall.club}</strong></span>
                          <span className="live-safe-pick-why">{simpleShot ? describeCloseCall(closeCall, closeCallAtPin).split(' · ').slice(0, 2).join(' · ') : describeCloseCall(closeCall, closeCallAtPin)}</span>
                        </>
                      )}
                    </button>
                  ) : null}
                </article>

                {!isShotStrategy ? <article className="live-outcomes-card">
                  <div className="live-section-heading">
                    <div>
                      <span className="live-kicker">OUTCOMES</span>
                      <h2>What this line buys you</h2>
                    </div>
                    {risk ? <small>full-risk distribution</small> : null}
                  </div>
                  <div className="live-outcome-grid">
                    {(outcomeTiles(risk, gsproOnlyCourse ? 'in-play' : 'trouble') ?? OUTCOME_PLACEHOLDER).map((tile) => (
                      <div key={tile.label} className={`outcome-${tile.label.toLowerCase()}`}><strong>{tile.text}</strong><span>{tile.label}</span></div>
                    ))}
                  </div>
                  {outcomeDetails.length ? (
                    <div className="live-outcome-details">
                      {outcomeDetails.map(([label, value]) => <span key={label}>{label} {pct(value)}</span>)}
                    </div>
                  ) : <div className="live-outcome-details"><span>No material bunker / woods / outside map area / penalty probability in the current model.</span></div>}
                </article> : null}
              </aside>

              <article className="live-map-card">
                <div className="live-map-topbar">
                  <div>
                    <span className="live-kicker">SHOT MAP</span>
                    <h2>{isShotStrategy
                      ? `Shot strategy · ${playerFacingAim}`
                      : displayedClub
                        ? `${displayedClub} · ${viewedEvaluation ? playerFacingAim : 'no modeled line'}`
                      : noBagYet
                        ? 'No pick yet'
                      : evaluationPending
                        ? 'Calculating recommendation…'
                        : 'Waiting for recommendation'}</h2>
                  </div>
                  {!isShotStrategy ? <div className="live-map-toggles">
                    <button type="button" className="always-on">50 / 80%</button>
                    <button type="button" className={show95 ? 'active' : ''} onClick={() => setShow95((value) => !value)}>95%</button>
                    <button type="button" className={showPracticeShots ? 'active' : ''} onClick={() => setShowPracticeShots((value) => !value)}>
                      Practice shots{viewedEvaluation ? ` · ${viewedEvaluation.empiricalShotCount}` : ''}
                    </button>
                    <button type="button" className={showRiskTail ? 'active' : ''} onClick={() => setShowRiskTail((value) => !value)}>Risk tail</button>
                  </div> : <span className="live-strategy-map-label">TACTICAL TARGET</span>}
                </div>

                <LiveCaddieMap
                  hole={hole}
                  ball={ball}
                  landingPoint={chipLab?.landingPoint ?? null}
                  target={isShotStrategy && shotStrategy ? shotStrategy.target : target}
                  pinEstimate={pinEstimate}
                  candidate={isShotStrategy || !inspectedCandidate ? null
                    : aimClick ? { ...inspectedCandidate, aimPoint: aimClick } : inspectedCandidate}
                  strategyAimPoint={isShotStrategy && !isWedgeLab ? shotStrategy?.target ?? null : null}
                  show95={show95}
                  showRiskTail={showRiskTail}
                  showPracticeShots={showPracticeShots}
                  provisionalTeeRadiusYds={provisionalPositionRadiusYds ?? provisionalTeeRadiusYds}
                  greenRead={shownGreenRead}
                  simGreenYards={simGreenYards}
                  overlay={aimLineOptions.length > 1 ? (
                    <div className="live-aim-lines" role="group" aria-label="Aim lines for this club">
                      <span className="live-aim-lines-title">AIM LINE</span>
                      {aimLineOptions.map((option) => {
                        const shown = inspectedCandidate?.aimOffsetYds === option.aimOffsetYds
                        const name = option.key === 'best' ? 'Best' : option.key === 'second' ? '2nd best' : 'Safest'
                        return (
                          <button
                            key={option.key}
                            type="button"
                            className={`${shown ? 'active' : ''}${armedOffsetHere === option.aimOffsetYds ? ' armed' : ''}`}
                            aria-pressed={shown}
                            title={`Water/OB ${Math.round(option.catastrophe * 100)}% · serious trouble ${Math.round(option.seriousTrouble * 100)}%`}
                            onClick={() => setInspectedAimOffset(option.key === 'best' ? null : option.aimOffsetYds)}
                          >
                            <b>{name}{option.alsoSafest && option.key !== 'safest' ? ' · safest' : ''}</b>
                            {armedOffsetHere === option.aimOffsetYds ? <em>ARMED</em> : null}
                            <span>{aimLabel(option.aimOffsetYds)}</span>
                            <small>{option.key === 'best' ? 'Looper\u2019s line' : `+${option.costStrokes.toFixed(2)} strokes`}</small>
                          </button>
                        )
                      })}
                    </div>
                  ) : null}
                />

                <div className="live-map-legend">
                  {/* On the legend's top edge, so it's clear of it on one line or two (Brian, 26 Dec: it was under it). */}
                  {mulliganButton ? <div className="live-mulligan-on-map">{mulliganButton}</div> : null}
                  <span><i className="ball" />Ball</span>
                  <span><i className="aim" />{isShotStrategy ? 'Strategy target' : sim === 'muni' ? 'Aim' : 'Aim (GSPro click)'}</span>
                  {!isShotStrategy ? <span><i className="carry" />Landing</span> : null}
                  {!isShotStrategy ? <span><i className="mean" />Expected finish</span> : null}
                  <span><i className="pin" />Pin</span>
                  {!isShotStrategy ? <span><i className="core" />Core dispersion</span> : null}
                  {!isShotStrategy && showPracticeShots ? <span><i className="practice" />Your observed shots</span> : null}
                </div>
              </article>
            </section>

            {!isShotStrategy ? <LiveDecisionDetails
              evaluations={evaluations}
              viewedEvaluation={viewedEvaluation}
              inspectedCandidate={inspectedCandidate}
              ball={ball}
              target={target}
              onInspectAim={(aimOffsetYds) => setInspectedAimOffset(aimOffsetYds)}
              onPickClub={pickClub}
              armedClub={armPhase === 'armed' ? eligibleArmedClub : null}
              armedAimOffsetYds={armedOffsetHere}
            /> : null}

            <section className="live-club-strip-card">
              <div className="live-club-strip-heading">
                <div>
                  <span className="live-kicker">ACTUAL CLUB</span>
                  <strong>{eligibleArmedClub ? `${eligibleArmedClub} armed for the next physical shot` : isShotStrategy || autoAimSetting === 'every-shot' ? 'Tap the club you are actually hitting' : 'Tap a club to see it, then arm it'}</strong>
                </div>
                {eligibleArmedClub ? <button type="button" onClick={() => { setArmedClub(null); resetArm(); dropArmedClub() }}>Clear</button> : null}
              </div>
              <div className="live-club-strip">
                {bagClubs.map((club) => {
                  const eligible = clubEligibleForShot(club, shotOrigin)
                  const clubEvaluation = evaluations.find((evaluation) => evaluation.club === club) ?? null
                  return (
                    <button
                      type="button"
                      key={club}
                      disabled={!eligible}
                      title={!eligible ? 'Tee-only club: excluded from all non-tee recommendations' : undefined}
                      className={`${!eligible ? 'ineligible ' : ''}${eligibleArmedClub === club ? 'armed ' : ''}${!eligibleArmedClub && eligiblePreviewClub === club ? 'previewing ' : ''}${!isShotStrategy && recommendation?.club === club ? 'recommended' : ''}`}
                      onClick={() => { if (eligible) tapClub(club) }}
                    >
                      <strong>{club}</strong>
                      {!eligible
                        ? <span>TEE ONLY</span>
                        : recommendation?.club === club
                          ? <span>REC</span>
                         : eligibleArmedClub === club
                          ? <span>{isShotStrategy ? 'PLAYER CHOICE' : clubEvaluation?.decisionRank ? `#${clubEvaluation.decisionRank} CLUB` : 'ARMED'}</span>
                          : null}
                    </button>
                  )
                })}
              </div>
              <p>{isShotStrategy
                ? 'Looper is not choosing a club at this distance. Selecting a club records what you intend to hit without assigning it full-shot dispersion or outcome probabilities.'
                : "Tap a club to see its best line. Press Arm to commit: Looper aims it in GSPro. REC remains Looper's preferred club."}</p>
            </section>
          </>
        )}
      </div>
    </main>
  )
}
