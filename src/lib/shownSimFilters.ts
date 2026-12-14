import { isPureplayEnabled } from '../pureplay/pureplayEnabled'
import { SIM_FILTERS, type SimFilter } from './roundSim'

/**
 * The sim choices a player sees. Pureplay is left out while it is switched off on the live site
 * (Brian, 14 Dec: "don't want to confuse people"); it comes back wherever Pureplay is on.
 */
export const shownSimFilters = (): readonly (readonly [SimFilter, string])[] =>
  isPureplayEnabled() ? SIM_FILTERS : SIM_FILTERS.filter(([id]) => id !== 'pureplay')
