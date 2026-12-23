import { SIM_FILTERS, type SimFilter } from './roundSim'

/**
 * The sim choices a player sees. Pureplay is left out everywhere, previews and test browsers too,
 * until how its rounds are stored is settled (Brian, 22 Dec). Before that it was only hidden on the
 * live site (14 Dec: "don't want to confuse people"). Pureplay rounds still show under "All sims".
 */
export const shownSimFilters = (): readonly (readonly [SimFilter, string])[] =>
  SIM_FILTERS.filter(([id]) => id !== 'pureplay')
