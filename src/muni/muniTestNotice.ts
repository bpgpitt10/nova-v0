/**
 * Muni Golf is live but still being tested (Brian, 13 Dec): a one-time note before the first Muni
 * round, with the address to write to. Shown when the player opens Live Caddie from Start a Round
 * beside Muni, or on Live Caddie if they went straight there. Once per browser.
 */
export const MUNI_TEST_EMAIL = 'thelooper.golf.admin@gmail.com'
const KEY = 'looper.muniTestNotice.v1'

export const muniTestNoticeSeen = (): boolean => {
  try {
    return window.localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export const markMuniTestNoticeSeen = () => {
  try {
    window.localStorage.setItem(KEY, '1')
  } catch {
    // Shown again next time.
  }
}
