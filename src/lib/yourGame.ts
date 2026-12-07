import { scoredShots, tourExpectedStrokes, type RoundShot, type RoundSummary, type ShotCategory } from './roundHistory'
import { buildPuttingProfile, profilePutts, PUTT_SKILLS, summarizeLine, summarizePace, summarizeRead, type PuttSkill, type SkillSummary } from './puttingProfile'

/**
 * "Your game": where you lose strokes, across every scored round.
 *
 * One scale everywhere: strokes gained against the tour, per round (Brian,
 * 18 Nov). Four category totals on top, then every part of the game competes
 * for the leak slots: tee shots, each approach and short-game distance, rough,
 * sand, and putting's Read, Line and Pace. Each is its per-shot result times
 * how often it comes up in 18 holes, so a small leak you face five times a
 * round outranks a big one you face once a month.
 * (Design: claude/analysis-roadmap.md, "Where you lose strokes"; mockup
 * "Looper Rounds mockup", Leaks artboard, 2 Nov.)
 */

/** Shots for a firm call in one segment; less is an early read. */
export const FIRM_SHOTS = 30
/** Each confidence dot is this many shots (five dots = firm). */
export const SHOTS_PER_DOT = 6
/** A segment needs this many shots before it can be called a leak or a strength. */
const MIN_SEGMENT_SHOTS = 3
/** Strokes per round before a segment counts as a leak (or as holding up). */
const LEAK_THRESHOLD = 0.1

export type Segment = Readonly<{
  id: string
  label: string
  shots: number
  /** Strokes gained per shot vs the tour. */
  sgPerShot: number
  /** Strokes per round vs the tour (negative = a leak). */
  perRound: number
  /** Where to read more, when the segment has its own page. */
  href?: string
  /** One line in plain words. */
  detail: string
  early: boolean
}>

export type LadderRung = Readonly<{
  label: string
  from: number
  to: number | null
  shots: number
  onGreen: number
  /** Mean distance left after the shot, feet (holed = 0). */
  avgLeaveFt: number | null
  sgPerShot: number | null
  dots: number
}>

/** Sim golf's gimme circle: putts inside it are conceded, so there's nothing to read. */
export const GIMME_CIRCLE_FT = 5

export type PuttBucket = Readonly<{
  label: string
  /** Real putts: gimmes and rounds with GSPro's auto putt left out. */
  putts: number
  made: number
  sgPerPutt: number | null
  note: string
  /** Typical miss per skill at this length, all in feet at the hole so they compare (null under three putts). */
  readFt: number | null
  paceFt: number | null
  lineFt: number | null
}>

export type VsNormalRow = Readonly<{
  label: string
  shots: number
  /** Per shot, last round minus your earlier rounds (positive = better). */
  perShot: number | null
  /** perShot × shots in the last round. */
  roundTotal: number | null
}>

/** One of the four strokes-gained categories, per round vs the tour (null with no shots). */
export type CategoryRow = Readonly<{ id: ShotCategory; label: string; perRound: number | null; shots: number; href?: string }>

/** One slab of a stack column: a part of the area, in strokes per round vs the tour. */
export type StackSlice = Readonly<{ label: string; shots: number; perRound: number }>
/** One column of the stacked chart: an area of the game, split into its parts. The parts add up to `total`. */
export type StackColumn = Readonly<{ id: ShotCategory; label: string; total: number | null; shots: number; slices: StackSlice[]; href?: string }>

/** One shot worth remembering, with the round it came from. */
export type Moment = Readonly<{ roundId: number; courseName: string; playedAt: string | null; shot: RoundShot }>
/** Carnage loses at least this against the tour (the same bar as a round's page), so a mild miss is never called carnage. */
export const MOMENT_SG = 0.5
/** Hero shots: the best few from each area. */
const HERO_PLACES: ReadonlyArray<readonly [ShotCategory, number]> = [['off-the-tee', 3], ['approach', 3], ['around-green', 2], ['putting', 2]]
const MOMENTS = 10
/** Putts swing strokes gained the most (a holed 40-footer, a three-putt), so they get only a few places. */
const MOMENT_PUTTS = 3

