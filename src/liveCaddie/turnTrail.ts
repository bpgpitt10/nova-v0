/**
 * With others in the round: whose ball Looper showed after every shot, and why, one short row per hole.
 * On 24 Dec Looper stayed on one player while the other was up and nothing saved said what had chosen
 * him (GSPro's log, golf's order, a tap or the player box). No names: players are numbered.
 */
import type { MultiplayerView } from './roundPlayers'

export type TurnTrailEntry = {
  at: string
  /** The newest shot by anyone (its last characters). */
  shot: string | null
  /** Player numbers: who is up by the view, whose ball is shown (0 = this account's), who the page said. */
  up: number | null
  shown: number
  said: number | null
  /** What named `up`: GSPro's log, golf's order, or nothing. */
  by: string | null
  /** What the page went by when it said someone else: a tap or the player box. */
  saidBy: string | null
  /** Each player's ball: hole, yards left, done on it. */
  balls: Array<{ hole: number | null; yds: number | null; done: boolean; host: boolean }>
}

const MAX_ENTRIES = 40
const IDLE_MS = 4 * 60 * 1000

export const createTurnTrail = (options: Readonly<{
  write: (row: { hole: number | null; courseKey: string | null; entries: TurnTrailEntry[] }) => void
  now?: () => Date
  later?: (run: () => void, ms: number) => unknown
  cancel?: (timer: unknown) => void
}>) => {
  const now = options.now ?? (() => new Date())
  const later = options.later ?? ((run, ms) => setTimeout(run, ms))
  const cancel = options.cancel ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let entries: TurnTrailEntry[] = []
  let hole: number | null = null
  let course: string | null = null
  let lastKey = ''
  let timer: unknown = null

  const flush = () => {
    if (timer != null) cancel(timer)
    timer = null
    if (entries.length === 0) return
    const row = { hole, courseKey: course, entries }
    entries = []
    options.write(row)
  }

  const note = (view: MultiplayerView | null, courseKey: string | null, said: Readonly<{ key: string; by: string }> | null) => {
    if (!view || view.players.length < 2) return
    const number = (key: string | null | undefined) => {
      const index = key == null ? -1 : view.players.findIndex((player) => player.key === key)
      return index < 0 ? null : index + 1
    }
    const playing = Math.max(...view.players.map((player) => player.lastHole ?? 0)) || null
    const entry: TurnTrailEntry = {
      at: now().toISOString(),
      shot: view.newestShotId?.slice(-4) ?? null,
      up: number(view.upKey),
      shown: number(view.followKey) ?? 0,
      said: number(said?.key),
      by: view.turnSource ?? null,
      saidBy: said?.by ?? null,
      balls: view.players.map((player) => ({
        hole: player.lastHole ?? null,
        yds: player.distanceYds == null ? null : Math.round(player.distanceYds * 10) / 10,
        done: player.lastHole != null && player.holeScores?.[player.lastHole] != null,
        host: player.host,
      })),
    }
    const key = JSON.stringify({ ...entry, at: null })
    if (key === lastKey) return
    if (playing !== hole || entries.length >= MAX_ENTRIES) flush()
    lastKey = key
    hole = playing
    course = courseKey
    entries.push(entry)
    if (timer != null) cancel(timer)
    timer = later(flush, IDLE_MS) // the last hole has no next one to send it
  }
  return { note, flush }
}
