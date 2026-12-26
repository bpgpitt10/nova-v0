/**
 * The launch pop-up (Brian, 26 Dec 2026: "a true pop up when someone comes to looper next time"): the four
 * big things, once per browser, on the front page or whichever of Live Caddie comes first. For a new one,
 * change LAUNCH_ID and the page's words.
 */
export const LAUNCH_ID = '2026-12-four-big-things'
const KEY = 'looper.launch-notice.seen.v1'

const storage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

/** True when it should open. Never without storage: it couldn't remember being closed. */
export const launchNoticeDue = (store: Pick<Storage, 'getItem'> | null = storage()): boolean => {
  if (!store) return false
  try {
    return store.getItem(KEY) !== LAUNCH_ID
  } catch {
    return false
  }
}

export const markLaunchNoticeSeen = (store: Pick<Storage, 'setItem'> | null = storage()) => {
  try {
    store?.setItem(KEY, LAUNCH_ID)
  } catch {
    // shown again next time; nothing else to do
  }
}

/** `?whatsnew=1` opens it any time. */
export const launchNoticeAsked = (): boolean => {
  try {
    return new URLSearchParams(window.location.search).get('whatsnew') === '1'
  } catch {
    return false
  }
}
