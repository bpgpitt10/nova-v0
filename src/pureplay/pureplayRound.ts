/**
 * EXPERIMENTAL (12 Dec 2026): Pureplay rounds as Looper rounds, so every round is tracked in one place
 * (Brian, 11 Dec: Pureplay has its own caddie; Looper only records the round).
 *
 * Pureplay's Accessory API (github.com/PureplayGolf/Pureplay-Accessory, docs/protocol.md 1.1) pushes
 * events over a local WebSocket while a round is played. This file is the part with no browser in it:
 *  - `reducePureplay` folds each message into what Looper knows about the round;
 *  - `pureplayRoundImport` turns one player's shots into the rows GSPro and Muni rounds are saved as
 *    (`live_course_rounds` / `live_course_shots`), tagged `sim = 'pureplay'`.
 *
 * What is different from GSPro and Muni:
 *  - No positions. Pureplay gives ball and pin positions to approved apps only, so a row has no start
 *    or end point: the round pages work from Pureplay's own distance to the hole before and after each
 *    shot, its stroke numbers and its penalty strokes (roundHistory `buildHoleByDistance`).
 *  - Units are metric (metres, m/s); rows are yards and mph like every other round.
 *  - Mulligans arrive as `shot.replayed` / `shot.cancelled`: the replaced shot is left out.
 *  - Gimmes and auto-putts are conceded strokes: a stroke each, not a made putt.
 *  - Pureplay's match ids are opaque text; `gspro_round_id` needs a number, so one is derived above
 *    every GSPro and Muni id.
 * Pureplay shots never feed the bag or any carry fit (their terms, 3.2): `include_in_analysis` is false
 * and the bag's readers leave every non-GSPro sim out.
 *
 * First real round read 1 Jan 2027. Anything marked "to confirm" below is still unproven.
 */

export const PUREPLAY_SIM = 'pureplay'
export const PUREPLAY_COURSE_KEY_PREFIX = 'pureplay:'
/** Above every GSPro id and Muni's range (8.0e15 + 48 bits), below 2^53 with room for 48 bits. */
export const PUREPLAY_ROUND_ID_BASE = 8_500_000_000_000_000

const M_TO_YD = 1.0936132983377078
const MS_TO_MPH = 2.2369362920544025
const M_TO_FT = 3.280839895013123
/** What an auto-putt's first stroke is taken to leave: a tap-in. */
const CONCEDED_LEAVE_YDS = 2 / 3

type Json = Record<string, unknown>

const obj = (value: unknown): Json | null => (value && typeof value === 'object' && !Array.isArray(value) ? value as Json : null)
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null)
const yds = (metres: number | null) => (metres == null ? null : metres * M_TO_YD)
const mph = (ms: number | null) => (ms == null ? null : ms * MS_TO_MPH)

export type PureplayPlayer = {
  playerId: number
  name: string | null
  profileId: string | null
  isLocal: boolean
  tee: string | null
  handedness: string | null
  /** The surface the player's ball is on now, as Pureplay names it. */
  lie: string | null
  /** The club in the player's hands now, as Pureplay names it. */
  club: string | null
}

export type PureplayHoleInfo = { number: number; par: number | null; strokeIndex: number | null; inPlay: boolean }

export type PureplayShot = {
  shotId: string
  playerId: number
  holeNumber: number
  strokeNumber: number | null
  /** Arrival order in the round, for the round-wide shot number. */
  order: number
  time: string
  club: string | null
  startSurface: string | null
  startDistM: number | null
  lie: Json | null
  launch: Json | null
  completed: Json | null
  /** A mulligan or re-hit replaced it, or Pureplay dropped it. */
  dropped: boolean
}

export type PureplayMatch = {
  matchId: string
  courseId: string | null
  courseName: string | null
  /** Round, CoursePractice, DrivingRange or Training; null when Pureplay didn't say. */
  mode: string | null
  scoringModel: string | null
  holes: Record<number, PureplayHoleInfo>
  settings: Json | null
  players: Record<number, PureplayPlayer>
  shots: Record<string, PureplayShot>
  /** Pureplay's own result for a finished hole, by player then hole. */
  holeResults: Record<number, Record<number, { strokes: number; holedOut: boolean; gimme?: boolean }>>
  startedAt: string
  lastEventAt: string
  endedAt: string | null
  endReason: string | null
  nextOrder: number
}

