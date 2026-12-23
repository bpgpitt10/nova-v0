import {
  BROADIE_2012_OFF_GREEN_TABLE,
  PGA_TOUR_PUTTING_TABLE,
} from '../liveCaddie/nextStateValue'

/**
 * Round history: turns the raw GSPro round records the companion captures
 * (`live_course_shots` / the local round archive) into clean holes, putts,
 * scores and strokes gained per shot.
 *
 * Rules learned from real captures (2 Nov 2026):
 * - A real hole chains: every shot starts where the previous one stopped.
 *   Test re-hits and copied putt rows break the chain; the hole is kept for
 *   reference but never scored, and a round with many broken holes is a test.
 * - Gimme rows copy the previous stroke's launch data with isGimme=true. They
 *   count toward the score but not toward putting make rates.
 * - Putts are identified by where they start (the green), not by the inferred
 *   club: club inference labels putter strokes "SW". GSPro club index 26 is
 *   the putter.
 * - Distance to pin in a record is the distance LEFT after the shot; a shot's
 *   start distance is the previous shot's end, and a hole's first shot is
 *   measured from the pin (the holed shot's resting position).
 */

export type WorldPoint = Readonly<{ x: number; y: number; z: number }>

export type RoundShotRecord = {
  roundId: number
  courseKey: string | null
  holeNumber: number
  holeShot: number
  observedAt: string | null
  startSurface: number | null
  endSurface: number | null
  /** GSPro's distance to the pin after the shot, in yards. */
  distanceToPinYds: number | null
  carryYards: number | null
  totalYards: number | null
  spinAxisDegrees: number | null
  gsproClubIndex: number | null
  isHoled: boolean
  isGimme: boolean
  /** GSPro world metres. */
  start: WorldPoint | null
  end: WorldPoint | null
  club: string | null
  clubSource: 'armed' | 'inferred' | null
  /** The armed club was Looper's own lock ("Every shot"), not a tap; `lockFits` false: the ball doesn't look like it. */
  lockedByLooper?: boolean
  lockFits?: boolean | null
  clubConfidence: number | null
  recommendedClub: string | null
  /** armed − recommended expected strokes at arm time; null when Looper didn't price it. */
  paperCostStrokes?: number | null
  /** What Looper expected its own pick to leave: strokes still to play after the shot. */
  pickExpectedStrokes?: number | null
  /** 'starting-bag' | 'learning' | 'measured': what the recommendation rested on. */
  modelBasis?: string | null
  /**
   * A practice shot (GSPro's On Course Practice): GSPro didn't count it toward the round, so its
   * running shot number for the round is 0. A round counts from 1.
   */
  practice?: boolean
  /** The sim the shot was played in ('muni' or 'pureplay' when its raw numbers say so, else GSPro). */
  sim?: 'gspro' | 'muni' | 'pureplay'
  /** Muni only: its own carry and left/right with no wind, slope or lie ("raw"), for the Muni bag. */
  simFlatCarryYds?: number | null
  simFlatOfflineYds?: number | null
  /** Pureplay only (it sends no positions): yards to the pin before the shot, and the penalty strokes it cost. */
  startDistanceYds?: number | null
  simPenaltyStrokes?: number | null
  /** Launch monitor ball speed, mph. */
  ballSpeedMph?: number | null
  /** Ball speed off the club, before any lie penalty, mph. Equal to ballSpeedMph from a clean lie. */
  rawBallSpeedMph?: number | null
  /** Launch angle and backspin as GSPro flew the shot. */
  launchDeg?: number | null
  spinRpm?: number | null
  /** Start direction against the aim line, degrees; negative is left. */
  startDirectionDeg?: number | null
  /** Putts: where GSPro was aimed (compass degrees), when captured. */
  aimDirectionDeg?: number | null
  /** Putts: the cup, GSPro world metres. */
  cup?: WorldPoint | null
  /** Putts: where the ball was as it passed the hole, when the roll path was captured and it got there. */
  passHole?: WorldPoint | null
}

const lockOf = (record: RoundShotRecord) =>
  record.lockedByLooper ? { lockedByLooper: true, lockFits: record.lockFits ?? null } : {}

export type ShotLie = 'tee' | 'fairway' | 'fringe' | 'rough' | 'deep-rough' | 'sand' | 'green' | 'unknown'

export type ShotCategory = 'off-the-tee' | 'approach' | 'around-green' | 'putting'

export type RoundShot = {
  holeNumber: number
  number: number
  club: string | null
  clubSource: 'armed' | 'inferred' | 'gspro-putter' | null
  /** As on the record: Looper locked it in with no tap, and whether the ball looks like the club. */
  lockedByLooper?: boolean
  lockFits?: boolean | null
  clubConfidence: number | null
  recommendedClub: string | null
  paperCostStrokes: number | null
  /** What Looper expected its own pick to leave: strokes still to play after the shot. */
  pickExpectedStrokes?: number | null
  /** Strokes the player really took on the hole after this shot, penalties included; null on an unfinished hole. */
  strokesAfter?: number | null
  modelBasis: string | null
  isPutt: boolean
  /** A conceded putt (gimme): counts as a stroke, not as a made putt. */
  conceded: boolean
  holed: boolean
  startLie: ShotLie
  endLie: ShotLie | 'holed'
  startSurfaceRaw: number | null
  endSurfaceRaw: number | null
  /** Yards to the pin before the shot; null when it can't be known. */
  startYds: number | null
  endYds: number
  carryYards: number | null
  spinAxisDegrees: number | null
  category: ShotCategory | null
  /** Strokes gained vs the PGA Tour baseline; null without a start distance. */
  sg: number | null
  /** Penalty strokes this shot cost (out of bounds, water): counted in the score and in its strokes gained. */
  penaltyStrokes?: number
  /**
   * With a penalty: 're-hit' is played again from the same spot, 'drop' is a drop, 'stroke' is a
   * stroke GSPro charged where the ball lay (it wrote the shot again under the next number).
   */
  penalty?: 're-hit' | 'drop' | 'stroke' | null
  /** Start or end lie is a GSPro surface code we haven't identified yet. */
  provisional: boolean
  start: WorldPoint | null
  end: WorldPoint | null
  ballSpeedMph: number | null
  startDirectionDeg: number | null
  aimDirectionDeg: number | null
  cup: WorldPoint | null
  passHole: WorldPoint | null
}

export type RoundHole = {
  holeNumber: number
  par: number | null
  /** Hole finished, captured from its first shot, and every shot chains. */
  complete: boolean
  /** Shots that don't chain (test re-hits, copied rows). */
  broken: boolean
  /**
   * The player conceded the hole and GSPro gave it this score (its concede setting). The hole counts
   * toward the round's score; only the shots really played carry strokes gained.
   */
  conceded?: boolean
  /**
   * GSPro finished the hole, but its shots couldn't be followed from the tee to the cup (a shot the
   * companion missed, a drop, another player's ball on a shared sim). The score is GSPro's own count;
   * the shots are shown, without strokes gained.
   */
  scoredByGspro?: boolean
  /** Re-hits from the same spot (GSPro mulligans): kept out of the score, as GSPro does. */
  mulligans: number
  strokes: number
  /** Penalty strokes on the hole, already inside `strokes`. */
  penaltyStrokes?: number
  putts: number
  gir: boolean | null
  fir: boolean | null
  sg: number | null
  pin: WorldPoint | null
  shots: RoundShot[]
}

export type RoundStatus = 'full' | 'partial' | 'fragment' | 'range'

export type CategoryTotals = Record<ShotCategory, { sg: number; shots: number }>

export type RoundSummary = {
  roundId: number
  courseKey: string | null
  courseName: string
  playedAt: string | null
  status: RoundStatus
  holes: RoundHole[]
  holesPlayed: number
  completeHoles: number
  /** Strokes on complete holes. */
  strokes: number
  /** Par of the complete holes, when every one of them has a known par. */
  par: number | null
  putts: number
  gir: { hit: number; of: number }
  fir: { hit: number; of: number }
  sg: { total: number | null; categories: CategoryTotals }
  autoPutt: boolean
  /** The player's choice on the Rounds page; null when Looper decides. */
  countState: RoundCountChoice | null
  /** Whether the round goes into stats: yes unless marked as not counting (roundCounts). */
  counts: boolean
  unknownLieShots: number
  brokenHoles: number
  /** Mulligans across the round (re-hits GSPro did not count). */
  mulligans: number
  shotCount: number
}

