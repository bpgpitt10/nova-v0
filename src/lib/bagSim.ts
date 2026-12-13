/**
 * One bag per sim (Brian, 13 Dec 2026): GSPro and Muni Golf fly the ball differently (about 5% either
 * way with spin), so a bag is built from one sim's swings only, range and course alike. A player who
 * only plays Muni gets a Muni bag that works the way a GSPro bag does; a player who plays both gets
 * both, with a toggle on the Bag.
 *
 * - Range sessions: Muni when the session was a Muni range session (`metadata.source`), else GSPro.
 * - Course swings: the round's sim. Pureplay never builds a bag (its terms, 3.2).
 * - Which bag shows: the player's pick on the Bag (kept in this browser), else the sim with more swings.
 *   Live Caddie always uses the bag of the sim it is beside.
 */
import { useEffect, useMemo, useState } from 'react'
import type { RoundShotRecord } from './roundHistory'
import type { SavedSession } from '../types'

export type BagSim = 'gspro' | 'muni'
export type BagSimChoice = BagSim | 'auto'

export const BAG_SIM_LABEL: Readonly<Record<BagSim, string>> = { gspro: 'GSPro', muni: 'Muni Golf' }
export const BAG_SIM_EVENT = 'looper:bag-sim'
const KEY = 'looper.bag-sim.v1'

export const sessionSim = (session: Pick<SavedSession, 'metadata'>): BagSim =>
  session.metadata?.source === 'muni' ? 'muni' : 'gspro'

export const sessionsForSim = <T extends Pick<SavedSession, 'metadata'>>(sessions: readonly T[], sim: BagSim): T[] =>
  sessions.filter((session) => sessionSim(session) === sim)

export const recordsForSim = (records: readonly RoundShotRecord[], sim: BagSim): RoundShotRecord[] =>
  records.filter((record) => (record.sim === 'muni' ? 'muni' : record.sim === 'pureplay' ? null : 'gspro') === sim)

/** Swings each sim has: range shots plus course shots with an armed club. */
export const swingsBySim = (sessions: readonly SavedSession[], records: readonly RoundShotRecord[]) => {
  const counts: Record<BagSim, number> = { gspro: 0, muni: 0 }
  sessions.forEach((session) => { counts[sessionSim(session)] += session.shots.length })
  records.forEach((record) => {
    if (record.clubSource !== 'armed' || record.sim === 'pureplay') return
    counts[record.sim === 'muni' ? 'muni' : 'gspro'] += 1
  })
  return counts
}

/** The sim with more swings; GSPro on a tie or with none. */
export const mainBagSim = (sessions: readonly SavedSession[], records: readonly RoundShotRecord[]): BagSim => {
  const counts = swingsBySim(sessions, records)
  return counts.muni > counts.gspro ? 'muni' : 'gspro'
}

export const loadBagSimChoice = (): BagSimChoice => {
  try {
    const stored = window.localStorage.getItem(KEY)
    return stored === 'gspro' || stored === 'muni' ? stored : 'auto'
  } catch {
    return 'auto'
  }
}

export const saveBagSimChoice = (choice: BagSimChoice) => {
  try {
    if (choice === 'auto') window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, choice)
  } catch {
    // Holds for this page.
  }
  window.dispatchEvent(new CustomEvent(BAG_SIM_EVENT, { detail: { choice } }))
}

/**
 * The bag the Bag pages show. `both`: the player has swings in both sims (the toggle shows only then).
 */
export const useBagSim = (sessions: readonly SavedSession[], records: readonly RoundShotRecord[]) => {
  const [choice, setChoice] = useState<BagSimChoice>(() => (typeof window === 'undefined' ? 'auto' : loadBagSimChoice()))
  useEffect(() => {
    const onChange = () => setChoice(loadBagSimChoice())
    window.addEventListener(BAG_SIM_EVENT, onChange)
    return () => window.removeEventListener(BAG_SIM_EVENT, onChange)
  }, [])
  return useMemo(() => {
    const counts = swingsBySim(sessions, records)
    const sim: BagSim = choice === 'auto' ? (counts.muni > counts.gspro ? 'muni' : 'gspro') : choice
    return { sim, both: counts.gspro > 0 && counts.muni > 0, pick: (next: BagSim) => saveBagSimChoice(next) }
  }, [choice, sessions, records])
}
