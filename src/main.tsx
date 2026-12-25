import { StrictMode, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import LooperLandingPage from './pages/LooperLandingPage.tsx'
import SessionSummaryPage from './pages/SessionSummaryPage.tsx'
import SessionIntelligencePage from './pages/SessionIntelligencePage.tsx'
import { coursePracticeOn, multiplayerOn } from './lib/experiments'
import LiveCaddiePage from './pages/LiveCaddiePage.tsx'
import RoundSetupPage from './pages/RoundSetupPage.tsx'
import LoadCoursePage from './pages/LoadCoursePage.tsx'
import FaqPage, { LooperFooter } from './pages/FaqPage'
import LinkPlayerPage from './pages/LinkPlayerPage'
import YourDataPage from './pages/YourDataPage'
import SettingsPage from './pages/SettingsPage'
import OAuthConsentPage from './pages/OAuthConsentPage'
import { notePendingOAuthConsent, pendingOAuthConsentPath } from './lib/oauthConsent'
import InsightsPage from './pages/InsightsPage.tsx'
import IntroTour, { introTourSeen, markIntroTourSeen } from './components/IntroTour.tsx'
import DataManagementPage from './pages/DataManagementPage.tsx'
import BagSetupPage from './pages/BagSetupPage.tsx'
import QuickBagPage from './pages/QuickBagPage.tsx'
import { QUICK_BAG_UPDATED_EVENT, needsQuickBagStep } from './lib/quickBagStore'
import { loadSavedSessions } from './lib/sessions'
import ShotVariantsPage from './pages/ShotVariantsPage.tsx'
import TheReadPage from './pages/TheReadPage.tsx'
import RoundsPage from './pages/RoundsPage.tsx'
import AdminUsersPage from './pages/AdminUsersPage.tsx'
import AdminCoursesPage from './pages/AdminCoursesPage.tsx'
import CloudRepairPage from './pages/CloudRepairPage.tsx'
import CourseRenderDevPage from './dev/CourseRenderDevPage.tsx'
import CourseGeometryDevPage from './dev/CourseGeometryDevPage.tsx'
import GsproMarkerAlignmentLab from './dev/GsproMarkerAlignmentLab.tsx'
import AimLabPage from './dev/AimLabPage.tsx'
import CaddieInputsPage from './dev/CaddieInputsPage.tsx'
import GsproReplayDevPage from './dev/GsproReplayDevPage.tsx'
import DecisionReplayDevPage from './dev/DecisionReplayDevPage.tsx'
import DecisionAuditDevPage from './dev/DecisionAuditDevPage.tsx'
import OcrTestPage from './dev/OcrTestPage.tsx'
import PuttReadPreviewPage from './dev/PuttReadPreviewPage.tsx'
import ChipLabPreviewPage from './dev/ChipLabPreviewPage.tsx'
import ClubRackPage from './dev/ClubRackPage.tsx'
import RackScreenPage from './dev/RackScreenPage.tsx'
import AdminClubRackPage from './pages/AdminClubRackPage.tsx'
import BrowserGsproSetupGate from './components/BrowserGsproSetupGate.tsx'
import LooperAuthGate from './components/LooperAuthGate.tsx'
import { BagRescalePreview } from './components/BagRescalePrompt.tsx'
import GsproPlayerQuestion from './components/GsproPlayerQuestion.tsx'
import { signOutLooper } from './cloud/supabaseClient.ts'
import {
  BAG_CONFIG_UPDATED_EVENT,
  hasSavedBagConfig,
  refreshBagConfigState,
} from './lib/bagConfig.ts'
import { deactivateLocalUserScope } from './lib/localUserScope.ts'
import { clearActiveSessionDraft, loadActiveSessionDraft } from './lib/sessions.ts'
import { startLiveGsproCourseRoundArchiver } from './lib/liveGsproRoundArchive.ts'
import { startLiveCaddieShotLineage } from './liveCaddie/shotLineageStore.ts'
import { startPureplayRecorder } from './pureplay/pureplayRecorder.ts'
import { isPureplayEnabled } from './pureplay/pureplayEnabled.ts'
import { MuniProfileAsk, PureplayAsk } from './components/PureplayRoundsCard.tsx'
import { refreshGsproCourseNames, refreshGsproLinks, refreshLoadedCourses } from './courseLoading/courseLoads.ts'
import { refreshGsproOnlyCourses } from './courseGeometry/gsproOnlyCourses.ts'
import { startLiveCaddieRoundTeeValidator } from './liveCaddie/roundTeeValidator.ts'
import {
  loadActiveLiveCaddieRound,
  startLiveCaddieRound,
} from './liveCaddie/roundRuntime.ts'
import { checkForLooperUpdate, type LooperUpdate as Update } from './lib/updater.ts'

type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'unavailable'
  | 'up-to-date'
  | 'available'
  | 'installing'
  | 'installed'
  | 'error'

// Trailing slashes, and the punctuation a pasted or typed link picks up ("thelooper.golf/data."
// opened the old range page, 14 Dec), are not part of the address.
const normalizePath = (value: string) => value.replace(/[/.,;:!?)\]'"]+$/, '') || '/'
if (typeof window !== 'undefined' && normalizePath(window.location.pathname) !== window.location.pathname.replace(/\/+$/, '') && window.location.pathname !== '/') {
  window.history.replaceState(window.history.state, '', `${normalizePath(window.location.pathname)}${window.location.search}${window.location.hash}`)
}

// The Bag page's address is /bag (was /dashboard; old links still work).
// An AI assistant's sign-in request (lib/oauthConsent.ts): noted on arrival; back on the home page
// after signing in with Google, reopened.
if (typeof window !== 'undefined') {
  const here = normalizePath(window.location.pathname)
  if (here === '/oauth/consent') notePendingOAuthConsent(window.location.search)
  else if (here === '/') {
    const pending = pendingOAuthConsentPath()
    if (pending) window.history.replaceState(window.history.state, '', `${pending}${window.location.hash}`)
  }
}
if (typeof window !== 'undefined' && normalizePath(window.location.pathname) === '/dashboard') {
  window.history.replaceState(window.history.state, '', `/bag${window.location.search}${window.location.hash}`)
}
// Your game is its own tab, so it has its own address: /game and /game/putting
// (they were /rounds/game and /rounds/putting; old links still work).
if (typeof window !== 'undefined') {
  const moved: Record<string, string> = { '/rounds/game': '/game', '/rounds/putting': '/game/putting' }
  const next = moved[normalizePath(window.location.pathname)]
  if (next) window.history.replaceState(window.history.state, '', `${next}${window.location.search}${window.location.hash}`)
}
const isLiveCaddiePath = (value: string) => {
  const normalized = normalizePath(value)
  return normalized === '/live-caddie' || normalized === '/caddie' || normalized === '/dev/live-caddie'
}

function SignOutPage() {
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void signOutLooper()
      .then(() => {
        deactivateLocalUserScope()
        window.location.replace('/')
      })
      .catch((signOutError) => {
        setError(signOutError instanceof Error ? signOutError.message : String(signOutError))
      })
  }, [])

  return (
    <main style={{ padding: '2rem' }}>
      <p>{error ? `Could not sign out: ${error}` : 'Signing you out…'}</p>
    </main>
  )
}