export type CourseInfo = Readonly<{
  name?: string | null
  pars?: Readonly<Record<number, number>>
}>

/** The player's choice for a round. 'deleted' rounds never reach these functions. */
export type RoundCountChoice = 'counts' | 'excluded'

/** Scores GSPro itself gave holes, by hole number: today only conceded holes (lib/concededHoles.ts). */
export type RoundHoleScores = Readonly<Record<number, Readonly<{ score: number; conceded: boolean }>>>

export type RoundFlags = Readonly<{ autoPutt?: boolean; countState?: RoundCountChoice | null; holeScores?: RoundHoleScores }>

/**
 * Whether a round goes into stats. Every round does unless the player (or Brian) marks it as not
 * counting; the practice range never does. Looper no longer guesses which rounds are tests (Brian,
 * 15 Dec: "You don't need any signals for testing... I'll just go in with count / doesn't count").
 */
export const roundCounts = (
  round: Pick<RoundSummary, 'status'>,
  choice: RoundCountChoice | null | undefined,
) => round.status !== 'range' && choice !== 'excluded'

export const GSPRO_PUTTER_CLUB_INDEX = 26
const METERS_TO_YARDS = 1.0936132983377078
const CHAIN_TOLERANCE_M = 1.0
/** A re-hit after a penalty is from the same spot; re-teeing can move the ball a little. */
const REHIT_TOLERANCE_M = 3.0
/** A drop can sit a touch nearer the hole than a ball that finished in the water. */
const DROP_NEARER_TOLERANCE_M = 2.0
/** Around the green is 50 yd and in, to the pin (Brian, 7 Dec: closer to how trackers like Arccos count the short game than the tour's 30 yd from the green's edge, which we can't measure everywhere). */
export const AROUND_GREEN_MAX_YDS = 50
const LONG_TEE_SHOT_YDS = 250

const SURFACE_LIES: Readonly<Record<number, ShotLie>> = {
  18: 'tee',
  2: 'fairway',
  1: 'rough',
  3: 'deep-rough',
  11: 'sand',
  5: 'green',
  // GSPro's semi-rough, the first cut (paired 14 Dec 2026: its player box said "Semi" for a code 12
  // ball 145 yd out; see gsproSurfaceCodes.ts). Kept under the name 'fringe' it was given on 3 Nov,
  // so saved rounds and their strokes gained don't move: it plays like the fairway there, which
  // is close (GSPro takes 1.5% of the speed). The pages call it semi-rough.
  12: 'fringe',
}

export const lieFromSurface = (code: number | null): ShotLie =>
  code == null ? 'unknown' : SURFACE_LIES[code] ?? 'unknown'

/**
 * Average strokes to hole out from the tee, PGA Tour (Broadie, "Every Shot
 * Counts", 2014). Broadie 2012 Table B.1 (used by the decision engine) has no
 * tee column; tee shots are worth slightly less than the same distance from
 * the fairway.
 */
const BROADIE_TEE_TABLE: readonly { distanceYds: number; expected: number }[] = [
  { distanceYds: 100, expected: 2.92 },
  { distanceYds: 120, expected: 2.99 },
  { distanceYds: 140, expected: 2.97 },
  { distanceYds: 160, expected: 2.99 },
  { distanceYds: 180, expected: 3.05 },
  { distanceYds: 200, expected: 3.12 },
  { distanceYds: 220, expected: 3.17 },
  { distanceYds: 240, expected: 3.25 },
  { distanceYds: 260, expected: 3.45 },
  { distanceYds: 280, expected: 3.65 },
  { distanceYds: 300, expected: 3.71 },
  { distanceYds: 320, expected: 3.79 },
  { distanceYds: 340, expected: 3.86 },
  { distanceYds: 360, expected: 3.92 },
  { distanceYds: 380, expected: 3.96 },
  { distanceYds: 400, expected: 3.99 },
  { distanceYds: 420, expected: 4.02 },
  { distanceYds: 440, expected: 4.08 },
  { distanceYds: 460, expected: 4.17 },
  { distanceYds: 480, expected: 4.28 },
  { distanceYds: 500, expected: 4.41 },
  { distanceYds: 520, expected: 4.54 },
  { distanceYds: 540, expected: 4.65 },
  { distanceYds: 560, expected: 4.74 },
  { distanceYds: 580, expected: 4.79 },
  { distanceYds: 600, expected: 4.82 },
]

const interpolate = (x: number, rows: readonly { x: number; y: number }[]) => {
  if (x <= rows[0].x) return rows[0].y
  const last = rows[rows.length - 1]
  if (x >= last.x) return last.y
  for (let index = 1; index < rows.length; index += 1) {
    const upper = rows[index]
    if (x > upper.x) continue
    const lower = rows[index - 1]
    return lower.y + ((upper.y - lower.y) * (x - lower.x)) / (upper.x - lower.x)
  }
  return last.y
}

const offGreenRows = (column: 'fairway' | 'rough' | 'sand') =>
  BROADIE_2012_OFF_GREEN_TABLE.map((row) => ({ x: row.distanceYds, y: row[column] }))

const BASELINES = {
  tee: BROADIE_TEE_TABLE.map((row) => ({ x: row.distanceYds, y: row.expected })),
  fairway: offGreenRows('fairway'),
  rough: offGreenRows('rough'),
  sand: offGreenRows('sand'),
  putting: PGA_TOUR_PUTTING_TABLE.map((row) => ({ x: row.distanceFeet, y: row.expectedPutts })),
}

/**
 * PGA Tour expected strokes to hole out. GSPro deep rough uses the rough
 * column (it is heavier rough, not a punch-out recovery); unidentified
 * surfaces use rough too and the shot is marked provisional.
 */
export const tourExpectedStrokes = (lie: ShotLie, yards: number): number => {
  if (lie === 'green') return interpolate(Math.max(0, yards) * 3, BASELINES.putting)
  if (lie === 'tee') {
    // The tee table starts at 100 yd; shorter tee shots are valued from the fairway.
    return yards >= 100 ? interpolate(yards, BASELINES.tee) : interpolate(yards, BASELINES.fairway)
  }
  // Fringe has no tour table of its own; it plays like the fairway.
  if (lie === 'fairway' || lie === 'fringe') return interpolate(yards, BASELINES.fairway)
  if (lie === 'sand') return interpolate(yards, BASELINES.sand)
  return interpolate(yards, BASELINES.rough)
}

const horizontalMeters = (a: WorldPoint, b: WorldPoint) => Math.hypot(a.x - b.x, a.z - b.z)

const samePoint = (a: WorldPoint | null, b: WorldPoint | null) =>
  a != null && b != null && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.z - b.z) < 0.01

/** An auto putt: a record on the green whose start and end are the same point. */
const isAutoPuttRecord = (record: RoundShotRecord) =>
  lieFromSurface(record.startSurface) === 'green' && samePoint(record.start, record.end)

const isJunkRecord = (record: RoundShotRecord) =>
  // Pureplay sends no positions; its records are judged by distance (buildHoleByDistance).
  record.sim !== 'pureplay' && (record.start == null ||
  (record.start.x === 0 && record.start.z === 0) ||
  record.endSurface === 0 && record.carryYards === 0)

/** GSPro's round id when it isn't numbering a round: its practice range, and some full rounds. */
export const NO_GSPRO_ROUND_ID = -1
/**
 * A round Looper numbered itself from shots GSPro sent with no round id: minus the first shot's
 * time in seconds, so it is stable and never meets a GSPro round number.
 */
export const isSessionRoundId = (roundId: number) => roundId <= -1_000_000_000
const SESSION_GAP_MS = 2 * 60 * 60 * 1000
const SESSION_MIN_HOLES = 3

/**
 * GSPro sometimes plays a whole round on a real course with no round id (-1), the id it gives its
 * practice range. 16 Dec 2026: 10 full 18-hole rounds on 3 players in 30 days were filed as range
 * swings, with no score and no swings in the bag. Shots with no round id on a course that isn't a
 * range become a round per sitting: one course, no gap over 2 hours. A sitting on fewer than 3
 * holes stays as it was (a long-drive or one-hole practice course: 106 shots on hole 1).
 * Records that already carry a round id are left alone, so this can run more than once.
 */