export type PureplayState = {
  matches: Record<string, PureplayMatch>
  currentMatchId: string | null
  /** The latest lie Pureplay reported (before a shot): surface and slopes. */
  lie: Json | null
  activePlayerId: number | null
}

export const emptyPureplayState = (): PureplayState => ({ matches: {}, currentMatchId: null, lie: null, activePlayerId: null })

const playerFrom = (raw: Json, before?: PureplayPlayer): PureplayPlayer | null => {
  const playerId = num(raw.playerId) ?? before?.playerId ?? null
  if (playerId == null) return null
  const has = (key: string) => Object.prototype.hasOwnProperty.call(raw, key)
  return {
    playerId,
    name: has('name') ? str(raw.name) : before?.name ?? null,
    profileId: has('profileId') ? str(raw.profileId) : before?.profileId ?? null,
    isLocal: has('isLocal') ? raw.isLocal === true : before?.isLocal ?? false,
    tee: has('tee') ? str(raw.tee) : before?.tee ?? null,
    handedness: has('handedness') ? str(raw.handedness) : before?.handedness ?? null,
    lie: has('lie') ? str(raw.lie) : before?.lie ?? null,
    club: has('club') ? str(raw.club) : before?.club ?? null,
  }
}

const holesFrom = (list: unknown, into: Record<number, PureplayHoleInfo>) => {
  if (!Array.isArray(list)) return
  list.forEach((entry) => {
    const hole = obj(entry)
    const number = num(hole?.number)
    if (!hole || number == null) return
    into[number] = {
      number,
      par: num(hole.par) ?? into[number]?.par ?? null,
      strokeIndex: num(hole.strokeIndex) ?? into[number]?.strokeIndex ?? null,
      inPlay: hole.inPlay !== false,
    }
  })
}

const newMatch = (matchId: string, time: string): PureplayMatch => ({
  matchId, courseId: null, courseName: null, mode: null, scoringModel: null, holes: {}, settings: null, players: {},
  shots: {}, holeResults: {}, startedAt: time, lastEventAt: time, endedAt: null, endReason: null, nextOrder: 1,
})

/**
 * Folds one Pureplay message into the state. `message` is the parsed frame; anything that isn't an
 * event (hello, paired, responses) and any event this doesn't know leaves the state as it was.
 */
