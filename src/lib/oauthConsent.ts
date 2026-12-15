/**
 * Keeps an AI assistant's sign-in request across Looper's own sign-in (15 Dec 2026). The consent
 * page (/oauth/consent?authorization_id=…) sits behind the sign-in gate; signing in with Google
 * comes back to the home page, which would lose the request. So the request is noted on arrival
 * and, back on the home page within 10 minutes (Supabase's limit), the consent page is reopened.
 */
const KEY = 'looper.oauth-consent'
const FRESH_MS = 10 * 60 * 1000

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>
const store = (): Storage | null => { try { return window.sessionStorage } catch { return null } }

export const notePendingOAuthConsent = (search: string, nowMs = Date.now(), storage = store()) => {
  const id = new URLSearchParams(search).get('authorization_id')
  if (!id || !storage) return
  try { storage.setItem(KEY, JSON.stringify({ id, at: nowMs })) } catch { /* private mode */ }
}

export const pendingOAuthConsentPath = (nowMs = Date.now(), storage = store()): string | null => {
  if (!storage) return null
  try {
    const saved = JSON.parse(storage.getItem(KEY) ?? 'null') as { id?: unknown; at?: unknown } | null
    if (!saved || typeof saved.id !== 'string' || typeof saved.at !== 'number') return null
    if (nowMs - saved.at > FRESH_MS) { storage.removeItem(KEY); return null }
    return `/oauth/consent?authorization_id=${encodeURIComponent(saved.id)}`
  } catch {
    return null
  }
}

export const clearPendingOAuthConsent = (storage = store()) => {
  try { storage?.removeItem(KEY) } catch { /* private mode */ }
}
