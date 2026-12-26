/**
 * Whose turn it is, from GSPro 4's Player.log (multiplayer; Brian and Miranda, Pebble, 9 Dec 2026).
 *
 * After every shot GSPro writes, the moment the ball stops:
 *
 *    * ------- Shot Fired! ------- *
 *   ActivePlayer: 1  currentHole: 0  strokes: 1  Previous Score: 0     who hit (hole from 0)
 *   Selecting shot for player: 1
 *   Data for selected player: X 1867.573 Y 23.46612 Z 864.6293          where the ball stopped
 *   Logging tdist: 104.0982 and ActiveGameGimmieDistance: 1.525         metres to the pin
 *   Putt Out Mode
 *   Next Player                                                          or "Same player"
 *
 * A holed putt writes "Hole out !!!" before its ActivePlayer line (and no ball position). It doesn't
 * name who is next; GSPro plays golf's order, which the round showed every time: on the tee, honors;
 * then farthest from the hole; "Same player" keeps the same player (putting out). Player numbers are
 * matched to names through the distance: `tdist` is the shot record's DistanceToPin in the round file.
 */
export type LogShot = {
  player: number
  /** From 1, as Live Caddie counts. */
  hole: number
  /** Strokes on the hole before this one. */
  previousScore: number
  /** Metres to the pin where it stopped; null for a holed ball. */
  distanceM: number | null
  holed: boolean
  /** Strokes for the hole when holed and GSPro added one for a gimme; otherwise previousScore + 1. */
  score?: number
  /** What GSPro said next: another player, the same one again, or nothing yet. */
  next: 'next' | 'same' | null
  /** GSPro put the next ball on the tee after this shot: someone is still to tee off (four players,
   * Sawgrass 1, 9 Dec: no "Next Player" at all while teeing off, a "Placement height adjust" instead). */
  nextTee?: boolean
}

const ACTIVE = /^\s*ActivePlayer:\s*(\d+)\s+currentHole:\s*(\d+)\s+strokes:\s*(-?\d+)\s+Previous Score:\s*(-?\d+)/
const TDIST = /^\s*Logging tdist:\s*(-?[\d.]+)(?:\s+and ActiveGameGimmieDistance:\s*([\d.]+))?/
const FIRED = /Shot Fired!/
const SELECTING = /^\s*Selecting shot for player:\s*(\d+)/

/** Every shot in this piece of the log, in order. */
export const parseTurnLog = (text: string): LogShot[] => {
  const shots: LogShot[] = []
  let current: LogShot | null = null
  let holeOut = false
  let selected: number | null = null
  // No shot fired since the last ActivePlayer line: that line is a stroke GSPro added, not a shot.
  let fired = true
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (FIRED.test(line)) { fired = true; continue }
    if (line === 'Hole out !!!') { holeOut = true; continue }
    const active = ACTIVE.exec(line)
    if (active) {
      // A conceded hole writes its wiped and set scores too (strokes −2, 6): only a stroke counts.
      if (Number(active[3]) !== 1) continue
      const player = Number(active[1])
      const hole = Number(active[2]) + 1
      // A gimme (Pebble 1, 9 Dec): the ball stopped inside GSPro's gimme distance, then a second
      // ActivePlayer line with no shot fired adds the stroke. The player is in.
      if (!fired && current && current.player === player && current.hole === hole) {
        current.holed = true
        current.score = Number(active[4]) + 1
        continue
      }
      current = { player, hole, previousScore: Number(active[4]), distanceM: null, holed: holeOut, next: null }
      shots.push(current)
      holeOut = false
      selected = null
      fired = false
      continue
    }
    if (!current) continue
    const select = SELECTING.exec(line)
    if (select) { selected = Number(select[1]); continue }
    const tdist = TDIST.exec(line)
    if (tdist && selected === current.player) {
      current.distanceM = Number(tdist[1])
      const gimme = tdist[2] != null ? Number(tdist[2]) : null
      if (gimme != null && current.distanceM <= gimme) current.holed = true
      continue
    }
    if (line.startsWith('Placement height adjust') && !current.holed) { current.nextTee = true; continue }
    if (line === 'Next Player' || line === 'Concede New Active Player') current.next = 'next'
    else if (line === 'Same player') current.next = 'same'
  }
  return shots
}

