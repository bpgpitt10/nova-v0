// EXPERIMENTAL Muni Golf: the pick that was on screen for each Muni shot, saved to the player's own
// account while the round is on. Beside GSPro a pick is saved with the shot from GSPro's round files;
// Muni's shots only reach Looper when the round is synced, so a pick that looked wrong could not be
// replayed (first sim test, 7 Dec). Numbers and names only: no pictures.
export type MuniPick = Readonly<{ courseKey: string | null; holeNumber: number; topClub: string | null; metadata: Record<string, unknown> }>

const SETTLE_MS = 6000
const MAX_PER_VISIT = 120
const waiting = new Map<string, number>()
const saved = new Map<string, string>()
let written = 0

/** One row per shot, a few seconds after the card stops changing; again only if the pick or the lie changed. */
export const noteMuniPick = (shotKey: string, pick: MuniPick, mark: string) => {
  if (typeof window === 'undefined') return
  window.clearTimeout(waiting.get(shotKey))
  waiting.set(shotKey, window.setTimeout(() => {
    waiting.delete(shotKey)
    if (saved.get(shotKey) === mark || written >= MAX_PER_VISIT) return
    saved.set(shotKey, mark)
    written += 1
    void import('../cloud/cloudPersistence')
      .then((cloud) => cloud.writeDiagnosticEventToCloud({
        component: 'muni-pick',
        modelVersion: 'muni-pick-v1',
        courseKey: pick.courseKey ?? undefined,
        holeNumber: pick.holeNumber,
        result: pick.topClub ?? 'no-pick',
        reason: shotKey,
        metadata: pick.metadata,
      }))
      .catch(() => undefined)
  }, SETTLE_MS))
}
