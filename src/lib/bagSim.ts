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
import { shotForSim } from '../muni/muniFlight'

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

/** The GSPro / Muni Golf toggle: swings in both sims, or none in the one shown (see useBagSim). */
export const bagSimToggleShows = (counts: Record<BagSim, number>, shown: BagSim) =>
  (counts.gspro > 0 && counts.muni > 0) || counts[shown] === 0

/**
 * The bag the Bag pages show. `both`: the toggle shows. That's when the player has swings in both
 * sims, and also whenever the bag shown has none, so a player who picked an empty sim can always
 * get back (19 Dec: Muni picked with no Muni swings left no way back to GSPro).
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
    return { sim, both: bagSimToggleShows(counts, sim), pick: (next: BagSim) => saveBagSimChoice(next) }
  }, [choice, sessions, records])
}

/** Swings a club needs in a sim before that sim's own numbers are used for it. */
export const OWN_SIM_MIN_SWINGS = 5

/**
 * What Live Caddie plans from beside a sim: that sim's swings for each club that has enough of them,
 * and the other sim's swings for the clubs that don't (13 Dec: beside Muni with no Muni swings yet,
 * Looper had nothing to rank and gave no pick). One sim per club, never a mix within a club. The other
 * sim's swings are then carried the way this sim flies them (sessionsAsSim, 14 Dec).
 */
export const planningInputsForSim = <S extends SavedSession>(
  sessions: readonly S[],
  records: readonly RoundShotRecord[],
  sim: BagSim,
): { sessions: S[]; records: RoundShotRecord[]; borrowed: string[] } => {
  const other: BagSim = sim === 'muni' ? 'gspro' : 'muni'
  const own = sessionsForSim(sessions, sim)
  const ownRecords = recordsForSim(records, sim)
  const swings = new Map<string, number>()
  own.forEach((session) => session.shots.forEach((shot) => swings.set(shot.club, (swings.get(shot.club) ?? 0) + 1)))
  ownRecords.forEach((record) => {
    // A lock of Looper's own that doesn't look like the club isn't a swing with it.
    if (record.clubSource === 'armed' && record.club && !(record.lockedByLooper && record.lockFits === false)) swings.set(record.club, (swings.get(record.club) ?? 0) + 1)
  })
  const covered = (club: string | null | undefined) => club != null && (swings.get(club) ?? 0) >= OWN_SIM_MIN_SWINGS
  const borrowedSessions = sessionsForSim(sessions, other)
    .map((session) => ({ ...session, shots: session.shots.filter((shot) => !covered(shot.club)) }))
    .filter((session) => session.shots.length > 0)
  const borrowedRecords = recordsForSim(records, other).filter((record) => !covered(record.club))
  const ownOnly = (session: S) => ({ ...session, shots: session.shots.filter((shot) => covered(shot.club)) })
  const borrowed = [...new Set([...borrowedSessions.flatMap((s) => s.shots.map((shot) => shot.club)), ...borrowedRecords.map((r) => r.club).filter((c): c is string => !!c)])]
  return {
    sessions: [...own.map(ownOnly).filter((session) => session.shots.length > 0), ...borrowedSessions],
    records: [...ownRecords.filter((record) => covered(record.club)), ...borrowedRecords],
    borrowed,
  }
}

/**
 * Live Caddie has nothing to pick a club from: no starting bag, and no club with enough swings
 * (`planning` is what planningInputsForSim kept). 27 Dec: a new player with 9 range swings over 3 clubs
 * played 8 holes without a pick, and nothing told him why.
 */
export const noClubNumbers = (planning: readonly Pick<SavedSession, 'shots'>[], startingBag: unknown): boolean =>
  startingBag == null && !planning.some((session) => session.shots.length > 0)

/**
 * Swings borrowed from the other sim, carried the way `sim` flies them (muni/muniFlight, 14 Dec):
 * Muni carries soft shots and low-spin drives farther than GSPro and high-spin irons shorter. Sessions
 * from `sim` itself are returned untouched.
 */
export const sessionsAsSim = <S extends SavedSession>(sessions: readonly S[], sim: BagSim): S[] =>
  sessions.map((session) => (sessionSim(session) === sim
    ? session
    : { ...session, shots: session.shots.map((shot) => shotForSim(shot, sim)) }))
