import { CompanionChip } from './CompanionChip'
import { CompanionUpdateNotice } from './CompanionUpdateNotice'
import { CourseLoadsNotice } from './CourseLoadsNotice'
import { CompanionDownloadHeadsUp } from './CompanionDownloadHeadsUp'
import { AccountGsproPlayer, useKnownGsproPlayers } from './AccountGsproPlayer'
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import looperLogo from '../assets/LooperLogo.webp'
import authBackground from '../assets/Backgrounds/looper-entry-links.webp'
import { bootstrapLooperCloudData } from '../cloud/cloudBootstrap'
import {
  getAllowedUserRecord,
  getCurrentLooperUser,
  isSupabaseConfigured,
  sendLooperPasswordReset,
  signInLooperWithGoogle,
  resendLooperSignupEmail,
  signInLooperWithPassword,
  signOutLooper,
  signUpLooperWithPassword,
  subscribeToLooperAuth,
  updateLooperPassword,
  type AllowedUserRecord,
  type LooperAuthUser,
} from '../cloud/supabaseClient'
import {
  CHECK_SLOW_MS,
  CheckSuperseded,
  DATA_SLOW_MS,
  isServiceTrouble,
  keepTrying,
  withTimeout,
} from '../lib/accountCheck'
import { deactivateLocalUserScope } from '../lib/localUserScope'
import { loadSavedSessions } from '../lib/sessions'
import { flushPendingShotVariantSync } from '../lib/shotVariants'
import IntroTour, { introTourSeen } from './IntroTour'
import './LooperAuthGate.css'
import { shareChipWidth } from '../lib/chipWidth'

type AuthState =
  | 'checking'
  | 'signed-out'
  | 'checking-access'
  | 'syncing-data'
  | 'reset-password'
  | 'allowed'
  | 'not-allowed'
  | 'error'

type AuthMode = 'sign-in' | 'sign-up' | 'forgot-password'

type Props = {
  children: ReactNode
}

const GOOGLE_AUTH_ENABLED = import.meta.env.VITE_ENABLE_GOOGLE_AUTH === 'true'

const AUTH_BACKGROUND_STYLE = {
  '--looper-auth-background': `url(${authBackground})`,
} as CSSProperties

const AuthBrand = () => (
  <img className="looper-auth__logo" src={looperLogo} alt="The Looper" />
)

const isPasswordResetReturn = () =>
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('reset-password') === '1'

