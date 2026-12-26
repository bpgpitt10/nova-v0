import { launchNoticeDue, markLaunchNoticeSeen } from './launchNotice'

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
 * Shown to everyone, new players included.
 */
export const ARM_NOTE_ID = '2026-12-14-arm-your-club'
/** Notes since, all replaced by the launch pop-up (lib/launchNotice): whoever closed one has seen arming too. */
const AFTER_ARMING = ['2026-12-23-every-shot', '2026-12-26-multiplayer']
const SEEN_KEY = 'looper.whats-new.seen.v1'

export type WhatsNewNote = 'arm' | 'new'

const storage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

/**
 * The note to show in Live Caddie, if any. Arming comes first: a browser that has never shown it (a new
 * player) gets that one. Then the launch pop-up, for whoever hasn't met it on the front page. Never two in a row.
 */
export const whatsNewNote = (store: Pick<Storage, 'getItem'> | null = storage()): WhatsNewNote | null => {
  if (!store) return null
  try {
    const seen = store.getItem(SEEN_KEY)
    if (seen !== ARM_NOTE_ID && !AFTER_ARMING.includes(seen ?? '')) return 'arm'
    return launchNoticeDue(store) ? 'new' : null
  } catch {
    return null
  }
}

export const markWhatsNewSeen = (note: WhatsNewNote, store: Pick<Storage, 'setItem'> | null = storage()) => {
  if (note === 'new') { markLaunchNoticeSeen(store); return }
  try {
    store?.setItem(SEEN_KEY, ARM_NOTE_ID)
  } catch {
    // shown again next time; nothing else to do
  }
}