/** Keep the log's latest shots, read a piece at a time (the round file says which are this round's). */
let logShots: LogShot[] = []
let version = 0
const KEEP = 400
let gimmeM: number | null = null
/** This round's gimme distance in metres, as GSPro's log last said it; null before it has. */
export const logGimmeDistanceM = () => gimmeM

/** A newly read piece of Player.log. `restarted`: GSPro was reopened, the log began again. */
export const noteTurnLogText = (text: string, restarted = false) => {
  if (restarted) logShots = []
  const said = [...text.matchAll(/ActiveGameGimmieDistance:\s*([\d.]+)/g)].at(-1)
  if (said && Number.isFinite(Number(said[1]))) gimmeM = Number(said[1])
  const fresh = parseTurnLog(text)
  if (fresh.length === 0) {
    // "Next Player" can come in a later read than its shot: attach it.
    const tail = parseTurnLog(`ActivePlayer: 0  currentHole: 0  strokes: 1  Previous Score: 0\n${text}`)[0]
    const last = logShots.at(-1)
    if (last && tail?.next && last.next !== tail.next) { last.next = tail.next; version += 1 }
    return
  }
  // The reader re-reads a little each time: drop shots already kept (same player, hole, score). A ball
  // that stopped somewhere else is a re-hit (mulligan), not the same shot read twice: until 24 Dec it was
  // dropped, and turns went by where the first ball had stopped.
  const sameSpot = (a: LogShot, b: LogShot) => a.distanceM == null || b.distanceM == null || Math.abs(a.distanceM - b.distanceM) < 0.0005
  const same = (a: LogShot, b: LogShot) => a.player === b.player && a.hole === b.hole && a.previousScore === b.previousScore && a.holed === b.holed && sameSpot(a, b)
  for (const shot of fresh) {
    // A gimme's added stroke read apart from its shot: the shot already says the player is in.
    const prior = [...logShots].reverse().find((kept) => kept.player === shot.player && kept.hole === shot.hole)
    if (prior?.holed && !shot.holed && shot.distanceM == null && shot.previousScore === prior.previousScore + 1) {
      if (prior.score !== shot.previousScore + 1) { prior.score = shot.previousScore + 1; version += 1 }
      continue
    }
    const index = logShots.findIndex((kept) => same(kept, shot))
    if (index >= 0 && index >= logShots.length - fresh.length - 2) {
      const kept = logShots[index]
      if (shot.next && kept.next !== shot.next) { kept.next = shot.next; version += 1 }
      if (shot.distanceM != null && kept.distanceM == null) { kept.distanceM = shot.distanceM; version += 1 }
      if (shot.holed && !kept.holed) { kept.holed = true; version += 1 }
      if (shot.nextTee && !kept.nextTee) { kept.nextTee = true; version += 1 }
      if (shot.score != null && kept.score !== shot.score) { kept.score = shot.score; version += 1 }
      continue
    }
    logShots.push(shot)
    version += 1
  }
  if (logShots.length > KEEP) logShots = logShots.slice(-KEEP)
}

export const turnLogShots = (): readonly LogShot[] => logShots
/** Changes whenever what the log says about turns changes. */
export const turnLogVersion = () => version

/** Tests only. */
export const __resetTurnLogForTests = () => { logShots = []; version = 0; gimmeM = null }

/**
 * Tee order for `hole` from the log: lowest score on the hole before goes first; a tie keeps the order
 * they teed off there (golf's honors). Null when the log doesn't have every player holing out there.
 */
