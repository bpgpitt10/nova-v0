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

/** The sim in use: the player's pick, else Muni when it is running and GSPro isn't, else GSPro. */
export const resolveSim = (choice: SimChoice, seen: Readonly<{ muniRunning: boolean; gsproRunning: boolean }>): Sim =>
  choice !== 'auto' ? choice : seen.muniRunning && !seen.gsproRunning ? 'muni' : 'gspro'
