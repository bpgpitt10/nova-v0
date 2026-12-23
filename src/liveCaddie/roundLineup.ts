/**
 * Who's playing, in GSPro's order, set on Start a Round (Brian, 9 Dec). GSPro tees off the round's
 * first hole in the order players were added, and its files name nobody until they have hit, so this
 * is how Live Caddie knows who is up from the first swing. After the first tee GSPro's log decides.
 */
export type LineupPlayer = Readonly<{
  kind: 'you' | 'linked' | 'guest'
  name: string
  /** Linked: which GSPro player they are on this sim (GSPro's id, or name:...). */
  gsproPlayerId?: string
}>

const KEY = 'looper:round-lineup:v1'
const FRESH_MS = 8 * 60 * 60 * 1000
let version = 0
let held: { players: LineupPlayer[]; savedAt: number; ended?: boolean } | null | undefined

const read = () => {
  if (held !== undefined) return held
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)
    held = raw ? JSON.parse(raw) as NonNullable<typeof held> : null
  } catch {
    held = null
  }
  return held
}

/** Two or more players, set for the round being played; else empty (solo). */
export const currentLineup = (now = Date.now()): readonly LineupPlayer[] => {
  const saved = read()
  return saved && !saved.ended && saved.players.length >= 2 && now - saved.savedAt < FRESH_MS ? saved.players : []
}

/** What was last set, to start the next round from (same group, same order). */
export const lastLineup = (): readonly LineupPlayer[] => read()?.players ?? []

export const saveLineup = (players: readonly LineupPlayer[], now = Date.now(), ended = false) => {
  held = { players: [...players], savedAt: now, ended }
  version += 1
  try { localStorage.setItem(KEY, JSON.stringify(held)) } catch { /* best effort */ }
}

/** The round is over: the next one is solo until a lineup is set again. */
export const endLineup = () => {
  const saved = read()
  if (saved && !saved.ended) saveLineup(saved.players, saved.savedAt, true)
}

export const lineupVersion = () => version
