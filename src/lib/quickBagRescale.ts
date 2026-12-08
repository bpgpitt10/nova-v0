/**
 * The starting bag against what the player really hits (1 Dec 2026).
 *
 * The starting bag is gapped from three carries typed at signup. Once a club has range shots of
 * its own it uses those, but the clubs the player hasn't hit stay on the signup guess for good,
 * even when every measured club says they hit it shorter or longer (30 Nov: said Driver 240, hit
 * 214; a measured 6i at 160 beside a starting-bag 5i at 185).
 *
 * So the measured clubs are compared with what the starting bag expected of them:
 *   - one club clearly off: ask the player ("Your 6 iron is carrying 160, not the 172 we expected.
 *     Adjust the rest of your starting bag to match?");
 *   - three or more clubs off the same way: seen enough, the rest of the bag follows the data
 *     without asking (Brian: "at some point we just say we've seen enough range information").
 *
 * Adjusting moves only clubs still on the starting bag, by the share the measured clubs around
 * them are off. Measured clubs are never changed, and neither is a carry typed for one club.
 */
import type { Club } from './bagConfig'
import type { QuickBagClubPrior, QuickBagPrior } from './quickBag'

/** A club counts as measured from this many stock range shots (when its carry is all range data). */
export const RESCALE_MIN_SHOTS = 5
/** One measured club this far from the starting bag's carry is worth asking about. */
export const RESCALE_ASK_YDS = 8
/** This many measured clubs, each at least RESCALE_AUTO_YDS off the same way: no need to ask. */
export const RESCALE_AUTO_CLUBS = 3
export const RESCALE_AUTO_YDS = 5
/** Nobody's whole bag is more than this far from the signup guess; beyond it the data is suspect. */
const MIN_RATIO = 0.75
const MAX_RATIO = 1.25

/**
 * A club whose range shots are scattered (a few of them poor: the stock number already leaves out
 * what the mishit check catches, from ball speed, launch and spin, but with few shots it can't call
 * them yet) needs more shots before it says anything about the bag (Brian, 1 Dec: "one shot
 * shouldn't move it").
 */
export const RESCALE_SCATTERED_SHARE = 0.1
export const RESCALE_SCATTERED_MIN_SHOTS = 10

export type MeasuredClub = Readonly<{ club: string; carryYds: number; shots: number; carrySigmaYds?: number | null }>
export type BagEvidenceClub = Readonly<{ club: string; expectedYds: number; measuredYds: number; diffYds: number; ratio: number; shots: number }>
export type BagEvidence = Readonly<{
  /** Every measured club the starting bag also covers, longest first. */
  clubs: readonly BagEvidenceClub[]
  /** The ones far enough off to ask about. */
  off: readonly BagEvidenceClub[]
  verdict: 'none' | 'ask' | 'auto'
}>
export type BagRescaleChoice = Readonly<{ choice: 'adjust' | 'leave'; clubs: readonly string[]; at: string }>

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export const bagEvidence = (prior: QuickBagPrior | null | undefined, measured: readonly MeasuredClub[]): BagEvidence => {
  if (!prior) return { clubs: [], off: [], verdict: 'none' }
  const clubs: BagEvidenceClub[] = []
  for (const m of measured) {
    if (m.shots < RESCALE_MIN_SHOTS || !finite(m.carryYds) || m.carryYds <= 0) continue
    const scattered = finite(m.carrySigmaYds) && m.carrySigmaYds > m.carryYds * RESCALE_SCATTERED_SHARE
    if (scattered && m.shots < RESCALE_SCATTERED_MIN_SHOTS) continue
    const expected = prior.clubs.find((c) => c.club === m.club)?.carryYds
    if (!finite(expected) || expected <= 0) continue
    clubs.push({ club: m.club, expectedYds: expected, measuredYds: m.carryYds, diffYds: m.carryYds - expected, ratio: m.carryYds / expected, shots: m.shots })
  }
  clubs.sort((a, b) => b.expectedYds - a.expectedYds)
  const off = clubs.filter((c) => Math.abs(c.diffYds) >= RESCALE_ASK_YDS)
  const leaning = clubs.filter((c) => Math.abs(c.diffYds) >= RESCALE_AUTO_YDS)
  const oneWay = leaning.length > 0 && leaning.every((c) => Math.sign(c.diffYds) === Math.sign(leaning[0].diffYds))
  const verdict = leaning.length >= RESCALE_AUTO_CLUBS && oneWay ? 'auto' : off.length > 0 ? 'ask' : 'none'
  return { clubs, off, verdict }
}

/** Does the rest of the starting bag follow the measured clubs? */
export const rescaleApplies = (evidence: BagEvidence, choice: BagRescaleChoice | null | undefined): boolean =>
  evidence.verdict === 'auto' || (evidence.verdict === 'ask' && choice?.choice === 'adjust')

