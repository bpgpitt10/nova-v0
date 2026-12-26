export type LooperAuthUser = {
  id: string
  email?: string | null
  user_metadata?: Record<string, unknown>
  /** Sign-up only: empty when this email already has a verified account. */
  identities?: unknown[] | null
}

export type AllowedUserRecord = {
  email: string
  enabled: boolean
  is_admin: boolean
  display_name: string | null
}

type SupabaseError = {
  message: string
}

type SupabaseQueryResult<T> = {
  data: T | null
  error: SupabaseError | null
}

type SupabaseQueryBuilder<T> = PromiseLike<SupabaseQueryResult<T>> & {
  select(columns?: string): SupabaseQueryBuilder<T>
  eq(column: string, value: unknown): SupabaseQueryBuilder<T>
  is(column: string, value: null | boolean): SupabaseQueryBuilder<T>
  not(column: string, operator: 'is', value: null): SupabaseQueryBuilder<T>
  in(column: string, values: readonly unknown[]): SupabaseQueryBuilder<T>
  gt(column: string, value: unknown): SupabaseQueryBuilder<T>
  lt(column: string, value: unknown): SupabaseQueryBuilder<T>
  gte(column: string, value: unknown): SupabaseQueryBuilder<T>
  lte(column: string, value: unknown): SupabaseQueryBuilder<T>
  order(column: string, options?: { ascending?: boolean }): SupabaseQueryBuilder<T>
  limit(count: number): SupabaseQueryBuilder<T>
  insert(values: Record<string, unknown> | Array<Record<string, unknown>>): SupabaseQueryBuilder<T>
  single(): Promise<SupabaseQueryResult<T>>
  maybeSingle(): Promise<SupabaseQueryResult<T>>
  upsert(
    values: Record<string, unknown> | Array<Record<string, unknown>>,
    options?: Record<string, unknown>,
  ): Promise<SupabaseQueryResult<unknown>>
  update(values: Record<string, unknown>): SupabaseQueryBuilder<T>
  delete(): SupabaseQueryBuilder<T>
}

type AuthSubscription = {
  unsubscribe(): void
}

type SupabaseAuthSession = {
  user: LooperAuthUser
}

type SupabaseAuthResult = {
  data: {
    user: LooperAuthUser | null
    session: SupabaseAuthSession | null
  }
  error: SupabaseError | null
}

/** What an assistant asking to sign a player in is (or, when they agreed before, where to go back to). */
export type OAuthAuthorizationDetails = {
  authorization_id?: string
  redirect_uri?: string
  redirect_url?: string
  scope?: string
  client?: { id?: string; client_id?: string; name?: string; client_name?: string; uri?: string; logo_uri?: string }
  user?: { id?: string; email?: string }
}

type SupabaseClientLike = {
  auth: {
    getUser(): Promise<{
      data: { user: LooperAuthUser | null }
      error: SupabaseError | null
    }>
    setSession(tokens: {
      access_token: string
      refresh_token: string
    }): Promise<{
      data: { session: SupabaseAuthSession | null }
      error: SupabaseError | null
    }>
    resend(options: {
      type: 'signup'
      email: string
      options?: { emailRedirectTo?: string }
    }): Promise<{ error: SupabaseError | null }>
    signInWithOAuth(options: {
      provider: 'google'
      options?: { redirectTo?: string }
    }): Promise<{ error: SupabaseError | null }>
    signInWithPassword(options: {
      email: string
      password: string
    }): Promise<SupabaseAuthResult>
    signUp(options: {
      email: string
      password: string
      options?: { emailRedirectTo?: string }
    }): Promise<SupabaseAuthResult>
    resetPasswordForEmail(
      email: string,
      options?: { redirectTo?: string },
    ): Promise<{ error: SupabaseError | null }>
    updateUser(attributes: {
      password?: string
      data?: Record<string, unknown>
    }): Promise<{
      data: { user: LooperAuthUser | null }
      error: SupabaseError | null
    }>
    signOut(): Promise<{ error: SupabaseError | null }>
    /** Supabase's OAuth server, consent side (supabase-js 2.115): AI assistants signing a player in. */
    oauth?: {
      getAuthorizationDetails(id: string, options?: { skipBrowserRedirect?: boolean }): Promise<{ data: OAuthAuthorizationDetails | null; error: SupabaseError | null }>
      approveAuthorization(id: string, options?: { skipBrowserRedirect?: boolean }): Promise<{ data: { redirect_url?: string } | null; error: SupabaseError | null }>
      denyAuthorization(id: string, options?: { skipBrowserRedirect?: boolean }): Promise<{ data: { redirect_url?: string } | null; error: SupabaseError | null }>
    }
    onAuthStateChange(
      callback: (event: string, session: SupabaseAuthSession | null) => void,
    ): { data: { subscription: AuthSubscription } }
  }
  from<T>(table: string): SupabaseQueryBuilder<T>
  rpc<T>(fn: string, args?: Record<string, unknown>): Promise<{ data: T | null; error: SupabaseError | null }>
  functions: {
    invoke<T = unknown>(name: string, options?: { body?: unknown }): Promise<{ data: T | null; error: SupabaseError | null }>
  }
}