export const reducePureplay = (state: PureplayState, message: unknown, receivedAt: string): PureplayState => {
  const frame = obj(message)
  if (!frame || frame.type !== 'event') return state
  const event = str(frame.event)
  const data = obj(frame.data) ?? {}
  const time = str(frame.time) ?? receivedAt
  if (!event) return state

  const next: PureplayState = { ...state, matches: { ...state.matches } }
  const touch = (matchId: string | null): PureplayMatch | null => {
    if (!matchId) return null
    const before = next.matches[matchId]
    const match: PureplayMatch = before
      ? { ...before, holes: { ...before.holes }, players: { ...before.players }, shots: { ...before.shots }, holeResults: { ...before.holeResults }, lastEventAt: time }
      : newMatch(matchId, time)
    next.matches[matchId] = match
    return match
  }
  const matchIdOf = () => str(data.matchId) ?? next.currentMatchId
  const shotIn = (match: PureplayMatch, shotId: string): PureplayShot => {
    const before = match.shots[shotId]
    if (before) return { ...before }
    const playerId = num(data.playerId) ?? next.activePlayerId ?? -1
    return {
      shotId, playerId, holeNumber: num(data.holeNumber) ?? 0, strokeNumber: num(data.strokeNumber), order: match.nextOrder++, time,
      club: match.players[playerId]?.club ?? null, startSurface: match.players[playerId]?.lie ?? str(next.lie?.surface), startDistM: null,
      lie: next.lie, launch: null, completed: null, dropped: false,
    }
  }

  switch (event) {
    case 'state.snapshot': {
      const session = obj(data.session)
      const matchId = str(session?.matchId)
      next.currentMatchId = session?.matchActive === false ? null : matchId
      next.lie = obj(data.lie)
      next.activePlayerId = num(obj(data.turn)?.activeShooterId) ?? next.activePlayerId
      const match = touch(next.currentMatchId)
      if (!match) return next
      match.mode = str(session?.mode) ?? match.mode
      match.scoringModel = str(session?.scoringModel) ?? match.scoringModel
      const course = obj(data.course)
      if (course) {
        match.courseId = str(course.courseId) ?? match.courseId
        match.courseName = str(course.displayName) ?? match.courseName
        holesFrom(course.holes, match.holes)
      }
      const hole = obj(data.hole)
      const holeNumber = num(hole?.number)
      if (hole && holeNumber != null && !match.holes[holeNumber]) {
        match.holes[holeNumber] = { number: holeNumber, par: num(hole.par), strokeIndex: num(hole.strokeIndex), inPlay: true }
      }
      match.settings = obj(data.settings) ?? match.settings
      if (Array.isArray(data.players)) {
        data.players.forEach((entry) => {
          const raw = obj(entry)
          const player = raw ? playerFrom(raw, match.players[num(raw.playerId) ?? -1]) : null
          if (player) match.players[player.playerId] = player
        })
      }
      return next
    }
    case 'match.started': {
      const match = touch(str(data.matchId))
      if (!match) return next
      next.currentMatchId = match.matchId
      match.courseId = str(data.courseId) ?? match.courseId
      match.courseName = str(data.courseName) ?? match.courseName
      match.scoringModel = str(data.scoringModel) ?? match.scoringModel
      holesFrom(data.holes, match.holes)
      match.settings = obj(data.settings) ?? match.settings
      return next
    }
    case 'match.settings_changed': {
      const match = touch(matchIdOf())
      if (match) match.settings = obj(data.settings) ?? (Object.keys(data).length ? data : match.settings)
      return next
    }
    case 'match.ended': {
      const match = touch(matchIdOf())
      if (match) { match.endedAt = time; match.endReason = str(data.reason) }
      if (next.currentMatchId === match?.matchId) next.currentMatchId = null
      return next
    }
    case 'context.invalidated': {
      // Leaving the round: nothing more belongs to it. (A loading screen keeps the round.)
      if (data.reason === 'ended' || data.reason === 'reset') next.currentMatchId = null
      return next
    }
    case 'hole.started': {
      const match = touch(matchIdOf())
      const number = num(data.holeNumber)
      if (match && number != null) {
        match.holes[number] = {
          number, par: num(data.par) ?? match.holes[number]?.par ?? null,
          strokeIndex: num(data.strokeIndex) ?? match.holes[number]?.strokeIndex ?? null, inPlay: true,
        }
      }
      return next
    }
    case 'hole.completed': {
      const match = touch(matchIdOf())
      const number = num(data.holeNumber)
      if (match && number != null && Array.isArray(data.results)) {
        data.results.forEach((entry) => {
          const result = obj(entry)
          const playerId = num(result?.playerId)
          const strokes = num(result?.holeStrokes)
          if (!result || playerId == null || strokes == null) return
          match.holeResults[playerId] = { ...match.holeResults[playerId], [number]: { strokes, holedOut: result.holedOut !== false, gimme: result.gimme === true } }
        })
      }
      return next
    }
    case 'turn.changed': {
      next.activePlayerId = num(data.currentPlayerId) ?? next.activePlayerId
      return next
    }
    case 'lie.changed': {
      next.lie = obj(data.lie) ?? data
      const match = touch(next.currentMatchId)
      const playerId = num(data.playerId) ?? next.activePlayerId
      const surface = str(next.lie?.surface)
      if (match && playerId != null && match.players[playerId] && surface) {
        match.players[playerId] = { ...match.players[playerId], lie: surface }
      }
      // The lie for a shot comes just after the shot is set up, so what was known at set-up is the last
      // shot's lie (1 Jan 2027: tee shots saved as putts, from the green of the hole before).
      const shotId = str(data.shotId)
      const waiting = match && shotId ? match.shots[shotId] : null
      if (match && shotId && waiting && !waiting.launch && !waiting.completed) {
        match.shots[shotId] = { ...waiting, lie: next.lie, startSurface: surface ?? waiting.startSurface }
      }
      return next
    }
    case 'player.club_changed': {
      // Set-up names the club Pureplay suggests; this is the one the player then took.
      const match = touch(next.currentMatchId)
      const club = str(data.current)
      const playerId = num(data.playerId) ?? next.activePlayerId
      if (!match || !club) return next
      if (playerId != null && match.players[playerId]) match.players[playerId] = { ...match.players[playerId], club }
      const shotId = str(data.shotId)
      const waiting = shotId ? match.shots[shotId] : null
      if (shotId && waiting && !waiting.launch && !waiting.completed) match.shots[shotId] = { ...waiting, club }
      return next
    }
    case 'player.joined':
    case 'player.changed': {
      const match = touch(next.currentMatchId)
      const raw = obj(data.player) ?? obj(data.current) ?? data
      const player = match ? playerFrom(raw, match.players[num(raw.playerId) ?? -1]) : null
      if (match && player) match.players[player.playerId] = player
      return next
    }
    case 'shot.initialized': {
      const match = touch(matchIdOf())
      const shotId = str(data.shotId)
      if (!match || !shotId) return next
      const shot = shotIn(match, shotId)
      shot.club = str(data.club) ?? shot.club
      shot.startDistM = num(data.distanceToHoleM) ?? shot.startDistM
      shot.holeNumber = num(data.holeNumber) ?? shot.holeNumber
      shot.strokeNumber = num(data.strokeNumber) ?? shot.strokeNumber
      match.shots[shotId] = shot
      const replaces = str(data.replacesShotId)
      if (replaces && match.shots[replaces]) match.shots[replaces] = { ...match.shots[replaces], dropped: true }
      return next
    }
    case 'shot.launched': {
      const match = touch(matchIdOf())
      const shotId = str(data.shotId)
      if (!match || !shotId) return next
      const shot = shotIn(match, shotId)
      shot.launch = data
      match.shots[shotId] = shot
      return next
    }
    case 'shot.completed': {
      const match = touch(matchIdOf())
      const shotId = str(data.shotId)
      if (!match || !shotId) return next
      const shot = shotIn(match, shotId)
      shot.completed = data
      shot.holeNumber = num(data.holeNumber) ?? shot.holeNumber
      shot.strokeNumber = num(data.strokeNumber) ?? shot.strokeNumber
      shot.startDistM = num(data.startDistToHoleM) ?? shot.startDistM
      match.shots[shotId] = shot
      return next
    }
    case 'shot.replayed': {
      const match = touch(matchIdOf())
      const replaces = str(data.replacesShotId)
      if (match && replaces && match.shots[replaces]) match.shots[replaces] = { ...match.shots[replaces], dropped: true }
      return next
    }
    case 'shot.cancelled': {
      const match = touch(matchIdOf())
      const shotId = str(data.shotId)
      if (match && shotId && match.shots[shotId]) match.shots[shotId] = { ...match.shots[shotId], dropped: true }
      return next
    }
    default:
      return state
  }
}