export const splitSessionsWithoutRoundId = <T extends RoundShotRecord>(records: readonly T[]): T[] => {
  const timeOf = (record: T) => Date.parse(record.observedAt ?? '')
  const loose = records.filter((record) =>
    record.roundId === NO_GSPRO_ROUND_ID && (record.sim ?? 'gspro') === 'gspro' && record.courseKey != null &&
    !/range/i.test(record.courseKey) && Number.isFinite(timeOf(record)))
  if (loose.length === 0) return [...records]
  const ordered = [...loose].sort((a, b) => timeOf(a) - timeOf(b))
  const sittings: T[][] = []
  let current: T[] = []
  ordered.forEach((record) => {
    const last = current[current.length - 1]
    if (last && (last.courseKey !== record.courseKey || timeOf(record) - timeOf(last) > SESSION_GAP_MS)) {
      sittings.push(current)
      current = []
    }
    current.push(record)
  })
  sittings.push(current)
  const ids = new Map<T, number>()
  const used = new Set<number>()
  sittings.forEach((sitting) => {
    if (new Set(sitting.map((record) => record.holeNumber)).size < SESSION_MIN_HOLES) return
    // Two sittings can start in the same second (an upload stamps a whole round with one time).
    let id = -Math.floor(timeOf(sitting[0]) / 1000)
    while (used.has(id)) id -= 1
    used.add(id)
    sitting.forEach((record) => ids.set(record, id))
  })
  if (ids.size === 0) return [...records]
  return records.map((record) => {
    const id = ids.get(record)
    return id == null ? record : { ...record, roundId: id }
  })
}

export const isRangeRound = (courseKey: string | null, roundId: number) =>
  (roundId < 0 && !isSessionRoundId(roundId)) || /range/i.test(courseKey ?? '')

