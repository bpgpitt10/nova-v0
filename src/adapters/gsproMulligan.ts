/**
 * Mulligans. GSPro puts the ball back but leaves the shot in currentRound.dat, and its logs say nothing,
 * until the replay replaces it with a new ShotID (Pebble 2, 9 Dec; Bandon 1, 26 Dec: "the mulligan didn't
 * refresh the page"). A tap in Live Caddie, or "Looper, mulligan", takes the shot back out until then:
 * the ball goes back to where it started, and the turn to whoever hit it.
 *
 * Only what Live Caddie follows changes. The saved round is read from GSPro's own file, untouched.
 */
type FileRecord = Record<string, unknown>

/** The shot a mulligan takes back. `hole` is GSPro's own, zero-based (the round file's Hole). */
export type TakeBackShot = Readonly<{
  /** The shot, and the gimme copy GSPro writes right after it. */
  shotIds: readonly string[]
  roundId: number | null
  hole: number
  holeShot: number
  playerKey: string
  playerName: string | null
}>
export type MulliganState = Readonly<{
  /** The last shot hit: what a mulligan would take back now. */
  newest: TakeBackShot | null
  /** Taken back, and not hit again yet. */
  taken: TakeBackShot | null
}>

let taken: TakeBackShot[] = []
let version = 0

export const takeMulligan = (shot: TakeBackShot) => {
  if (taken.some((t) => t.shotIds[0] === shot.shotIds[0])) return
  taken = [...taken, shot].slice(-20)
  version += 1
}

/** Puts the shot back (a mistaken tap). */
export const undoMulligan = (shot: TakeBackShot) => {
  const next = taken.filter((t) => t.shotIds[0] !== shot.shotIds[0])
  if (next.length === taken.length) return
  taken = next
  version += 1
}

/** Changes with every tap, so the round is read again though GSPro's file hasn't changed. */
export const mulliganVersion = () => version

/** Tests only. */
export const __resetMulligansForTests = () => { taken = []; version = 0 }

const num = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(n) ? n : null
}
const id = (record: FileRecord) => (typeof record.ShotID === 'string' ? record.ShotID : null)

const isTaken = (record: FileRecord) => {
  const shotId = id(record)
  return shotId != null && taken.some((t) => t.shotIds.includes(shotId))
}

/**
 * The last shot hit. `records` in file order, the round being played. GSPro's log names it exactly (a
 * re-hit can take the old shot's place in the file); without the log, the file's last one.
 */
export const newestShot = (
  records: readonly FileRecord[],
  keyOf: (record: FileRecord) => { key: string; name: string | null },
  lastLogged: Readonly<{ hole: number; previousScore: number; distanceM: number | null }> | null = null,
): TakeBackShot | null => {
  const left = records.filter((record) => !isTaken(record))
  const logged = lastLogged?.distanceM == null ? undefined : [...left].reverse().find((record) => (
    num(record.Hole) === lastLogged.hole - 1 && num(record.HoleShot) === lastLogged.previousScore + 1
    && Math.abs((num(record.DistanceToPin) ?? Infinity) - lastLogged.distanceM!) < 0.002))
  let record = logged ?? left.at(-1)
  if (!record) return null
  const player = keyOf(record)
  const theirs = left.filter((other) => keyOf(other).key === player.key
    && num(other.Hole) === num(record!.Hole) && num(other.RoundID) === num(record!.RoundID))
  // A gimme's added stroke is no swing: the shot is the one that stopped there first.
  const sameBall = theirs.filter((other) => num(other.DistanceToPin) != null && num(other.DistanceToPin) === num(record!.DistanceToPin))
  record = sameBall.reduce((first, other) => ((num(other.HoleShot) ?? 99) < (num(first.HoleShot) ?? 99) ? other : first), record)
  const hole = num(record.Hole)
  const holeShot = num(record.HoleShot)
  const shotId = id(record)
  if (hole == null || holeShot == null || !shotId) return null
  const copies = theirs.filter((other) => (num(other.HoleShot) ?? 0) > holeShot).flatMap((other) => id(other) ?? [])
  return { shotIds: [shotId, ...copies], roundId: num(record.RoundID), hole, holeShot, playerKey: player.key, playerName: player.name }
}

/** The mulligan still waiting for its replay in this round, if any. `records`: every shot in the file. */
export const waitingMulligan = (
  records: readonly FileRecord[], roundId: number | null, keyOf: (record: FileRecord) => { key: string },
): TakeBackShot | null => {
  const last = [...taken].reverse().find((t) => t.roundId === roundId)
  if (!last) return null
  // GSPro replaced the shot: the replay is in, or the shot is gone from the file.
  if (!records.some((record) => id(record) === last.shotIds[0])) return null
  return records.some((record) => !isTaken(record) && num(record.RoundID) === roundId && num(record.Hole) === last.hole
    && keyOf(record).key === last.playerKey && (num(record.HoleShot) ?? 0) >= last.holeShot) ? null : last
}

/**
 * GSPro's round file as it would read had the shot never been hit: the shot is out, and the shot coming
 * up is that one again, by the same player from the same spot. The text itself when nothing is taken back.
 */
export const roundTextWithMulligan = (
  text: string, records: readonly FileRecord[], waiting: TakeBackShot | null, keyOf: (record: FileRecord) => { key: string },
): string => {
  if (!records.some(isTaken)) return text
  const strip = (value: unknown) => (Array.isArray(value)
    ? value.filter((item) => !(item && typeof item === 'object' && isTaken(item as FileRecord))) : value)
  const parsed = JSON.parse(text) as unknown
  if (Array.isArray(parsed)) return JSON.stringify(strip(parsed))
  const root = Object.fromEntries(Object.entries(parsed as FileRecord).map(([key, value]) => [key, strip(value)]))
  const shot = waiting ? records.find((record) => id(record) === waiting.shotIds[0]) : undefined
  if (waiting && shot) {
    const before = records.filter((record) => !isTaken(record) && num(record.RoundID) === waiting.roundId && num(record.Hole) === waiting.hole
      && keyOf(record).key === waiting.playerKey && (num(record.HoleShot) ?? 99) < waiting.holeShot)
      .sort((a, b) => (num(a.HoleShot) ?? 0) - (num(b.HoleShot) ?? 0)).at(-1)
    const name = 'currentShot' in root && !('CurrentShot' in root) ? 'currentShot' : 'CurrentShot'
    root[name] = {
      ...(root[name] && typeof root[name] === 'object' ? root[name] as FileRecord : {}),
      RoundID: shot.RoundID, CourseKey: shot.CourseKey, Hole: shot.Hole, HoleShot: shot.HoleShot,
      PlayerName: shot.PlayerName, UserGuid: shot.UserGuid,
      StartingPOS: shot.StartingPOS, StartingSurface: shot.StartingSurface,
      DistanceToPin: before?.DistanceToPin ?? null,
    }
  }
  return JSON.stringify(root)
}
