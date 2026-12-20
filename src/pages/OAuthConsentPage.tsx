import { useEffect, useState } from 'react'
import { answerOAuthRequest, getCurrentLooperUser, readOAuthRequest, type OAuthAuthorizationDetails } from '../cloud/supabaseClient'
import looperLogoWhite from '../assets/LooperLogo.webp'
import { clearPendingOAuthConsent } from '../lib/oauthConsent'
import './FaqPage.css'
import './YourDataPage.css'

/**
 * "Let Claude read your Looper golf data?" (15 Dec 2026). An AI assistant (Claude, Gemini, ChatGPT)
 * sends the player here through Supabase's OAuth server. The player is already signed in (the
 * sign-in gate sits around this page). Allowing gives the assistant read-only access to their own
 * data through the connector (api/mcp.js, data_api_me); they can turn it off in the assistant.
 */
const assistantName = (details: OAuthAuthorizationDetails | null) =>
  details?.client?.name || details?.client?.client_name || 'An AI assistant'

export default function OAuthConsentPage() {
  const authorizationId = new URLSearchParams(window.location.search).get('authorization_id')
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null)
  const [email, setEmail] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(authorizationId ? null : 'This page opens from your AI assistant when it asks to connect to The Looper.')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!authorizationId) return
    let cancelled = false
    void (async () => {
      try {
        const [request, user] = await Promise.all([readOAuthRequest(authorizationId), getCurrentLooperUser()])
        if (cancelled) return
        clearPendingOAuthConsent()
        // Already allowed before: straight back to the assistant.
        if (request.redirect_url && !request.authorization_id) {
          window.location.replace(request.redirect_url)
          return
        }
        setDetails(request)
        setEmail(user?.email ?? null)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => { cancelled = true }
  }, [authorizationId])

  const answer = async (allow: boolean) => {
    if (!authorizationId) return
    setBusy(true)
    try {
      window.location.assign(await answerOAuthRequest(authorizationId, allow))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const name = assistantName(details)
  return (
    <main className="faq-page your-data-page">
      <div className="faq-shell your-data">
      <header className="faq-header">
        <a aria-label="Go to Looper home" href="/looper"><img alt="The Looper" src={looperLogoWhite} /></a>
        <div>
          <h1>Connect {details ? name : 'your assistant'}</h1>
          <p>Read-only access to your own golf data.</p>
        </div>
      </header>
      <section className="your-data-card">
        {error ? <p className="your-data-note">{error}</p> : null}
        {!error && !details ? <p className="your-data-dim">Checking the request…</p> : null}
        {details ? (
          <>
            <h2>{name} wants to read your golf data</h2>
            <p>It will be able to read, for {email ?? 'your account'} only:</p>
            <ul>
              <li>your rounds and their scores, every course shot and putt</li>
              <li>your range sessions and your bag</li>
              <li>Live Caddie's picks and what you hit</li>
            </ul>
            <p>It can't change or delete anything, and it can't see anyone else's data. You can disconnect it any time in {name}'s settings.</p>
            <div className="your-data-row">
              <button disabled={busy} onClick={() => void answer(true)} type="button">Allow</button>
              <button className="your-data-secondary" disabled={busy} onClick={() => void answer(false)} type="button">Don't allow</button>
            </div>
          </>
        ) : null}
      </section>
      </div>
    </main>
  )
}