type SupabaseGlobal = Window & {
  supabase?: {
    createClient(
      url: string,
      key: string,
      options?: Record<string, unknown>,
    ): SupabaseClientLike
  }
}

const SUPABASE_JS_VERSION = '2.115.0'
const SUPABASE_SCRIPT_URL = `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@${SUPABASE_JS_VERSION}/dist/umd/supabase.js`
const SUPABASE_SCRIPT_MARKER = `looper-supabase-${SUPABASE_JS_VERSION}`

// Publishable Supabase project configuration is intentionally safe to ship in a browser bundle.
// Environment variables can override these values later without changing the application code.
const DEFAULT_SUPABASE_URL = 'https://kdjfdchzfemjpmaqpobn.supabase.co'
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Lu_EV3L6mSIzQzcB0fESsA_4bJcnT4T'

let clientPromise: Promise<SupabaseClientLike> | null = null

const config = () => ({
  url:
    (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ||
    DEFAULT_SUPABASE_URL,
  key:
    (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ||
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
    DEFAULT_SUPABASE_PUBLISHABLE_KEY,
})

export const isSupabaseConfigured = () => {
  const current = config()
  return Boolean(current.url && current.key)
}

const loadSupabaseScript = () =>
  new Promise<void>((resolve, reject) => {
    const globalWindow = window as SupabaseGlobal
    if (globalWindow.supabase?.createClient) {
      resolve()
      return
    }

    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-looper-supabase="${SUPABASE_SCRIPT_MARKER}"]`,
    )
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener(
        'error',
        () => reject(new Error('Could not load Looper account services.')),
        { once: true },
      )
      return
    }

    const script = document.createElement('script')
    script.src = SUPABASE_SCRIPT_URL
    script.async = true
    script.dataset.looperSupabase = SUPABASE_SCRIPT_MARKER
    script.addEventListener('load', () => resolve(), { once: true })
    script.addEventListener(
      'error',
      () => reject(new Error('Could not load Looper account services.')),
      { once: true },
    )
    document.head.appendChild(script)
  })

export const getSupabaseClient = async (): Promise<SupabaseClientLike> => {
  if (!isSupabaseConfigured()) {
    throw new Error('Looper account services are not configured.')
  }

  if (clientPromise) {
    return clientPromise
  }

  clientPromise = (async () => {
    await loadSupabaseScript()
    const globalWindow = window as SupabaseGlobal
    const createClient = globalWindow.supabase?.createClient
    if (!createClient) {
      throw new Error('Looper account services loaded without a Supabase client.')
    }

    const current = config()
    return createClient(current.url, current.key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // Looper handles implicit OAuth, confirmation, and recovery redirects explicitly.
        // Doing this deterministically avoids a startup race between URL detection and
        // the auth gate's first getUser() call on a fresh auth redirect.
        detectSessionInUrl: false,
        flowType: 'implicit',
      },
    })
  })()

  return clientPromise
}

const consumeImplicitAuthRedirect = async (client: SupabaseClientLike) => {
  if (!window.location.hash) {
    return
  }

  const params = new URLSearchParams(window.location.hash.slice(1))
  const authError = params.get('error_description') || params.get('error')
  if (authError) {
    throw new Error(authError)
  }

  const accessToken = params.get('access_token')
  const refreshToken = params.get('refresh_token')
  if (!accessToken && !refreshToken) {
    return
  }
  if (!accessToken || !refreshToken) {
    throw new Error('Looper received an incomplete authentication response. Please try again.')
  }

  const result = await client.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  })
  if (result.error) {
    throw new Error(result.error.message)
  }

  // Remove credentials from the address bar once Supabase has persisted them.
  window.history.replaceState(
    window.history.state,
    document.title,
    `${window.location.pathname}${window.location.search}`,
  )
}

/** The error with the service's status kept, so the sign-in screen can tell an outage from a real answer. */
const serviceError = (error: SupabaseError, status?: number) => {
  const failure = new Error(error.message) as Error & { status?: number }
  const known = status ?? (error as { status?: number }).status
  if (typeof known === 'number') failure.status = known
  return failure
}

export const getCurrentLooperUser = async () => {
  const client = await getSupabaseClient()
  await consumeImplicitAuthRedirect(client)

  const result = await client.auth.getUser()
  if (result.error) {
    // A brand-new visitor has no Supabase session yet. That is the normal
    // signed-out state, not an account-service failure.
    if (result.error.message.toLowerCase().includes('auth session missing')) {
      return null
    }
    throw serviceError(result.error)
  }
  return result.data.user
}

export const getAllowedUserRecord = async (
  user: LooperAuthUser,
): Promise<AllowedUserRecord | null> => {
  if (!user.email) {
    return null
  }

  const client = await getSupabaseClient()
  const result = await client
    .from<AllowedUserRecord>('allowed_users')
    .select('email, enabled, is_admin, display_name')
    .eq('email', user.email)
    .eq('enabled', true)
    .maybeSingle()

  if (result.error) {
    throw serviceError(result.error, (result as { status?: number }).status)
  }

  return result.data
}

const looperRootUrl = () => `${window.location.origin}/`

const passwordResetUrl = () => {
  const url = new URL('/', window.location.origin)
  url.searchParams.set('reset-password', '1')
  return url.toString()
}

export const signInLooperWithGoogle = async () => {
  const client = await getSupabaseClient()
  const result = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: looperRootUrl(),
    },
  })
  if (result.error) {
    throw new Error(result.error.message)
  }
}

export const signInLooperWithPassword = async (email: string, password: string) => {
  const client = await getSupabaseClient()
  const result = await client.auth.signInWithPassword({
    email,
    password,
  })
  if (result.error) {
    throw new Error(result.error.message)
  }
  return result.data
}

export const signUpLooperWithPassword = async (email: string, password: string) => {
  const client = await getSupabaseClient()
  const result = await client.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: looperRootUrl(),
    },
  })
  if (result.error) {
    throw new Error(result.error.message)
  }
  // For an email that already has a verified account, Supabase answers as if a
  // new one was created (so strangers can't probe for accounts) but sends no
  // email. The giveaway is an empty identities list. Without this the page
  // said "check your email" and nothing ever arrived.
  const identities = result.data.user?.identities
  return {
    user: result.data.user,
    requiresEmailConfirmation: !result.data.session,
    alreadyRegistered: !result.data.session && Array.isArray(identities) && identities.length === 0,
  }
}

/** Send the verification email again (Supabase allows one about every minute). */
export const resendLooperSignupEmail = async (email: string) => {
  const client = await getSupabaseClient()
  const result = await client.auth.resend({
    type: 'signup',
    email,
    options: { emailRedirectTo: looperRootUrl() },
  })
  if (result.error) {
    throw new Error(result.error.message)
  }
}

export const sendLooperPasswordReset = async (email: string) => {
  const client = await getSupabaseClient()
  const result = await client.auth.resetPasswordForEmail(email, {
    redirectTo: passwordResetUrl(),
  })
  if (result.error) {
    throw new Error(result.error.message)
  }
}

export const updateLooperPassword = async (password: string) => {
  const client = await getSupabaseClient()
  const result = await client.auth.updateUser({ password })
  if (result.error) {
    throw new Error(result.error.message)
  }
  return result.data.user
}

export const signOutLooper = async () => {
  const client = await getSupabaseClient()
  const result = await client.auth.signOut()
  if (result.error) {
    throw new Error(result.error.message)
  }
}

export const subscribeToLooperAuth = async (
  callback: (event: string, user: LooperAuthUser | null) => void,
) => {
  const client = await getSupabaseClient()
  const { data } = client.auth.onAuthStateChange((event, session) => {
    // A different account (or none) in this tab: forget the previous account's answer.
    if (gsproAccountMemo && gsproAccountMemo.id !== (session?.user.id ?? null)) {
      gsproAccountMemo = null
    }
    callback(event, session?.user ?? null)
  })
  return () => data.subscription.unsubscribe()
}

// ---- Has this account ever had GSPro connected (companion or folder)? ----
// Kept on the account, not in the browser, so the "install the companion" prompt
// follows a new player from the phone they verified on to their GSPro PC, and
// stops everywhere once any of their devices has connected.
const GSPRO_CONNECTED_METADATA_KEY = 'looper_gspro_connected_at'
let gsproAccountMemo: { id: string; email: string | null; connected: boolean } | null = null

/** null when there is no signed-in account to ask (or the check failed). */
export const readGsproConnectedOnAccount = async (): Promise<{ email: string | null; connected: boolean } | null> => {
  if (!isSupabaseConfigured()) return null
  if (gsproAccountMemo) return gsproAccountMemo
  try {
    const client = await getSupabaseClient()
    const result = await client.auth.getUser()
    const user = result.data.user
    if (result.error || !user) return null
    gsproAccountMemo = {
      id: user.id,
      email: user.email ?? null,
      connected: Boolean(user.user_metadata?.[GSPRO_CONNECTED_METADATA_KEY]),
    }
    return gsproAccountMemo
  } catch {
    return null
  }
}

/** Record, once, that this account has connected GSPro. Never throws. */
export const markGsproConnectedOnAccount = async () => {
  try {
    const account = await readGsproConnectedOnAccount()
    if (!account || account.connected) return
    const client = await getSupabaseClient()
    const result = await client.auth.updateUser({
      data: { [GSPRO_CONNECTED_METADATA_KEY]: new Date().toISOString() },
    })
    if (!result.error && gsproAccountMemo) gsproAccountMemo = { ...gsproAccountMemo, connected: true }
  } catch {
    // the prompt simply shows again next visit
  }
}

/** An AI assistant asking to sign this player in to The Looper (the /oauth/consent page). */
export const readOAuthRequest = async (authorizationId: string) => {
  const client = await getSupabaseClient()
  if (!client.auth.oauth) throw new Error('This version of Looper\'s sign-in can\'t connect assistants yet.')
  const result = await client.auth.oauth.getAuthorizationDetails(authorizationId, { skipBrowserRedirect: true })
  if (result.error || !result.data) throw new Error(result.error?.message ?? 'That sign-in request has expired. Start again from your assistant.')
  return result.data
}

/** The player's answer. Returns where to send the browser back to (the assistant). */
export const answerOAuthRequest = async (authorizationId: string, allow: boolean) => {
  const client = await getSupabaseClient()
  if (!client.auth.oauth) throw new Error('This version of Looper\'s sign-in can\'t connect assistants yet.')
  const result = allow
    ? await client.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
    : await client.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true })
  if (result.error || !result.data?.redirect_url) throw new Error(result.error?.message ?? 'That sign-in request has expired. Start again from your assistant.')
  return result.data.redirect_url
}
