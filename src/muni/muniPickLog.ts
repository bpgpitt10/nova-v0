// EXPERIMENTAL Muni Golf: the pick that was on screen for each Muni shot, saved to the player's own
// account while the round is on. Beside GSPro a pick is saved with the shot from GSPro's round files;
// Muni's shots only reach Looper when the round is synced, so a pick that looked wrong could not be
// replayed (first sim test, 7 Dec). Numbers and names only: no pictures.
export type MuniPick = Readonly<{
  courseKey: string | null; holeNumber: number; topClub: string | null; metadata: Record<string, unknown>
  /** Where the shot is hit from, to put the pick on the shot when Muni's round is synced. */
  from?: { roundId: number | null; toPinYds: number | null; tee: boolean }
}>

// The pick for each Muni shot, kept in this browser until the round is synced (12 Dec: all 11 shots
// were saved without one). Keyed by where the shot was hit from, not its number: Muni counts a
// penalty stroke in its shot number, the saved shots don't.
type KeptPick = { hole: number; toPinYds: number | null; tee: boolean; club: string; by?: 'looper' }
const KEPT_KEY = 'looper.muniPicks.v1'
// The club the player armed in Looper for a Muni shot (13 Dec): Muni's own club isn't trusted (players
// rarely change it in Muni), so, as beside GSPro, only an armed club lets a Muni swing build the bag.
const ARMED_KEY = 'looper.muniArms.v1'
const KEPT_ROUNDS = 6
const readKept = (key = KEPT_KEY): Record<string, KeptPick[]> => {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? '{}') as Record<string, KeptPick[]>
  } catch {
    return {}
  }
}
const keepPick = (roundId: number, pick: KeptPick, key = KEPT_KEY) => {
  try {
    const all = readKept(key)
    const same = (kept: KeptPick) => kept.hole === pick.hole && (pick.tee ? kept.tee : !kept.tee && kept.toPinYds != null && pick.toPinYds != null && Math.abs(kept.toPinYds - pick.toPinYds) < 1.5)
    const round = [...(all[String(roundId)] ?? []).filter((kept) => !same(kept)), pick]
    delete all[String(roundId)]
    const rounds = Object.entries(all).slice(-(KEPT_ROUNDS - 1))
    window.localStorage.setItem(key, JSON.stringify(Object.fromEntries([...rounds, [String(roundId), round]])))
  } catch {
    // Storage full or off: the shot is saved without its pick.
  }
}

/** The club armed in Looper for the Muni shot about to be hit, kept until the round is synced. */
export const noteMuniArm = (from: { roundId: number | null; holeNumber: number; toPinYds: number | null; tee: boolean }, club: string, lockedByLooper = false) => {
  if (typeof window === 'undefined' || from.roundId == null) return
  keepPick(from.roundId, { hole: from.holeNumber, toPinYds: from.toPinYds, tee: from.tee, club, ...(lockedByLooper ? { by: 'looper' as const } : {}) }, ARMED_KEY)
}

/** The club armed in Looper for each of a round's shots (null where none was), in the shots' order. */
export const muniArmsForShots = (roundId: number, shots: readonly MuniShotStart[], kept: Record<string, KeptPick[]> | null = null): (string | null)[] =>
  muniPicksForShots(roundId, shots, kept ?? (typeof window === 'undefined' ? {} : readKept(ARMED_KEY)))

/** For the same shots: did Looper lock that club in by itself ("Every shot"), with no tap? */
export const muniLooperLocksForShots = (roundId: number, shots: readonly MuniShotStart[], kept: Record<string, KeptPick[]> | null = null): boolean[] =>
  keptForShots(roundId, shots, kept ?? (typeof window === 'undefined' ? {} : readKept(ARMED_KEY))).map((pick) => pick?.by === 'looper')

export type MuniShotStart = Readonly<{ hole_number: number; hole_shot: number; starting_surface_raw: number | null; distance_to_pin_yards: number | null }>

/** The pick that was on the card for each of a round's shots (null where none was kept), in the shots' order. */
export const muniPicksForShots = (roundId: number, shots: readonly MuniShotStart[], kept: Record<string, KeptPick[]> | null = null): (string | null)[] =>
  keptForShots(roundId, shots, kept ?? (typeof window === 'undefined' ? {} : readKept())).map((pick) => pick?.club ?? null)

function keptForShots(roundId: number, shots: readonly MuniShotStart[], kept: Record<string, KeptPick[]>): (KeptPick | null)[] {
  const picks = kept[String(roundId)] ?? []
  return shots.map((shot) => {
    const onHole = picks.filter((pick) => pick.hole === shot.hole_number)
    if (shot.starting_surface_raw === 18 || shot.hole_shot === 1) return onHole.find((pick) => pick.tee) ?? null
    const before = shots.find((other) => other.hole_number === shot.hole_number && other.hole_shot === shot.hole_shot - 1)
    const from = before?.distance_to_pin_yards
    if (from == null) return null
    return onHole.find((pick) => !pick.tee && pick.toPinYds != null && Math.abs(pick.toPinYds - from) < 1.5) ?? null
  })
}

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
    if (pick.from?.roundId != null && pick.topClub) keepPick(pick.from.roundId, { hole: pick.holeNumber, toPinYds: pick.from.toPinYds, tee: pick.from.tee, club: pick.topClub })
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
