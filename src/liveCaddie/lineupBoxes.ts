/** GSPro takes eight players: boxes 1 to 4 on top, 5 to 8 below. */
export const MAX_LINEUP = 8
const ROW = 4

/** How many numbered boxes Start a Round shows: one row, and the second once it's asked for or needed. */
export const lineupBoxCount = (players: number, more: boolean): number =>
  more || players > ROW ? MAX_LINEUP : ROW
