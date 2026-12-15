/**
 * The club for a tee shot in a Breezy round, before GSPro's wind has been read (14 Dec 2026).
 *
 * GSPro's wind stays in one band all round (windWait.ts), but its direction re-rolls every shot,
 * so a tee shot can't start from the last read. In a Breezy round (5 to 10 mph) a tee shot waited a
 * median 7.3 s for its own read (113 shots, 7 to 14 Dec) before the engine even started.
 *
 * The check: a coarse look at the whole bag (1 shot in 128, landing heights included) with the wind
 * at the top of the band from 4 directions. When all 4 pick the same club, the wind can't change
 * it, and that club can be shown while the read is still coming. The aim still waits for the read.
 * Proof: tools/prove-breezy-early-club.mjs.
 */
export const BREEZY_CHECK_MPH = 10
/**
 * 1 shot in 128 (16 a line) and 4 directions (head, right, tail, left). In the proof run 8 directions
 * and 1 shot in 32 found the same early clubs, at three times the cost.
 */
export const BREEZY_CHECK_KEEP_ONE_IN = 128
export const BREEZY_CHECK_WINDS: readonly (readonly [number, number])[] =
  [0, 90, 180, 270].map((deg) => [BREEZY_CHECK_MPH, deg] as const)

type Ranked = Readonly<{ club: string; decisionRank: number | null }>

/** The top club of one ranked bag. */
export const topClubOf = (evaluations: readonly Ranked[]): string | null =>
  evaluations.find((evaluation) => evaluation.decisionRank === 1)?.club ?? null

/**
 * The club every check wind agrees on, or null as soon as two disagree. `rankAt` gives the whole
 * bag, ranked, at one wind (mph, direction the wind comes from, relative to the shot).
 */
export const breezyEarlyClub = (rankAt: (windMph: number, windRelativeDeg: number) => readonly Ranked[]): string | null => {
  let agreed: string | null = null
  for (const [windMph, windRelativeDeg] of BREEZY_CHECK_WINDS) {
    const club = topClubOf(rankAt(windMph, windRelativeDeg))
    if (!club || (agreed != null && club !== agreed)) return null
    agreed = club
  }
  return agreed
}

/** The same, from rankings already worked out for each check wind (the page, merging its workers). */
export const agreedClub = (byWind: readonly (readonly Ranked[])[]): string | null => {
  if (byWind.length !== BREEZY_CHECK_WINDS.length) return null
  return breezyEarlyClub((_, deg) => byWind[BREEZY_CHECK_WINDS.findIndex(([, d]) => d === deg)])
}