export default function LooperAuthGate({ children }: Props) {
  const [state, setState] = useState<AuthState>(
    isSupabaseConfigured() ? 'checking' : 'allowed',
  )
  const [user, setUser] = useState<LooperAuthUser | null>(null)
  const [allowedUser, setAllowedUser] = useState<AllowedUserRecord | null>(null)
  // The public insights page sends new players here with ?signup=1.
  const [mode, setMode] = useState<AuthMode>(() => {
    try {
      return new URLSearchParams(window.location.search).has('signup') ? 'sign-up' : 'sign-in'
    } catch {
      return 'sign-in'
    }
  })
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  // Waiting for this address to click its verification link. Shown as its own
  // screen with a resend button: three of eight new players never verified,
  // and one tried to sign in and only got "Email not confirmed".
  const [verifyEmail, setVerifyEmail] = useState<string | null>(null)
  const [firstVisitTour, setFirstVisitTour] = useState(() =>
    typeof window !== 'undefined'
    && (window.location.pathname === '/' || window.location.pathname === '')
    && !window.location.search
    && !window.location.hash
    && !introTourSeen())
  const [resendWaitUntil, setResendWaitUntil] = useState(0)
  const [, setResendTick] = useState(0)
  const gsproPlayers = useKnownGsproPlayers(state === 'allowed' && user != null)
  const bootstrapRef = useRef<{ userId: string; promise: Promise<void> } | null>(null)
  const passwordResetFlowRef = useRef(isPasswordResetReturn())
  const authorizedUserIdRef = useRef<string | null>(null)
  // A check failed and Looper is trying again by itself, or it is just slow (accountCheck.ts).
  const [trouble, setTrouble] = useState(false)
  const [slow, setSlow] = useState(false)
  // The newest account check; an older one still trying again stops when another takes over.
  const accessRunRef = useRef(0)

  const bootstrapUserData = async (
    nextUser: LooperAuthUser,
    access: AllowedUserRecord,
  ) => {
    if (!bootstrapRef.current || bootstrapRef.current.userId !== nextUser.id) {
      bootstrapRef.current = {
        userId: nextUser.id,
        promise: bootstrapLooperCloudData(nextUser.id, {
          // Brian/admin is the controlled migration path for the old pre-auth
          // browser cache. Normal users always start from their own scope.
          claimUnscopedLegacyData: access.is_admin,
        })
          .then((result) => {
            if (result.warnings.length > 0) {
              console.warn('[Cloud Bootstrap] completed with local safety copy retained', result)
            } else {
              console.info('[Cloud Bootstrap] complete', result)
            }

            // RootRouter and several analysis views initialize from local storage before
            // the auth gate finishes hydrating cloud history. When cloud history changed
            // that local cache, reload once so every existing view starts from the newly
            // hydrated data. The next bootstrap sees identical history, preventing a loop.
            if (result.sessionHistoryChanged) {
              window.location.reload()
            }
          })
          .catch((bootstrapError) => {
            // If this user's isolated browser scope already has usable local history,
            // keep Looper available as an offline-safe fallback. An empty browser must
            // not silently continue after a failed cloud read.
            const hasUsableLocalHistory = loadSavedSessions().some(
              (session) => session.shots.length > 0,
            )
            if (hasUsableLocalHistory) {
              console.warn(
                '[Cloud Bootstrap] cloud bootstrap failed; continuing with existing local data',
                bootstrapError,
              )
              return
            }
            // Not kept: the next try has to load again, not get this same failure back.
            bootstrapRef.current = null
            throw bootstrapError
          }),
      }
    }

    await bootstrapRef.current.promise
  }

  const resolveAccess = async (nextUser: LooperAuthUser | null) => {
    accessRunRef.current += 1
    const run = accessRunRef.current
    const attempts = {
      isCurrent: () => accessRunRef.current === run,
      onTrouble: () => setTrouble(true),
    }
    setTrouble(false)
    setUser(nextUser)
    setAllowedUser(null)
    setError(null)

    if (!nextUser) {
      authorizedUserIdRef.current = null
      // Keep the prior user's safety copy under its private namespace, but clear
      // the generic working cache before another account can sign in.
      deactivateLocalUserScope()
      setState('signed-out')
      return
    }

    // Password recovery creates a temporary authenticated Supabase session. Keep
    // the app gated until the golfer has actually chosen the new password.
    if (passwordResetFlowRef.current) {
      authorizedUserIdRef.current = null
      setState('reset-password')
      return
    }

    // A genuinely different account must pass the access/bootstrap path. Same-user
    // refresh/focus events are filtered by the auth listener before reaching here.
    if (authorizedUserIdRef.current !== nextUser.id) {
      authorizedUserIdRef.current = null
    }

    setState('checking-access')
    try {
      const allowlistRecord = await keepTrying(() => withTimeout(getAllowedUserRecord(nextUser)), attempts)
      if (!allowlistRecord) {
        authorizedUserIdRef.current = null
        // A disabled or otherwise unprovisioned signed-in identity must not inherit
        // the previous allowed user's working cache while access is blocked.
        deactivateLocalUserScope()
        setState('not-allowed')
        return
      }
      setAllowedUser(allowlistRecord)
      setTrouble(false)
      setState('syncing-data')
      await keepTrying(() => bootstrapUserData(nextUser, allowlistRecord), attempts)
      authorizedUserIdRef.current = nextUser.id
      setState('allowed')
    } catch (accessError) {
      if (accessError instanceof CheckSuperseded) return
      authorizedUserIdRef.current = null
      setError(accessError instanceof Error ? accessError.message : String(accessError))
      setState('error')
    }
  }

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setState('allowed')
      return
    }

    let cancelled = false
    let unsubscribe: (() => void) | null = null

    const startAuth = async () => {
      try {
        // Subscribe first so a SIGNED_IN event emitted while an implicit OAuth,
        // confirmation, or recovery callback is being consumed cannot slip between
        // the initial session check and listener setup.
        const stop = await subscribeToLooperAuth((event, nextUser) => {
          if (cancelled) {
            return
          }

          // getCurrentLooperUser() immediately below is the single source of truth
          // for startup. Ignoring Supabase's initial callback avoids duplicate access
          // checks and bootstraps during first render.
          if (event === 'INITIAL_SESSION') {
            return
          }

          // Supabase may emit SIGNED_IN/TOKEN_REFRESHED again when a tab regains focus
          // even though the golfer has not changed. Do not tear down the authenticated
          // app for those same-user events; doing so remounts pages and loses route/view
          // state. A real account change or sign-out still goes through resolveAccess.
          if (
            nextUser &&
            authorizedUserIdRef.current === nextUser.id &&
            !passwordResetFlowRef.current
          ) {
            setUser(nextUser)
            return
          }

          void resolveAccess(nextUser)
        })
        if (cancelled) {
          stop()
          return
        }
        unsubscribe = stop

        const initialUser = await keepTrying(() => withTimeout(getCurrentLooperUser()), {
          isCurrent: () => !cancelled,
          onTrouble: () => setTrouble(true),
        })
        // A sign-in that landed while this was still trying has already let this player in.
        if (!cancelled && !(initialUser && authorizedUserIdRef.current === initialUser.id)) {
          await resolveAccess(initialUser)
        }
      } catch (authError) {
        if (!cancelled && !(authError instanceof CheckSuperseded)) {
          authorizedUserIdRef.current = null
          setError(authError instanceof Error ? authError.message : String(authError))
          setState('error')
        }
      }
    }

    void startAuth()

    return () => {
      cancelled = true
      accessRunRef.current += 1
      unsubscribe?.()
    }
  }, [])

  const waitingOnAccount = state === 'checking' || state === 'checking-access' || state === 'syncing-data'
  useEffect(() => {
    setSlow(false)
    if (!waitingOnAccount) return
    const timer = window.setTimeout(() => setSlow(true), state === 'syncing-data' ? DATA_SLOW_MS : CHECK_SLOW_MS)
    return () => window.clearTimeout(timer)
  }, [state, waitingOnAccount])

  const clearFormFeedback = () => {
    setError(null)
    setSuccessMessage(null)
  }

  // Supabase's own wording, in plain words.
  const friendlyAuthError = (raw: unknown) => {
    const text = raw instanceof Error ? raw.message : String(raw)
    if (isServiceTrouble(raw)) return 'Looper is having trouble right now. Please try again in a minute.'
    const wait = /after (\d+) seconds?/i.exec(text)
    if (wait) return `Please wait ${wait[1]} seconds, then try again.`
    if (/invalid login credentials/i.test(text)) return "That email and password don't match."
    if (/already registered/i.test(text)) return 'You already have an account with that email. Sign in instead.'
    if (/rate limit/i.test(text)) return 'Too many emails were requested just now. Please try again in a few minutes.'
    return text
  }

  const resendWaitSeconds = Math.max(0, Math.ceil((resendWaitUntil - Date.now()) / 1000))
  useEffect(() => {
    if (!verifyEmail || resendWaitUntil <= Date.now()) return
    const timer = window.setInterval(() => setResendTick((tick) => tick + 1), 1000)
    return () => window.clearInterval(timer)
  }, [verifyEmail, resendWaitUntil])

  const handleResendVerification = async () => {
    if (!verifyEmail || busy || resendWaitSeconds > 0) return
    setBusy(true)
    clearFormFeedback()
    try {
      await resendLooperSignupEmail(verifyEmail)
      setSuccessMessage('Sent again. It can take a minute to arrive.')
      setResendWaitUntil(Date.now() + 60_000)
    } catch (resendError) {
      const text = resendError instanceof Error ? resendError.message : String(resendError)
      const wait = /after (\d+) seconds?/i.exec(text)
      if (wait) setResendWaitUntil(Date.now() + Number(wait[1]) * 1000)
      setError(friendlyAuthError(resendError))
    } finally {
      setBusy(false)
    }
  }

  const leaveVerifyScreen = (nextMode: AuthMode) => {
    setVerifyEmail(null)
    setMode(nextMode)
    setPassword('')
    setConfirmPassword('')
    clearFormFeedback()
  }

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode)
    setPassword('')
    setConfirmPassword('')
    clearFormFeedback()
  }

  const handleGoogle = async () => {
    setBusy(true)
    clearFormFeedback()
    try {
      await signInLooperWithGoogle()
    } catch (signInError) {
      setError(signInError instanceof Error ? signInError.message : String(signInError))
      setBusy(false)
    }
  }

  const handlePasswordAuth = async (event: FormEvent) => {
    event.preventDefault()
    const normalized = email.trim().toLowerCase()
    if (!normalized || !password) {
      return
    }

    if (mode === 'sign-up' && password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setBusy(true)
    clearFormFeedback()
    try {
      if (mode === 'sign-up') {
        const result = await signUpLooperWithPassword(normalized, password)
        if (result.alreadyRegistered) {
          setMode('sign-in')
          setPassword('')
          setConfirmPassword('')
          setError('You already have an account with that email. Sign in, or use “Forgot password?” to set a new password.')
        } else if (result.requiresEmailConfirmation) {
          setPassword('')
          setConfirmPassword('')
          setVerifyEmail(normalized)
          setResendWaitUntil(Date.now() + 60_000)
        } else {
          setSuccessMessage('Account created. Signing you in…')
        }
      } else {
        await signInLooperWithPassword(normalized, password)
      }
    } catch (signInError) {
      const text = signInError instanceof Error ? signInError.message : String(signInError)
      if (/email not confirmed/i.test(text)) {
        // The account exists but its link was never clicked: offer the link again.
        setPassword('')
        setVerifyEmail(normalized)
      } else {
        const wait = mode === 'sign-up' ? /after (\d+) seconds?/i.exec(text) : null
        if (wait) {
          // "Create account" pressed twice: the first email is already on its way.
          setPassword('')
          setConfirmPassword('')
          setVerifyEmail(normalized)
          setResendWaitUntil(Date.now() + Number(wait[1]) * 1000)
        } else {
          setError(friendlyAuthError(signInError))
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const handleForgotPassword = async (event: FormEvent) => {
    event.preventDefault()
    const normalized = email.trim().toLowerCase()
    if (!normalized) {
      return
    }

    setBusy(true)
    clearFormFeedback()
    try {
      await sendLooperPasswordReset(normalized)
      setSuccessMessage('Check your email for a secure password-reset link.')
    } catch (resetError) {
      setError(friendlyAuthError(resetError))
    } finally {
      setBusy(false)
    }
  }

  const handleResetPassword = async (event: FormEvent) => {
    event.preventDefault()
    if (!password) {
      return
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setBusy(true)
    clearFormFeedback()
    // updateUser can emit USER_UPDATED. Drop recovery mode before that event so
    // the listener can continue through the normal access/data bootstrap path.
    passwordResetFlowRef.current = false
    try {
      await updateLooperPassword(password)
      const url = new URL(window.location.href)
      url.searchParams.delete('reset-password')
      window.history.replaceState(
        window.history.state,
        document.title,
        `${url.pathname}${url.search}${url.hash}`,
      )
      setPassword('')
      setConfirmPassword('')
      if (user) {
        await resolveAccess(user)
      }
    } catch (resetError) {
      passwordResetFlowRef.current = true
      setError(resetError instanceof Error ? resetError.message : String(resetError))
    } finally {
      setBusy(false)
    }
  }

  const handleSignOut = async () => {
    setBusy(true)
    setError(null)
    try {
      // Let the last account-owned variant edit finish while this user's auth
      // session is still valid. The dirty marker remains as the recovery path if
      // the network write cannot complete.
      await flushPendingShotVariantSync()
      await signOutLooper()
      authorizedUserIdRef.current = null
      deactivateLocalUserScope()
      setState('signed-out')
      setUser(null)
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : String(signOutError))
    } finally {
      setBusy(false)
    }
  }

  if (state === 'allowed') {
    const myName = (gsproPlayers ?? []).filter((player) => player.mine).map((player) => player.name).filter(Boolean).join(', ') || null
    return (
      <>
        <CompanionDownloadHeadsUp />
        {user ? <CompanionUpdateNotice /> : null}
        {user ? <CourseLoadsNotice /> : null}
        {user ? (
          <div className="looper-account-control" ref={shareChipWidth}>
            <CompanionChip />
            <details className="looper-account-control__details">
              <summary className="looper-account-control__summary">
                {/* Who's signed in, on every page: the GSPro name with the email (Brian, 21 Nov). */}
                <span className="looper-account-control__email">
                  {myName ? <><strong>{myName}</strong> ({user.email ?? 'account'})</> : user.email ?? 'Account'}
                </span>
                <span aria-hidden="true" className="looper-account-control__chevron">▾</span>
              </summary>
              <div className="looper-account-control__menu">
                <AccountGsproPlayer players={gsproPlayers} />
                {/* Settings lives under the account name (Brian, 22 Dec). Beside a round it opens in a
                    new tab, so Live Caddie isn't left; the page is told so, and closes itself when done
                    in place of opening Live Caddie a second time (a tester ended up with two, both talking). */}
                {window.location.pathname.replace(/\/+$/, '') === '/live-caddie' ? (
                  <a className="looper-account-control__logout looper-account-control__link" href="/settings?from=live-caddie"
                    rel="noopener" target="_blank">
                    Settings
                  </a>
                ) : (
                  <a className="looper-account-control__logout looper-account-control__link"
                    // Settings sends you back where you came from (Brian, 22 Dec: "go back to Rounds").
                    href={`/settings?from=${encodeURIComponent(window.location.pathname)}`}>Settings</a>
                )}
                <button
                  type="button"
                  className="looper-account-control__logout"
                  disabled={busy}
                  onClick={() => void handleSignOut()}
                >
                  {busy ? 'Logging out…' : 'Log out'}
                </button>
                {error ? <div className="looper-account-control__error">{error}</div> : null}
              </div>
            </details>
          </div>
        ) : null}
        {children}
      </>
    )
  }

  if (waitingOnAccount && (trouble || (slow && state !== 'syncing-data'))) {
    return (
      <main className="looper-auth" style={AUTH_BACKGROUND_STYLE}>
        <section className="looper-auth__card looper-auth__card--compact" role="status">
          <AuthBrand />
          <h1>Looper is having trouble connecting</h1>
          <p className="looper-auth__lead">
            It’s not your login. Looper keeps trying on its own, so you can leave this page open.
          </p>
          <button type="button" className="looper-auth__secondary" onClick={() => window.location.reload()}>
            Try now
          </button>
        </section>
      </main>
    )
  }

  if (waitingOnAccount) {
    const heading =
      state === 'checking-access'
        ? 'Checking your account…'
        : state === 'syncing-data'
          ? 'Preparing your Looper data…'
          : 'Signing you in…'
    return (
      <main className="looper-auth" style={AUTH_BACKGROUND_STYLE}>
        <section className="looper-auth__card looper-auth__card--compact">
          <AuthBrand />
          <h1>{heading}</h1>
          {state === 'syncing-data' ? (
            <p className="looper-auth__lead">
              {slow
                ? 'This is taking longer than usual. Looper is still working on it.'
                : 'Your existing local data stays intact while Looper connects it to your account.'}
            </p>
          ) : null}
        </section>
      </main>
    )
  }

  if (state === 'reset-password') {
    return (
      <main className="looper-auth" style={AUTH_BACKGROUND_STYLE}>
        <section className="looper-auth__card looper-auth__card--compact">
          <AuthBrand />
          <h1>Set a new password</h1>
          <p className="looper-auth__lead">
            Choose the password you’ll use to sign in to Looper from now on.
          </p>
          <form className="looper-auth__form" onSubmit={(event) => void handleResetPassword(event)}>
            <div className="looper-auth__field">
              <label className="looper-auth__label" htmlFor="looper-new-password">New password</label>
              <input
                id="looper-new-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={6}
              />
            </div>
            <div className="looper-auth__field">
              <label className="looper-auth__label" htmlFor="looper-confirm-new-password">Confirm password</label>
              <input
                id="looper-confirm-new-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                minLength={6}
              />
            </div>
            <button type="submit" className="looper-auth__primary looper-auth__full" disabled={busy}>
              {busy ? 'Saving…' : 'Save password'}
            </button>
          </form>
          {error ? <div className="looper-auth__error">{error}</div> : null}
        </section>
      </main>
    )
  }

  if (state === 'not-allowed') {
    return (
      <main className="looper-auth" style={AUTH_BACKGROUND_STYLE}>
        <section className="looper-auth__card">
          <AuthBrand />
          <h1>Account access disabled</h1>
          <p className="looper-auth__lead">
            {user?.email
              ? `${user.email} is signed in, but this account is not currently enabled for Looper.`
              : 'This account is not currently enabled for Looper.'}
          </p>
          <button type="button" className="looper-auth__secondary" disabled={busy} onClick={() => void handleSignOut()}>
            Sign out
          </button>
          {error ? <div className="looper-auth__error">{error}</div> : null}
        </section>
      </main>
    )
  }

  if (state === 'error') {
    return (
      <main className="looper-auth" style={AUTH_BACKGROUND_STYLE}>
        <section className="looper-auth__card">
          <AuthBrand />
          <h1>Account connection needs attention</h1>
          <p className="looper-auth__lead">{error ?? 'Looper could not check your account.'}</p>
          <button type="button" className="looper-auth__primary" onClick={() => window.location.reload()}>
            Try again
          </button>
        </section>
      </main>
    )
  }

  const isForgotPassword = mode === 'forgot-password'
  const isSignUp = mode === 'sign-up'

  // A first-time visitor to thelooper.golf sees the tour before the sign-in card (Brian, 21 Nov).
  // Only the bare home page: sign-up, reset and other links go straight to their card.
  if (firstVisitTour && !verifyEmail) {
    return (
      <IntroTour
        audience="visitor"
        onExit={(to) => {
          setFirstVisitTour(false)
          switchMode(to)
          window.scrollTo(0, 0)
        }}
      />
    )
  }

  if (verifyEmail) {
    return (
      <main className="looper-auth" style={AUTH_BACKGROUND_STYLE}>
        <section className="looper-auth__card">
          <AuthBrand />
          <h1>Check your email</h1>
          <p className="looper-auth__lead">
            We sent a link to <strong>{verifyEmail}</strong>. Click it to finish: it verifies your account and signs you in. Open it on your GSPro PC if you can.
          </p>
          <p className="looper-auth__fineprint">
            It can take a minute. If it isn’t in your inbox, look in Spam or Junk for an email about confirming your Looper sign-up.
          </p>
          <button
            type="button"
            className="looper-auth__primary looper-auth__full"
            disabled={busy || resendWaitSeconds > 0}
            onClick={() => void handleResendVerification()}
          >
            {busy ? 'Sending…' : resendWaitSeconds > 0 ? `Send it again in ${resendWaitSeconds}s` : 'Send the email again'}
          </button>
          {successMessage ? <div className="looper-auth__success">{successMessage}</div> : null}
          {error ? <div className="looper-auth__error">{error}</div> : null}
          <div className="looper-auth__actions">
            <button type="button" className="looper-auth__text-button" disabled={busy} onClick={() => leaveVerifyScreen('sign-in')}>
              I clicked the link: sign in
            </button>
            <button type="button" className="looper-auth__text-button" disabled={busy} onClick={() => leaveVerifyScreen('sign-up')}>
              Use a different email
            </button>
          </div>
        </section>
      </main>
    )
  }

  return (
    <main className="looper-auth" style={AUTH_BACKGROUND_STYLE}>
      <section className="looper-auth__card">
        <AuthBrand />
        {isForgotPassword || isSignUp ? (
          <>
            <h1>{isForgotPassword ? 'Reset password' : 'Create account'}</h1>
            <p className="looper-auth__lead">
              {isForgotPassword
                ? 'Enter your email and we’ll send you a secure link to choose a new password.'
                : 'Create your Looper account with your email and password.'}
            </p>
          </>
        ) : null}

        {GOOGLE_AUTH_ENABLED && !isForgotPassword ? (
          <>
            <button
              type="button"
              className="looper-auth__secondary looper-auth__full looper-auth__google"
              disabled={busy}
              onClick={() => void handleGoogle()}
            >
              Continue with Google
            </button>
            <div className="looper-auth__divider">or</div>
          </>
        ) : null}

        {isForgotPassword ? (
          <form className="looper-auth__form" onSubmit={(event) => void handleForgotPassword(event)}>
            <div className="looper-auth__field">
              <label className="looper-auth__label" htmlFor="looper-reset-email">Email</label>
              <input
                id="looper-reset-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                required
              />
            </div>
            <button type="submit" className="looper-auth__primary looper-auth__full" disabled={busy || !email.trim()}>
              {busy ? 'Sending…' : 'Send reset link'}
            </button>
          </form>
        ) : (
          <form className="looper-auth__form" onSubmit={(event) => void handlePasswordAuth(event)}>
            <div className="looper-auth__field">
              <label className="looper-auth__label" htmlFor="looper-email">Email</label>
              <input
                id="looper-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                required
              />
            </div>
            <div className="looper-auth__field">
              <label className="looper-auth__label" htmlFor="looper-password">Password</label>
              <input
                id="looper-password"
                type="password"
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={6}
              />
            </div>
            {isSignUp ? (
              <div className="looper-auth__field">
                <label className="looper-auth__label" htmlFor="looper-confirm-password">Confirm password</label>
                <input
                  id="looper-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  required
                  minLength={6}
                />
              </div>
            ) : null}
            <button type="submit" className="looper-auth__primary looper-auth__full" disabled={busy || !email.trim() || !password}>
              {busy ? (isSignUp ? 'Creating…' : 'Signing in…') : isSignUp ? 'Create account' : 'Sign in'}
            </button>
          </form>
        )}

        {successMessage ? <div className="looper-auth__success">{successMessage}</div> : null}
        {error ? <div className="looper-auth__error">{error}</div> : null}

        <div className="looper-auth__actions">
          {isForgotPassword ? (
            <button type="button" className="looper-auth__text-button" disabled={busy} onClick={() => switchMode('sign-in')}>
              Back to sign in
            </button>
          ) : isSignUp ? (
            <button type="button" className="looper-auth__text-button" disabled={busy} onClick={() => switchMode('sign-in')}>
              Already have an account? Sign in
            </button>
          ) : (
            <>
              <button type="button" className="looper-auth__text-button" disabled={busy} onClick={() => switchMode('forgot-password')}>
                Forgot password?
              </button>
              <button type="button" className="looper-auth__text-button" disabled={busy} onClick={() => switchMode('sign-up')}>
                Create account
              </button>
            </>
          )}
        </div>

        {!isForgotPassword ? (
          <a className="looper-auth__tour" href="/tour">
            New to The Looper? <strong>See how it works</strong>
          </a>
        ) : null}

        {!isForgotPassword && !isSignUp ? (
          <p className="looper-auth__fineprint">
            Used Looper before without a password? Use “Forgot password?” once to set one. Your Looper data stays tied to your account.
          </p>
        ) : (
          <p className="looper-auth__fineprint">Your Looper data stays tied to your account.</p>
        )}

        {allowedUser?.display_name ? (
          <span className="looper-auth__sr-only">Signed in as {allowedUser.display_name}</span>
        ) : null}
      </section>
    </main>
  )
}
