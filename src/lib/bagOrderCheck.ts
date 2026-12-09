// A club's range number out of loft order (Brian, 9 Dec 2026). A sand wedge measured shorter than
// the lob wedge, or a 7 iron longer than the 6 iron, can't be the player's full swing: most often
// it's a run of half swings hit with that club picked. 3s Greenville player, 30 Nov: 5 range
// swings with SW picked, 46–65 yd at 51–61 mph, made his SW 52 yd; his LW is 88, and Live Caddie
// picked LW on 6 tees of 71–86 yd.
//
// Rule: a measured club shorter than the next club with more loft (or longer than the next club
// with less loft), within one family (woods, hybrids, irons and wedges). Against a club with no
// range number of its own, only by more than the gap between the two clubs (see below).
//
// Until the player answers, Live Caddie keeps the club on its starting-bag number, and the club
// doesn't move the rest of the bag. The card (BagQuestionCard) asks right after the range session,
// and on the Bag and Rounds pages: save the swings as their own shot (a shot variant for that club),
// keep the number ("Keep my number"), or skip, which leaves those swings out of the numbers.
import type { SavedSession, Shot } from '../types'
import { isShotSourceIncluded } from './historicalModel'
import type { QuickBagPrior } from './quickBag'
import type { MeasuredClub } from './quickBagRescale'
import { resolveShotVariantId, STOCK_SHOT_VARIANT_ID } from './shotVariants'

/** Clubs compared with each other: loft order is only certain inside a family. */
const FAMILIES: readonly (readonly string[])[] = [
  ['Driver', 'Mini Driver', '2W', '3W', '4W', '5W', '7W', '9W'],
  ['2H', '3H', '4H', '5H', '6H', '7H'],
  ['1i', '2i', '3i', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'AW', 'GW', 'SW', 'LW'],
]

export type OrderFlag = Readonly<{
  club: string
  /** The club's range number. */
  carryYds: number
  shots: number
  /** 'short': shorter than the next club with more loft; 'long': longer than the next club with less loft. */
  direction: 'short' | 'long'
  neighbor: string
  neighborYds: number
  /** What the starting bag says this club carries, when there is one. */
  startingYds: number | null
}>

/**
 * Measured clubs out of loft order with the club next to them in the bag. `measured`: range numbers
 * (lib/quickBagRescale MeasuredClub). The neighbor's number is its own range number when it has
 * one, else the starting bag's. When both clubs are measured, the one further from its starting-bag
 * number is flagged. Clubs the player kept ("Keep my number") are never flagged.
 */
export const bagOrderFlags = (
  prior: QuickBagPrior | null | undefined,
  measured: readonly MeasuredClub[],
  { includeKept = false }: { includeKept?: boolean } = {},
): OrderFlag[] => {
  if (!prior) return []
  const kept = new Set(includeKept ? [] : prior.input.rescale?.kept ?? [])
  const starting = new Map<string, number>(prior.clubs.map((club) => [club.club as string, club.carryYds]))
  const range = new Map<string, MeasuredClub>(measured.filter((club) => club.shots > 0 && club.carryYds > 0).map((club) => [club.club, club]))
  const numberOf = (club: string) => range.get(club)?.carryYds ?? starting.get(club) ?? null
  const offStarting = (club: string) => {
    const own = range.get(club)?.carryYds
    const start = starting.get(club)
    return own != null && start != null && start > 0 ? Math.abs(own / start - 1) : 0
  }

  const flags = new Map<string, OrderFlag>()
  for (const family of FAMILIES) {
    // The bag's clubs in this family, longest (least loft) first.
    const clubs = family.filter((club) => starting.has(club) || range.has(club))
    for (let i = 0; i < clubs.length - 1; i += 1) {
      const longer = clubs[i]
      const shorter = clubs[i + 1]
      const longerYds = numberOf(longer)
      const shorterYds = numberOf(shorter)
      if (longerYds == null || shorterYds == null || shorterYds <= longerYds) continue
      // Out of order. Which club's number is wrong?
      const candidates = [longer, shorter].filter((club) => range.has(club))
      if (candidates.length === 0) continue
      const club = candidates.length === 1
        ? candidates[0]
        : offStarting(longer) >= offStarting(shorter) ? longer : shorter
      if (kept.has(club) || flags.has(club)) continue
      const own = range.get(club)!
      const isLonger = club === longer
      const neighbor = isLonger ? shorter : longer
      // A starting-bag neighbor is only a guess, and it moves to keep the bag in order around the
      // clubs the player has hit (#288): a measured 6i at 160 beside a starting-bag 7i at 162 is the
      // starting bag's to fix. Past a starting-bag club by more than the gap between the two clubs
      // (more than a whole club), it's this number that's wrong: SW 52 beside a starting-bag LW 88.
      if (!range.has(neighbor)) {
        const gap = Math.abs((starting.get(club) ?? 0) - (starting.get(neighbor) ?? 0))
        if (shorterYds - longerYds <= gap) continue
      }
      flags.set(club, {
        club,
        carryYds: own.carryYds,
        shots: own.shots,
        direction: isLonger ? 'short' : 'long',
        neighbor,
        neighborYds: isLonger ? shorterYds : longerYds,
        startingYds: starting.get(club) ?? null,
      })
    }
  }
  return [...flags.values()]
}