/** "GreyWolf_gsp" → "Grey Wolf"; used until the course file gives a real name. */
export const prettifyCourseKey = (courseKey: string | null) => {
  if (!courseKey) return 'Unknown course'
  const base = courseKey
    .replace(/_gsp$/i, '')
    .replace(/_v\d+$/i, '')
    .replace(/_\d+(_\d+)*$/, '')
    .replace(/_(al|[a-z]{2})$/i, '')
  return base
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

const categoryFor = (
  isPutt: boolean,
  startLie: ShotLie,
  startYds: number | null,
  par: number | null,
): ShotCategory | null => {
  if (isPutt) return 'putting'
  if (startYds == null) return null
  if (startLie === 'tee' && (par != null ? par >= 4 : startYds > LONG_TEE_SHOT_YDS)) return 'off-the-tee'
  if (startYds <= AROUND_GREEN_MAX_YDS) return 'around-green'
  return 'approach'
}

const emptyCategories = (): CategoryTotals => ({
  'off-the-tee': { sg: 0, shots: 0 },
  approach: { sg: 0, shots: 0 },
  'around-green': { sg: 0, shots: 0 },
  putting: { sg: 0, shots: 0 },
})

/**
 * GSPro mulligans. A mulligan leaves two records with the same shot number,
 * both starting from the same spot; the round carries on from one of them.
 * Keep the one the next shot was played from (or the one that holed out, or
 * the later one), and count the rest. Without this the two shots "don't follow
 * on", the hole is thrown out, and a round with a few mulligans looks like a
 * test session (a player's first full round, 18 Nov: 7 holes lost to 9 re-hits).
 */
export const resolveMulligans = (records: readonly RoundShotRecord[]): { shots: RoundShotRecord[]; mulligans: number } => {
  const byNumber = new Map<number, RoundShotRecord[]>()
  records.forEach((record) => {
    const list = byNumber.get(record.holeShot) ?? []
    list.push(record)
    byNumber.set(record.holeShot, list)
  })
  const near = (a: WorldPoint | null, b: WorldPoint | null) =>
    a != null && b != null && horizontalMeters(a, b) <= CHAIN_TOLERANCE_M
  const numbers = [...byNumber.keys()].sort((a, b) => a - b)
  const shots: RoundShotRecord[] = []
  let mulligans = 0
  numbers.forEach((number, index) => {
    const candidates = byNumber.get(number) as RoundShotRecord[]
    // Only re-hits from one spot are mulligans; anything else is left for the chain check to judge.
    const sameSpot = candidates.length > 1 && candidates.every((candidate) => near(candidate.start, candidates[0].start))
    if (!sameSpot) {
      shots.push(...candidates)
      return
    }
    const next = byNumber.get(numbers[index + 1]) ?? []
    const playedOn = candidates.filter((candidate) =>
      next.length ? next.some((following) => near(candidate.end, following.start)) : candidate.isHoled)
    // Records arrive in the order GSPro wrote them, so the last of the choices is the latest hit.
    const pool = playedOn.length ? playedOn : candidates
    shots.push(pool[pool.length - 1])
    mulligans += candidates.length - 1
  })
  return { shots, mulligans }
}

/**
 * A drop, as GSPro writes it (Danny, Calusa Pines, 8 Dec: holes 9 and 17 stopped counting after a
 * drop). GSPro numbers the penalty as the next shot and writes the shot that went in again: from the
 * same spot, with the same carry, finishing where the ball was dropped. The shot after it is played
 * from there. So: one shot number on, the same start and carry, finishing no nearer the hole, and
 * the next shot starts at its end.
 */
const isGsproDropRecord = (
  previous: RoundShotRecord, record: RoundShotRecord, next: RoundShotRecord | undefined, cup: WorldPoint | null,
) => {
  if (record.holeShot !== previous.holeShot + 1 || record.isHoled) return false
  if (!previous.start || !record.start || !previous.end || !record.end) return false
  if (horizontalMeters(previous.start, record.start) > REHIT_TOLERANCE_M) return false
  if (previous.carryYards == null || record.carryYards == null || Math.abs(previous.carryYards - record.carryYards) > 0.5) return false
  if (samePoint(previous.end, record.end)) return false
  if (cup && horizontalMeters(record.end, cup) < horizontalMeters(previous.end, cup) - DROP_NEARER_TOLERANCE_M) return false
  return next?.start != null && horizontalMeters(record.end, next.start) <= CHAIN_TOLERANCE_M
}

/** A hole's totals from its shots: strokes, putts, greens and fairways in regulation, strokes gained. */
const holeTotals = (shots: RoundShot[], complete: boolean, par: number | null, autoPutt: boolean, swings: number) => {
  const putts = shots.filter((shot) => shot.isPutt).length
  const penaltyStrokes = shots.reduce((sum, shot) => sum + (shot.penaltyStrokes ?? 0), 0)
  // Strokes really taken after each shot (penalties included), for Caddie vs you: what Looper
  // expected its pick to leave against what the player went on to take.
  const shotsWithAfter = complete
    ? shots.map((shot, index) => ({
      ...shot,
      strokesAfter: shots.slice(index).reduce((sum, later) => sum + (later.penaltyStrokes ?? 0), 0) + (shots.length - 1 - index),
    }))
    : shots
  let gir: boolean | null = null
  if (complete && par != null) {
    const firstOnGreen = shots.findIndex((shot) => shot.endLie === 'green' || shot.endLie === 'holed')
    // Strokes taken to get there, penalty strokes included.
    const strokesToGreen = firstOnGreen + 1 + shots.slice(0, firstOnGreen + 1).reduce((sum, shot) => sum + (shot.penaltyStrokes ?? 0), 0)
    gir = firstOnGreen >= 0 && strokesToGreen <= par - 2
  }
  const fir = complete && par != null && par >= 4 ? shots[0]?.endLie === 'fairway' : null
  const sg = complete && shots.every((shot) => shot.sg != null || (shot.isPutt && autoPutt))
    ? shots.reduce((sum, shot) => sum + (shot.sg ?? 0), 0)
    : null
  return { strokes: swings + penaltyStrokes, penaltyStrokes, putts, gir, fir, sg, shots: shotsWithAfter }
}

/**
 * A Pureplay hole (12 Dec). Pureplay sends no ball or pin positions, so nothing can be checked by
 * where shots start and finish. Its own records are taken as they are: each shot's distance to the
 * hole before and after, the lie, the penalty strokes it cost. Mulligans never reach here (Pureplay
 * names them and they're left out when the round is saved).
 */
const buildHoleByDistance = (holeNumber: number, records: RoundShotRecord[], par: number | null, autoPutt: boolean): RoundHole => {
  const ordered = [...records].sort((a, b) => a.holeShot - b.holeShot)
  const holedRecord = ordered.find((record) => record.isHoled) ?? null
  const firstLie = lieFromSurface(ordered[0]?.startSurface ?? null)
  const startsAtTee = ordered[0]?.holeShot === 1 && firstLie !== 'green'
  const complete = holedRecord != null && startsAtTee
  let previousEnd: number | null = null
  const shots = ordered.map((record, index): RoundShot => {
    const next = ordered[index + 1]
    const startLie = index === 0 && startsAtTee ? 'tee' : lieFromSurface(record.startSurface)
    const isPutt = startLie === 'green'
    const startYds = record.startDistanceYds ?? previousEnd
    const penaltyStrokes = Math.max(0, record.simPenaltyStrokes ?? 0)
    // After a penalty the ball is in play where the next shot is played from.
    const playedFromYds = penaltyStrokes > 0 ? next?.startDistanceYds ?? null : null
    const landedLie: ShotLie | 'holed' = record.isHoled ? 'holed' : lieFromSurface(record.endSurface)
    const endLie: ShotLie | 'holed' = penaltyStrokes > 0 && next ? lieFromSurface(next.startSurface) : landedLie
    const endYds = record.isHoled ? 0 : Math.max(0, playedFromYds ?? record.distanceToPinYds ?? 0)
    previousEnd = endYds
    const reHit = penaltyStrokes > 0 && startYds != null && playedFromYds != null && Math.abs(playedFromYds - startYds) <= 2
    const startValue = startYds != null ? tourExpectedStrokes(startLie, startYds) : null
    const endValue = endLie === 'holed' ? 0 : tourExpectedStrokes(endLie, endYds)
    return {
      holeNumber,
      number: record.holeShot,
      club: isPutt ? 'Putter' : record.club,
      clubSource: isPutt ? null : record.clubSource,
      ...lockOf(record),
      clubConfidence: record.clubConfidence,
      recommendedClub: record.recommendedClub,
      paperCostStrokes: record.paperCostStrokes ?? null,
      pickExpectedStrokes: record.pickExpectedStrokes ?? null,
      modelBasis: record.modelBasis ?? null,
      isPutt,
      conceded: record.isGimme,
      holed: record.isHoled,
      startLie,
      endLie,
      startSurfaceRaw: record.startSurface,
      endSurfaceRaw: record.endSurface,
      startYds,
      endYds,
      carryYards: record.carryYards,
      spinAxisDegrees: record.spinAxisDegrees,
      category: categoryFor(isPutt, startLie, startYds, par),
      sg: startValue != null && (!isPutt || !autoPutt) ? startValue - endValue - 1 - penaltyStrokes : null,
      penaltyStrokes,
      penalty: penaltyStrokes > 0 ? (reHit ? 're-hit' : 'drop') : null,
      provisional: startLie === 'unknown' || endLie === 'unknown',
      start: null,
      end: null,
      ballSpeedMph: record.ballSpeedMph ?? null,
      startDirectionDeg: record.startDirectionDeg ?? null,
      aimDirectionDeg: null,
      cup: null,
      passHole: null,
    }
  })
  return { holeNumber, par, complete, broken: false, mulligans: 0, pin: null, ...holeTotals(shots, complete, par, autoPutt, shots.length) }
}

/**
 * GSPro ending a hole itself (a concede, or a hole skipped): it writes one last holed record that
 * goes nowhere new, numbered with the score it gave. Either the last shot again, unchanged, two or
 * more numbers on ("1 tee to fairway, 2 fairway to green, then that record again as 6, holed"), or,
 * with no shot played, a single holed record that starts and ends on one spot. Found 15 Dec by
 * the nightly score check: 150-odd holes in 30 days, every one thrown out as "a doubled shot",
 * while GSPro's log (lib/concededHoles.ts) had caught concedes in 2 rounds of 380.
 */
const gsproEndedHole = (ordered: readonly RoundShotRecord[]): { score: number; played: RoundShotRecord[] } | null => {
  const last = ordered[ordered.length - 1]
  if (!last?.isHoled || last.isGimme) return null
  const previous = ordered[ordered.length - 2]
  if (!previous) {
    // No shot played: nothing on the green holes out in one record numbered 2 or more.
    return last.holeShot >= 2 && lieFromSurface(last.startSurface) !== 'green' ? { score: last.holeShot, played: [] } : null
  }
  const sameAgain = samePoint(previous.start, last.start) && samePoint(previous.end, last.end)
  if (!sameAgain || last.holeShot < previous.holeShot + 2) return null
  return { score: last.holeShot, played: ordered.slice(0, -1) }
}

/**
 * GSPro's own score for a hole: the number of its holed shot (GSPro counts every stroke itself,
 * penalties included). Null when GSPro didn't finish the hole, or the hole isn't GSPro's.
 */
export const gsproHoleScore = (records: readonly RoundShotRecord[]): number | null => {
  if (records.some((record) => record.sim === 'muni' || record.sim === 'pureplay')) return null
  const holed = records.filter((record) => record.isHoled && record.holeShot > 0).map((record) => record.holeShot)
  if (holed.length === 0) return null
  const score = Math.max(...holed)
  // Practice logged as a round: one hole with hundreds of swings (15 Dec: 206 and 259). Not golf.
  return score > MAX_GSPRO_HOLE_SCORE ? null : score
}
/** A GSPro count above this is practice on one hole, not a hole of golf. */
const MAX_GSPRO_HOLE_SCORE = 20

/**
 * Follow the ball from the tee to the cup: each next shot starts where the last one stopped. Shots
 * off that path (mulligans, copies, a hole played twice) are left out; a gap in GSPro's numbering
 * along the path is a stroke GSPro charged there. Null when no path reaches the cup.
 */
const followBall = (records: readonly RoundShotRecord[]): RoundShotRecord[] | null => {
  const shots = records.filter((record) => record.holeShot > 0)
    .sort((a, b) => a.holeShot - b.holeShot || (a.observedAt ?? '').localeCompare(b.observedAt ?? ''))
  const leadsOn = (from: RoundShotRecord) => (candidate: RoundShotRecord) => candidate.holeShot > from.holeShot
    && from.end != null && candidate.start != null && horizontalMeters(from.end, candidate.start) <= CHAIN_TOLERANCE_M
  const walk = (path: RoundShotRecord[], depth: number): RoundShotRecord[] | null => {
    const current = path[path.length - 1]
    if (current.isHoled) return path
    if (depth > 40) return null
    const next = shots.filter(leadsOn(current))
    if (next.length === 0) return null
    // Lowest number first; at one number, the latest write (GSPro's last word on that stroke).
    const lowest = Math.min(...next.map((candidate) => candidate.holeShot))
    const atLowest = next.filter((candidate) => candidate.holeShot === lowest).reverse()
    for (const candidate of [...atLowest, ...next.filter((c) => c.holeShot !== lowest)]) {
      const found = walk([...path, candidate], depth + 1)
      if (found) return found
    }
    return null
  }
  // From the last tee shot that leads anywhere (an earlier one is a mulligan).
  const tees = shots.filter((record) => record.holeShot === 1 && lieFromSurface(record.startSurface) !== 'green').reverse()
  for (const tee of tees) {
    const found = walk([tee], 0)
    if (found) return found
  }
  return null
}

/**
 * When the current rules don't score a hole the way GSPro counted it: follow the ball, and if the path
 * adds up to GSPro's number, use it with strokes gained; otherwise GSPro's score, shots shown without
 * strokes gained (scoredByGspro). Holes the current rules already score as GSPro did never get here.
 */
const holeByGsproCount = (
  holeNumber: number,
  records: RoundShotRecord[],
  current: RoundHole,
  score: number,
  par: number | null,
  autoPutt: boolean,
): RoundHole => {
  const path = followBall(records)
  if (path && path[path.length - 1].holeShot === score) {
    const chargedCopies = new Map<RoundShotRecord, number>()
    const givenFinishes = new Set<RoundShotRecord>()
    const onPathSet = new Set(path)
    path.forEach((record, index) => {
      const next = path[index + 1]
      if (next && next.holeShot > record.holeShot + 1) {
        const gap = next.holeShot - record.holeShot - 1
        // Strokes skipped along the path. When the skipped swings were from the spot the next shot was
        // played from (hitting again), they belong to that shot; otherwise (a penalty, a copy) to the
        // shot before, as GSPro's other extra strokes are.
        const hitAgain = records.some((other) => !onPathSet.has(other) && other.holeShot > record.holeShot
          && other.holeShot < next.holeShot && other.start != null && next.start != null
          && horizontalMeters(other.start, next.start) <= REHIT_TOLERANCE_M)
        const charged = hitAgain ? next : record
        chargedCopies.set(charged, (chargedCopies.get(charged) ?? 0) + gap)
      }
      const before = path[index - 1]
      if (before && record.isHoled && samePoint(before.start, record.start) && samePoint(before.end, record.end)) givenFinishes.add(record)
    })
    const pin = path[path.length - 1].end
    const shots = shotsAlongHole(holeNumber, path, { penaltyAfter: new Map(), chargedCopies, givenFinishes }, pin, true, par, autoPutt)
    const onPath = new Set(path)
    const mulligans = records.filter((record) => record.holeShot > 0 && !onPath.has(record)
      && path.some((kept) => kept.holeShot === record.holeShot && kept.start != null && record.start != null
        && horizontalMeters(kept.start, record.start) <= REHIT_TOLERANCE_M)).length
    return {
      holeNumber, par, complete: true, broken: false, mulligans, pin,
      ...holeTotals(shots, true, par, autoPutt, path.length),
    }
  }
  const shots = current.shots.map((shot) => ({ ...shot, sg: null }))
  return {
    ...current, complete: true, broken: false, scoredByGspro: true, strokes: score,
    shots, sg: null, gir: null, fir: null, penaltyStrokes: 0,
  }
}

export type ScoringMethod = 'gspro-count' | 'current'

const buildHole = (
  holeNumber: number,
  records: RoundShotRecord[],
  par: number | null,
  autoPutt: boolean,
  method: ScoringMethod = 'gspro-count',
): RoundHole => {
  const hole = buildHoleCurrent(holeNumber, records, par, autoPutt)
  if (method === 'current' || hole.conceded) return hole
  // The current rules first; only a hole they don't score the way GSPro counted it is redone.
  const score = gsproHoleScore(records)
  if (score == null || (hole.complete && hole.strokes === score)) return hole
  // A hole that starts on the green is putting practice, as before.
  const first = records.filter((record) => record.holeShot === 1)
  if (first.length > 0 && first.every((record) => lieFromSurface(record.startSurface) === 'green')) return hole
  return holeByGsproCount(holeNumber, records, hole, score, par, autoPutt)
}

const buildHoleCurrent = (
  holeNumber: number,
  records: RoundShotRecord[],
  par: number | null,
  autoPutt: boolean,
): RoundHole => {
  if (records.length > 0 && records.every((record) => record.sim === 'pureplay')) {
    return buildHoleByDistance(holeNumber, records, par, autoPutt)
  }
  const ended = gsproEndedHole([...resolveMulligans(records).shots].sort((a, b) => a.holeShot - b.holeShot))
  if (ended) {
    // The shots played are kept for the map and the list; the score is GSPro's, and like any
    // conceded hole it has no strokes gained, fairway or green in regulation.
    const played = ended.played.length > 0 ? buildPlayedHole(holeNumber, ended.played, par, autoPutt) : null
    return {
      holeNumber, par, mulligans: played?.mulligans ?? 0, pin: null, putts: played?.putts ?? 0,
      penaltyStrokes: 0, shots: played?.shots ?? [],
      complete: true, broken: false, conceded: true, strokes: ended.score, gir: null, fir: null, sg: null,
    }
  }
  return buildPlayedHole(holeNumber, records, par, autoPutt)
}

type HoleMarks = Readonly<{
  penaltyAfter: ReadonlyMap<RoundShotRecord, { kind: 're-hit' | 'drop'; next: RoundShotRecord }>
  chargedCopies: ReadonlyMap<RoundShotRecord, number>
  givenFinishes: ReadonlySet<RoundShotRecord>
}>

/** The shots of a hole, in order, with lies, distances and strokes gained. */
const shotsAlongHole = (
  holeNumber: number,
  kept: readonly RoundShotRecord[],
  marks: HoleMarks,
  pin: WorldPoint | null,
  startsAtTee: boolean,
  par: number | null,
  autoPutt: boolean,
): RoundShot[] => {
  const shots: RoundShot[] = []
  const { penaltyAfter, chargedCopies, givenFinishes } = marks
  let previousEnd: number | null = null
  kept.forEach((record, index) => {
    const startLie = index === 0 && startsAtTee ? 'tee' : lieFromSurface(record.startSurface)
    const isPutt = startLie === 'green'
    const landedLie: ShotLie | 'holed' = record.isHoled ? 'holed' : lieFromSurface(record.endSurface)
    let startYds: number | null = null
    if (index === 0) {
      startYds = pin && record.start ? horizontalMeters(record.start, pin) * METERS_TO_YARDS : null
    } else {
      startYds = previousEnd
    }
    // After a penalty the ball is in play where the next shot starts (the same spot again, or the
    // drop), and the shot is charged the extra stroke.
    const penalty = penaltyAfter.get(record) ?? null
    const copyStrokes = chargedCopies.get(record) ?? 0
    const playedFromYds = penalty && pin && penalty.next.start
      ? horizontalMeters(penalty.next.start, pin) * METERS_TO_YARDS
      : null
    const endLie: ShotLie | 'holed' = penalty ? lieFromSurface(penalty.next.startSurface) : landedLie
    const endYds = record.isHoled ? 0 : Math.max(0, playedFromYds ?? record.distanceToPinYds ?? 0)
    previousEnd = record.isHoled ? 0 : playedFromYds ?? record.distanceToPinYds
    const provisional = startLie === 'unknown' || endLie === 'unknown'
    const startValue = startYds != null ? tourExpectedStrokes(startLie, startYds) : null
    const endValue = endLie === 'holed' ? 0 : tourExpectedStrokes(endLie, endYds)
    const sg = startValue != null && (!isPutt || !autoPutt) ? startValue - endValue - 1 - (penalty ? 1 : 0) - copyStrokes : null
    const putterByIndex = record.gsproClubIndex === GSPRO_PUTTER_CLUB_INDEX
    shots.push({
      holeNumber,
      number: record.holeShot,
      // Inference only knows full swings and labels putter strokes "SW"; a
      // stroke from the green is a putt unless the player armed another club.
      club: isPutt && !(record.clubSource === 'armed' && record.club) ? 'Putter' : record.club,
      clubSource: isPutt && record.clubSource !== 'armed'
        ? (putterByIndex ? 'gspro-putter' : null)
        : record.clubSource,
      ...lockOf(record),
      clubConfidence: record.clubConfidence,
      recommendedClub: record.recommendedClub,
      paperCostStrokes: record.paperCostStrokes ?? null,
      pickExpectedStrokes: record.pickExpectedStrokes ?? null,
      modelBasis: record.modelBasis ?? null,
      isPutt,
      // An auto putt is given, like a gimme: a stroke, not a putt the player made or missed.
      conceded: record.isGimme || isAutoPuttRecord(record) || givenFinishes.has(record),
      holed: record.isHoled,
      startLie,
      endLie,
      startSurfaceRaw: record.startSurface,
      endSurfaceRaw: record.endSurface,
      startYds,
      endYds,
      carryYards: record.carryYards,
      spinAxisDegrees: record.spinAxisDegrees,
      category: categoryFor(isPutt, startLie, startYds, par),
      sg,
      penaltyStrokes: (penalty ? 1 : 0) + copyStrokes,
      penalty: penalty?.kind ?? (copyStrokes > 0 ? 'stroke' : null),
      provisional,
      start: record.start,
      end: record.end,
      ballSpeedMph: record.ballSpeedMph ?? null,
      startDirectionDeg: record.startDirectionDeg ?? null,
      aimDirectionDeg: record.aimDirectionDeg ?? null,
      cup: record.cup ?? null,
      passHole: record.passHole ?? null,
    })
  })

  return shots
}

const buildPlayedHole = (
  holeNumber: number,
  records: RoundShotRecord[],
  par: number | null,
  autoPutt: boolean,
): RoundHole => {
  // A shot written twice where the second copy shares its number with the real next shot ("1, 1 again
  // as 2, then the real 2") is a double write, not a stroke: GSPro's own count skips it.
  const numbered = new Map<number, number>()
  records.forEach((record) => numbered.set(record.holeShot, (numbered.get(record.holeShot) ?? 0) + 1))
  const doubleWrite = (record: RoundShotRecord) => !record.isHoled && (numbered.get(record.holeShot) ?? 0) > 1
    && records.some((other) => other.holeShot === record.holeShot - 1
      && samePoint(other.start, record.start) && samePoint(other.end, record.end))
  const resolved = resolveMulligans(records.filter((record) => !doubleWrite(record)))
  const ordered = [...resolved.shots].sort((a, b) => a.holeShot - b.holeShot)
  const kept: RoundShotRecord[] = []
  // Penalties (7 Dec). GSPro has no penalty flag, but a penalty stroke skips a shot number (shot 1,
  // then shot 3), and the next shot is a re-hit from the same spot (out of bounds) or a drop no
  // nearer the hole (water). Those holes used to be thrown out as "shots that don't follow on":
  // 18 of 22 penalties in five weeks, so the worst holes were missing from the stats.
  const penaltyAfter = new Map<RoundShotRecord, { kind: 're-hit' | 'drop'; next: RoundShotRecord }>()
  const givenFinishes = new Set<RoundShotRecord>()
  // Strokes GSPro charged by writing a shot again, unchanged, under the next number (Woodbridge,
  // 15 Dec: two par-3 tee shots each written twice, and the player's GSPro scorecard has both holes
  // as bogeys). The ball stays where it was; the shot before is charged the stroke.
  const chargedCopies = new Map<RoundShotRecord, number>()
  const cup = ordered.find((record) => record.isHoled)?.end ?? null
  let broken = false
  for (const [index, record] of ordered.entries()) {
    const previous = kept[kept.length - 1]
    if (previous && isGsproDropRecord(previous, record, ordered[index + 1], cup)) {
      // GSPro's own record of a drop: left out, so the next shot is seen as played from the drop
      // after a skipped number, which is how a penalty is counted below.
      continue
    }
    if (previous) {
      const chained = previous.end != null && record.start != null
        && horizontalMeters(previous.end, record.start) <= CHAIN_TOLERANCE_M
      // GSPro's auto putt writes each putt as a record that goes nowhere, at the ball: a two-putt
      // is two identical records. That is not a doubled shot (Neil, 7 Dec: every auto two-putt hole
      // was thrown out, leaving "6 random holes" of 18).
      const identical = samePoint(previous.start, record.start) && samePoint(previous.end, record.end)
      // The other way GSPro gives a putt: after a stroked putt it writes the same record again,
      // marked holed (Neil's Pebble Beach, 3 Dec: a putt left 12 ft, then its copy "holed").
      // Off the green too: an approach left inside the gimme circle is written again, holed, as the
      // next number ("5 fairway to green, then that record again as 6, holed"). One stroke, given.
      const nextNumber = record.holeShot === previous.holeShot + 1 + (chargedCopies.get(previous) ?? 0)
      // On the green the holing putt is sometimes written twice, both holed, the second as the
      // given stroke ("3 holed with a gimme, then 3 again as 4"): GSPro's score is the second number.
      const givenFinish = identical && record.isHoled
        && (previous.isHoled ? nextNumber && lieFromSurface(record.startSurface) === 'green'
          : lieFromSurface(record.startSurface) === 'green' || nextNumber)
      if (givenFinish) givenFinishes.add(record)
      // A gimme GSPro wrote from somewhere other than where the last putt stopped: still the next
      // stroke, and the ball is holed.
      const gimmeFinish = record.isGimme && record.isHoled && nextNumber && lieFromSurface(record.startSurface) === 'green'
      const copied = identical && !isAutoPuttRecord(record) && !givenFinish
      // Numbers already used by charged copies of the shot before.
      const charged = chargedCopies.get(previous) ?? 0
      // Only an exact copy, lies included: a copy that turns a shot's lie into "green" is a re-sent
      // test record (the FarmLinks Live Caddie test session), not a stroke.
      if (copied && record.holeShot === previous.holeShot + 1 + charged
        && record.startSurface === previous.startSurface && record.endSurface === previous.endSurface
        && lieFromSurface(previous.startSurface) !== 'green') {
        chargedCopies.set(previous, charged + 1)
        continue
      }
      const skippedOne = record.holeShot === previous.holeShot + 2 + charged
      // A re-hit after a ball that finished in play (fairway, fringe, green) is the player choosing
      // to hit again, usually testing (Shinnecock, 21 Nov: chips re-hit from one spot). GSPro charges
      // a stroke for it too, but it isn't golf: left for the chain check, as before.
      const finishedInPlay = ['fairway', 'fringe', 'green'].includes(lieFromSurface(previous.endSurface))
      const sameSpot = previous.start != null && record.start != null
        && horizontalMeters(previous.start, record.start) <= REHIT_TOLERANCE_M
      const reHit = skippedOne && sameSpot && !finishedInPlay
      // A drop is never nearer the hole than where the ball finished; a shot the companion missed is.
      const dropped = skippedOne && !sameSpot && !chained && cup != null && record.start != null && previous.end != null
        && horizontalMeters(record.start, cup) >= horizontalMeters(previous.end, cup) - DROP_NEARER_TOLERANCE_M
      if (skippedOne && !copied && (reHit || dropped || chained)) {
        penaltyAfter.set(previous, { kind: reHit ? 're-hit' : 'drop', next: record })
      } else if ((!chained && !givenFinish && !gimmeFinish) || copied) {
        broken = true
        break
      }
    }
    kept.push(record)
  }

  const holedRecord = kept.find((record) => record.isHoled) ?? null
  const pin = holedRecord?.end ?? null
  // Shot 1 is the tee shot whatever turf GSPro says it was hit from: plenty of courses draw their
  // tee boxes, or their forward tees, as fairway (187 of 1,404 first shots in five weeks; Neil's
  // Cabot Cliffs lost 15 holes to it). A hole that starts on the green is putting practice.
  const firstLie = lieFromSurface(kept[0]?.startSurface ?? null)
  const startsAtTee = kept[0]?.holeShot === 1 && firstLie !== 'green'
  const complete = !broken && holedRecord != null && startsAtTee

  const shots = shotsAlongHole(holeNumber, kept, { penaltyAfter, chargedCopies, givenFinishes }, pin, startsAtTee, par, autoPutt)

  return {
    holeNumber,
    par,
    complete,
    broken,
    mulligans: resolved.mulligans,
    pin,
    ...holeTotals(shots, complete, par, autoPutt, complete ? kept.length : shots.length),
  }
}

/**
 * A hole the player conceded: GSPro's score for it stands in for the strokes not played, and the
 * hole counts as finished. A hole already played out, or one whose shots don't follow on, is left alone,
 * and so is a score lower than the strokes already taken (not this hole's concede).
 */
const concededHole = (hole: RoundHole, given: { score: number; conceded: boolean } | undefined): RoundHole => {
  if (!given?.conceded || hole.complete || hole.broken || given.score < hole.strokes) return hole
  return { ...hole, complete: true, conceded: true, strokes: given.score, gir: null, fir: null, sg: null }
}

export const buildRound = (
  roundId: number,
  records: RoundShotRecord[],
  course: CourseInfo = {},
  flags: RoundFlags = {},
  method: ScoringMethod = 'gspro-count',
): RoundSummary => {
  const courseKey = records.find((record) => record.courseKey)?.courseKey ?? null
  const playedAt = records
    .map((record) => record.observedAt)
    .filter((value): value is string => Boolean(value))
    .sort()[0] ?? null
  const usable = records.filter((record) => !isJunkRecord(record))
  // Auto putt shows in the records themselves, so the round is marked without the player having
  // to say so; their own choice on the round's page still wins.
  // Some rounds mix the two (auto putt switched on part-way): the round is an auto putt round when
  // more of its putts were given than stroked.
  const givenPutts = usable.filter(isAutoPuttRecord).length
  const strokedPutts = usable.filter((record) => lieFromSurface(record.startSurface) === 'green' && !record.isGimme && !isAutoPuttRecord(record)).length
  const autoPutt = flags.autoPutt ?? givenPutts > strokedPutts
  const byHole = new Map<number, RoundShotRecord[]>()
  usable.forEach((record) => {
    const list = byHole.get(record.holeNumber) ?? []
    list.push(record)
    byHole.set(record.holeNumber, list)
  })
  const holes = [...byHole.entries()]
    .sort(([a], [b]) => a - b)
    .map(([holeNumber, list]) => buildHole(holeNumber, list, course.pars?.[holeNumber] ?? null, autoPutt, method))
    .map((hole) => concededHole(hole, flags.holeScores?.[hole.holeNumber]))
  // A hole conceded from the tee has no shots at all, so it isn't in the records.
  Object.entries(flags.holeScores ?? {}).forEach(([key, given]) => {
    const holeNumber = Number(key)
    if (!given.conceded || holes.some((hole) => hole.holeNumber === holeNumber)) return
    // Only beside holes that were played: a stray score never adds a hole to someone's range session.
    if (!holes.some((hole) => Math.abs(hole.holeNumber - holeNumber) === 1)) return
    holes.push({
      holeNumber, par: course.pars?.[holeNumber] ?? null, complete: true, broken: false, conceded: true, mulligans: 0,
      strokes: given.score, penaltyStrokes: 0, putts: 0, gir: null, fir: null, sg: null, pin: null, shots: [],
    })
  })
  holes.sort((a, b) => a.holeNumber - b.holeNumber)

  const complete = holes.filter((hole) => hole.complete)
  const brokenHoles = holes.filter((hole) => hole.broken).length
  const categories = emptyCategories()
  let total = 0
  let totalShots = 0
  complete.forEach((hole) => {
    hole.shots.forEach((shot) => {
      if (shot.sg == null || shot.category == null) return
      categories[shot.category].sg += shot.sg
      categories[shot.category].shots += 1
      total += shot.sg
      totalShots += 1
    })
  })

  let status: RoundStatus
  if (isRangeRound(courseKey, roundId)) status = 'range'
  else if (complete.length >= 18) status = 'full'
  else if (complete.length < 2) status = 'fragment'
  else status = 'partial'

  const parKnown = complete.length > 0 && complete.every((hole) => hole.par != null)
  const summary: RoundSummary = {
    roundId,
    courseKey,
    courseName: course.name?.trim() || prettifyCourseKey(courseKey),
    playedAt,
    status,
    holes,
    holesPlayed: holes.length,
    completeHoles: complete.length,
    strokes: complete.reduce((sum, hole) => sum + hole.strokes, 0),
    par: parKnown ? complete.reduce((sum, hole) => sum + (hole.par ?? 0), 0) : null,
    putts: complete.reduce((sum, hole) => sum + hole.putts, 0),
    gir: {
      hit: complete.filter((hole) => hole.gir === true).length,
      of: complete.filter((hole) => hole.gir != null).length,
    },
    fir: {
      hit: complete.filter((hole) => hole.fir === true).length,
      of: complete.filter((hole) => hole.fir != null).length,
    },
    sg: { total: totalShots > 0 ? total : null, categories },
    autoPutt,
    countState: flags.countState ?? null,
    counts: false,
    unknownLieShots: holes.reduce(
      (sum, hole) => sum + hole.shots.filter((shot) => shot.provisional).length,
      0,
    ),
    brokenHoles,
    mulligans: holes.reduce((sum, hole) => sum + hole.mulligans, 0),
    shotCount: records.length,
  }
  summary.counts = roundCounts(summary, summary.countState)
  return summary
}

export const buildRounds = (
  records: RoundShotRecord[],
  courses: Readonly<Record<string, CourseInfo>> = {},
  flags: Readonly<Record<number, RoundFlags>> = {},
  /** 'current': the rules before GSPro's count was used (15 Dec), to compare. */
  method: ScoringMethod = 'gspro-count',
): RoundSummary[] => {
  const byRound = new Map<number, RoundShotRecord[]>()
  // An On Course Practice session is not a round (Brian, 22 Dec: one showed up in Rounds with
  // nothing in it). It is one when GSPro counted none of its shots toward a round. A round id that
  // holds both a round and practice shots is left as it was.
  const countedRounds = new Set<number>()
  splitSessionsWithoutRoundId(records).forEach((record) => {
    if (!record.practice) countedRounds.add(record.roundId)
    // GSPro numbers a hole's strokes from 1. Shot 0 is not a stroke: range swings hit just before a
    // round can be logged under it as hole 1, shot 0 (Woodbridge, 15 Dec: 22 range swings, LW up to
    // Driver from one spot 140 yd from the tee, threw out hole 1 and showed as 22 "mulligans").
    // 770 such rows in 117 rounds; 131 finished holes were lost to them.
    if (record.holeShot === 0) return
    const list = byRound.get(record.roundId) ?? []
    list.push(record)
    byRound.set(record.roundId, list)
  })
  return [...byRound.entries()]
    .map(([roundId, list]) => {
      const courseKey = list.find((record) => record.courseKey)?.courseKey ?? ''
      const round = buildRound(roundId, list, courses[courseKey] ?? {}, flags[roundId] ?? {}, method)
      // Filed with the range: never in Rounds, scores or Your game. Its locked-in swings still
      // count toward the bag, the same as a round's.
      return countedRounds.has(roundId) ? round : { ...round, status: 'range' as const, counts: false }
    })
    .sort((a, b) => (b.playedAt ?? '').localeCompare(a.playedAt ?? ''))
}

/** Shots on complete holes, the only ones whose strokes gained can be trusted. */
export const scoredShots = (round: RoundSummary) =>
  round.holes.filter((hole) => hole.complete).flatMap((hole) => hole.shots)

/**
 * Strokes gained vs the tour per 18 holes, from every finished hole in rounds that count, partial
 * rounds included (Brian, 8 Dec: "shouldn't it just include the counted holes?"). Conceded holes
 * and holes with no scored shot are left out of the hole count as well.
 */
export const sgPer18Holes = (rounds: readonly RoundSummary[]) => {
  let sg = 0
  let holes = 0
  let counted = 0
  for (const round of rounds) {
    if (!round.counts || round.status === 'range') continue
    let roundHoles = 0
    for (const hole of round.holes) {
      if (!hole.complete || hole.conceded) continue
      const scored = hole.shots.filter((shot) => shot.sg != null && shot.category != null)
      if (scored.length === 0) continue
      sg += scored.reduce((sum, shot) => sum + (shot.sg as number), 0)
      roundHoles += 1
    }
    holes += roundHoles
    if (roundHoles > 0) counted += 1
  }
  return { perRound: holes > 0 ? (sg / holes) * 18 : null, holes, rounds: counted }
}

/**
 * How far the ball went, flat, in yards: where it was hit from to where it stopped (to the cup when
 * holed). Null without both spots, and after a penalty (the next spot isn't where the ball went).
 */
export const shotLengthYds = (shot: Pick<RoundShot, 'start' | 'end' | 'penalty' | 'holed' | 'startYds'>): number | null => {
  if (shot.penalty === 're-hit' || shot.penalty === 'drop') return null
  if (shot.holed && shot.startYds != null) return shot.startYds
  if (!shot.start || !shot.end) return null
  return horizontalMeters(shot.start, shot.end) * METERS_TO_YARDS
}

/** Largest per-shot gains and the largest loss: "the round in three shots". */
export const keyShots = (round: RoundSummary, gains = 2, losses = 1) => {
  const shots = scoredShots(round).filter((shot) => shot.sg != null)
  const sorted = [...shots].sort((a, b) => (b.sg ?? 0) - (a.sg ?? 0))
  const best = sorted.filter((shot) => (shot.sg ?? 0) > 0).slice(0, gains)
  const worst = sorted.reverse().filter((shot) => (shot.sg ?? 0) < 0).slice(0, losses)
  return { best, worst }
}

export type ShotMapPoint = Readonly<{ right: number; forward: number }>

/**
 * Hole shots in yards with the first shot's start at the origin and the pin
 * straight up the page (+forward). Works on any course: it only needs GSPro's
 * own positions.
 */
export const holeShotMap = (hole: RoundHole) => {
  const first = hole.shots[0]?.start
  const pin = hole.pin ?? hole.shots[hole.shots.length - 1]?.end ?? null
  if (!first || !pin) return null
  const angle = Math.atan2(pin.x - first.x, pin.z - first.z)
  const toLocal = (point: WorldPoint): ShotMapPoint => {
    const dx = point.x - first.x
    const dz = point.z - first.z
    return {
      right: (dx * Math.cos(angle) - dz * Math.sin(angle)) * METERS_TO_YARDS,
      forward: (dx * Math.sin(angle) + dz * Math.cos(angle)) * METERS_TO_YARDS,
    }
  }
  return {
    tee: toLocal(first),
    pin: toLocal(pin),
    segments: hole.shots
      .filter((shot) => shot.start && shot.end)
      .map((shot) => ({ shot, from: toLocal(shot.start!), to: toLocal(shot.end!) })),
  }
}

/** Full-swing carries from a clean lie, grouped by club, for "out here vs the range". */
export const onCourseCarriesByClub = (rounds: readonly RoundSummary[]) => {
  const byClub = new Map<string, { carries: number[]; confidences: number[]; armed: number }>()
  rounds
    .filter((round) => round.status === 'full' || round.status === 'partial')
    .flatMap(scoredShots)
    .forEach((shot) => {
      if (shot.isPutt || !shot.club || shot.club === 'Putter') return
      if (shot.lockFits === false) return // Looper's own lock, and the ball doesn't look like the club
      if (shot.startLie !== 'tee' && shot.startLie !== 'fairway') return
      if (shot.carryYards == null || shot.carryYards < 40) return
      const entry = byClub.get(shot.club) ?? { carries: [], confidences: [], armed: 0 }
      entry.carries.push(shot.carryYards)
      if (shot.clubSource === 'armed') entry.armed += 1
      else if (shot.clubConfidence != null) entry.confidences.push(shot.clubConfidence)
      byClub.set(shot.club, entry)
    })
  return byClub
}

export const median = (values: readonly number[]) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// ---- record adapters -------------------------------------------------------

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const num = (value: unknown): number | null => {
  if (finite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}
const point = (value: unknown): WorldPoint | null => {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const x = num(v.x)
  const y = num(v.y)
  const z = num(v.z)
  return x != null && y != null && z != null ? { x, y, z } : null
}
const bool = (value: unknown) => value === true || value === 'true'

/** Launch and putt fields kept in a shot's raw metrics (same shape in the cloud and the local archive). */
const launchFromRaw = (raw: Record<string, unknown> | null | undefined) => {
  const putt = raw?.putt && typeof raw.putt === 'object' ? raw.putt as Record<string, unknown> : null
  return {
    sim: raw?.sim === 'muni' ? 'muni' as const : raw?.sim === 'pureplay' ? 'pureplay' as const : 'gspro' as const,
    simFlatCarryYds: num(raw?.rawCarryYards),
    simFlatOfflineYds: num(raw?.rawOfflineYards),
    startDistanceYds: num(raw?.startDistanceToPinYards),
    simPenaltyStrokes: num(raw?.penaltyStrokes),
    ballSpeedMph: num(raw?.lmfSP) ?? num(raw?.ballSpeedRaw),
    rawBallSpeedMph: num(raw?.ballSpeedRaw),
    launchDeg: num(raw?.lmfEL),
    spinRpm: num(raw?.lmfBS) ?? num(raw?.lmfTS),
    startDirectionDeg: num(putt?.startOffsetDeg) ?? num(raw?.lmfAZ),
    aimDirectionDeg: num(putt?.targetDirectionDeg),
    cup: point(raw?.touchdownPositionMeters),
    passHole: point(putt?.passHole),
  }
}

const savedLockFits = (lock: unknown): boolean | null => {
  const fits = lock && typeof lock === 'object' ? (lock as { fits?: unknown }).fits : null
  return typeof fits === 'boolean' ? fits : null
}

/** A `live_course_shots` row from Supabase. */
export type LiveCourseShotRow = {
  gspro_round_id: number
  course_key: string | null
  hole_number: number
  hole_shot: number | null
  /** GSPro's running shot number for the round; 0 on a practice shot. */
  global_shot_number?: number | null
  observed_at: string | null
  starting_surface_raw: number | null
  ending_surface_raw: number | null
  distance_to_pin_yards: number | null
  carry_yards: number | null
  total_yards: number | null
  spin_axis_degrees: number | null
  gspro_club_index: number | null
  raw_metrics: Record<string, unknown> | null
  actual_club: string | null
  club_source: string | null
  inferred_club: string | null
  inference_confidence: number | null
  recommended_club: string | null
  paper_cost_strokes?: number | null
  recommended_expected_strokes?: number | null
  model_basis?: string | null
}

export const recordFromCloudRow = (row: LiveCourseShotRow): RoundShotRecord => {
  const raw = row.raw_metrics ?? {}
  // 'sim': the club set in the sim itself (Muni writes one on every shot). Shown, but not trusted as
  // the club hit (Brian, 13 Dec: players rarely change it in Muni), so it counts as a guess, not armed.
  // 'looper': locked in by Looper with no tap ("Every shot"). Armed, with who did it kept beside it.
  const armed = (row.club_source === 'user' || row.club_source === 'looper') && row.actual_club != null
  const simClub = row.club_source === 'sim' && row.actual_club != null
  return {
    roundId: row.gspro_round_id,
    courseKey: row.course_key,
    holeNumber: row.hole_number,
    holeShot: row.hole_shot ?? 0,
    practice: row.global_shot_number === 0,
    observedAt: row.observed_at,
    startSurface: num(row.starting_surface_raw),
    endSurface: num(row.ending_surface_raw),
    distanceToPinYds: num(row.distance_to_pin_yards),
    carryYards: num(row.carry_yards),
    totalYards: num(row.total_yards),
    spinAxisDegrees: num(row.spin_axis_degrees),
    gsproClubIndex: num(row.gspro_club_index),
    isHoled: bool(raw.isHoled),
    isGimme: bool(raw.isGimme),
    start: point(raw.startingPositionMeters),
    end: point(raw.endingPositionMeters),
    club: armed ? row.actual_club : row.inferred_club ?? row.actual_club,
    clubSource: armed ? 'armed' : row.inferred_club || simClub ? 'inferred' : null,
    ...(armed && row.club_source === 'looper' ? { lockedByLooper: true, lockFits: savedLockFits(raw.looperLock) } : {}),
    clubConfidence: armed ? 1 : num(row.inference_confidence),
    recommendedClub: row.recommended_club,
    paperCostStrokes: num(row.paper_cost_strokes),
    pickExpectedStrokes: num(row.recommended_expected_strokes),
    modelBasis: row.model_basis ?? null,
    ...launchFromRaw(raw),
  }
}

/** A shot from the browser's local round archive (same data before cloud sync). */
export type ArchivedShotLike = {
  roundId: number
  courseKey: string | null
  holeNumber: number
  holeShot: number | null
  globalShotNumber?: number | null
  observedAt?: string | null
  startingSurfaceRaw: number | null
  endingSurfaceRaw: number | null
  distanceToPinYds: number | null
  carryYards: number | null
  totalYards: number | null
  spinAxisDegrees: number | null
  gsproClubIndex: number | null
  isHoled: boolean
  isGimme: boolean
  rawMetrics: Record<string, unknown>
  actualClub?: string | null
  clubSource?: 'user' | 'looper' | null
  looperLock?: { fits?: boolean | null } | null
  recommendedClub?: string | null
  paperCostStrokes?: number | null
  recommendedExpectedStrokes?: number | null
  modelBasis?: string | null
  clubInference?: { predictedClub?: string | null; confidence?: number | null } | null
}

export const recordFromArchivedShot = (shot: ArchivedShotLike): RoundShotRecord => {
  const armed = (shot.clubSource === 'user' || shot.clubSource === 'looper') && shot.actualClub != null
  const inferred = shot.clubInference?.predictedClub ?? null
  return {
    roundId: shot.roundId,
    courseKey: shot.courseKey,
    holeNumber: shot.holeNumber,
    holeShot: shot.holeShot ?? 0,
    practice: shot.globalShotNumber === 0,
    observedAt: shot.observedAt ?? null,
    startSurface: shot.startingSurfaceRaw,
    endSurface: shot.endingSurfaceRaw,
    distanceToPinYds: shot.distanceToPinYds,
    carryYards: shot.carryYards,
    totalYards: shot.totalYards,
    spinAxisDegrees: shot.spinAxisDegrees,
    gsproClubIndex: shot.gsproClubIndex,
    isHoled: shot.isHoled,
    isGimme: shot.isGimme,
    start: point(shot.rawMetrics?.startingPositionMeters),
    end: point(shot.rawMetrics?.endingPositionMeters),
    club: armed ? shot.actualClub ?? null : inferred ?? shot.actualClub ?? null,
    clubSource: armed ? 'armed' : inferred ? 'inferred' : null,
    ...(armed && shot.clubSource === 'looper' ? { lockedByLooper: true, lockFits: savedLockFits(shot.looperLock) } : {}),
    clubConfidence: armed ? 1 : shot.clubInference?.confidence ?? null,
    recommendedClub: shot.recommendedClub ?? null,
    paperCostStrokes: shot.paperCostStrokes ?? null,
    pickExpectedStrokes: shot.recommendedExpectedStrokes ?? null,
    modelBasis: shot.modelBasis ?? null,
    ...launchFromRaw(shot.rawMetrics),
  }
}
