import { coursePracticeOn } from '../lib/experiments'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  isGsproAccessAvailable,
  loadGsproDirectoryHandle,
  queryGsproDirectoryPermission,
} from '../adapters/browserGsproAccess'
import { isCompanionGsproDirectoryHandle } from '../adapters/companionGsproFiles'
import { readLooperCompanionStatus } from '../adapters/looperCompanion'
import { loadLastSimSeen, loadSimChoice, noteSimSeen, resolveSim, saveSimChoice, type SimChoice } from '../muni/simChoice'
import { markGsproConnectedOnAccount, readGsproConnectedOnAccount } from '../cloud/supabaseClient'
import { CompanionDownloadLinks, CompanionInstallSteps } from '../components/CompanionChip'
import { companionSeenBefore } from '../lib/companionPresence'
import {
  COMPANION_DOWNLOAD_URL,
  COMPANION_RELEASES_PAGE,
  companionUpdateState,
  fetchLatestCompanionRelease,
  formatReleaseSize,
  isWindowsBrowser,
  type CompanionLatest,
  type CompanionUpdateState,
} from '../lib/companionRelease'
import {
  captureBrowserGsproSessionBaseline,
  GSPRO_SESSION_BASELINE_PARAM,
  isBrowserGsproRuntimePrepared,
  prepareBrowserGsproRuntime,
} from '../adapters/browserGsproLive'
import { activeBagClubIds, getClubDisplayName, type Club } from '../lib/bagConfig'
import {
  getShotVariantsForClub,
  resolveShotVariantId,
  STOCK_SHOT_VARIANT_ID,
} from '../lib/shotVariants'
import {
  LEGACY_SESSION_FEED_PARAM,
  SESSION_SOURCE_PARAM,
  legacyFeedModeForSessionSource,
} from '../lib/sessionSources'
import './LooperLandingPage.css'

import looperLogoWhite from '../assets/LooperLogo.webp'

type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'unavailable'
  | 'up-to-date'
  | 'available'
  | 'installing'
  | 'installed'
  | 'error'

type GsproConnectionState =
  | 'checking'
  | 'connected'
  | 'not-connected'
  | 'needs-permission'
  | 'unsupported'
  | 'error'

type LooperLandingPageProps = {
  installAvailableUpdate?: () => void
  onRetryUpdateCheck?: () => void
  updateError?: string | null
  updateStatus?: UpdateStatus
}

const GSPRO_ONBOARDING_KEY = 'looper-gspro-onboarding-complete-v1'