/** A number for `gspro_round_id` from Pureplay's match id: the same every time, above every other sim's ids. */
export const pureplayRoundNumber = (matchId: string): number => {
  // Two 24-bit FNV-1a style hashes, joined: 48 bits, plenty for one player's rounds.
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < matchId.length; i += 1) {
    const code = matchId.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b ^ (code + i), 0x85ebca6b) >>> 0
  }
  return PUREPLAY_ROUND_ID_BASE + (a & 0xffffff) * 0x1000000 + (b & 0xffffff)
}

export const isPureplayCourseKey = (courseKey: string | null | undefined) => Boolean(courseKey?.startsWith(PUREPLAY_COURSE_KEY_PREFIX))

/**
 * Pureplay's surface names to the GSPro surface codes the round pages read (roundHistory
 * SURFACE_LIES). Courses name their own surfaces, so the list isn't closed: anything else (water,
 * hazards, paths) stays unknown and the round page marks the shot provisional.
 */
const SURFACE_CODES: Readonly<Record<string, number>> = {
  tee: 18, teebox: 18,
  fairway: 2,
  fringe: 12, collar: 12, apron: 12, semi: 12, semirough: 12, firstcut: 12,
  rough: 1, lightrough: 1,
  deeprough: 3, heavyrough: 3, thickrough: 3,
  bunker: 11, sand: 11, greensidebunker: 11, fairwaybunker: 11, wastebunker: 11,
  green: 5,
}

export const pureplaySurfaceCode = (surface: string | null | undefined): number | null => {
  if (!surface) return null
  return SURFACE_CODES[surface.trim().toLowerCase().replace(/[\s_-]+/g, '')] ?? null
}

