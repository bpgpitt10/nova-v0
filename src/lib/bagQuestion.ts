// "Use real course shots", step 2 (Brian, 8 Dec 2026; project doc course-shots-plan-2026-12-08), with
// the 1 Dec bag-adjust pop-up folded in: ONE question about the starting bag, asked on the Bag and
// Rounds pages (never a pop-up on any page, never mid-round), from range and course shots together.
//
//   "Your 3 wood is carrying 211 (on the course), not the 223 in your starting bag.
//    Use it, and move your other untested clubs to match?"
//
// Range swings reach Live Caddie through the profile set and move the untested clubs there (the
// 1 Dec rule). Course numbers don't reach Live Caddie that way, so when a course number is part of
// the answer, "Use these numbers" writes them into the starting bag as typed numbers: the club's own
// course carry, and the untested clubs that follow it. The numbers it replaced are kept, so
// "Put it back" restores them.
import { COURSE_SHOTS_TO_ASK, type CourseClubNumber } from './courseClubNumbers'
import type { QuickBagInput, QuickBagPrior } from './quickBag'
import { bagEvidence, rescalePreview, rescaleQuestion, RESCALE_MIN_SHOTS, type BagEvidence, type BagEvidenceClub, type MeasuredClub } from './quickBagRescale'

export type BagQuestionSource = 'range' | 'course'
export type BagQuestionClub = BagEvidenceClub & Readonly<{ source: BagQuestionSource }>
export type BagMove = Readonly<{ club: string; fromYds: number; toYds: number; source: BagQuestionSource | 'follows' }>

export type BagQuestion = Readonly<{
  /** The clubs that are off, furthest first. */
  off: readonly BagQuestionClub[]
  /** What "Use these numbers" changes, longest club first. */
  moves: readonly BagMove[]
  /** True when a course number is part of it: the answer is written into the bag as typed numbers. */
  writesNumbers: boolean
  evidence: BagEvidence
}>

/**
 * Starting-bag clubs (no range number of their own) with enough full course swings: course shots
 * count the same as range swings (Brian, 8 Dec). A wood's or hybrid's number off the ground is the
 * one used; its tee number is for tee shots, which come later.
 */
export const courseMeasuredClubs = (
  prior: QuickBagPrior,
  courseNumbers: ReadonlyMap<string, CourseClubNumber>,
  rangeMeasured: readonly MeasuredClub[],
): MeasuredClub[] => {
  const onRange = new Set(rangeMeasured.filter((club) => club.shots >= RESCALE_MIN_SHOTS).map((club) => club.club))
  const kept = new Set(prior.input.rescale?.kept ?? [])
  return prior.clubs.flatMap((clubPrior) => {
    const course = courseNumbers.get(clubPrior.club)
    if (onRange.has(clubPrior.club) || kept.has(clubPrior.club) || !course || course.carryYds == null || course.shots < Math.max(COURSE_SHOTS_TO_ASK, RESCALE_MIN_SHOTS)) return []
    return [{ club: clubPrior.club as string, carryYds: course.carryYds, shots: course.shots }]
  })
}

type Answer = QuickBagInput['rescale'] | null | undefined