/** Is there a question to put to the player (one they haven't answered for these clubs)? */
export const rescaleQuestion = (evidence: BagEvidence, choice: BagRescaleChoice | null | undefined): boolean =>
  evidence.verdict === 'ask' && evidence.off.some((c) => !(choice?.clubs ?? []).includes(c.club))

/**
 * Beyond the longest or shortest measured club, clubs follow it only nearby: in full within this many
 * starting-bag yards, fading to not at all by FOLLOW_NONE_YDS (Brian, 8 Dec: a Driver 20 yd short is
 * often swing speed or strike, and shouldn't pull the wedges down; it moves the 3W and the hybrids).
 */
export const FOLLOW_FULL_YDS = 30
export const FOLLOW_NONE_YDS = 60

const fadedBeyond = (ratio: number, yardsBeyond: number) => {
  const weight = yardsBeyond <= FOLLOW_FULL_YDS ? 1
    : yardsBeyond >= FOLLOW_NONE_YDS ? 0
      : (FOLLOW_NONE_YDS - yardsBeyond) / (FOLLOW_NONE_YDS - FOLLOW_FULL_YDS)
  return 1 + (ratio - 1) * weight
}

/**
 * How far off the starting bag is at a carry: the measured clubs either side, blended by how
 * close each is (in starting-bag yards); beyond the longest or shortest measured club, that club's,
 * fading out with distance from it.
 */
export const rescaleRatioAt = (evidence: BagEvidence, expectedYds: number): number => {
  const known = evidence.clubs
  if (known.length === 0) return 1
  const clamp = (ratio: number) => Math.max(MIN_RATIO, Math.min(MAX_RATIO, ratio))
  if (expectedYds >= known[0].expectedYds) return fadedBeyond(clamp(known[0].ratio), expectedYds - known[0].expectedYds)
  const last = known[known.length - 1]
  if (expectedYds <= last.expectedYds) return fadedBeyond(clamp(last.ratio), last.expectedYds - expectedYds)
  for (let i = 0; i < known.length - 1; i += 1) {
    const longer = known[i], shorter = known[i + 1]
    if (expectedYds <= longer.expectedYds && expectedYds >= shorter.expectedYds) {
      const span = longer.expectedYds - shorter.expectedYds
      const t = span > 0 ? (expectedYds - shorter.expectedYds) / span : 0.5
      return clamp(shorter.ratio + (longer.ratio - shorter.ratio) * t)
    }
  }
  return 1
}

const validTyped = (typed: number | undefined): boolean => typed != null && Number.isFinite(typed) && typed >= 20 && typed <= 350

/** Clubs the adjustment may move: not measured, and no carry typed for that club alone. */
export const rescalableClubs = (prior: QuickBagPrior, evidence: BagEvidence): Club[] => {
  const overrides = prior.input.carryOverrides ?? {}
  const measured = new Set(evidence.clubs.map((c) => c.club))
  return prior.clubs.filter((c) => !measured.has(c.club) && !validTyped(overrides[c.club])).map((c) => c.club)
}

const scaled = (club: QuickBagClubPrior, ratio: number): QuickBagClubPrior => ({
  ...club,
  carryYds: club.carryYds * ratio,
  totalYds: club.totalYds * ratio,
  carrySigmaYds: club.carrySigmaYds * ratio,
  totalSigmaYds: club.totalSigmaYds * ratio,
  // A shorter or longer club at the same launch is a slower or faster ball, near enough in proportion.
  launch: { ...club.launch, ballSpeedMph: club.launch.ballSpeedMph * ratio },
})

/** The starting bag with its unmeasured clubs moved to follow the measured ones; and what moved. */
export const rescaleQuickBagPrior = (prior: QuickBagPrior, evidence: BagEvidence): { prior: QuickBagPrior; ratios: Record<string, number> } => {
  const movable = new Set<string>(rescalableClubs(prior, evidence))
  const ratios: Record<string, number> = {}
  const clubs = prior.clubs.map((club) => {
    if (!movable.has(club.club)) return club
    const ratio = rescaleRatioAt(evidence, club.carryYds)
    if (Math.abs(ratio - 1) < 0.005) return club
    ratios[club.club] = ratio
    return scaled(club, ratio)
  })
  return { prior: { ...prior, clubs }, ratios }
}

/** Before and after for the clubs that would move, longest first: what the pop-up shows. */
export const rescalePreview = (prior: QuickBagPrior, evidence: BagEvidence): { club: string; fromYds: number; toYds: number }[] => {
  const { prior: after, ratios } = rescaleQuickBagPrior(prior, evidence)
  return prior.clubs
    .filter((club) => ratios[club.club] != null)
    .map((club) => ({ club: club.club as string, fromYds: Math.round(club.carryYds), toYds: Math.round(after.clubs.find((c) => c.club === club.club)!.carryYds) }))
    .filter((row) => row.fromYds !== row.toYds)
    .sort((a, b) => b.fromYds - a.fromYds)
}
