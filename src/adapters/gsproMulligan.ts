/**
 * Mulligans (Brian, 9 Dec). GSPro puts the ball back but leaves the shot in currentRound.dat, and the
 * log says nothing, until the replay replaces it with a new ShotID. A tap in Live Caddie takes the
 * shot back out until then: the ball goes back to where it started.
 */
/** `hole` is GSPro's own, zero-based (the round file's Hole). */
export type TakenShot = Readonly<{ shotId: string; roundId: number | null; hole: number; holeShot: number }>

let taken: TakenShot[] = []
let version = 0
const listeners = new Set<() => void>()

const changed = () => {
  version += 1
  listeners.forEach((listener) => listener())
}

export const takeMulligan = (shot: TakenShot) => {
  if (taken.some((t) => t.shotId === shot.shotId)) return
  taken = [...taken, shot]
  changed()
}

/** Puts the shot back (a mistaken tap). */
export const undoMulligan = (shotId: string) => {
  const next = taken.filter((t) => t.shotId !== shotId)
  if (next.length === taken.length) return
  taken = next
  changed()
}

export const isMulliganTaken = (shotId: string | null | undefined) => Boolean(shotId && taken.some((t) => t.shotId === shotId))

/** The last mulligan taken in this round, if any. */
export const lastMulligan = (roundId: number | null): TakenShot | null =>
  [...taken].reverse().find((t) => t.roundId === roundId) ?? null

export const mulliganVersion = () => version

export const onMulliganChange = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Tests only. */
export const __resetMulligansForTests = () => { taken = []; version = 0 }