/** Pureplay's club names (Driver, Wood3, Hybrid4, Iron7, PitchingWedge, Putter) to Looper's. */
export const pureplayClub = (name: string | null | undefined): string | null => {
  if (!name) return null
  const n = name.trim()
  if (n === 'Driver' || n === 'Putter') return n
  const wedge: Record<string, string> = { PitchingWedge: 'PW', GapWedge: 'GW', SandWedge: 'SW', LobWedge: 'LW' }
  if (wedge[n]) return wedge[n]
  const m = /^(Wood|Hybrid|Iron)(\d)$/.exec(n)
  if (m) return `${m[2]}${m[1] === 'Wood' ? 'W' : m[1] === 'Hybrid' ? 'H' : 'i'}`
  return null
}

/** A shot row as `live_course_shots` stores it (user_id added when saved). */
export type PureplayShotInsert = {
  gspro_round_id: number
  shot_id: string
  course_key: string
  hole_number: number
  hole_shot: number
  global_shot_number: number
  observed_at: string
  starting_surface_raw: number | null
  ending_surface_raw: number | null
  distance_to_pin_yards: number | null
  ball_speed_mph: number | null
  carry_yards: number | null
  total_yards: number | null
  vertical_launch_angle_degrees: number | null
  horizontal_launch_angle_degrees: number | null
  total_spin_rpm: number | null
  spin_axis_degrees: number | null
  back_spin_rpm: number | null
  side_spin_rpm: number | null
  gspro_club_index: null
  raw_metrics: Record<string, unknown>
  actual_club: string | null
  club_source: 'sim' | null
  include_in_analysis: false
}

export type PureplayRoundImport = {
  gsproRoundId: number
  sourceRoundId: string
  courseKey: string
  courseName: string | null
  pars: Record<number, number>
  firstObservedAt: string
  lastObservedAt: string
  /** Holes the player didn't hole out, with the score Pureplay gave: the Rounds page counts them as conceded. */
  holeScores: Record<number, { score: number; conceded: true }>
  roundSettings: Record<string, unknown>
  shots: PureplayShotInsert[]
}

/** The players seated on this PC: the only ones whose shots Pureplay sends in full. */
export const localPureplayPlayers = (match: PureplayMatch): PureplayPlayer[] =>
  Object.values(match.players).filter((player) => player.isLocal).sort((a, b) => a.playerId - b.playerId)

/**
 * Which player in the round is this Looper account. Once the account's own Pureplay profile names are
 * known, only a player with one of those names: a round another profile played on the same PC (a
 * guest, a family member) is nobody's until the player says so. Before any name is known, the only
 * player seated on this PC is taken to be the account's. Null means ask.
 */
export const pureplayMe = (match: PureplayMatch, myNames: readonly string[] | string | null): PureplayPlayer | null => {
  const local = localPureplayPlayers(match)
  const names = (typeof myNames === 'string' ? [myNames] : myNames ?? []).map((name) => name.trim().toLowerCase())
  if (names.length > 0) {
    const mine = local.filter((player) => player.name != null && names.includes(player.name.trim().toLowerCase()))
    return mine.length === 1 ? mine[0] : null
  }
  return local.length === 1 ? local[0] : null
}

const CONCEDED_OUTCOMES = new Set(['Gimme', 'AutoPutt'])