const navigateWithinApp = (path: string) => {
  window.history.pushState({}, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

const formatShotVariantName = (name: string) =>
  name.length > 24 ? `${name.slice(0, 21)}...` : name

const readOnboardingComplete = () => {
  if (typeof window === 'undefined') {
    return false
  }
  try {
    return window.localStorage.getItem(GSPRO_ONBOARDING_KEY) === '1'
  } catch {
    return false
  }
}

const markOnboardingComplete = () => {
  try {
    window.localStorage.setItem(GSPRO_ONBOARDING_KEY, '1')
  } catch {
    // local persistence is a convenience only
  }
}

// "Not now" on the install prompt lasts for this browser session only: it comes
// back next visit until the account has connected GSPro somewhere.
const WELCOME_DISMISSED_SESSION_KEY = 'looper-welcome-dismissed-v1'

const welcomeDismissedThisSession = () => {
  try {
    return window.sessionStorage.getItem(WELCOME_DISMISSED_SESSION_KEY) === '1'
  } catch {
    return false
  }
}

const dismissWelcomeForSession = () => {
  markOnboardingComplete()
  try {
    window.sessionStorage.setItem(WELCOME_DISMISSED_SESSION_KEY, '1')
  } catch {
    // session persistence is a convenience only
  }
}

/** Show the install prompt? Asked of the account; the old per-browser flag is only the offline fallback. */
const shouldPromptForCompanion = async () => {
  if (welcomeDismissedThisSession()) return false
  const account = await readGsproConnectedOnAccount()
  return account ? !account.connected : !readOnboardingComplete()
}

export default function LooperLandingPage({
  installAvailableUpdate,
  onRetryUpdateCheck,
  updateError = null,
  updateStatus = 'idle',
}: LooperLandingPageProps = {}) {
  const [selectedClub, setSelectedClub] = useState<Club>(() => activeBagClubIds[0] ?? '7i')
  const [selectedShotVariantId, setSelectedShotVariantId] = useState<string>(
    STOCK_SHOT_VARIANT_ID,
  )
  const [gsproState, setGsproState] = useState<GsproConnectionState>('checking')
  const [gsproViaCompanion, setGsproViaCompanion] = useState(false)
  /** The companion answers but GSPro isn't ready yet (it takes a few seconds after a start). */
  const [companionUp, setCompanionUp] = useState(false)
  const [rangeOpen, setRangeOpen] = useState(
    () => new URLSearchParams(window.location.search).get('openRange') === '1',
  )
  const [showWelcome, setShowWelcome] = useState(false)
  const [welcomeLinkCopied, setWelcomeLinkCopied] = useState(false)
  // Companion distribution: the newest published build and how the running one compares.
  const [companionLatest, setCompanionLatest] = useState<CompanionLatest | null>(null)
  const [companionRelease, setCompanionRelease] = useState<string | null>(null)
  const onWindows = useMemo(() => isWindowsBrowser(), [])
  // A companion has answered in this browser before: silence means "not running", not "not installed".
  const seenBefore = useMemo(() => companionSeenBefore() != null, [gsproState])
  useEffect(() => {
    void fetchLatestCompanionRelease().then(setCompanionLatest)
  }, [])
  // EXPERIMENTAL (13 Dec): the Practice Range reads Muni's range. Which sim: the same rule as Start a
  // Round (the player's pick, else the one running, else the one last seen), and the same GSPro / Muni
  // Golf choice on the panel (Brian, 22 Dec: "you should just be choosing Muni for the range too").
  const [simSeen, setSimSeen] = useState<{ muniRunning: boolean; gsproRunning: boolean } | null>(null)
  const [simChoice, setSimChoice] = useState<SimChoice>(() => loadSimChoice())
  useEffect(() => {
    let live = true
    const look = () => void readLooperCompanionStatus(2500)
      .then((status) => {
        if (!live) return
        const seen = { muniRunning: status.muniRunning === true, gsproRunning: status.gspro.status === 'connected' }
        noteSimSeen(seen)
        setSimSeen(seen)
      })
      .catch(() => { if (live) setSimSeen(null) })
    look()
    const timer = window.setInterval(look, 5_000)
    return () => { live = false; window.clearInterval(timer) }
  }, [])
  const rangeSim: 'gspro' | 'muni' = resolveSim(simChoice, {
    muniRunning: simSeen?.muniRunning === true, gsproRunning: simSeen?.gsproRunning === true, lastSeen: loadLastSimSeen(),
  }) === 'muni' ? 'muni' : 'gspro'
  const muniRange = rangeSim === 'muni'
  // Range or On course, picked in the Practice panel. On course hides the club pickers, and Start
  // Practice then opens Live Caddie's setup with practice chosen; it doesn't jump the moment it's
  // clicked (Brian, 22 Dec).
  const [practiceWhere, setPracticeWhere] = useState<'range' | 'course'>('range')
  const coursePractice = coursePracticeOn()
  const pickRangeSim = (choice: 'gspro' | 'muni') => {
    saveSimChoice(choice)
    setSimChoice(choice)
    setSessionStartError(null)
    if (choice === 'gspro' && gsproState !== 'connected') connectGspro(true)
  }
  // The panel opens under the three cards, which sit at the bottom of a big screen: bring it into
  // view, or all that shows is its first line (a Muni tester read that line as the answer, 22 Dec).
  const rangeSetupRef = useRef<HTMLElement | null>(null)
  const [isStartingSession, setIsStartingSession] = useState(false)
  const [sessionStartError, setSessionStartError] = useState<string | null>(null)
  const shotVariants = useMemo(() => getShotVariantsForClub(selectedClub), [selectedClub])

  useEffect(() => {
    if (activeBagClubIds.length === 0) {
      return
    }
    if (!activeBagClubIds.includes(selectedClub)) {
      setSelectedClub(activeBagClubIds[0])
    }
  }, [selectedClub])

  useEffect(() => {
    if (!shotVariants.some((variant) => variant.id === selectedShotVariantId)) {
      setSelectedShotVariantId(STOCK_SHOT_VARIANT_ID)
    }
  }, [selectedShotVariantId, shotVariants])

  const refreshGsproStatus = useCallback(async () => {
    if (!(await isGsproAccessAvailable())) {
      // A phone, Firefox or Safari: Looper can't reach GSPro from here, but a new
      // player still needs to be told to install the companion on their GSPro PC.
      setGsproState('unsupported')
      setShowWelcome(await shouldPromptForCompanion())
      return
    }

    // A repeat look while waiting keeps the message up instead of flashing 'checking'.
    setGsproState((prev) => (prev === 'not-connected' ? prev : 'checking'))

    try {
      const handle = await loadGsproDirectoryHandle()
      const viaCompanion = isCompanionGsproDirectoryHandle(handle)
      setGsproViaCompanion(viaCompanion)
      if (viaCompanion) {
        void readLooperCompanionStatus().then(
          (status) => setCompanionRelease((status as { release?: string }).release ?? status.version ?? null),
          () => setCompanionRelease(null),
        )
      }
      if (!handle) {
        // Silence and "running, GSPro not found yet" read very differently to a player.
        const answering = await readLooperCompanionStatus().then(() => true, () => false)
        setCompanionUp(answering)
        setGsproState('not-connected')
        setShowWelcome(answering ? false : await shouldPromptForCompanion())
        return
      }
      setCompanionUp(true)

      markOnboardingComplete()
      void markGsproConnectedOnAccount()
      setShowWelcome(false)

      const permission = await queryGsproDirectoryPermission(handle, 'readwrite')
      if (permission !== 'granted') {
        setGsproState('needs-permission')
        return
      }

      const prepared = isBrowserGsproRuntimePrepared() || (await prepareBrowserGsproRuntime())
      setGsproState(prepared ? 'connected' : 'needs-permission')
    } catch (error) {
      console.error('[GSPro Connection] landing status check failed', error)
      setGsproState('error')
      setShowWelcome(false)
    }
  }, [])

  useEffect(() => {
    void refreshGsproStatus()

    const refreshOnFocus = () => void refreshGsproStatus()
    window.addEventListener('focus', refreshOnFocus)
    return () => window.removeEventListener('focus', refreshOnFocus)
  }, [refreshGsproStatus])

  // Not connected yet: look again every few seconds, so starting the companion or
  // GSPro connects the page without a click.
  useEffect(() => {
    if (gsproState !== 'not-connected') return
    const timer = window.setInterval(() => void refreshGsproStatus(), 5_000)
    return () => window.clearInterval(timer)
  }, [gsproState, refreshGsproStatus])

  const updateState: CompanionUpdateState = gsproViaCompanion ? companionUpdateState(companionRelease, companionLatest) : 'unknown'
  const downloadLabel = companionLatest
    ? `Download the companion (Windows${formatReleaseSize(companionLatest.sizeBytes) ? `, ${formatReleaseSize(companionLatest.sizeBytes)}` : ''})`
    : 'Download the companion (Windows)'

  const connectGspro = (openRangeAfter = false) => {
    const suffix = openRangeAfter ? '&return=range' : ''
    window.location.assign(`/?gsproSetup=1${suffix}`)
  }

  const choosePracticeRange = () => {
    setSessionStartError(null)
    if (gsproState !== 'connected' && !muniRange) {
      connectGspro(true)
      return
    }
    setRangeOpen(true)
  }

  const rangeSetupShown = rangeOpen && (gsproState === 'connected' || muniRange)
  useEffect(() => {
    if (!rangeSetupShown) return
    rangeSetupRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [rangeSetupShown])
  // Seen from here when a Muni player opened the range panel but no session followed (22 Dec). Once a visit.
  const muniPanelNoted = useRef(false)
  useEffect(() => {
    if (!rangeSetupShown || !muniRange || muniPanelNoted.current) return
    muniPanelNoted.current = true
    void import('../cloud/cloudPersistence')
      .then((cloud) => cloud.writeDiagnosticEventToCloud({
        component: 'muni-range', modelVersion: 'muni-range-v1', result: 'panel-open',
        reason: `${simSeen?.muniRunning ? 'muni-running' : 'muni-not-seen'}|${window.innerWidth}x${window.innerHeight}`,
        metadata: { muniRunning: simSeen?.muniRunning ?? null, gsproRunning: simSeen?.gsproRunning ?? null, width: window.innerWidth, height: window.innerHeight },
      }))
      .catch(() => undefined)
  }, [rangeSetupShown, muniRange, simSeen])

  const startSession = async () => {
    setIsStartingSession(true)
    setSessionStartError(null)

    if (muniRange) {
      const params = new URLSearchParams({
        [SESSION_SOURCE_PARAM]: 'muni',
        [LEGACY_SESSION_FEED_PARAM]: legacyFeedModeForSessionSource('muni'),
        club: selectedClub,
        variant: resolveShotVariantId(selectedShotVariantId),
      })
      navigateWithinApp(`/session-intelligence?${params.toString()}`)
      return
    }

    try {
      const prepared = isBrowserGsproRuntimePrepared() || (await prepareBrowserGsproRuntime())
      if (!prepared) {
        setGsproState('needs-permission')
        setIsStartingSession(false)
        connectGspro(true)
        return
      }

      const params = new URLSearchParams({
        [SESSION_SOURCE_PARAM]: 'gspro',
        [LEGACY_SESSION_FEED_PARAM]: legacyFeedModeForSessionSource('gspro'),
        club: selectedClub,
        variant: resolveShotVariantId(selectedShotVariantId),
      })

      const baselineRowId = await captureBrowserGsproSessionBaseline()
      params.set(GSPRO_SESSION_BASELINE_PARAM, String(baselineRowId))
      navigateWithinApp(`/session-intelligence?${params.toString()}`)
    } catch (error) {
      console.error('[GSPro Connection] could not start practice range session', error)
      setGsproState('needs-permission')
      setSessionStartError(
        'Looper lost access to GSPro. Reconnect the GSPro folder, then start the session again.',
      )
      setIsStartingSession(false)
    }
  }

  const continueToDashboardFromWelcome = () => {
    dismissWelcomeForSession()
    setShowWelcome(false)
    navigateWithinApp('/bag')
  }

  const copyWelcomeLink = async () => {
    try {
      await navigator.clipboard.writeText(COMPANION_DOWNLOAD_URL)
      setWelcomeLinkCopied(true)
      window.setTimeout(() => setWelcomeLinkCopied(false), 2500)
    } catch {
      window.prompt('Copy this link:', COMPANION_DOWNLOAD_URL)
    }
  }

  const updateStatusContent = (() => {
    switch (updateStatus) {
      case 'error':
        return (
          <>
            <span>Update check failed ·</span>
            <button onClick={onRetryUpdateCheck} title={updateError ?? undefined} type="button">
              Retry
            </button>
          </>
        )
      case 'available':
        return installAvailableUpdate ? (
          <>
            <span>Update available ·</span>
            <button onClick={installAvailableUpdate} type="button">
              Install
            </button>
          </>
        ) : null
      case 'installing':
        return <span>Installing update...</span>
      case 'installed':
        return <span>Update installed. Restart The Looper to finish.</span>
      case 'checking':
        return <span>Checking for updates...</span>
      default:
        return null
    }
  })()

  const connectionCallout = (() => {
    if (gsproState === 'checking') {
      return <div className="looper-landing-gspro-status is-checking">Checking GSPro connection…</div>
    }

    if (gsproState === 'connected') {
      return (
        <button
          className="looper-landing-gspro-status is-connected"
          onClick={() => connectGspro(false)}
          type="button"
        >
          <span className="looper-landing-status-dot" aria-hidden="true" />
          {gsproViaCompanion ? 'GSPro connected · Companion' : 'GSPro connected'}
          {updateState === 'update-available' && companionLatest ? (
            <a className="looper-landing-update" href={COMPANION_RELEASES_PAGE} onClick={(event) => event.stopPropagation()} rel="noreferrer" target="_blank">
              · update available ({companionLatest.release})
            </a>
          ) : null}
        </button>
      )
    }

    if (gsproState === 'unsupported') {
      return (
        <div className="looper-landing-gspro-status is-neutral">
          The Looper Companion runs on your GSPro PC: start it there and this page connects.{' '}
          <CompanionDownloadLinks compact />
        </div>
      )
    }

    if (gsproState === 'not-connected' && companionUp) {
      return (
        <div className="looper-landing-gspro-line is-warn" role="status">
          <span className="looper-landing-status-dot is-warn" aria-hidden="true" />
          <strong>Companion running, waiting for GSPro</strong>
          <span>Open GSPro on this PC. This page connects on its own, usually within a few seconds.</span>
        </div>
      )
    }

    const heading =
      gsproState === 'needs-permission'
        ? 'GSPro connection needs attention'
        : gsproState === 'error'
          ? 'Looper could not verify GSPro'
          : 'GSPro not connected'

    return (
      <div className="looper-landing-gspro-line is-warn" role="status">
        <span className="looper-landing-status-dot is-warn" aria-hidden="true" />
        <strong>{heading}</strong>
        <span>
          {seenBefore
            ? 'The companion is installed on this PC but isn’t running. Start it from the Start menu or the tray; this page reconnects on its own. '
            : onWindows
              ? 'Looper needs the companion, a small app on this PC that reads your GSPro shots. '
              : 'The companion runs on your GSPro PC. '}
          {seenBefore ? <>Reinstall: <CompanionDownloadLinks compact /></> : <CompanionDownloadLinks compact={!onWindows} />}
        </span>
        <button onClick={() => connectGspro(false)} type="button">
          {gsproState === 'not-connected' ? 'Connect GSPro' : 'Reconnect'}
        </button>
      </div>
    )
  })()

  return (
    <main className="looper-landing-page">
      <div className="looper-landing-shell">
        <section className="looper-landing-panel" aria-label="Looper entry">
          <img alt="The Looper" className="looper-landing-logo" src={looperLogoWhite} />

          {connectionCallout}
          {updateState === 'needs-update' && companionLatest ? (
            <p className="looper-landing-needs-update" role="status">
              Your Looper Companion is too old for this version of Looper.{' '}
              <a href={onWindows ? COMPANION_DOWNLOAD_URL : COMPANION_RELEASES_PAGE} rel="noreferrer" target="_blank">Get {companionLatest.release}</a>
              {' '}on your GSPro PC, then start it again.
            </p>
          ) : null}

          {/* Big screens: takes the slack so the modes sit near the bottom of the view. */}
          <div className="looper-landing-spacer" aria-hidden="true" />

          <div className="looper-landing-mode-grid" aria-label="GSPro modes">
            <button
              className={`looper-landing-mode-card looper-landing-mode-card--range ${rangeOpen ? 'is-selected' : ''}`}
              onClick={choosePracticeRange}
              type="button"
            >
              <span className="looper-landing-mode-kicker">GSPro · Muni Golf</span>
              <strong>{coursePractice ? 'Practice' : 'Practice Range'}</strong>
              <span className="looper-landing-mode-copy">
                {coursePractice
                  ? 'On the range to build your club data, or on the course with the caddie.'
                  : 'Capture shots, build your club data, and review the session live.'}
              </span>
              <span className="looper-landing-mode-action">
                Start practice <span aria-hidden="true">→</span>
              </span>
            </button>

            {/* Live Caddie is for a round AND for On Course Practice (Brian, 22 Dec): both doors here,
                once practice is open to everyone (lib/experiments). */}
            {coursePractice ? (
            <div className="looper-landing-mode-card looper-landing-mode-card--caddie">
              <span className="looper-landing-mode-kicker">GSPro · Muni Golf</span>
              <strong>Live Caddie</strong>
              <span className="looper-landing-mode-copy">
                Live club, target, and risk guidance, for a round or for practice on the course.
              </span>
              <span className="looper-landing-mode-links">
                <a className="looper-landing-mode-action" href="/round-setup">
                  Play a round <span aria-hidden="true">→</span>
                </a>
                <a className="looper-landing-mode-action" href="/round-setup?practice=1">
                  On course practice <span aria-hidden="true">→</span>
                </a>
              </span>
            </div>
            ) : (
            <button
              className="looper-landing-mode-card looper-landing-mode-card--caddie"
              onClick={() => navigateWithinApp('/round-setup')}
              type="button"
            >
              <span className="looper-landing-mode-kicker">GSPro · Muni Golf</span>
              <strong>Live Caddie</strong>
              <span className="looper-landing-mode-copy">
                Start a round for live club, target, and risk guidance.
              </span>
              <span className="looper-landing-mode-action">
                Start a round <span aria-hidden="true">→</span>
              </span>
            </button>
            )}

            <div className="looper-landing-mode-card looper-landing-mode-card--review">
              <span className="looper-landing-mode-kicker">Review</span>
              <strong>Yardage Book</strong>
              <span className="looper-landing-mode-copy">
                Your bag&apos;s yardages, every round shot by shot, and where you lose strokes.
              </span>
              <span className="looper-landing-mode-links">
                <a className="looper-landing-mode-action" href="/bag">
                  Bag <span aria-hidden="true">→</span>
                </a>
                <a className="looper-landing-mode-action" href="/rounds">
                  Rounds <span aria-hidden="true">→</span>
                </a>
                <a className="looper-landing-mode-action" href="/game">
                  Your game <span aria-hidden="true">→</span>
                </a>
              </span>
            </div>
          </div>

          {rangeOpen && (gsproState === 'connected' || muniRange) ? (
            <section className="looper-landing-range-setup" aria-label="Practice Range setup" ref={rangeSetupRef}>
              <div className="looper-landing-range-heading">
                <div>
                  <span>{coursePractice ? 'Practice' : 'Practice Range'}{muniRange ? ' · Muni Golf' : ''}</span>
                  <strong>
                    {practiceWhere === 'course'
                      ? 'Practice on the course, with the caddie.'
                      : muniRange ? 'Pick your club, then press Start Practice.' : 'Choose what you’re working on.'}
                  </strong>
                </div>
                <button onClick={() => setRangeOpen(false)} type="button">Close</button>
              </div>

              {/* Where: a switch, drawn differently from the sim pills under it so the two rows don't read
                  as the same kind of choice (Brian, 22 Dec). */}
              {coursePractice ? <div className="looper-landing-practice-where" role="radiogroup" aria-label="Where are you practicing?">
                {(['range', 'course'] as const).map((where) => (
                  <button aria-checked={practiceWhere === where} className={practiceWhere === where ? 'is-on' : ''} key={where}
                    onClick={() => { setPracticeWhere(where); setSessionStartError(null) }} role="radio" type="button">
                    {where === 'range' ? 'Range' : 'On course'}
                  </button>
                ))}
              </div> : null}

              <div className="looper-landing-range-sims" role="radiogroup" aria-label="Sim">
                {(['gspro', 'muni'] as const).map((choice) => (
                  <button aria-checked={rangeSim === choice} className={rangeSim === choice ? 'is-on' : ''} key={choice}
                    onClick={() => pickRangeSim(choice)} role="radio" type="button">
                    {choice === 'gspro' ? 'GSPro' : 'Muni Golf'}
                    {choice === 'muni' ? <small>Experimental</small> : null}
                  </button>
                ))}
              </div>
              {/* Only when something is wrong. The everyday line here explained nothing (Brian, 22 Dec). */}
              {practiceWhere === 'course' ? (
                <p className="looper-landing-range-note">
                  {rangeSim === 'muni'
                    ? 'On course practice only works beside GSPro for now.'
                    : 'Next you pick the course and tees. Same caddie, and nothing goes to Rounds.'}
                </p>
              ) : muniRange && simSeen && !simSeen.muniRunning ? (
                <p className="looper-landing-range-note">
                  Looper doesn’t see Muni Golf running on this PC yet. Open Muni’s range, then start.
                </p>
              ) : null}

              {import.meta.env.DEV ? (
                <button
                  className="looper-landing-dev-session"
                  onClick={() =>
                    navigateWithinApp(
                      `/session-intelligence?source=mock&feed=mock&variant=${encodeURIComponent(resolveShotVariantId(selectedShotVariantId))}`,
                    )
                  }
                  type="button"
                >
                  DEV: Open SimRead Test Session
                </button>
              ) : null}

              {practiceWhere === 'range' ? (
              <div className="looper-landing-club-variant-row">
                <label className="looper-landing-session-field">
                  <span className="looper-landing-field-label">Club</span>
                  <span className="looper-landing-select-wrap">
                    <select
                      id="landing-club-select"
                      onChange={(event) => setSelectedClub(event.target.value as Club)}
                      value={selectedClub}
                    >
                      {activeBagClubIds.map((club) => (
                        <option key={club} value={club}>
                          {getClubDisplayName(club)}
                        </option>
                      ))}
                    </select>
                  </span>
                </label>

                <label className="looper-landing-session-field">
                  <span className="looper-landing-field-label">Variant</span>
                  <span className="looper-landing-select-wrap">
                    <select
                      aria-label="Shot variant"
                      onChange={(event) => setSelectedShotVariantId(event.target.value)}
                      title={
                        shotVariants.find((variant) => variant.id === selectedShotVariantId)
                          ?.name
                      }
                      value={selectedShotVariantId}
                    >
                      {shotVariants.map((variant) => (
                        <option key={variant.id} value={variant.id}>
                          {formatShotVariantName(variant.name)}
                        </option>
                      ))}
                    </select>
                  </span>
                </label>
              </div>
              ) : null}

              <button
                className="looper-landing-start"
                disabled={isStartingSession}
                onClick={() => (practiceWhere === 'course' ? window.location.assign('/round-setup?practice=1') : void startSession())}
                type="button"
              >
                {isStartingSession ? 'Starting…' : 'Start Practice'}
              </button>

              {sessionStartError ? (
                <p className="looper-landing-start-error" role="alert">
                  {sessionStartError}
                </p>
              ) : null}
            </section>
          ) : null}

          <nav className="looper-landing-links" aria-label="More">
            <a href="/bag-setup?returnTo=%2Flooper">Edit Bag</a>
            <a href="/data-management">Manage Data</a>
            <a href="/data">Your data + AI</a>
          </nav>

          {updateStatusContent ? (
            <div className="looper-landing-update-status" aria-live="polite">
              {updateStatusContent}
            </div>
          ) : null}
        </section>
      </div>

      {showWelcome ? (
        <div className="looper-welcome-backdrop" role="presentation">
          <section
            aria-labelledby="looper-welcome-title"
            aria-modal="true"
            className="looper-welcome-card"
            role="dialog"
          >
            <img alt="The Looper" className="looper-welcome-logo" src={looperLogoWhite} />
            <span className="looper-welcome-kicker">Welcome to The Looper</span>
            {onWindows ? (
              <>
                <h1 id="looper-welcome-title">Install the companion. Then just play.</h1>
                <p>
                  Looper reads your GSPro shots through the Looper Companion, a small app that runs on this PC next to GSPro. Download it, follow the steps below, and this page connects on its own.
                </p>
                <a className="looper-welcome-primary" href={COMPANION_DOWNLOAD_URL} onClick={dismissWelcomeForSession}>
                  {downloadLabel}
                </a>
                <CompanionInstallSteps className="looper-welcome-steps" />
              </>
            ) : (
              <>
                <h1 id="looper-welcome-title">Open Looper on your GSPro PC.</h1>
                <p>
                  Looper works next to GSPro on your Windows sim PC, and this isn't it. On that PC, go to <strong>thelooper.golf</strong> and sign in with this account. You'll get a one-click install for the Looper Companion, the small app that reads your shots.
                </p>
                <p className="looper-welcome-note">
                  Nothing to install on this device. Want the installer link for later?{' '}
                  <button className="looper-landing-link" onClick={() => void copyWelcomeLink()} type="button">
                    {welcomeLinkCopied ? 'Link copied' : 'Copy it'}
                  </button>
                </p>
              </>
            )}
            <button
              className="looper-welcome-secondary"
              onClick={continueToDashboardFromWelcome}
              type="button"
            >
              Go to Dashboard
            </button>
          </section>
        </div>
      ) : null}
    </main>
  )
}
