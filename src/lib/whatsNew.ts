/**
 * A short "what's new" note, shown once to returning players when something they'd otherwise miss
 * ships (Brian, 7 Dec: the Simple | Details toggle and voice). To show a new one, change `id` and
 * the page's wording; everyone who has played before sees it once more.
 *
 * "Once" is per browser: the sim PC and a laptop each show it once.
 */
/**
 * 7 Dec 2026: Simple view, voice, faster picks, Your game. The speed line is from Looper's own saved
 * timings (shot landing to pick on screen, all players): about 20 s on 1 to 4 Dec, about 10 s since.
 */
/** 8 Dec 2026: course shots count toward club numbers when the club is locked in (course-shots plan, step 1). */
/**
 * 14 Dec 2026: "Arm your club before every swing" (Brian: a first-time player armed 4 of 59 shots).
 * Shown to everyone, new players included, so the page passes hasPlayedBefore = true.
 */
export const WHATS_NEW_ID = '2026-12-14-arm-your-club'
const SEEN_KEY = 'looper.whats-new.seen.v1'

const storage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

/**
 * Whether to show the note: not seen yet, and this browser has played a round before. A new
 * player has enough to take in on their first visit, and nothing here is "new" to them.
 */
export const shouldShowWhatsNew = (hasPlayedBefore: boolean, store: Pick<Storage, 'getItem'> | null = storage()): boolean => {
  if (!store || !hasPlayedBefore) return false
  try {
    return store.getItem(SEEN_KEY) !== WHATS_NEW_ID
  } catch {
    return false
  }
}

export const markWhatsNewSeen = (store: Pick<Storage, 'setItem'> | null = storage()) => {
  try {
    store?.setItem(SEEN_KEY, WHATS_NEW_ID)
  } catch {
    // shown again next time; nothing else to do
  }
}