/** The question to ask now, or null. `answered`: clubs asked about before, on this browser or in the bag. */
export const bagQuestion = (
  prior: QuickBagPrior | null | undefined,
  rangeMeasured: readonly MeasuredClub[],
  courseNumbers: ReadonlyMap<string, CourseClubNumber>,
  answered: readonly string[],
): BagQuestion | null => {
  if (!prior) return null
  const course = courseMeasuredClubs(prior, courseNumbers, rangeMeasured)
  const fromCourse = new Set(course.map((club) => club.club))
  const evidence = bagEvidence(prior, [...rangeMeasured, ...course])
  const off = evidence.off.map((club) => ({ ...club, source: fromCourse.has(club.club) ? 'course' as const : 'range' as const }))
  const asked = { choice: 'leave' as const, clubs: [...answered], at: '' }
  // Range-only and three or more clubs off the same way: Live Caddie already follows them (1 Dec), no question.
  const rangeOnly = off.every((club) => club.source === 'range')
  if (rangeOnly ? !rescaleQuestion(evidence, asked) : !off.some((club) => !answered.includes(club.club))) return null
  const own: BagMove[] = off.filter((club) => club.source === 'course')
    .map((club) => ({ club: club.club, fromYds: Math.round(club.expectedYds), toYds: Math.round(club.measuredYds), source: 'course' as const }))
  const follows: BagMove[] = rescalePreview(prior, evidence).map((row) => ({ ...row, source: 'follows' as const }))
  const moves = [...own, ...follows].filter((move) => move.fromYds !== move.toYds).sort((a, b) => b.fromYds - a.fromYds)
  if (moves.length === 0) return null
  return {
    off: [...off].sort((a, b) => Math.abs(b.diffYds) - Math.abs(a.diffYds)),
    moves,
    writesNumbers: !rangeOnly,
    evidence,
  }
}

/** The bag after "Use these numbers": typed numbers for a course answer, the 1 Dec choice for a range one. */
export const answerBagQuestion = (input: QuickBagInput, question: BagQuestion, choice: 'adjust' | 'leave', at: string): QuickBagInput => {
  const clubs = question.off.map((club) => club.club)
  const carried = { ...(input.rescale?.kept ? { kept: input.rescale.kept } : {}), ...(input.rescale?.switched ? { switched: input.rescale.switched } : {}) }
  if (choice === 'leave' || !question.writesNumbers) return { ...input, rescale: { choice, clubs, at, ...carried } }
  const before: Record<string, number | null> = {}
  const overrides: Record<string, number> = { ...(input.carryOverrides ?? {}) }
  question.moves.forEach((move) => {
    before[move.club] = typeof overrides[move.club] === 'number' ? overrides[move.club] : null
    overrides[move.club] = move.toYds
  })
  return { ...input, carryOverrides: overrides, rescale: { choice, clubs, at, before, ...carried } }
}

/**
 * "Put it back": the typed numbers as they were before the last "Use these numbers" or switch.
 * After a switch Looper made on its own, the clubs it switched are also locked ("Keep my number"),
 * or the next visit would switch them straight back.
 */
export const undoBagAnswer = (input: QuickBagInput): QuickBagInput | null => {
  const before = input.rescale?.before
  if (!before || input.rescale?.choice !== 'adjust') return null
  const overrides: Record<string, number> = { ...(input.carryOverrides ?? {}) }
  Object.entries(before).forEach(([club, carry]) => {
    if (carry == null) delete overrides[club]
    else overrides[club] = carry
  })
  const switched = input.rescale.switched ?? []
  const kept = [...new Set([...(input.rescale.kept ?? []), ...switched.map((row) => row.club)])]
  return {
    ...input,
    carryOverrides: overrides,
    rescale: { ...input.rescale, choice: 'leave', before: undefined, switched: undefined, ...(kept.length ? { kept } : {}) },
  }
}

/** Course shots and yards off before Looper switches a typed number on its own (Brian, 8 Dec). */
export const SWITCH_SHOTS = 15
export const SWITCH_YDS = 10

/**
 * Step 3: a typed-in club with 15+ full course swings still 10+ yd off switches to its course
 * number whatever was answered before, unless the player locked it ("Keep my number"). Null when
 * there is nothing to switch.
 */
