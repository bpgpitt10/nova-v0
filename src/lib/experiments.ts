/**
 * Things being tested by a few players before everyone gets them (Brian, 23 Dec: "send the link to one
 * tester without going fully live"). Off on thelooper.golf, except for a browser that opened a page with
 * its link once (`?coursepractice=1`; `=0` turns it back off). On everywhere else (previews, local, tests).
 *
 * Multiplayer is open to everyone, tagged Experimental (Brian, 26 Dec). `?multiplayer=0` still turns it off
 * in one browser, and `?multiplayer=1` back on. To close it for everyone: empty OPEN.
 */
type Experiment = 'multiplayer' | 'practice'

/** On for everyone, thelooper.golf included. */
const OPEN: ReadonlySet<Experiment> = new Set<Experiment>(['multiplayer', 'practice'])

const PARAM: Record<Experiment, string> = { multiplayer: 'multiplayer', practice: 'coursepractice' }
const keyOf = (name: Experiment) => `looper.experiment.${name}.v1`
const isLiveSite = () => /(^|\.)thelooper\.golf$/i.test(window.location?.hostname ?? '')

// Read on every poll of GSPro's files: the answer is kept, and asked again only when the address changes.
const known = new Map<Experiment, { search: string; on: boolean }>()

const isOn = (name: Experiment): boolean => {
  if (typeof window === 'undefined') return true
  const search = window.location?.search ?? ''
  const before = known.get(name)
  if (before && before.search === search) return before.on
  let on = OPEN.has(name) || !isLiveSite()
  try {
    const asked = new URLSearchParams(search).get(PARAM[name])
    if (asked === '1' || asked === '0') window.localStorage.setItem(keyOf(name), asked)
    const kept = window.localStorage.getItem(keyOf(name))
    if (kept === '1') on = true
    if (kept === '0') on = false
  } catch {
    // Storage off: by the site alone.
  }
  known.set(name, { search, on })
  return on
}

/** Others in the round: the lineup, whose turn it is, linked players' picks and shots. */
export const multiplayerOn = () => isOn('multiplayer')
/**
 * GSPro's yards on every course, a clear shot beside a tree (#451), and the note about what's new: they
 * change picks for everyone, so they went to the same testers first and open with multiplayer.
 */
export const newPicksOn = () => isOn('multiplayer')
/** Live Caddie in GSPro's On Course Practice. Its yardage and hole before a swing need companion 1.4.0. */
export const coursePracticeOn = () => isOn('practice')

/** Tests only. */
export const __forgetExperimentsForTests = () => known.clear()
