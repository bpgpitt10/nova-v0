/**
 * Pureplay round capture is off on thelooper.golf until it has worked on a real Pureplay PC (Brian,
 * 13 Dec). It is on everywhere else (previews, local), and on the live site only for a browser that
 * opened a page with `?pureplay=1` once (`?pureplay=0` turns it back off).
 */
const KEY = 'looper.pureplay.v1'

export const isPureplayEnabled = (): boolean => {
  if (typeof window === 'undefined') return false
  try {
    const asked = new URLSearchParams(window.location.search).get('pureplay')
    if (asked === '1') window.localStorage.setItem(KEY, '1')
    if (asked === '0') window.localStorage.removeItem(KEY)
    if (window.localStorage.getItem(KEY) === '1') return true
  } catch {
    // Storage off: by the site alone.
  }
  return !/(^|\.)thelooper\.golf$/i.test(window.location.hostname)
}