export type YourGame = Readonly<{
  rounds: number
  holes: number
  courses: string[]
  /** Off the tee, Approach, Around the green, Putting. Putting is real putts only, as on the Putting page. */
  categories: CategoryRow[]
  /** The same four areas, each split into its parts, for the stacked chart. */
  stack: StackColumn[]
  /** Your average non-tee, non-putt shot vs the tour. */
  typical: number | null
  leaks: Segment[]
  strengths: Segment[]
  ladder: LadderRung[]
  putting: PuttBucket[]
  /** Gimmes (conceded putts) across the rounds: counted in the score, not in putting. */
  gimmes: number
  /** The latest round against every round before it, or null with nothing to compare. */
  /** The best and worst single shots across these rounds, best and worst first. */
  heroes: Moment[]
  carnage: Moment[]
  vsNormal: Readonly<{ courseName: string; playedAt: string | null; normalHoles: number; rows: VsNormalRow[] }> | null
}>

const mean = (values: readonly number[]) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : null)

const RUNGS: ReadonlyArray<readonly [number, number | null]> = [
  [0, 20], [20, 40], [40, 60], [60, 80], [80, 100], [100, 120], [120, 160], [160, 200], [200, null],
]

const rungLabel = (from: number, to: number | null) => (to == null ? `${from}+ yd` : `${from}–${to} yd`)

const isGreenFinish = (shot: RoundShot) => shot.holed || shot.endLie === 'green' || shot.endLie === 'holed'

const fromRough = (shot: RoundShot) => shot.startLie === 'rough' || shot.startLie === 'deep-rough'


const PUTT_PART_LABEL: Record<PuttSkill, string> = { read: 'Read', line: 'Start line', pace: 'Pace' }
/** Approach parts for the stacked chart: from just outside the short game, in 50s. */
const APPROACH_PARTS: ReadonlyArray<readonly [string, number, number | null]> = [
  ['50–100 yd', 0, 100], ['100–150 yd', 100, 150], ['150–200 yd', 150, 200], ['200+ yd', 200, null],
]
const PUTT_SKILL_LABEL: Record<PuttSkill, string> = { read: 'Putting: read', line: 'Putting: start line', pace: 'Putting: pace' }

const feetAndInches = (feet: number) => {
  const inches = Math.round(feet * 12)
  return inches < 36 ? `${inches} in.` : `${Math.floor(inches / 12)} ft ${inches % 12} in.`
}

/** One line on a putting skill: how big the typical miss is and which way it leans. */
const puttSkillDetail = (skill: PuttSkill, summary: SkillSummary) => {
  const lean = summary.lean ? `; ${summary.lean.side} ${summary.lean.count} of ${summary.putts}` : ''
  if (summary.size == null) return 'Not enough putts yet for a typical miss.'
  if (skill === 'line') return `Starts ${summary.size.toFixed(1)}° off your aim on a typical putt${lean}.`
  if (skill === 'pace') return `Finishes ${feetAndInches(summary.sizeFt ?? 0)} from the ideal spot on a typical miss${lean}.`
  return `Your aim alone leaves a typical miss ${feetAndInches(summary.sizeFt ?? 0)} wide of the hole${lean}.`
}

/** Rounds that count (the player's choice, else not when they look like tests), on complete holes. */
const scored = (rounds: readonly RoundSummary[]) =>
  rounds.filter((round) => round.counts && round.completeHoles > 0)

const shotsOf = (round: RoundSummary) => scoredShots(round).filter((shot) => shot.sg != null && shot.category != null)

/** Shots that aren't tee shots or putts: the ones compared with your typical shot. */
const isFieldShot = (shot: RoundShot) => shot.category === 'approach' || shot.category === 'around-green'

/** Real putts: no gimmes, and no rounds where GSPro putted for you. */
const realPutts = (round: RoundSummary) =>
  round.autoPutt ? [] : shotsOf(round).filter((shot) => shot.isPutt && !shot.conceded)