/** One player's round as rows. Null for practice modes, and until the player has finished a shot. */
export const pureplayRoundImport = (match: PureplayMatch, playerId: number): PureplayRoundImport | null => {
  // Rounds only at first: course practice, the range and training drills aren't rounds.
  if (match.mode != null && match.mode !== 'Round') return null
  const mine = Object.values(match.shots)
    .filter((shot) => shot.playerId === playerId && !shot.dropped && shot.completed && shot.holeNumber >= 1)
    .sort((a, b) => a.order - b.order)
  if (mine.length === 0) return null

  const gsproRoundId = pureplayRoundNumber(match.matchId)
  const courseKey = `${PUREPLAY_COURSE_KEY_PREFIX}${match.courseId ?? 'unknown'}`
  const player = match.players[playerId] ?? null
  const shots: PureplayShotInsert[] = []
  const byHole = new Map<number, PureplayShot[]>()
  mine.forEach((shot) => byHole.set(shot.holeNumber, [...(byHole.get(shot.holeNumber) ?? []), shot]))

  byHole.forEach((holeShots, holeNumber) => {
    // Connected part-way through a hole: its earlier strokes weren't seen, so it doesn't start at 1.
    const unseen = Math.max(0, (holeShots[0].strokeNumber ?? 1) - 1)
    let holeShot = unseen
    let strokesBefore = unseen
    let previousEndSurface: string | null = null
    let previousRow: PureplayShotInsert | null = null
    let previousPenalty = 0
    holeShots.forEach((shot) => {
      const done = shot.completed as Json
      const launch = shot.launch ?? {}
      const measured = obj(done.measured)
      const clubData = obj(done.club)
      const outcome = str(done.outcome)
      const penalty = Math.max(0, num(done.penaltyStrokes) ?? 0)
      const holeStrokes = num(done.holeStrokes)
      const strokesNow = holeStrokes ?? strokesBefore + 1 + penalty
      const delta = holeStrokes != null ? holeStrokes - strokesBefore : null
      strokesBefore = strokesNow

      // A penalty with no swing (an unplayable, a drop): it goes on the shot before it.
      if (outcome === 'PenaltyOnly') {
        if (previousRow) {
          previousRow.raw_metrics.penaltyStrokes = (num(previousRow.raw_metrics.penaltyStrokes) ?? 0) + Math.max(1, penalty)
          holeShot += Math.max(1, penalty)
          previousPenalty = Math.max(1, penalty)
        }
        return
      }

      const concededOutcome = outcome != null && CONCEDED_OUTCOMES.has(outcome)
      const conceded = Math.max(concededOutcome ? 1 : 0, num(done.concededStrokes) ?? 0)
      // To confirm on a real install: whether a gimme arrives on the putt that stopped inside the
      // radius (one real stroke plus the given one) or as a record of its own. Pureplay's stroke count
      // for the hole decides; without it, a record with ball data was a real stroke.
      const hasBallData = num(launch.ballSpeedMs) != null || num(measured?.ballSpeedMs) != null
      const realStroke = !concededOutcome || (delta != null ? delta - penalty - conceded >= 1 : hasBallData)

      // Where it was played from: the tee, else where the last shot finished (Pureplay's own word for
      // it). After a penalty the ball was moved, so the lie Pureplay reported before this shot is used.
      const liveCode = pureplaySurfaceCode(shot.startSurface)
      const lastCode = pureplaySurfaceCode(previousEndSurface)
      const startCode = shot.strokeNumber === 1
        ? 18
        : previousRow == null ? liveCode
        : previousPenalty > 0 ? liveCode ?? lastCode : lastCode ?? liveCode
      previousPenalty = penalty
      const startYds = yds(shot.startDistM)
      const endYds = yds(num(done.endDistToHoleM))
      const holed = outcome === 'Holed'
      const endSurface = str(done.lie)
      const endCode = holed ? 5 : pureplaySurfaceCode(endSurface) ?? (outcome === 'Green' ? 5 : null)
      const isPutt = typeof done.isPutt === 'boolean' ? done.isPutt : startCode === 5
      const club = isPutt ? 'Putter' : pureplayClub(shot.club)
      const flownSpeed = mph(num(launch.ballSpeedMs))
      const measuredSpeed = mph(num(measured?.ballSpeedMs))
      const hla = num(launch.directionDeg) ?? num(measured?.directionDeg)
      const backSpin = num(launch.backSpinRpm) ?? num(measured?.backSpinRpm)
      const sideSpin = num(launch.sideSpinRpm) ?? num(measured?.sideSpinRpm)
      const totalSpin = num(measured?.totalSpinRpm) ?? (backSpin != null && sideSpin != null ? Math.hypot(backSpin, sideSpin) : null)
      const spinAxis = num(measured?.spinAxisDeg)
      const apexM = num(done.apexM)

      const row = (extra: {
        id: string; from: number | null; left: number | null; fromCode: number | null; toCode: number | null
        isHoled: boolean; isGimme: boolean; swing: boolean; penaltyStrokes: number
      }): PureplayShotInsert => {
        holeShot += 1
        const built: PureplayShotInsert = {
          gspro_round_id: gsproRoundId,
          shot_id: extra.id,
          course_key: courseKey,
          hole_number: holeNumber,
          hole_shot: holeShot,
          global_shot_number: 0,
          observed_at: shot.time,
          starting_surface_raw: extra.fromCode,
          ending_surface_raw: extra.toCode,
          distance_to_pin_yards: extra.isHoled ? 0 : extra.left,
          ball_speed_mph: extra.swing ? flownSpeed ?? measuredSpeed : null,
          carry_yards: extra.swing ? yds(num(done.carryM)) : null,
          total_yards: extra.swing ? yds(num(done.totalM)) : null,
          vertical_launch_angle_degrees: extra.swing ? num(launch.launchAngleDeg) ?? num(measured?.launchAngleDeg) : null,
          horizontal_launch_angle_degrees: extra.swing ? hla : null,
          total_spin_rpm: extra.swing ? totalSpin : null,
          spin_axis_degrees: extra.swing ? spinAxis : null,
          back_spin_rpm: extra.swing ? backSpin : null,
          side_spin_rpm: extra.swing ? sideSpin : null,
          gspro_club_index: null,
          raw_metrics: {
            sim: PUREPLAY_SIM,
            pureplayMatchId: match.matchId,
            pureplayShotId: shot.shotId,
            isHoled: extra.isHoled,
            isGimme: extra.isGimme,
            // No positions from Pureplay: the round pages read these two instead.
            startDistanceToPinYards: extra.from,
            penaltyStrokes: extra.penaltyStrokes,
            startingPositionMeters: null,
            endingPositionMeters: null,
            outcome,
            concededStrokes: num(done.concededStrokes),
            pureplayHoleStrokes: holeStrokes,
            ...(extra.swing ? {
              lmfSP: flownSpeed ?? measuredSpeed,
              ballSpeedRaw: measuredSpeed,
              lmfEL: num(launch.launchAngleDeg) ?? num(measured?.launchAngleDeg),
              lmfAZ: hla,
              lmfTS: totalSpin,
              lmfBS: backSpin,
              lmfSS: sideSpin,
              lmfSA: spinAxis,
              offlineYards: yds(num(done.offlineM)),
              apexFeet: apexM == null ? null : apexM * M_TO_FT,
              descentAngleDeg: num(done.descentAngleDeg),
              clubSpeedMph: mph(num(clubData?.headSpeedMs)),
              smashFactor: num(clubData?.smashFactor),
              attackAngleDeg: num(clubData?.attackAngleDeg),
              clubPathDeg: num(clubData?.pathDeg),
              faceAngleDeg: num(clubData?.faceAngleDeg),
              dynamicLoftDeg: num(clubData?.dynamicLoftDeg),
              powerPct: num(launch.powerPct),
              spinPct: num(launch.spinPct),
              slopeUpDownDeg: num(shot.lie?.slopeUpDownDeg),
              slopeLeftRightDeg: num(shot.lie?.slopeLeftRightDeg),
              elevationToPinYards: yds(num(shot.lie?.elevationToPinM)),
              pureplayClub: shot.club,
              pureplayStartSurface: shot.startSurface,
              pureplayEndSurface: endSurface,
              ...(isPutt ? { putt: { isPutt: true, startOffsetDeg: hla } } : {}),
            } : {}),
          },
          actual_club: extra.swing ? club : 'Putter',
          club_source: (extra.swing ? club : 'Putter') ? 'sim' : null,
          include_in_analysis: false,
        }
        shots.push(built)
        previousRow = built
        // A penalty stroke takes the next shot number, as GSPro's rounds do.
        holeShot += extra.penaltyStrokes
        return built
      }

      if (realStroke) {
        row({
          id: shot.shotId, from: startYds, left: endYds, fromCode: startCode, toCode: endCode,
          isHoled: holed, isGimme: false, swing: true, penaltyStrokes: penalty,
        })
      }
      // Given strokes: the last one finishes the hole; any before it leave a tap-in.
      let from = realStroke ? endYds : startYds
      for (let given = 1; given <= conceded; given += 1) {
        const last = given === conceded
        const left = last ? 0 : Math.min(from ?? CONCEDED_LEAVE_YDS, CONCEDED_LEAVE_YDS)
        row({
          id: realStroke || given > 1 ? `${shot.shotId}:given${given}` : shot.shotId,
          from, left, fromCode: 5, toCode: 5, isHoled: last, isGimme: true, swing: false, penaltyStrokes: 0,
        })
        from = left
      }
      previousEndSurface = holed || conceded > 0 ? 'Green' : endSurface
    })
    // Pureplay finished the hole with strokes no shot carried (a gimme given after the putt stopped): add them.
    const result = match.holeResults[playerId]?.[holeNumber]
    const last = previousRow as PureplayShotInsert | null
    if (!result?.holedOut || !last || last.raw_metrics.isHoled === true || last.ending_surface_raw !== 5) return
    const missing = result.strokes - holeShot
    if (missing < 1 || missing > 3) return
    for (let given = 1; given <= missing; given += 1) {
      const from: number | null = shots[shots.length - 1].distance_to_pin_yards
      holeShot += 1
      shots.push({
        ...last, shot_id: `${last.raw_metrics.pureplayShotId}:given${given}`, hole_shot: holeShot,
        starting_surface_raw: 5, ending_surface_raw: 5,
        distance_to_pin_yards: given === missing ? 0 : Math.min(from ?? CONCEDED_LEAVE_YDS, CONCEDED_LEAVE_YDS),
        ball_speed_mph: null, carry_yards: null, total_yards: null, vertical_launch_angle_degrees: null, horizontal_launch_angle_degrees: null,
        total_spin_rpm: null, spin_axis_degrees: null, back_spin_rpm: null, side_spin_rpm: null,
        raw_metrics: {
          sim: PUREPLAY_SIM, pureplayMatchId: match.matchId, pureplayShotId: last.raw_metrics.pureplayShotId,
          isHoled: given === missing, isGimme: true, startDistanceToPinYards: from, penaltyStrokes: 0,
          startingPositionMeters: null, endingPositionMeters: null, outcome: 'Gimme',
        },
        actual_club: 'Putter', club_source: 'sim',
      })
    }
  })

  shots.forEach((shot, index) => { shot.global_shot_number = index + 1 })

  const pars: Record<number, number> = {}
  Object.values(match.holes).forEach((hole) => { if (hole.par != null) pars[hole.number] = hole.par })
  const holeScores: Record<number, { score: number; conceded: true }> = {}
  Object.entries(match.holeResults[playerId] ?? {}).forEach(([hole, result]) => {
    // Conceded, or finished in a way the shots don't show: Pureplay's own score stands.
    const rows = shots.filter((shot) => shot.hole_number === Number(hole))
    const finished = rows[0]?.hole_shot === 1 && rows.some((shot) => shot.raw_metrics.isHoled === true)
    if (!result.holedOut || (rows.length > 0 && !finished)) holeScores[Number(hole)] = { score: result.strokes, conceded: true }
  })
  const conditions = obj(match.settings?.conditions)
  const putting = obj(match.settings?.putting)
  const elevationM = num(conditions?.elevationM)
  const times = shots.map((shot) => shot.observed_at).sort()
  return {
    gsproRoundId,
    sourceRoundId: match.matchId,
    courseKey,
    courseName: match.courseName,
    pars,
    firstObservedAt: match.startedAt < times[0] ? match.startedAt : times[0],
    lastObservedAt: times[times.length - 1],
    holeScores,
    roundSettings: {
      schema: 'looper-round-settings-v1',
      source: 'pureplay',
      sim: PUREPLAY_SIM,
      teeSet: player?.tee ?? null,
      stimp: num(conditions?.greenSpeedStimp),
      altitudeFt: elevationM == null ? null : elevationM * M_TO_FT,
      pureplay: {
        playerName: player?.name ?? null,
        scoringModel: match.scoringModel,
        endReason: match.endReason,
        holesInPlay: Object.values(match.holes).filter((hole) => hole.inPlay).map((hole) => hole.number),
        pinSet: str(match.settings?.pinSet),
        windMph: mph(num(conditions?.windSpeedMs)),
        windTowardDeg: num(conditions?.windTowardDeg),
        greenFirmness: str(conditions?.greenFirmness),
        fairwayFirmness: str(conditions?.fairwayFirmness),
        puttingMode: str(putting?.mode),
        gimme: putting?.gimme === true,
        gimmeRadiusYards: yds(num(putting?.gimmeRadiusM)),
      },
    },
    shots,
  }
}
