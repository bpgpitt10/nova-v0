/**
 * The score GSPro gives a conceded hole, read from its log.
 *
 * GSPro keeps each player's score for the hole in play and logs it with every stroke (Player.log,
 * sim PC, 7 Dec 2026, Greywolf). A hole played out counts up one line at a time:
 *
 *   ActivePlayer: 0  currentHole: 1  strokes: 1  Previous Score: 3
 *   ...
 *   Hole out !!!
 *   ActivePlayer: 0  currentHole: 1  strokes: 1  Previous Score: 4        (a 5)
 *
 * A conceded hole is wiped, set to the player's concede score and counted once more:
 *
 *   ActivePlayer: 0  currentHole: 2  strokes: -2  Previous Score: 2
 *   ActivePlayer: 0  currentHole: 2  strokes: 6  Previous Score: 0
 *   ActivePlayer: 0  currentHole: 2  strokes: 1  Previous Score: 6        (a 7)
 *   Real putt made and all players done - AllPlayersHoledOut
 *   Concede New Active Player
 *
 * The concede score is a setting the player picks (double bogey to start with) and GSPro keeps it
 * where Looper can't read it, so the log is the only place the hole's score shows. `currentHole`
 * counts from 0. "Concede New Active Player" is only written for a concede.
 *
 * The log holds every round since GSPro was opened, so the caller passes only what was written
 * while it was watching, and says where that text starts so a re-read finds the same event.
 */
export type GsproConcededHole = Readonly<{
  /** 1 to 18. */
  holeNumber: number
  /** The hole's score as GSPro counted it, strokes already played included. */
  score: number
  /** GSPro's player index (0 for a round played alone). */
  player: number
  /** Where the concede line starts in the log, in characters: the same on every re-read. */
  logOffset: number
}>

const STROKES = /^\s*ActivePlayer:\s*(\d+)\s+currentHole:\s*(\d+)\s+strokes:\s*(-?\d+)\s+Previous Score:\s*(-?\d+)\s*$/
const CONCEDE = /^\s*Concede New Active Player\s*$/
/** The score lines sit a few lines above the concede; other players' lines and blank lines can sit between. */
const LOOK_BACK_LINES = 60
const MAX_HOLE_SCORE = 30

export const parseGsproConcededHoles = (logText: string, textStartsAt = 0): GsproConcededHole[] => {
  const lines = logText.split('\n')
  const found: GsproConcededHole[] = []
  let offset = textStartsAt
  const offsets = lines.map((line) => {
    const at = offset
    offset += line.length + 1
    return at
  })
  for (let i = 0; i < lines.length; i += 1) {
    if (!CONCEDE.test(lines[i].replace(/\r$/, ''))) continue
    // The last score line before the concede is the hole's final count. A concede line with no
    // score line near it (the read started mid-way) is left for the next read, which starts earlier.
    for (let j = i - 1; j >= Math.max(0, i - LOOK_BACK_LINES); j -= 1) {
      const line = lines[j].replace(/\r$/, '')
      if (CONCEDE.test(line)) break
      const match = STROKES.exec(line)
      if (!match) continue
      const player = Number(match[1])
      const holeNumber = Number(match[2]) + 1
      const score = Number(match[3]) + Number(match[4])
      if (holeNumber >= 1 && holeNumber <= 18 && score >= 1 && score <= MAX_HOLE_SCORE) {
        found.push({ holeNumber, score, player, logOffset: offsets[i] })
      }
      break
    }
  }
  return found
}

export type SeenConcededHole = GsproConcededHole & Readonly<{ seenAtMs: number }>

const SAME_CONCEDE_MS = 20 * 60 * 1000
const seen = new Map<number, SeenConcededHole>()

/** Remember concedes read from the log. Returns how many were new. */
export const noteGsproConcededHoles = (holes: readonly GsproConcededHole[], nowMs = Date.now()): number => {
  let added = 0
  holes.forEach((hole) => {
    if (seen.has(hole.logOffset)) return
    // A stray non-ASCII character can shift the offsets between reads: the same hole conceded by the
    // same player twice within a few minutes is one concede.
    const again = [...seen.values()].some((other) => other.holeNumber === hole.holeNumber && other.player === hole.player
      && Math.abs(nowMs - other.seenAtMs) < SAME_CONCEDE_MS)
    if (again) return
    seen.set(hole.logOffset, { ...hole, seenAtMs: nowMs })
    added += 1
  })
  return added
}

/** Every concede seen since this page opened (or since GSPro was reopened), oldest first. */
export const seenGsproConcededHoles = (): SeenConcededHole[] =>
  [...seen.values()].sort((a, b) => a.logOffset - b.logOffset)

/** GSPro was reopened and started its log again: the old offsets mean nothing now. */
export const forgetGsproConcededHoles = () => seen.clear()