export const logHonors = (shots: readonly LogShot[], players: readonly number[], hole: number): number[] | null => {
  const before = shots.filter((shot) => shot.hole === hole - 1)
  if (before.length === 0) return null
  const teeOrder: number[] = []
  const score = new Map<number, number>()
  for (const shot of before) {
    if (!teeOrder.includes(shot.player)) teeOrder.push(shot.player)
    if (shot.holed) score.set(shot.player, shot.score ?? shot.previousScore + 1)
  }
  if (!players.every((player) => score.has(player) && teeOrder.includes(player))) return null
  return [...players].sort((a, b) => (score.get(a)! - score.get(b)!) || (teeOrder.indexOf(a) - teeOrder.indexOf(b)))
}

/**
 * Someone is still to tee off (the last shot's ball was followed by a new one on the tee): who. On the
 * round's first tee GSPro goes in player-number order; after that, honors. `player` is null when it
 * can't say; `teed` is who has already teed off on this hole.
 */
export const teeUp = (shots: readonly LogShot[]): { player: number | null; teed: Set<number> } | null => {
  const last = shots.at(-1)
  // Only a tee shot can be followed by another: the same line after a second shot is a ball placed elsewhere.
  if (!last?.nextTee || last.holed || last.previousScore > 0) return null
  const teed = new Set(shots.filter((shot) => shot.hole === last.hole).map((shot) => shot.player))
  const before = shots.filter((shot) => shot.hole === last.hole - 1)
  if (before.length === 0) return { player: last.player + 1, teed }
  const order = logHonors(shots, [...new Set(before.map((shot) => shot.player))], last.hole)
  return { player: order?.find((player) => !teed.has(player)) ?? null, teed }
}

/** A player's latest state on the hole being played. */
type PlayerOnHole = { player: number; distanceM: number | null; holed: boolean; teed: boolean; holedAt?: number }

/**
 * The GSPro player number who is up, by the log and golf's order, or null when it can't say.
 * `shots`: this round's shots from the log, oldest first. `players`: every player number in the round.
 * `honors`: player numbers in tee order for a hole (from the scores), when known.
 */
export const logTurnUp = (
  shots: readonly LogShot[],
  players: readonly number[],
  honors: (hole: number) => readonly number[] | null,
): number | null => {
  const last = shots.at(-1)
  if (!last || players.length < 2) return null
  const hole = last.hole
  const state = new Map<number, PlayerOnHole>(players.map((player) => [player, { player, distanceM: null, holed: false, teed: false }]))
  for (const shot of shots) {
    if (shot.hole !== hole) continue
    const entry = state.get(shot.player)
    if (!entry) continue
    entry.teed = true
    // Nothing after the ball is in counts, except the same stroke hit again (a mulligan).
    if (entry.holed && shot.previousScore > (entry.holedAt ?? -1)) continue
    entry.holed = shot.holed
    entry.holedAt = shot.holed ? shot.previousScore : undefined
    entry.distanceM = shot.distanceM
  }
  const entries = [...state.values()]
  const order = (h: number) => logHonors(shots, players, h) ?? honors(h)
  // Everyone in (GSPro writes no "Next Player" after the last one): the next tee, by honors.
  if (entries.every((entry) => entry.holed)) return order(hole + 1)?.[0] ?? null
  // Still to tee off: they go first, in honors order. GSPro may write nothing at all between tee
  // shots (four players, Sawgrass 2, 9 Dec), so this doesn't wait for "Next Player".
  const onTee = entries.filter((entry) => !entry.teed)
  if (onTee.length > 0) {
    if (onTee.length === 1) return onTee[0].player
    return order(hole)?.find((player) => onTee.some((entry) => entry.player === player)) ?? null
  }
  if (last.next == null) return null
  if (last.next === 'same' && !last.holed) return last.player
  // Then farthest from the hole.
  const playing = entries.filter((entry) => !entry.holed)
  if (playing.some((entry) => entry.distanceM == null)) return null
  return playing.reduce((far, entry) => (entry.distanceM! > far.distanceM! ? entry : far)).player
}
