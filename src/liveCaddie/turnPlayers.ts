/**
 * Who is in the round and whose turn it is, for the Live Caddie player stack (multiplayer plan, 2 Dec 2026).
 *
 * Solo play has one player and shows nothing: the page is exactly as before. With others in the
 * round, a stack of pills sits in the top-right of the pick card, in a fixed order: whoever is
 * hitting gets a big pill filled in their color, everyone else a small grey one. The color also
 * runs down the left edge and tints the club rail.
 *
 * Only made-up players for now (?players=2 to 4 on the Live Caddie address), to see the layout.
 * Real players come from GSPro's round file once the sim checks settle how it records them.
 */
export type TurnPlayerKind = 'you' | 'linked' | 'guest'
export type TurnPlayer = Readonly<{ id: string; name: string; kind: TurnPlayerKind; color: string }>

export const YOU_COLOR = '#eab308'
export const GUEST_COLOR = '#9aa79c'
/** Linked players, in order: told apart from gold, from each other and from the green page. */
export const LINKED_COLORS = ['#8ec5ff', '#c4a7ff', '#7fe0b5'] as const

/** Sizes the card leaves room for above the adjustments table (px). */
export const PLAYER_PILL = { upPx: 56, otherPx: 32, gapPx: 6 } as const

export const playersStackHeight = (count: number): number =>
  count <= 1 ? 0 : PLAYER_PILL.upPx + (count - 1) * (PLAYER_PILL.otherPx + PLAYER_PILL.gapPx)

const DEMO: ReadonlyArray<Readonly<{ id: string; name: string; kind: TurnPlayerKind }>> = [
  { id: 'demo-you', name: 'Brian', kind: 'you' },
  { id: 'demo-linked-1', name: 'Danny', kind: 'linked' },
  { id: 'demo-guest', name: 'Mike', kind: 'guest' },
  { id: 'demo-linked-2', name: 'Sam', kind: 'linked' },
]

/** The players' colors: you in gold, each linked player their own color, guests grey. */
export const colorPlayers = (players: ReadonlyArray<Omit<TurnPlayer, 'color'>>): TurnPlayer[] => {
  let linked = 0
  return players.map((player) => ({
    ...player,
    color: player.kind === 'you'
      ? YOU_COLOR
      : player.kind === 'guest'
        ? GUEST_COLOR
        : LINKED_COLORS[linked++ % LINKED_COLORS.length],
  }))
}

/** ?players=2 to 4: that many made-up players. Anything else: none (solo, as today). */
export const demoPlayerCount = (search: string): number | null => {
  try {
    const value = Number(new URLSearchParams(search).get('players'))
    return Number.isInteger(value) && value >= 2 && value <= DEMO.length ? value : null
  } catch {
    return null
  }
}

export const demoTurnPlayers = (count: number | null): TurnPlayer[] =>
  count == null ? [] : colorPlayers(DEMO.slice(0, count))
