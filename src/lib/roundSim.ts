// Which sim a round was played in, and the GSPro / Muni / both choice on Rounds, Your game and
// Putting (Brian, 8 Dec: save and tag everything; filter by sim). Muni rounds carry a muni: course
// key (muniRounds.ts); every other round is GSPro's.
import { isMuniCourseKey } from '../muni/muniRounds'

export type RoundSim = 'gspro' | 'muni'
export type SimFilter = 'all' | RoundSim

export const SIM_FILTERS: readonly (readonly [SimFilter, string])[] = [['all', 'All sims'], ['gspro', 'GSPro'], ['muni', 'Muni']]

export const roundSim = (round: { courseKey: string | null }): RoundSim => (isMuniCourseKey(round.courseKey) ? 'muni' : 'gspro')

export const roundsForSim = <T extends { courseKey: string | null }>(rounds: readonly T[], filter: SimFilter): T[] =>
  filter === 'all' ? [...rounds] : rounds.filter((round) => roundSim(round) === filter)

/** The choice is shown only to players with rounds in both sims. */
export const playsBothSims = (rounds: readonly { courseKey: string | null }[]) => {
  let gspro = false
  let muni = false
  for (const round of rounds) {
    if (roundSim(round) === 'muni') muni = true
    else gspro = true
    if (gspro && muni) return true
  }
  return false
}
