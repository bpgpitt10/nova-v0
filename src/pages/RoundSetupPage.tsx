import { useEffect, useMemo, useState } from 'react'
import RoundLineupPicker from '../components/RoundLineupPicker'
import { endLineup, saveLineup, type LineupPlayer } from '../liveCaddie/roundLineup'
import { coursePracticeOn, multiplayerOn } from '../lib/experiments'
import { COMPANION_DOWNLOAD_URL, COMPANION_RELEASES_PAGE, MUNI_MIN_RELEASE, compareReleases, isWindowsBrowser } from '../lib/companionRelease'
import { LooperNoticeModal } from '../components/LooperNoticeModal'
import { MUNI_TEST_EMAIL, markMuniTestNoticeSeen, muniTestNoticeSeen } from '../muni/muniTestNotice'
import { readLooperCompanionMuniLive, readLooperCompanionStatus, type LooperCompanionStatus } from '../adapters/looperCompanion'
import {
  COURSES_UPDATED_EVENT,
  GREYWOLF_COURSE_ID,
  courseRegistry,
  getCourseCatalogEntry,
  type CourseId,
} from '../courseGeometry/courseCatalog'
import { CompanionDownloadLinks, CompanionInstallSteps } from '../components/CompanionChip'
import { CoursePicker } from '../components/CoursePicker'
import { useCompanionPresence } from '../lib/useCompanionPresence'
import { refreshGsproOnlyCourses } from '../courseGeometry/gsproOnlyCourses'
import { loadCourseHoleGeometry } from '../courseGeometry/courseProvider'
import { estimateProvisionalTee } from '../courseGeometry/provisionalTeeEstimate'
import { courseGeometryFingerprint } from '../courseGeometry/shotOneTeeResolver'
import { loadTeeCalibration } from '../courseGeometry/teeCalibrationStore'
import { loadLastSelectedCourseId, saveLastSelectedCourseId } from '../courseGeometry/courseSelection'
import { loadCourseTeeCandidates } from '../courseGeometry/teeCandidateProvider'
import {
  loadNativeCourseContext,
  NATIVE_POSITIONS_CHANGED_EVENT,
  nativeStatusEventIsFor,
  nativeTeeSetValue,
  type NativeCourseStatus,
} from '../courseGeometry/nativeCourseRuntime'
import NativePositionsBetaPanel from '../components/NativePositionsBetaPanel'
import { GSPRO_PIN_DAYS, nativeTeeSetOptions, normalizePinDay, type GsproPinDay } from '../courseGeometry/nativeGkd'
import {
  loadRoundTeeSelection,
  saveRoundTeeSelection,
} from '../courseGeometry/roundTeeSelection'
import {
  clearActiveLiveCaddieRound,
  loadActiveLiveCaddieRound,
  startLiveCaddieRound,
  type ActiveLiveCaddieRound,
} from '../liveCaddie/roundRuntime'
import {
  COURSE_TYPE_OPTIONS,
  FIRMNESS_OPTIONS,
  STIMP_OPTIONS,
  loadRememberedRoundConditions,
  normalizeRoundConditions,
  rememberRoundConditions,
  roundConditionsComplete,
  type RoundConditions,
} from '../liveCaddie/roundConditions'
import type { CourseTeeCandidate } from '../courseGeometry/types'
import { courseWorksIn, loadLastSimSeen, loadSimChoice, noteSimSeen, resolveSim, saveSimChoice, SIM_CHOICE_EVENT, type SimChoice } from '../muni/simChoice'
import { looperCourseForMuni, type MuniLivePayload } from '../muni/muniLiveState'
import { saveMuniWantedCourse } from '../muni/muniWantedCourse'
import looperLogoWhite from '../assets/LooperLogo.webp'
import './RoundSetupPage.css'

const candidateTeeValues = (candidate: CourseTeeCandidate) => [
  candidate.teeSet,
  ...(candidate.teeAliases ?? []),
  candidate.color,
  candidate.label,
  candidate.name,
  candidate.ref,
].filter((value): value is string => Boolean(value?.trim()))

const canonicalTeeOption = (candidate: CourseTeeCandidate) =>
  candidate.teeSet?.trim() || null

