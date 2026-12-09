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
  /** What GSPro said next: another player, the same one again, or nothing yet. */
  next: 'next' | 'same' | null
}

const ACTIVE = /^\s*ActivePlayer:\s*(\d+)\s+currentHole:\s*(\d+)\s+strokes:\s*(-?\d+)\s+Previous Score:\s*(-?\d+)/
const TDIST = /^\s*Logging tdist:\s*(-?[\d.]+)/
const SELECTING = /^\s*Selecting shot for player:\s*(\d+)/

/** Every shot in this piece of the log, in order. */
export const parseTurnLog = (text: string): LogShot[] => {
  const shots: LogShot[] = []
  let current: LogShot | null = null
  let holeOut = false
  let selected: number | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (line === 'Hole out !!!') { holeOut = true; continue }
    const active = ACTIVE.exec(line)
    if (active) {
      // A conceded hole writes its wiped and set scores too (strokes −2, 6): only a stroke counts.
      if (Number(active[3]) !== 1) continue
      current = {
        player: Number(active[1]), hole: Number(active[2]) + 1, previousScore: Number(active[4]),
        distanceM: null, holed: holeOut, next: null,
      }
      shots.push(current)
      holeOut = false
      selected = null
      continue
    }
    if (!current) continue
    const select = SELECTING.exec(line)
    if (select) { selected = Number(select[1]); continue }
    const tdist = TDIST.exec(line)
    if (tdist && selected === current.player) { current.distanceM = Number(tdist[1]); continue }
    if (line === 'Next Player' || line === 'Concede New Active Player') current.next = 'next'
    else if (line === 'Same player') current.next = 'same'
  }
  return shots
}

/** Keep the log's latest shots, read a piece at a time (the round file says which are this round's). */
let logShots: LogShot[] = []
let version = 0
const KEEP = 400

/** A newly read piece of Player.log. `restarted`: GSPro was reopened, the log began again. */
export const noteTurnLogText = (text: string, restarted = false) => {
  if (restarted) logShots = []
  const fresh = parseTurnLog(text)
  if (fresh.length === 0) {
    // "Next Player" can come in a later read than its shot: attach it.
    const tail = parseTurnLog(`ActivePlayer: 0  currentHole: 0  strokes: 1  Previous Score: 0\n${text}`)[0]
    const last = logShots.at(-1)
    if (last && tail?.next && last.next !== tail.next) { last.next = tail.next; version += 1 }
    return
  }
  // The reader re-reads a little each time: drop shots already kept (same player, hole, score).
  const same = (a: LogShot, b: LogShot) => a.player === b.player && a.hole === b.hole && a.previousScore === b.previousScore && a.holed === b.holed
  for (const shot of fresh) {
    const index = logShots.findIndex((kept) => same(kept, shot))
    if (index >= 0 && index >= logShots.length - fresh.length - 2) {
      const kept = logShots[index]
      if (shot.next && kept.next !== shot.next) { kept.next = shot.next; version += 1 }
      if (shot.distanceM != null && kept.distanceM == null) { kept.distanceM = shot.distanceM; version += 1 }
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
export const __resetTurnLogForTests = () => { logShots = []; version = 0 }

/** A player's latest state on the hole being played. */
type PlayerOnHole = { player: number; distanceM: number | null; holed: boolean; teed: boolean }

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
  if (last.next == null) return null
  if (last.next === 'same') return last.player
  const hole = last.hole
  const state = new Map<number, PlayerOnHole>(players.map((player) => [player, { player, distanceM: null, holed: false, teed: false }]))
  for (const shot of shots) {
    if (shot.hole !== hole) continue
    const entry = state.get(shot.player)
    if (!entry) continue
    entry.teed = true
    entry.holed = shot.holed
    entry.distanceM = shot.distanceM
  }
  const entries = [...state.values()]
  if (entries.every((entry) => entry.holed)) return honors(hole + 1)?.[0] ?? null
  // Still to tee off: they go first, in honors order.
  const onTee = entries.filter((entry) => !entry.teed)
  if (onTee.length > 0) {
    if (onTee.length === 1) return onTee[0].player
    const order = honors(hole)
    return order?.find((player) => onTee.some((entry) => entry.player === player)) ?? null
  }
  // Then farthest from the hole.
  const playing = entries.filter((entry) => !entry.holed)
  if (playing.some((entry) => entry.distanceM == null)) return null
  return playing.reduce((far, entry) => (entry.distanceM! > far.distanceM! ? entry : far)).player
}
