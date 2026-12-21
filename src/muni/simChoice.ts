/**
 * EXPERIMENTAL (29 Nov 2026): which sim Live Caddie is beside. "Auto" follows what the companion
 * sees running; the player's pick in the header overrides it and is remembered in this browser.
 */
export type Sim = 'gspro' | 'muni' | 'other'
export type SimChoice = Sim | 'auto'

export const SIM_LABEL: Readonly<Record<Sim, string>> = { gspro: 'GSPro', muni: 'Muni Golf', other: 'Other sim' }
export const SIM_CHOICE_EVENT = 'looper:sim-choice'
const KEY = 'looper.sim-choice.v1'

export const loadSimChoice = (): SimChoice => {
  try {
    const stored = window.localStorage.getItem(KEY)
    return stored === 'gspro' || stored === 'muni' || stored === 'other' ? stored : 'auto'
  } catch {
    return 'auto'
  }
}

export const saveSimChoice = (choice: SimChoice) => {
  try {
    if (choice === 'auto') window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, choice)
  } catch {
    // The pick still holds for this page.
  }
  window.dispatchEvent(new CustomEvent(SIM_CHOICE_EVENT, { detail: { choice } }))
}

const LAST_SEEN_KEY = 'looper.sim-last-seen.v1'

/** The sim last seen running on its own on this PC (remembered in this browser). */
export const loadLastSimSeen = (): 'gspro' | 'muni' | null => {
  try {
    const stored = window.localStorage.getItem(LAST_SEEN_KEY)
    return stored === 'gspro' || stored === 'muni' ? stored : null
  } catch {
    return null
  }
}

/** Remember which sim is running, when exactly one is. */
export const noteSimSeen = (seen: Readonly<{ muniRunning: boolean; gsproRunning: boolean }>) => {
  const only = seen.muniRunning && !seen.gsproRunning ? 'muni' : seen.gsproRunning && !seen.muniRunning ? 'gspro' : null
  if (!only) return
  try {
    if (window.localStorage.getItem(LAST_SEEN_KEY) !== only) window.localStorage.setItem(LAST_SEEN_KEY, only)
  } catch {
    // Convenience only.
  }
}

/**
 * The sim in use: the player's pick, else whichever one is running (GSPro when both are), else the
 * one last seen running on this PC, else GSPro. The last-seen step (20 Dec): a Muni player who opened
 * Looper before Muni got told GSPro wasn't connected.
 */
export const resolveSim = (
  choice: SimChoice,
  seen: Readonly<{ muniRunning: boolean; gsproRunning: boolean; lastSeen?: 'gspro' | 'muni' | null }>,
): Sim => {
  if (choice !== 'auto') return choice
  if (seen.gsproRunning) return 'gspro'
  if (seen.muniRunning) return 'muni'
  return seen.lastSeen ?? 'gspro'
}

/**
 * Which sims a course can be played beside, worked out rather than tagged by hand (Brian, 8 Dec).
 * Muni builds any OpenStreetMap course itself, so Looper follows it there wherever Looper has a full
 * map with holes. A course known only from GSPro's own file, or loaded as a map area whose holes come
 * from GSPro, is GSPro only. Whether GSPro has a mapped course is the player's own GSPro library.
 */
export const courseWorksIn = (entry: Readonly<{ id: string; source?: string; packageKind?: string; packageStatus?: string }>)
  : Readonly<{ gspro: boolean; muni: boolean }> => ({
  gspro: true,
  muni: entry.source !== 'gspro-only' && entry.packageKind !== 'area' && entry.packageStatus === 'ready',
})