export const bagAutoSwitch = (
  prior: QuickBagPrior | null | undefined,
  rangeMeasured: readonly MeasuredClub[],
  courseNumbers: ReadonlyMap<string, CourseClubNumber>,
): BagQuestion | null => {
  if (!prior) return null
  const course = courseMeasuredClubs(prior, courseNumbers, rangeMeasured)
  const evidence = bagEvidence(prior, [...rangeMeasured, ...course])
  const due = new Set(evidence.clubs
    .filter((club) => course.some((c) => c.club === club.club) && club.shots >= SWITCH_SHOTS && Math.abs(club.diffYds) >= SWITCH_YDS)
    .map((club) => club.club))
  if (due.size === 0) return null
  const off = evidence.clubs.filter((club) => due.has(club.club)).map((club) => ({ ...club, source: 'course' as const }))
  const own: BagMove[] = off.map((club) => ({ club: club.club, fromYds: Math.round(club.expectedYds), toYds: Math.round(club.measuredYds), source: 'course' as const }))
  const follows: BagMove[] = rescalePreview(prior, evidence).map((row) => ({ ...row, source: 'follows' as const }))
  const moves = [...own, ...follows].filter((move) => move.fromYds !== move.toYds).sort((a, b) => b.fromYds - a.fromYds)
  return { off: off.sort((a, b) => Math.abs(b.diffYds) - Math.abs(a.diffYds)), moves, writesNumbers: true, evidence }
}

/** The bag after Looper's own switch: the numbers written, what changed kept for the notice and "Put it back". */
export const applyAutoSwitch = (input: QuickBagInput, change: BagQuestion, at: string): QuickBagInput => {
  const written = answerBagQuestion(input, change, 'adjust', at)
  const switched = change.off.map((club) => ({ club: club.club, fromYds: Math.round(club.expectedYds), toYds: Math.round(club.measuredYds), shots: club.shots }))
  return { ...written, rescale: { ...written.rescale!, clubs: [...new Set([...(input.rescale?.clubs ?? []), ...written.rescale!.clubs])], switched } }
}

/** The player has seen the switch notice. */
export const switchSeen = (input: QuickBagInput): QuickBagInput =>
  input.rescale?.switched ? { ...input, rescale: { ...input.rescale, switched: undefined } } : input

/** "Keep my number" on or off for one club. */
export const setKeepNumber = (input: QuickBagInput, club: string, on: boolean): QuickBagInput => {
  const kept = new Set(input.rescale?.kept ?? [])
  if (on) kept.add(club)
  else kept.delete(club)
  const rescale = input.rescale ?? { choice: 'leave' as const, clubs: [], at: new Date().toISOString() }
  return { ...input, rescale: { ...rescale, kept: [...kept] } }
}

export const answeredClubs = (answer: Answer, here: readonly string[]): string[] => [...new Set([...(answer?.clubs ?? []), ...here])]

/**
 * Clubs already asked about on this browser, kept apart from the bag (Jason, 1 Dec: an answer that
 * didn't stick kept the question on screen). Shared with the 1 Dec pop-up's key.
 */
export const BAG_ANSWERED_KEY = 'looper.bagRescale.answered.v1'

export const answeredHere = (): string[] => {
  try {
    const raw = window.localStorage.getItem(BAG_ANSWERED_KEY)
    const parsed = raw ? JSON.parse(raw) as unknown : []
    return Array.isArray(parsed) ? parsed.filter((club): club is string => typeof club === 'string') : []
  } catch {
    return []
  }
}

export const rememberAnswered = (clubs: readonly string[]) => {
  try {
    window.localStorage.setItem(BAG_ANSWERED_KEY, JSON.stringify([...new Set([...answeredHere(), ...clubs])]))
  } catch {
    // the bag's own copy of the answer still counts
  }
}

const clubWords = (club: string) => {
  const match = /^(\d)(i|W|H)$/.exec(club)
  if (!match) return club
  return `${match[1]} ${match[2] === 'i' ? 'iron' : match[2] === 'W' ? 'wood' : 'hybrid'}`
}

/** "Your 3 wood is carrying 211 on the course, not the 223 in your starting bag." */
export const bagQuestionTitle = (question: BagQuestion, whereFor?: (club: string) => string | null): string => {
  const lead = question.off[0]
  const where = whereFor?.(lead.club) ?? (lead.source === 'course' ? 'on the course' : 'on the range')
  return `Your ${clubWords(lead.club)} is carrying ${Math.round(lead.measuredYds)} ${where}, not the ${Math.round(lead.expectedYds)} in your starting bag.`
}