/** The swings behind a flagged club's number: its Stock range swings still counted. */
export const isFlaggedSwing = (shot: Shot, club: string) =>
  shot.club === club && isShotSourceIncluded(shot) && resolveShotVariantId(shot.shotVariantId) === STOCK_SHOT_VARIANT_ID

export const flaggedSwingCount = (sessions: readonly SavedSession[], club: string) =>
  sessions.reduce((sum, session) => sum + session.shots.filter((shot) => isFlaggedSwing(shot, club)).length, 0)

const changeFlaggedSwings = (sessions: readonly SavedSession[], club: string, change: (shot: Shot) => Shot): SavedSession[] =>
  sessions.map((session) => session.shots.some((shot) => isFlaggedSwing(shot, club))
    ? { ...session, shots: session.shots.map((shot) => isFlaggedSwing(shot, club) ? change(shot) : shot) }
    : session)

/** "Save them as a shot": the swings move to the player's new shot for that club. */
export const moveFlaggedSwings = (sessions: readonly SavedSession[], club: string, variantId: string): SavedSession[] =>
  changeFlaggedSwings(sessions, club, (shot) => ({ ...shot, shotVariantId: variantId }))

/** "Skip": the swings stay in the history but no longer count toward any number. */
export const skipFlaggedSwings = (sessions: readonly SavedSession[], club: string): SavedSession[] =>
  changeFlaggedSwings(sessions, club, (shot) => ({ ...shot, included: false }))

const WEDGE_WORDS: Record<string, string> = {
  PW: 'pitching wedge', AW: 'approach wedge', GW: 'gap wedge', SW: 'sand wedge', LW: 'lob wedge',
  Driver: 'driver', 'Mini Driver': 'mini driver',
}

/** "sand wedge", "7 iron", "3 wood", "4 hybrid". */
export const clubInWords = (club: string): string => {
  if (WEDGE_WORDS[club]) return WEDGE_WORDS[club]
  const match = /^(\d)(i|W|H)$/.exec(club)
  if (!match) return club
  return `${match[1]} ${match[2] === 'i' ? 'iron' : match[2] === 'W' ? 'wood' : 'hybrid'}`
}

/** The player's shot for this club with this name, reusing one they already have. */
export const shotVariantFor = (
  existing: readonly { id: string; name: string; club?: string }[],
  club: string,
  name: string,
  newId: () => string,
): { variant: { id: string; name: string; club: string }; isNew: boolean } => {
  const wanted = name.trim()
  const same = existing.find((variant) => (variant.club == null || variant.club === club)
    && variant.name.trim().toLowerCase() === wanted.toLowerCase())
  return same
    ? { variant: { id: same.id, name: same.name, club: same.club ?? club }, isNew: false }
    : { variant: { id: newId(), name: wanted, club }, isNew: true }
}

/**
 * Clubs out of loft order, kept or not. A club the player kept ("No, that's my full swing") is used
 * for itself, but never moves the rest of the bag: his sand wedge at 52 mustn't pull his PW from
 * 130 to 98 (seen checking the card's exits, 9 Dec).
 */
export const outOfOrderClubs = (prior: QuickBagPrior | null | undefined, measured: readonly MeasuredClub[]): Set<string> =>
  new Set(bagOrderFlags(prior, measured, { includeKept: true }).map((flag) => flag.club))