const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
const PIN_DAY_KEY = 'looper.round-setup.pin-day'
const OTHER_TEE = '__looper-unmapped-tee__'
const ACTIVE_ROUND_RECENT_MS = 12 * 60 * 60 * 1000

export default function RoundSetupPage() {
  const presence = useCompanionPresence()
  // GSPro or Muni Golf (Brian, 8 Dec): picked from what the companion sees running, else the player's
  // pill. The same setting as the sim picker in Live Caddie's header.
  const [simChoice, setSimChoice] = useState<SimChoice>(() => loadSimChoice())
  const [simSeen, setSimSeen] = useState<LooperCompanionStatus | null>(null)
  useEffect(() => {
    let active = true
    let timer = 0
    // Every 3 s until a sim is running, then every 15 s: someone who opens Looper before GSPro or
    // Muni sees the right one within seconds (20 Dec).
    const look = () => void readLooperCompanionStatus().then((status) => {
      if (!active) return null
      setSimSeen(status)
      if (status) noteSimSeen({ muniRunning: status.muniRunning === true, gsproRunning: status.gspro.status === 'connected' })
      return status
    }).catch(() => null).then((status) => {
      if (!active) return
      const running = status != null && (status.muniRunning === true || status.gspro.status === 'connected')
      timer = window.setTimeout(look, running ? 15000 : 3000)
    })
    look()
    const onChoice = () => setSimChoice(loadSimChoice())
    window.addEventListener(SIM_CHOICE_EVENT, onChoice)
    return () => { active = false; window.clearTimeout(timer); window.removeEventListener(SIM_CHOICE_EVENT, onChoice) }
  }, [])
  const sim = resolveSim(simChoice, { muniRunning: simSeen?.muniRunning === true, gsproRunning: simSeen?.gspro.status === 'connected', lastSeen: loadLastSimSeen() })
  // A round, or On Course Practice (Brian, 22 Dec). The front page's practice doors arrive with it picked.
  const [practice, setPractice] = useState(() => {
    try { return coursePracticeOn() && new URLSearchParams(window.location.search).get('practice') === '1' } catch { return false }
  })
  const pickSim = (choice: 'gspro' | 'muni') => {
    saveSimChoice(choice)
    setSimChoice(choice)
  }
  const initialCourse = loadLastSelectedCourseId()
  // Nothing chosen yet: Greywolf (our home course) when it is loaded, else the first course.
  const initialCourseId = initialCourse === '__no-course-selected__'
    ? courseRegistry.find((c) => c.id === GREYWOLF_COURSE_ID)?.id ?? courseRegistry[0]?.id ?? initialCourse
    : initialCourse
  const savedTee = loadRoundTeeSelection(initialCourseId)

  const [courseId, setCourseId] = useState<CourseId>(initialCourseId)
  // Courses loaded at run time can arrive after the first render.
  const [, setCatalogVersion] = useState(0)
  useEffect(() => {
    const bump = () => setCatalogVersion((v) => v + 1)
    window.addEventListener(COURSES_UPDATED_EVENT, bump)
    // Courses installed in GSPro since the app started (sim PC only).
    void refreshGsproOnlyCourses().catch(() => undefined)
    return () => window.removeEventListener(COURSES_UPDATED_EVENT, bump)
  }, [])
  const [teeSet, setTeeSet] = useState(savedTee?.teeSet ?? '')
  // The pin day picked in GSPro's round setup. Remembered across rounds: most
  // players leave GSPro on one day.
  const [pinDay, setPinDay] = useState<GsproPinDay | ''>(() => {
    try {
      return normalizePinDay(window.localStorage.getItem(PIN_DAY_KEY)) ?? ''
    } catch {
      return ''
    }
  })
  // GSPro's course conditions (Match screen): required, and remembered per course.
  const [conditions, setConditions] = useState<RoundConditions>(() => loadRememberedRoundConditions(initialCourseId))
  const setCondition = (field: keyof RoundConditions, value: string) =>
    setConditions((current) => normalizeRoundConditions({ ...current, [field]: value === '' ? null : value }))
  // A companion that reads GSPro 4's log tells Looper the course type and both
  // firmness settings from the first shot, so only stimp has to be picked.
  const [gsproTellsSettings, setGsproTellsSettings] = useState(false)
  useEffect(() => {
    let active = true
    void readLooperCompanionStatus()
      .then((status) => { if (active) setGsproTellsSettings(status?.capabilities?.playerLog === true) })
      .catch(() => undefined)
    return () => { active = false }
  }, [])
  const [unmappedTeeName, setUnmappedTeeName] = useState('')
  const [teeOptions, setTeeOptions] = useState<string[]>([])
  // Display text per option (GSPro tee names are marked as such).
  const [teeOptionText, setTeeOptionText] = useState<Record<string, string>>({})
  const [loadingTees, setLoadingTees] = useState(true)
  const [starting, setStarting] = useState(false)
  // Who's playing, in GSPro's order; one entry (or none) is a solo round.
  const [lineup, setLineup] = useState<LineupPlayer[]>([])
  const [error, setError] = useState<string | null>(null)
  const [activeRound, setActiveRound] = useState<ActiveLiveCaddieRound | null>(() =>
    loadActiveLiveCaddieRound(),
  )

  const course = useMemo(() => getCourseCatalogEntry(courseId), [courseId])

  // Course match: reload the tee list when the course files become available
  // (or the match is turned off), so GSPro's tee names appear here.
  const [nativeState, setNativeState] = useState<NativeCourseStatus['state'] | null>(null)
  useEffect(() => {
    const onChange = (event: Event) => {
      if (!nativeStatusEventIsFor(event, courseId)) return
      const state = (event as CustomEvent<NativeCourseStatus>).detail?.state ?? null
      if (state === 'ready' || state === 'off') setNativeState(state)
    }
    window.addEventListener(NATIVE_POSITIONS_CHANGED_EVENT, onChange)
    return () => window.removeEventListener(NATIVE_POSITIONS_CHANGED_EVENT, onChange)
  }, [courseId])

  useEffect(() => {
    let cancelled = false
    setLoadingTees(true)
    setError(null)
    void loadCourseTeeCandidates(courseId, 1)
      .then(async (candidates) => {
        // Course match: when the player's GKD is verified for this
        // course, offer GSPro's own tee sets (what they pick in GSPro).
        const native = await loadNativeCourseContext(courseId, null).catch(() => null)
        // Alternate layouts (GKDalt, e.g. "Farmlinks Kids") move every tee, so
        // their tee sets are offered as "White (Farmlinks Kids)".
        const nativeOptions = native?.context
          ? native.context.layouts.flatMap((layout) => nativeTeeSetOptions(layout.layout).map((option) => ({
              value: nativeTeeSetValue(option.name, layout),
              label: layout.kind === 'alt' ? `${option.name} — ${layout.name} (GSPro tee)` : `${option.name} (GSPro tee)`,
            })))
          : []
        return { candidates, nativeOptions }
      })
      .then(({ candidates, nativeOptions }) => {
        if (cancelled) return
        // teeSet is the product contract. Names/colors/refs remain candidate
        // evidence and matching aliases, but must not create duplicate choices
        // in the Round Setup dropdown.
        const labels = [...new Set(candidates.map(canonicalTeeOption).filter((value): value is string => Boolean(value)))]
          .sort((left, right) => {
            const preferred = ['Grey', 'Black', 'Blue', 'Gold', 'White', 'Green']
            const leftIndex = preferred.findIndex((value) => normalize(value) === normalize(left))
            const rightIndex = preferred.findIndex((value) => normalize(value) === normalize(right))
            if (leftIndex >= 0 || rightIndex >= 0) {
              if (leftIndex < 0) return 1
              if (rightIndex < 0) return -1
              return leftIndex - rightIndex
            }
            return left.localeCompare(right, undefined, { numeric: true })
          })
        const useNative = nativeOptions.length > 0
        const finalLabels = useNative ? nativeOptions.map((option) => option.value) : labels
        setTeeOptionText(useNative
          ? Object.fromEntries(nativeOptions.map((option) => [
              // Name only: GKD distances are route-to-green-centre metres and
              // would not match the yardage GSPro shows on its scorecard.
              option.value, option.label,
            ]))
          : {})
        setTeeOptions(finalLabels)
        const storedTee = loadRoundTeeSelection(courseId)?.teeSet
        // A saved OSM pick ("Tee 1 (Back)") is not a GSPro tee name; with the
        // GSPro list showing, start from that list instead of "not listed".
        const saved = useNative && storedTee && !finalLabels.some(label => normalize(label) === normalize(storedTee))
          ? undefined
          : storedTee
        if (saved && !finalLabels.some(label => normalize(label) === normalize(saved))) {
          // Honor the user's actual GSPro tee selection even when OSM has no
          // matching named tee. The fallback will explicitly stay provisional.
          setTeeSet(OTHER_TEE)
          setUnmappedTeeName(saved)
        } else {
          setTeeSet(saved ?? finalLabels.find(label => normalize(label) === (useNative ? 'white' : 'blue')) ?? finalLabels[0] ?? OTHER_TEE)
          setUnmappedTeeName('')
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setTeeOptions([])
          setError(loadError instanceof Error ? loadError.message : String(loadError))
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingTees(false)
      })
    return () => {
      cancelled = true
    }
  }, [courseId, nativeState])

  const actualTeeSet = teeSet === OTHER_TEE ? unmappedTeeName.trim() : teeSet.trim()
  const startRound = async () => {
    if (!actualTeeSet || actualTeeSet.length > 60) return
    setStarting(true)
    setError(null)
    try {
      saveLastSelectedCourseId(courseId)
      const selection = saveRoundTeeSelection(courseId, actualTeeSet)
      if (!selection) throw new Error('Choose a tee set before starting the round.')

      const geometry = await loadCourseHoleGeometry(courseId, 1)
      const exactMatches = (geometry.teeCandidates ?? []).filter((candidate) =>
        candidateTeeValues(candidate)
          .some((value) => normalize(value) === selection.normalizedTeeSet),
      )
      const calibration = loadTeeCalibration(
        courseGeometryFingerprint(geometry), 1, selection.normalizedTeeSet,
      )
      const hasLockedTee = calibration?.status === 'locked'
      const provisional = !hasLockedTee && exactMatches.length !== 1
        ? estimateProvisionalTee(geometry) : null
      if (provisional?.status === 'blocked') {
        throw new Error(
          'Selected tee is not mapped, and a provisional Hole 1 tee cannot be estimated safely: ' +
          provisional.reason,
        )
      }

      // The selected tee label is supplied by the golfer, not silently
      // inferred from whichever OSM tee happens to be nearest. The route
      // marker is a provisional playing assumption, NEVER a verified tee.
      try {
        if (pinDay) window.localStorage.setItem(PIN_DAY_KEY, pinDay)
      } catch {
        // remembering is a convenience only
      }
      rememberRoundConditions(courseId, conditions)
      const round = startLiveCaddieRound({
        courseId,
        teeSet: selection.teeSet,
        pinDay: pinDay || null,
        conditions,
        onCoursePractice: practice,
        assumedTeeLocalYds: provisional?.status === 'provisional'
          ? provisional.point : geometry.markers.tee,
      })
      if (!round) throw new Error('Looper could not arm the round.')
      if (lineup.length > 1) saveLineup(lineup)
      else endLineup()
      setActiveRound(round)
      // Straight into Live Caddie: the old "round armed" confirmation page only
      // repeated what was just chosen. A full load (as that page's link did) so a
      // Live Caddie kept mounted from earlier can't hold on to the previous round.
      window.location.assign('/live-caddie')
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : String(startError))
    } finally {
      setStarting(false)
    }
  }

  const resetRound = () => {
    clearActiveLiveCaddieRound()
    endLineup()
    setActiveRound(null)
  }

  // Only a round from today counts as "in progress"; an old armed round is just
  // replaced by the next Start Round.
  const activeIsRecent =
    activeRound != null && Date.now() - Date.parse(activeRound.startedAt) < ACTIVE_ROUND_RECENT_MS
  const activeCourse = activeRound && activeIsRecent ? getCourseCatalogEntry(activeRound.courseId) : null
  const startDisabled =
    starting || loadingTees || !actualTeeSet || actualTeeSet.length > 60 || course.packageStatus !== 'ready'
    || !(gsproTellsSettings ? conditions.stimp != null : roundConditionsComplete(conditions))

  // A round can't be played without the companion answering on this computer, so don't offer the
  // form (Brian, 23 Nov, from a Mac: it asked for tees and four settings and could never start).
  // The page checks again every 15 seconds and when it gets focus, and shows the form by itself.
  const companionGate = presence.status === 'elsewhere' ? (
    <div className="round-setup-gate" role="status">
      <strong>Start your round on your {sim === 'muni' ? 'Muni Golf' : 'GSPro'} PC</strong>
      <p>Live Caddie runs beside {sim === 'muni' ? 'Muni Golf' : 'GSPro'}. Open thelooper.golf on the PC that runs it and start the round there.</p>
      <p>This computer is fine for your bag, your rounds and your stats.</p>
      <p className="round-setup-gate-links"><a href="/looper">Home</a> · <a href="/rounds">Rounds</a> · <a href="/bag">Your bag</a></p>
    </div>
  ) : presence.status === 'not-installed' ? (
    <div className="round-setup-gate" role="status">
      <strong>You need the Looper Companion to play a round</strong>
      <p>It&apos;s the small app that connects Looper to {sim === 'muni' ? 'Muni Golf' : 'GSPro'} on this PC. Download it, install it, and this page carries on by itself.</p>
      <p><CompanionDownloadLinks /></p>
      <CompanionInstallSteps className="round-setup-gate-steps" />
    </div>
  ) : presence.status === 'not-running' ? (
    <div className="round-setup-gate" role="status">
      <strong>Start the Looper Companion</strong>
      <p>It&apos;s installed on this PC but isn&apos;t answering. Start it from the Start menu (Looper Companion) or the tray, and this page carries on by itself.</p>
      <p>Still nothing? Reinstall: <CompanionDownloadLinks compact /></p>
    </div>
  ) : null

  return (
    <main className="round-setup-page">
      <div className="round-setup-shell">
        <a aria-label="Back to The Looper" className="round-setup-logo" href="/looper">
          <img alt="The Looper" src={looperLogoWhite} />
        </a>

        <section className="round-setup-panel" aria-labelledby="round-setup-title">
          <span className="round-setup-kicker">Live Caddie</span>
          <h1 id="round-setup-title">{practice ? 'On Course Practice' : 'Start a Round'}</h1>
          {coursePracticeOn() ? <div className="round-setup-sims round-setup-mode" role="radiogroup" aria-label="Round or practice">
            {([false, true] as const).map((choice) => (
              <button
                aria-checked={practice === choice}
                className={practice === choice ? 'is-on' : ''}
                key={String(choice)}
                onClick={() => setPractice(choice)}
                role="radio"
                type="button"
              >
                {choice ? 'On course practice' : 'Play a round'}
              </button>
            ))}
          </div> : null}
          <div className="round-setup-sims" role="radiogroup" aria-label="Sim">
            {(['gspro', 'muni'] as const).map((choice) => (
              <button
                aria-checked={sim === choice}
                className={sim === choice ? 'is-on' : ''}
                key={choice}
                onClick={() => pickSim(choice)}
                role="radio"
                type="button"
              >
                {choice === 'gspro' ? 'GSPro' : 'Muni Golf'}
                {choice === 'muni' ? <small>Experimental</small> : null}
              </button>
            ))}
          </div>
          <p className="round-setup-lead">
            {practice && sim === 'muni'
              ? <>On course practice only works beside GSPro for now. Beside Muni Golf, play a round.</>
              : sim === 'muni'
              ? <>Start your round in Muni. Looper picks up the rest.</>
              : practice
              ? <>Pick the course and tees you&apos;re practicing on in GSPro. Same caddie, and nothing goes to Rounds.</>
              : <>Pick the course, tees and pins you&apos;re playing in GSPro.</>}
          </p>

          {activeRound && activeCourse ? (
            <div className="round-setup-active" role="status">
              <span className="round-setup-active-dot" aria-hidden="true" />
              <span>
                {activeRound.onCoursePractice ? 'Practice' : 'Round'} in progress: <strong>{activeCourse.name}</strong>, {activeRound.teeSet} tees.
              </span>
              <a href="/live-caddie">Resume →</a>
              <button onClick={resetRound} type="button">End it</button>
            </div>
          ) : null}

          {companionGate ?? (sim === 'muni' ? (practice ? null : <MuniRoundSetup />) : <>
          <div className="round-setup-field">
            <span className="round-setup-label">Course</span>
            <CoursePicker
              courses={courseRegistry}
              onChange={(id) => {
                setCourseId(id as CourseId)
                setConditions(loadRememberedRoundConditions(id))
                setTeeSet('')
                setUnmappedTeeName('')
              }}
              value={courseId}
            />
            <a className="round-setup-hint-link" href="/courses">Don&apos;t see your course? Load a course →</a>
          </div>

          <div className="round-setup-native">
            <NativePositionsBetaPanel courseId={courseId} courseKey={null} />
          </div>

          <div className="round-setup-row">
          <label className="round-setup-field">
            <span className="round-setup-label">Tees</span>
            <select
              value={teeSet}
              onChange={(event) => setTeeSet(event.target.value)}
              disabled={loadingTees}
            >
              {teeOptions.length === 0 ? <option value="">{loadingTees ? 'Loading mapped tees…' : 'No mapped tee names'}</option> : null}
              {teeOptions.map((option) => <option key={option} value={option}>{teeOptionText[option] ?? option}</option>)}
              <option value={OTHER_TEE}>My GSPro tee is not listed…</option>
            </select>
            {teeSet === OTHER_TEE ? (
              <input
                aria-label="Actual tee selected in GSPro"
                maxLength={60}
                onChange={(event) => setUnmappedTeeName(event.target.value)}
                placeholder="Type the actual GSPro tee color/name (e.g. Blue)"
                type="text"
                value={unmappedTeeName}
              />
            ) : null}
          </label>

          <label className="round-setup-field">
            <span className="round-setup-label">Pins</span>
            <select
              value={pinDay}
              onChange={(event) => setPinDay(normalizePinDay(event.target.value) ?? '')}
            >
              <option value="">Not sure</option>
              {GSPRO_PIN_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
            </select>
          </label>
          </div>

          {gsproTellsSettings ? (
            <>
              <div className="round-setup-conditions">
                <span className="round-setup-label">Conditions</span>
              </div>
              <div className="round-setup-row is-four">
                <label className="round-setup-field">
                  <span className="round-setup-label">Stimp</span>
                  <select required onChange={(event) => setCondition('stimp', event.target.value)} value={conditions.stimp ?? ''}>
                    <option disabled value="">Pick…</option>
                    {STIMP_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
              </div>
              <p className="round-setup-unsure">Looper reads the course type and firmness from GSPro after your first shot.</p>
            </>
          ) : (
            <>
          <div className="round-setup-conditions">
            <span className="round-setup-label">Conditions</span>
            <span className="round-setup-conditions-hint">Match these to GSPro.</span>
          </div>
          <div className="round-setup-row is-four">
            <label className="round-setup-field">
              <span className="round-setup-label">Course type</span>
              <select required onChange={(event) => setCondition('courseType', event.target.value)} value={conditions.courseType ?? ''}>
                <option disabled value="">Pick…</option>
                {COURSE_TYPE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="round-setup-field">
              <span className="round-setup-label">Stimp</span>
              <select required onChange={(event) => setCondition('stimp', event.target.value)} value={conditions.stimp ?? ''}>
                <option disabled value="">Pick…</option>
                {STIMP_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="round-setup-field">
              <span className="round-setup-label">Green firmness</span>
              <select required onChange={(event) => setCondition('greenFirmness', event.target.value)} value={conditions.greenFirmness ?? ''}>
                <option disabled value="">Pick…</option>
                {FIRMNESS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="round-setup-field">
              <span className="round-setup-label">Fairway firmness</span>
              <select required onChange={(event) => setCondition('fairwayFirmness', event.target.value)} value={conditions.fairwayFirmness ?? ''}>
                <option disabled value="">Pick…</option>
                {FIRMNESS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
          <p className="round-setup-unsure">Not sure? In GSPro, open Menu, then Settings, then Course Setup.</p>
            </>
          )}

          {multiplayerOn() ? <RoundLineupPicker value={lineup} onChange={setLineup} /> : null}

          {error ? <p className="round-setup-error" role="alert">{error}</p> : null}

          <button
            className="round-setup-start"
            disabled={startDisabled}
            onClick={() => void startRound()}
            type="button"
          >
            {starting ? 'Starting…' : practice ? 'Start Practice' : 'Start Round'}
          </button>
          {gsproTellsSettings ? (
            conditions.stimp == null ? <p className="round-setup-need">Pick the stimp to start.</p> : null
          ) : !roundConditionsComplete(conditions) ? (
            <p className="round-setup-need">Pick the course type, stimp and both firmness settings to start.</p>
          ) : null}
          </>)}
        </section>
      </div>
    </main>
  )
}

/**
 * Start a Round beside Muni Golf (EXPERIMENTAL): nothing to pick. Muni hands over the course, tees,
 * pins, wind and greens when its round starts, so this only checks Looper has a map of the course
 * and says how to get going.
 */
function MuniRoundSetup() {
  // Loaded courses can arrive after the first render (the page re-renders on COURSES_UPDATED_EVENT).
  const muniCourses = courseRegistry.filter((entry) => courseWorksIn(entry).muni)
  const [courseId, setCourseId] = useState<string>('')
  const picked = muniCourses.find((entry) => entry.id === courseId) ?? null
  // The course Muni has open right now, when its round has started.
  const [live, setLive] = useState<{ name: string; ready: boolean } | null>(null)
  useEffect(() => {
    let active = true
    const look = async () => {
      try {
        const payload = await readLooperCompanionMuniLive() as MuniLivePayload
        const name = payload.course?.name ?? payload.courseName ?? null
        if (!active) return
        if (payload.status !== 'live' || !name) { setLive(null); return }
        const id = await looperCourseForMuni(payload)
        const entry = id ? courseRegistry.find((course) => course.id === id) : null
        if (active) setLive({ name, ready: Boolean(entry && courseWorksIn(entry).muni) })
      } catch {
        if (active) setLive(null)
      }
    }
    void look()
    const timer = window.setInterval(() => void look(), 10000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])
  const loadLink = (name: string) => `/load-course?q=${encodeURIComponent(name)}`
  const [notice, setNotice] = useState(false)
  // The picked course goes with the player: Live Caddie opens on it and waits for Muni to start it,
  // instead of showing a round left open on another course (14 Dec).
  const carryPick = () => {
    if (!picked) return
    saveLastSelectedCourseId(picked.id)
    saveMuniWantedCourse(picked.id, picked.name)
  }
  const goOn = () => {
    markMuniTestNoticeSeen()
    carryPick()
    window.location.assign('/live-caddie')
  }

  // Muni needs companion 1.3.0 or newer (13 Dec); an older one can't see Muni at all.
  const presence = useCompanionPresence()
  const companionTooOld = presence.status === 'connected' && compareReleases(presence.release, MUNI_MIN_RELEASE) < 0

  return (
    <div className="round-setup-muni">
      {companionTooOld ? (
        <p className="round-setup-muni-live is-missing" role="status">
          Muni Golf needs Looper Companion {MUNI_MIN_RELEASE} or newer.{' '}
          <a href={isWindowsBrowser() ? COMPANION_DOWNLOAD_URL : COMPANION_RELEASES_PAGE}>Download it</a>
        </p>
      ) : null}
      {live ? (
        <p className={`round-setup-muni-live ${live.ready ? 'is-ready' : 'is-missing'}`} role="status">
          {live.ready ? <>In Muni now: {live.name}. Ready</> : <>In Muni now: {live.name}. Not loaded. <a href={loadLink(live.name)}>Load it</a></>}
        </p>
      ) : null}

      <div className="round-setup-field">
        <span className="round-setup-label">Course</span>
        <CoursePicker courses={muniCourses} onChange={setCourseId} value={courseId} />
        {picked ? <p className="round-setup-muni-ready">Ready</p> : null}
        <a className="round-setup-hint-link" href="/load-course">Don&apos;t see it? Load a course →</a>
      </div>

      <a className="round-setup-start round-setup-start-link" href="/live-caddie"
        onClick={(event) => { carryPick(); if (!muniTestNoticeSeen()) { event.preventDefault(); setNotice(true) } }}>Open Live Caddie</a>
      {notice ? (
        <LooperNoticeModal tone="beta" title="Muni Golf is still being tested" action="Got it" onClose={goOn} onAction={goOn}>
          <p>Looper beside Muni Golf is new and still being tested. Picks, lies and rounds may have rough edges, and Muni's ball flight and rollout are still being tuned, so short-game distances may be off.</p>
          <p>If something looks wrong, email us at <a href={`mailto:${MUNI_TEST_EMAIL}`}>{MUNI_TEST_EMAIL}</a>. A screenshot helps.</p>
        </LooperNoticeModal>
      ) : null}
    </div>
  )
}