function InterruptedSessionGate({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState(() => loadActiveSessionDraft())

  if (!draft) {
    return children
  }

  const latestShot = draft.shots[0]
  const source = draft.metadata?.source ?? 'gspro'
  const feed = source === 'mock' ? 'mock' : 'real'

  const resumeSession = () => {
    const params = new URLSearchParams({ source, feed })
    if (latestShot?.club) {
      params.set('club', latestShot.club)
    }
    params.set('variant', latestShot?.shotVariantId?.trim() || 'stock')
    window.history.pushState({}, '', `/session-intelligence?${params.toString()}`)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }

  const startFresh = () => {
    clearActiveSessionDraft()
    setDraft(null)
  }

  return (
    <main className="looper-auth">
      <section className="looper-auth__card">
        <span className="looper-auth__eyebrow">The Looper</span>
        <h1>Resume your range session?</h1>
        <p className="looper-auth__lead">
          Looper saved your interrupted session with {draft.shots.length} shot{draft.shots.length === 1 ? '' : 's'}.
        </p>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button className="looper-auth__primary" onClick={resumeSession} type="button">
            Resume Session
          </button>
          <button className="looper-auth__secondary" onClick={startFresh} type="button">
            Discard &amp; Start New
          </button>
        </div>
      </section>
    </main>
  )
}

function LiveGsproRoundArchiveBridge() {
  useEffect(() => {
    const stopArchive = startLiveGsproCourseRoundArchiver()
    const stopLineage = startLiveCaddieShotLineage()
    const stopTeeValidator = startLiveCaddieRoundTeeValidator()
    // Pureplay rounds, for players who turned that on (Rounds page). Does nothing otherwise.
    const stopPureplay = isPureplayEnabled() ? startPureplayRecorder() : () => undefined
    // GSPro → Looper course links made on the Load page ("DPC Pebble" is
    // Pebble Beach). A cached copy is used until this arrives.
    void refreshGsproLinks().catch(() => undefined)
    // GSPro's own course names ("BondHeadNorth" is "The Club at Bond Head - North"), so a
    // course whose folder key matches no loaded course still finds the map by its name.
    void refreshGsproCourseNames().catch(() => undefined)
    // Courses loaded since this build (published at run time, not in the code).
    void refreshLoadedCourses().catch(() => undefined)
    // Every course installed in GSPro on this PC plays from its course file
    // (no map needed); only answers on the sim PC, where the companion runs.
    void refreshGsproOnlyCourses().catch(() => undefined)
    // Once a day: what GSPro's round file looks like on this PC, so a stuck
    // Live Caddie can be explained without asking the player for files.
    const fileSummaryTimer = window.setTimeout(() => {
      void import('./lib/gsproFollowDiagnostics')
        .then((module) => module.reportGsproFileSummaryDaily())
        .catch(() => undefined)
    }, 20_000)
    return () => {
      window.clearTimeout(fileSummaryTimer)
      stopPureplay()
      stopTeeValidator()
      stopLineage()
      stopArchive()
    }
  }, [])
  return null
}

function LiveCaddieRoundBootstrap({ active }: { active: boolean }) {
  useEffect(() => {
    if (!active) return
    const timers = [600, 1600, 3000].map((delay) => window.setTimeout(() => {
      const round = loadActiveLiveCaddieRound()
      if (round?.phase === 'armed') {
        startLiveCaddieRound()
      }
    }, delay))
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [active])
  return null
}

function RootRouter() {
  const [pathname, setPathname] = useState(() => normalizePath(window.location.pathname))
  const [hasBagConfig, setHasBagConfig] = useState(() => hasSavedBagConfig())
  // A brand-new account (no bag yet) sees the intro tour once, unless it took the tour before signing up.
  const [tourSeen, setTourSeen] = useState(() => introTourSeen())
  // A player with a bag already knows Looper: never show them the tour, signed out or not.
  useEffect(() => {
    if (hasBagConfig) markIntroTourSeen()
  }, [hasBagConfig])
  const [needsQuickBag, setNeedsQuickBag] = useState(() => needsQuickBagStep(loadSavedSessions()))
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>('idle')
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null)
  const [updateError, setUpdateError] = useState<string | null>(null)
  const [keepLiveCaddieMounted, setKeepLiveCaddieMounted] = useState(() =>
    isLiveCaddiePath(window.location.pathname),
  )

  const checkForUpdates = useCallback(async () => {
    setUpdateStatus('checking')
    setUpdateError(null)

    try {
      const result = await checkForLooperUpdate()
      if (result.status === 'available') {
        setAvailableUpdate(result.update)
        setUpdateStatus('available')
        return
      }
      setAvailableUpdate(null)
      setUpdateStatus(result.status)
    } catch (error) {
      console.error('Failed to check for updates.', error)
      setAvailableUpdate(null)
      setUpdateError(error instanceof Error ? error.message : 'Update check failed.')
      setUpdateStatus('error')
    }
  }, [])

  const installAvailableUpdate = useCallback(async () => {
    if (!availableUpdate) {
      return
    }

    setUpdateStatus('installing')
    setUpdateError(null)

    try {
      await availableUpdate.downloadAndInstall()
      setUpdateStatus('installed')
    } catch (error) {
      console.error('Failed to install update.', error)
      setUpdateError(error instanceof Error ? error.message : 'Update install failed.')
      setUpdateStatus('error')
    }
  }, [availableUpdate])

  useEffect(() => {
    void checkForUpdates()
  }, [checkForUpdates])

  useEffect(() => {
    const onPopState = () => {
      setPathname(normalizePath(window.location.pathname))
    }

    const onDocumentClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return

      const target = event.target
      if (!(target instanceof Element)) return

      const anchor = target.closest('a[href]')
      if (!(anchor instanceof HTMLAnchorElement)) return
      if (anchor.target && anchor.target !== '_self') return
      if (anchor.hasAttribute('download')) return

      const rawHref = anchor.getAttribute('href')
      if (!rawHref || !rawHref.startsWith('/')) return
      // The web API and plain files aren't pages of the app: let the browser load them (14 Dec: a link
      // to /api/data opened the old range page).
      if (/^\/api(\/|$)/.test(rawHref) || /\.[a-z0-9]+([?#]|$)/i.test(rawHref.split('?')[0])) return

      const url = new URL(rawHref, window.location.origin)
      const next = `${url.pathname}${url.search}${url.hash}`
      const current = `${window.location.pathname}${window.location.search}${window.location.hash}`
      if (next === current) return

      event.preventDefault()
      window.history.pushState({}, '', next)
      setPathname(normalizePath(url.pathname))
    }

    window.addEventListener('popstate', onPopState)
    document.addEventListener('click', onDocumentClick)
    const onBagConfigUpdated = () => {
      refreshBagConfigState()
      setHasBagConfig(hasSavedBagConfig())
    }
    window.addEventListener(BAG_CONFIG_UPDATED_EVENT, onBagConfigUpdated)
    window.addEventListener('storage', onBagConfigUpdated)
    const onQuickBagUpdated = () => setNeedsQuickBag(needsQuickBagStep(loadSavedSessions()))
    window.addEventListener(QUICK_BAG_UPDATED_EVENT, onQuickBagUpdated)
    window.addEventListener('looper-session-history-updated', onQuickBagUpdated)
    window.addEventListener(BAG_CONFIG_UPDATED_EVENT, onQuickBagUpdated)

    return () => {
      window.removeEventListener('popstate', onPopState)
      document.removeEventListener('click', onDocumentClick)
      window.removeEventListener(BAG_CONFIG_UPDATED_EVENT, onBagConfigUpdated)
      window.removeEventListener('storage', onBagConfigUpdated)
      window.removeEventListener(QUICK_BAG_UPDATED_EVENT, onQuickBagUpdated)
      window.removeEventListener('looper-session-history-updated', onQuickBagUpdated)
      window.removeEventListener(BAG_CONFIG_UPDATED_EVENT, onQuickBagUpdated)
    }
  }, [])

  const showCourseRenderDev = pathname === '/dev/course-render'
  const showCourseGeometryDev = pathname === '/dev/course-geometry'
  const showGsproCourseAlignment = pathname === '/dev/gspro-course-alignment'
  const showAimLab = pathname === '/aim-lab' || pathname === '/dev/aim-lab'
  const showLiveCaddie = isLiveCaddiePath(pathname)
  const showDevLiveCaddie = pathname === '/dev/live-caddie'
  const showRoundSetup = pathname === '/round-setup' || pathname === '/new-round'
  const showLoadCourse = pathname === '/courses' || pathname === '/load-course'
  const showCaddieInputs = pathname === '/caddie-inputs' || pathname === '/dev/caddie-inputs'
  const showGsproReplay = pathname === '/dev/gspro-replay'
  const showDecisionReplay = pathname === '/dev/decision-replay'
  const showDecisionAudit = pathname === '/dev/decision-audit'
  const showOcrTest = pathname === '/ocr-test' || pathname === '/dev/ocr-test'
  const showPuttReadPreview = pathname === '/dev/putt-read'
  const showChipLabPreview = pathname === '/dev/chip-lab'
  const showFaq = pathname === '/faq' || pathname === '/help'
  // Multiplayer phase 2 on a player's phone: no GSPro, no bag setup needed.
  const showLinkPlayer = pathname.startsWith('/link/') || pathname === '/players'
  // Your data, live: a personal key for the player's own AI assistant or charts.
  const showYourData = pathname === '/data'
  const showSettings = pathname === '/settings'
  const showOAuthConsent = pathname === '/oauth/consent'
  // The club rack camera test (24 Dec): a phone over the rack. Unlisted; on a phone, so no GSPro setup.
  const showClubRack = pathname === '/rack' || pathname === '/dev/club-rack'
  // The same test on the sim's screen: the phone's calls, and Wrong? without touching the phone.
  const showRackScreen = pathname === '/rack/screen'
  // What the rack testers sent. Read on a phone or a Mac too, so it skips the GSPro setup as well.
  const showAdminClubRack = pathname === '/admin/club-rack'
  // Public: GSPro physics, measured. No account, so it sits outside the sign-in gate.
  const showInsights = pathname === '/insights' || pathname.startsWith('/insights/')
  // Public: how Looper works, five cards. Linked from Insights and the sign-in card.
  const showTour = pathname === '/tour'
  const showDevPage = showCourseRenderDev || showCourseGeometryDev || showGsproCourseAlignment || showAimLab || showDevLiveCaddie || showCaddieInputs || showGsproReplay || showDecisionReplay || showDecisionAudit || showOcrTest || showPuttReadPreview || showChipLabPreview

  useEffect(() => {
    if (showLiveCaddie) {
      setKeepLiveCaddieMounted(true)
    }
  }, [showLiveCaddie])

  const view = useMemo(() => {
    const showSignOut = pathname === '/signout'
    const showBagSetup = pathname === '/bag-setup'
    const showQuickBag = pathname === '/quick-bag'
    const showShotVariants = pathname === '/edit-bag/variants'
    const showLooperLanding = pathname === '/' || pathname === '/looper'
    const showSessionSummary = pathname === '/session-summary' || pathname === '/sessionsummary'
    const showSessionIntelligence = pathname === '/session-intelligence'
    const showDashboardRoute = pathname === '/bag' || pathname === '/dashboard'
    const showTheRead = pathname === '/read'
    const showRounds = pathname === '/rounds' || pathname.startsWith('/rounds/') || pathname === '/game' || pathname.startsWith('/game/')
    const showDataManagement = pathname === '/data-management' || pathname === '/manage-data'
    const showAdminUsers = pathname === '/admin/users'
    const showAdminCourses = pathname === '/admin/courses'
    const showCloudRepair = pathname === '/cloud-repair'

    if (showCourseRenderDev) return <CourseRenderDevPage />
    if (showCourseGeometryDev) return <CourseGeometryDevPage />
    if (showGsproCourseAlignment) return <GsproMarkerAlignmentLab />
    if (showAimLab) return <AimLabPage />
    if (showLiveCaddie) return null
    if (showRoundSetup) return <RoundSetupPage />
    if (showLoadCourse) return <LoadCoursePage />
    if (showCaddieInputs) return <CaddieInputsPage />
    if (showGsproReplay) return <GsproReplayDevPage />
    if (showDecisionReplay) return <DecisionReplayDevPage />
    if (showDecisionAudit) return <DecisionAuditDevPage />
    if (showOcrTest) return <OcrTestPage />
    if (showPuttReadPreview) return <PuttReadPreviewPage />
    if (showChipLabPreview) return <ChipLabPreviewPage />
    if (showFaq) return <FaqPage />
    if (showLinkPlayer) return <LinkPlayerPage code={pathname.startsWith('/link/') ? decodeURIComponent(pathname.slice('/link/'.length)) : null} />
    if (showYourData) return <YourDataPage />
    if (showSettings) return <SettingsPage />
    if (showOAuthConsent) return <OAuthConsentPage />
    if (showClubRack) return <ClubRackPage />
    if (showRackScreen) return <RackScreenPage />
    if (showAdminClubRack) return <AdminClubRackPage />
    if (showSignOut) return <SignOutPage />
    if (showAdminUsers) return <AdminUsersPage />
    if (showAdminCourses) return <AdminCoursesPage />
    if (showCloudRepair) return <CloudRepairPage />
    if (!hasBagConfig && !tourSeen) return <IntroTour audience="new-account" onDone={() => setTourSeen(true)} />
    if (showBagSetup || !hasBagConfig) return <BagSetupPage />
    // New players: a starting bag right after the clubs, so Live Caddie has
    // numbers before the first range session. Skippable; always at /quick-bag.
    if (showQuickBag || needsQuickBag) return <QuickBagPage />
    if (showShotVariants) return <ShotVariantsPage />
    if (showSessionSummary) return <SessionSummaryPage />
    if (showDataManagement) return <DataManagementPage />
    if (showSessionIntelligence) return <SessionIntelligencePage />
    if (showTheRead) return <TheReadPage />
    if (showRounds) return <RoundsPage pathname={pathname} />
    // Any address Looper doesn't know opens the home page (it used to open the old Nova range
    // validation page, which nothing links to any more).
    if (showLooperLanding || !showDashboardRoute) {
      return (
        <InterruptedSessionGate>
          <LooperLandingPage
            installAvailableUpdate={installAvailableUpdate}
            updateError={updateError}
            updateStatus={updateStatus}
            onRetryUpdateCheck={checkForUpdates}
          />
        </InterruptedSessionGate>
      )
    }
    return <App forceDashboardRoute />
  }, [
    checkForUpdates,
    hasBagConfig,
    tourSeen,
    needsQuickBag,
    installAvailableUpdate,
    pathname,
    showAimLab,
    showCaddieInputs,
    showCourseGeometryDev,
    showGsproCourseAlignment,
    showCourseRenderDev,
    showDecisionAudit,
    showDecisionReplay,
    showFaq,
    showLinkPlayer,
    showYourData,
    showSettings,
    showOAuthConsent,
    showClubRack,
    showRackScreen,
    showAdminClubRack,
    showGsproReplay,
    showLiveCaddie,
    showOcrTest,
    showPuttReadPreview,
    showChipLabPreview,
    showRoundSetup,
    updateError,
    updateStatus,
  ])

  const normalContent = (
    <>
      {keepLiveCaddieMounted ? (
        <div style={{ display: showLiveCaddie ? 'contents' : 'none' }} aria-hidden={!showLiveCaddie}>
          <LiveCaddiePage />
        </div>
      ) : null}
      <LiveCaddieRoundBootstrap active={showLiveCaddie} />
      {!showLiveCaddie ? view : null}
    </>
  )

  if (showInsights) return <InsightsPage />
  // The bag adjustment pop-ups with made-up numbers: no account, nothing saved.
  if (pathname === '/dev/bag-rescale') return <BagRescalePreview />
  if (showTour) return <IntroTour audience="visitor" />

  return (
    <LooperAuthGate>
      <LiveGsproRoundArchiveBridge />
      <GsproPlayerQuestion />
      {/* The starting-bag question lives on the Bag and Rounds pages now (BagQuestionCard), not here. */}
      {(showDevPage || showFaq || showLinkPlayer || showYourData || showSettings || showOAuthConsent || showClubRack || showRackScreen || showAdminClubRack) && !showLiveCaddie
        ? view
        : <BrowserGsproSetupGate>{normalContent}</BrowserGsproSetupGate>}
      {showDevPage || showClubRack || showRackScreen ? null : <LooperFooter />}
    </LooperAuthGate>
  )
}

// A page left open across a site update still points at the old build's files, which are gone:
// the next screen it loads fails with "Failed to fetch dynamically imported module" (Start Round,
// 23 Nov). Reload once to pick up the new build. Not twice in a minute, so a real outage can't loop.
window.addEventListener('vite:preloadError', (event) => {
  const KEY = 'looper.stale-build-reload-at'
  try {
    const last = Number(window.sessionStorage.getItem(KEY))
    if (Number.isFinite(last) && last > 0 && Date.now() - last < 60_000) return
    window.sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    return
  }
  event.preventDefault()
  window.location.reload()
})

// A tester's link ("?multiplayer=1") is noted before a sign-in or a redirect drops it (lib/experiments).
multiplayerOn()
coursePracticeOn()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootRouter />
    {isPureplayEnabled() ? <PureplayAsk /> : null}
    <MuniProfileAsk />
  </StrictMode>,
)