export const buildYourGame = (allRounds: readonly RoundSummary[]): YourGame => {
  const rounds = scored(allRounds)
  const holes = rounds.reduce((sum, round) => sum + round.completeHoles, 0)
  const perRoundFactor = holes > 0 ? 18 / holes : 0
  const field = rounds.flatMap(shotsOf).filter(isFieldShot)
  const typical = mean(field.map((shot) => shot.sg as number))

  const segment = (id: string, label: string, shots: readonly RoundShot[], detail: (s: readonly RoundShot[]) => string): Segment | null => {
    if (typical == null || shots.length < MIN_SEGMENT_SHOTS) return null
    const sgPerShot = mean(shots.map((shot) => shot.sg as number)) as number
    return {
      id, label, shots: shots.length, sgPerShot,
      perRound: sgPerShot * shots.length * perRoundFactor,
      detail: detail(shots),
      early: shots.length < FIRM_SHOTS,
    }
  }

  // Distance rungs for field shots, then lie segments.
  const ladder: LadderRung[] = RUNGS.map(([from, to]) => {
    const inRung = field.filter((shot) => (shot.startYds ?? -1) >= from && (to == null || (shot.startYds ?? Infinity) < to))
    const leaves = inRung.map((shot) => (shot.holed ? 0 : shot.endYds * 3))
    return {
      label: rungLabel(from, to), from, to,
      shots: inRung.length,
      onGreen: inRung.filter(isGreenFinish).length,
      avgLeaveFt: mean(leaves),
      sgPerShot: mean(inRung.map((shot) => shot.sg as number)),
      dots: Math.min(5, Math.floor(inRung.length / SHOTS_PER_DOT)),
    }
  })
  const rungSegments = RUNGS.map(([from, to]) => {
    const inRung = field.filter((shot) => (shot.startYds ?? -1) >= from && (to == null || (shot.startYds ?? Infinity) < to))
    return segment(`rung-${from}`, rungLabel(from, to).replace(' yd', ' yards'), inRung, (s) => {
      const greens = s.filter(isGreenFinish).length
      const leave = mean(s.map((shot) => (shot.holed ? 0 : shot.endYds * 3)))
      return `${greens} of ${s.length} on the green`
        + (leave != null ? `; ${Math.round(leave)} ft left on average` : '') + '.'
    })
  })
  const approachRange = (shot: RoundShot) => (shot.startYds ?? 0) >= 40 && (shot.startYds ?? 0) < 200
  const roughApproaches = field.filter((shot) => fromRough(shot) && approachRange(shot))
  const fairwayApproaches = field.filter((shot) => (shot.startLie === 'fairway' || shot.startLie === 'fringe') && approachRange(shot))
  const fairwayPerShot = mean(fairwayApproaches.map((shot) => shot.sg as number))
  const roughSegment = segment('rough-approach', 'Approaches from the rough, 40–200 yd', roughApproaches, (s) => {
    const perShot = mean(s.map((shot) => shot.sg as number)) as number
    const often = s.length * perRoundFactor
    return (fairwayPerShot != null
      ? `${Math.abs(perShot - fairwayPerShot).toFixed(2)} ${perShot < fairwayPerShot ? 'worse' : 'better'} per shot than from the fairway`
      : 'No fairway approaches to compare yet')
      + `; it comes up about ${often.toFixed(1)} times a round.`
  })
  const sandSegment = segment('sand', 'From the sand', field.filter((shot) => shot.startLie === 'sand'), (s) => {
    const greens = s.filter(isGreenFinish).length
    return `${greens} of ${s.length} reached the green.`
  })

  // Tee shots.
  const allShots = rounds.flatMap(shotsOf)
  const teeShots = allShots.filter((shot) => shot.category === 'off-the-tee')
  const teeSegment = segment('tee', 'Tee shots', teeShots, (s) => {
    const fairways = s.filter((shot) => shot.endLie === 'fairway').length
    return `${fairways} of ${s.length} finished in the fairway.`
  })

  // Putting: real putts only, split into Read, Line and Pace (the same numbers as the Putting page).
  const puttingProfile = buildPuttingProfile(rounds)
  const puttsPerRound = puttingProfile.holes > 0 ? (puttingProfile.putts.length / puttingProfile.holes) * 18 : 0
  const puttSegments = PUTT_SKILLS.map((skill): Segment | null => {
    const strokes = puttingProfile.skillStrokes?.[skill]
    if (strokes == null || puttingProfile.attributedPutts < MIN_SEGMENT_SHOTS || puttsPerRound <= 0) return null
    return {
      id: `putt-${skill}`,
      label: PUTT_SKILL_LABEL[skill],
      shots: puttingProfile.putts.length,
      sgPerShot: strokes / puttsPerRound,
      perRound: strokes,
      detail: puttSkillDetail(skill, puttingProfile[skill]),
      early: puttingProfile.putts.length < FIRM_SHOTS,
      href: '/game/putting',
    }
  })

  const categoryPerRound = (category: ShotCategory) => {
    const shots = allShots.filter((shot) => shot.category === category)
    return { shots: shots.length, perRound: shots.length ? shots.reduce((sum, shot) => sum + (shot.sg as number), 0) * perRoundFactor : null }
  }
  const categories: CategoryRow[] = [
    { id: 'off-the-tee', label: 'Off the tee', ...categoryPerRound('off-the-tee') },
    { id: 'approach', label: 'Approach', ...categoryPerRound('approach') },
    { id: 'around-green', label: 'Around the green', ...categoryPerRound('around-green') },
    // Real putts only: gimmes would count as holed against the tour and flatter the number.
    { id: 'putting', label: 'Putting', perRound: puttingProfile.sgPer18, shots: puttingProfile.putts.length, href: '/game/putting' },
  ]

  // The stacked chart: each area split into parts that add up to its total.
  const slice = (label: string, shots: readonly { sg: number | null }[], factor = perRoundFactor): StackSlice | null =>
    shots.length ? { label, shots: shots.length, perRound: shots.reduce((sum, shot) => sum + (shot.sg ?? 0), 0) * factor } : null
  const puttFactor = puttingProfile.holes > 0 ? 18 / puttingProfile.holes : 0
  const puttLengths: ReadonlyArray<readonly [string, number, number | null]> = [
    ['Under 10 ft', 0, 10], ['10–15 ft', 10, 15], ['15–25 ft', 15, 25], ['25–35 ft', 25, 35], ['35–50 ft', 35, 50], ['50 ft +', 50, null],
  ]
  // Tee shots, split so the column has parts like the others. The lie's cost is what the tour
  // expects from where the ball finished against the fairway at the same distance; the rest of
  // the shot's strokes gained is distance. The three add up to the tee total.
  const lieCost = (shot: RoundShot) => (shot.endLie === 'holed' || shot.endLie === 'fairway' || shot.endLie === 'fringe' || shot.endLie === 'green'
    ? 0 : tourExpectedStrokes('fairway', shot.endYds) - tourExpectedStrokes(shot.endLie, shot.endYds))
  const inRough = (shot: RoundShot) => shot.endLie === 'rough' || shot.endLie === 'deep-rough'
  // A penalised tee shot is a write-off: its whole cost is the Penalties part, none of it length or lie.
  const penalised = (shot: RoundShot) => (shot.penaltyStrokes ?? 0) > 0
  const cleanTee = teeShots.filter((shot) => !penalised(shot))
  const roughTee = cleanTee.filter((shot) => inRough(shot) && lieCost(shot) !== 0)
  const troubleTee = cleanTee.filter((shot) => !inRough(shot) && lieCost(shot) !== 0)
  const part = (label: string, shots: number, strokes: number): StackSlice | null =>
    shots ? { label, shots, perRound: strokes * perRoundFactor } : null
  const sumOf = (shots: readonly RoundShot[], value: (shot: RoundShot) => number) => shots.reduce((sum, shot) => sum + value(shot), 0)
  const teeParts = [
    part('Length vs tour', cleanTee.length, sumOf(cleanTee, (shot) => (shot.sg as number) - lieCost(shot))),
    part('In the rough', roughTee.length, sumOf(roughTee, lieCost)),
    part('Sand and trouble', troubleTee.length, sumOf(troubleTee, lieCost)),
    slice('Penalties', teeShots.filter(penalised)),
  ]
  // Putting splits into Read, Line and Pace (Brian, 7 Dec), the same three as the Putting page;
  // they add up to the putting total. By length only until there are enough putts to split.
  const skillStrokes = puttingProfile.skillStrokes
  const puttSkillParts: StackSlice[] | null = skillStrokes
    ? PUTT_SKILLS.map((skill) => ({ label: PUTT_PART_LABEL[skill], shots: puttingProfile.putts.length, perRound: skillStrokes[skill] }))
    : null
  const aroundGreen = allShots.filter((shot) => shot.category === 'around-green')
  const kept = (slices: readonly (StackSlice | null)[]) => slices.filter((s): s is StackSlice => s != null)
  const stackSlices: Record<ShotCategory, StackSlice[]> = {
    'off-the-tee': kept(teeParts),
    // Fewer, bigger parts than the table below, so the column isn't cut into slivers.
    approach: kept([
      ...APPROACH_PARTS.map(([label, from, to]) => slice(label, allShots.filter((shot) =>
        shot.category === 'approach' && !penalised(shot) && (shot.startYds ?? -1) >= from && (to == null || (shot.startYds ?? Infinity) < to)))),
      slice('Penalties', allShots.filter((shot) => shot.category === 'approach' && penalised(shot))),
    ]),
    // 50 yd and in, split by the lie the shot started from.
    'around-green': kept([
      slice('From the fairway', aroundGreen.filter((shot) => shot.startLie === 'fairway' || shot.startLie === 'fringe')),
      slice('From the rough', aroundGreen.filter(fromRough)),
      slice('From the sand', aroundGreen.filter((shot) => shot.startLie === 'sand')),
      slice('Other lies', aroundGreen.filter((shot) => !['fairway', 'fringe', 'rough', 'deep-rough', 'sand'].includes(shot.startLie))),
    ]),
    putting: puttSkillParts ?? kept(puttLengths.map(([label, from, to]) => slice(label, puttingProfile.putts.filter((putt) =>
      putt.lengthFt >= from && (to == null || putt.lengthFt < to)), puttFactor))),
  }
  const stack: StackColumn[] = categories.map((category) => ({
    id: category.id, label: category.label, total: category.perRound, shots: category.shots, slices: stackSlices[category.id], href: category.href,
  }))

  const segments = [teeSegment, ...rungSegments, roughSegment, sandSegment, ...puttSegments].filter((s): s is Segment => s != null)
  const leaks = segments.filter((s) => s.perRound <= -LEAK_THRESHOLD).sort((a, b) => a.perRound - b.perRound).slice(0, 3)
  const strengths = segments.filter((s) => s.perRound >= LEAK_THRESHOLD).sort((a, b) => b.perRound - a.perRound).slice(0, 3)

  // Putting by length.
  const putts = rounds.flatMap(realPutts)
  // Sim golf plays a 5–6 ft gimme circle, so nothing inside 5 ft is read;
  // long putts split finely (35 ft and 60 ft are different putts).
  const PUTT_BUCKETS: ReadonlyArray<readonly [string, number, number | null]> = [
    ['5–10 ft', 5, 10], ['10–15 ft', 10, 15], ['15–25 ft', 15, 25],
    ['25–35 ft', 25, 35], ['35–50 ft', 35, 50], ['50 ft +', 50, null],
  ]
  const gimmes = rounds.filter((round) => !round.autoPutt).flatMap(shotsOf).filter((shot) => shot.isPutt && shot.conceded).length
  const skillPutts = rounds.flatMap(profilePutts)
  const typicalMiss = (summary: { putts: number; sizeFt: number | null }) => (summary.putts >= 3 ? summary.sizeFt : null)
  const putting: PuttBucket[] = PUTT_BUCKETS.map(([label, from, to]) => {
    const forSkills = skillPutts.filter((putt) => putt.lengthFt >= from && (to == null || putt.lengthFt < to))
    const inBucket = putts.filter((shot) => {
      const ft = (shot.startYds ?? 0) * 3
      return ft >= from && (to == null || ft < to)
    })
    const made = inBucket.filter((shot) => shot.holed).length
    const longest = inBucket.filter((shot) => shot.holed).reduce((max, shot) => Math.max(max, (shot.startYds ?? 0) * 3), 0)
    const twoPutts = inBucket.filter((shot) => !shot.holed && shot.endYds * 3 <= 6).length
    const note = inBucket.length === 0
      ? 'None yet'
      : made > 0 && to == null ? `Longest made: ${Math.round(longest)} ft`
        : from >= 25
          ? `${twoPutts} of ${inBucket.length - made} misses left in gimme range`
          : made === 0 ? 'None holed yet' : `${Math.round((made / inBucket.length) * 100)}% holed`
    return {
      label, putts: inBucket.length, made,
      sgPerPutt: mean(inBucket.map((shot) => shot.sg as number)),
      note,
      readFt: typicalMiss(summarizeRead(forSkills)),
      paceFt: typicalMiss(summarizePace(forSkills)),
      lineFt: typicalMiss(summarizeLine(forSkills)),
    }
  })

  // The latest round against every scored round before it.
  const byDate = [...rounds].sort((a, b) => (a.playedAt ?? '').localeCompare(b.playedAt ?? ''))
  const last = byDate[byDate.length - 1]
  const earlier = byDate.slice(0, -1)
  let vsNormal: YourGame['vsNormal'] = null
  if (last && earlier.length) {
    const kinds: ReadonlyArray<readonly [string, (shot: RoundShot) => boolean]> = [
      ['Tee shots', (shot) => shot.category === 'off-the-tee'],
      ['Approach 120+ yd', (shot) => isFieldShot(shot) && (shot.startYds ?? 0) >= 120],
      ['40–120 yd', (shot) => isFieldShot(shot) && (shot.startYds ?? 0) >= 40 && (shot.startYds ?? 0) < 120],
      ['Inside 40 yd', (shot) => isFieldShot(shot) && (shot.startYds ?? 0) < 40],
      ['Putting', (shot) => shot.isPutt && !shot.conceded],
    ]
    const shotsFor = (list: readonly RoundSummary[], kind: (shot: RoundShot) => boolean, putting: boolean) =>
      list.flatMap((round) => (putting ? realPutts(round) : shotsOf(round))).filter(kind)
    vsNormal = {
      courseName: last.courseName,
      playedAt: last.playedAt,
      normalHoles: earlier.reduce((sum, round) => sum + round.completeHoles, 0),
      rows: kinds.map(([label, kind]) => {
        const putting = label === 'Putting'
        const now = shotsFor([last], kind, putting)
        const before = shotsFor(earlier, kind, putting)
        const nowMean = mean(now.map((shot) => shot.sg as number))
        const beforeMean = before.length >= MIN_SEGMENT_SHOTS ? mean(before.map((shot) => shot.sg as number)) : null
        const perShot = nowMean != null && beforeMean != null ? nowMean - beforeMean : null
        return { label, shots: now.length, perShot, roundTotal: perShot != null ? perShot * now.length : null }
      }),
    }
  }

  // Hero shots and Carnage: single shots, the same bars as a round's own page.
  const everyShot: Moment[] = rounds.flatMap((round) => [...shotsOf(round).filter((shot) => !shot.isPutt), ...realPutts(round)]
    .map((shot) => ({ roundId: round.roundId, courseName: round.courseName, playedAt: round.playedAt, shot })))
  const pick = (sorted: readonly Moment[]) => {
    const out: Moment[] = []
    let putts = 0
    for (const moment of sorted) {
      if (out.length >= MOMENTS) break
      if (moment.shot.isPutt) { if (putts >= MOMENT_PUTTS) continue; putts += 1 }
      out.push(moment)
    }
    return out
  }
  const bySg = (a: Moment, b: Moment) => (b.shot.sg as number) - (a.shot.sg as number)
  // Heroes have no bar (Brian, 7 Dec): one flat bar can't be fair to every shot, since a putt can
  // gain a stroke and no drive gains even half. The best few from each area instead, so the ten
  // always cover the bag, from the first round on.
  const heroBuckets = HERO_PLACES.map(([category, places]) => everyShot
    .filter((moment) => moment.shot.category === category && (moment.shot.sg as number) > 0)
    .sort(bySg)
    .slice(0, places))
  // Dealt in turn (best tee shot, best approach, best short-game shot, best putt, then the
  // seconds), so the first few on show already cover the bag.
  const heroes: Moment[] = []
  for (let turn = 0; heroBuckets.some((bucket) => bucket.length > turn); turn += 1) {
    heroBuckets.forEach((bucket) => { if (bucket[turn]) heroes.push(bucket[turn]) })
  }
  const carnage = pick(everyShot.filter((moment) => (moment.shot.sg as number) <= -MOMENT_SG).sort((a, b) => bySg(b, a)))

  return {
    rounds: rounds.length,
    holes,
    courses: [...new Set(rounds.map((round) => round.courseName))],
    categories,
    stack,
    typical,
    leaks,
    strengths,
    ladder,
    putting,
    gimmes,
    heroes,
    carnage,
    vsNormal,
  }
}
