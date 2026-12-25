import { ALL_RACK_CLUBS } from './rackClubs'

/**
 * The shot as a second opinion on the camera. After a swing, Looper already guesses the club from
 * the ball's speed, launch and spin against the player's own numbers. If that guess and the camera
 * agree, the camera's call is confirmed with nobody tapping anything; if the ball flew like a much
 * longer club than the camera says is in hand, the call is flagged.
 *
 * A soft swing looks like a full swing with a shorter club, so "shorter than the camera says" never
 * counts against the camera. Putts only ever confirm the putter (GSPro writes putt records for
 * gimmes and auto-putts that nobody swung at).
 */
export type ShotVerdict = {
  /** agrees: the shot fits the camera's club. differs: it flew like a longer club. no-club: a shot with nothing out. */
  verdict: 'agrees' | 'differs' | 'unsure' | 'no-club'
  /** The club the camera said. */
  club: string | null
  /** The club the shot looked like. */
  likely: string | null
  /** How sure the shot's own guess is, 0 to 1. */
  chance: number | null
}

export type ShotGuess = {
  predictedClub: string | null
  confidence: number | null
  alternatives: ReadonlyArray<{ club: string; probability: number }>
}

/** A club the shot's guess gives at least this chance still fits the shot. */
const FITS = 0.15
/** The shot has to be this sure of a longer club before it contradicts the camera. */
const SURE = 0.5

const place = (club: string) => ALL_RACK_CLUBS.indexOf(club)

export function judgeShot(camera: string | null, putt: boolean, guess: ShotGuess): ShotVerdict {
  const chance = guess.confidence == null ? null : Math.round(guess.confidence * 100) / 100
  if (putt) return { verdict: camera === 'Putter' ? 'agrees' : 'unsure', club: camera, likely: 'Putter', chance: null }
  const likely = guess.predictedClub
  if (!likely) return { verdict: 'unsure', club: camera, likely: null, chance: null }
  if (!camera) return { verdict: 'no-club', club: null, likely, chance }
  // A full shot with the putter out: the camera has the wrong club.
  if (camera === 'Putter') return { verdict: (guess.confidence ?? 0) >= SURE ? 'differs' : 'unsure', club: camera, likely, chance }
  if (camera === likely) return { verdict: 'agrees', club: camera, likely, chance }
  if (guess.alternatives.some((a) => a.club === camera && a.probability >= FITS)) return { verdict: 'agrees', club: camera, likely, chance }
  const longerBy = place(camera) - place(likely)
  if (place(camera) >= 0 && place(likely) >= 0 && longerBy >= 2 && (guess.confidence ?? 0) >= SURE) return { verdict: 'differs', club: camera, likely, chance }
  return { verdict: 'unsure', club: camera, likely, chance }
}

/** Which clubs the camera had in hand, and when. */
export type Hold = { club: string; from: number; until: number | null; /** A shot has already been put down to this pull. */ checked?: boolean }

/**
 * The pulls a shot that has just shown up could belong to: the club in hand now, or one put back in
 * the last half minute that hasn't had a shot put down to it yet (one pull, one shot, once it's back).
 */
export function holdsForShot(holds: readonly Hold[], now: number, recentMs = 30_000): Hold[] {
  const out: Hold[] = []
  for (let i = holds.length - 1; i >= 0; i -= 1) {
    const h = holds[i]
    const open = h.until == null
    if ((open || (now - h.until! <= recentMs && !h.checked)) && !out.some((o) => o.club === h.club)) out.push(h)
  }
  return out
}

const RANK: Record<ShotVerdict['verdict'], number> = { agrees: 3, unsure: 2, differs: 1, 'no-club': 0 }

/**
 * The ball can still be rolling when the player has already swapped clubs, so the shot is checked
 * against each club that could have hit it and the best fit wins. If none fits, the earliest one
 * (the club held before the swap) takes the flag.
 */
export function judgeAgainst(candidates: readonly Hold[], putt: boolean, guess: ShotGuess): ShotVerdict {
  if (!candidates.length) return judgeShot(null, putt, guess)
  const verdicts = candidates.map((c) => judgeShot(c.club, putt, guess))
  const best = Math.max(...verdicts.map((v) => RANK[v.verdict]))
  const at = best === RANK.differs ? verdicts.map((v) => RANK[v.verdict]).lastIndexOf(best) : verdicts.findIndex((v) => RANK[v.verdict] === best)
  if (verdicts[at].verdict !== 'unsure') candidates[at].checked = true
  return verdicts[at]
}

/** Keep the record of holds up to date from what the phone says is in hand. */
export function noteHold(holds: Hold[], inHand: string | null, now: number): Hold[] {
  const last = holds[holds.length - 1]
  if (last && last.until == null) {
    if (last.club === inHand) return holds
    last.until = now
  }
  if (inHand) holds.push({ club: inHand, from: now, until: null })
  return holds.length > 12 ? holds.slice(-12) : holds
}
