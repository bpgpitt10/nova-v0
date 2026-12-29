type PickedShot = Readonly<{
  recommendedClub: string | null
  club: string | null
  clubSource?: string | null
  lockedByLooper?: boolean
}>

/** The player locked in a club themselves and it wasn't Looper's pick. A guessed club never counts (14 Dec). */
export const changedClub = (shot: PickedShot): boolean => Boolean(
  !shot.lockedByLooper && shot.clubSource === 'armed' && shot.club && shot.recommendedClub && shot.club !== shot.recommendedClub)

/**
 * The round's Caddie vs you list: only the shots where the player went their own way, all of them
 * (Brian, 28 Dec: "it's mostly supposed to show where you did NOT follow the caddie"). It listed the first
 * six picks of the round, so the three clubs he changed, on 14 and 18, never showed.
 */
export const ownCalls = <T extends PickedShot>(shots: readonly T[]) => {
  const picks = shots.filter((shot) => shot.recommendedClub)
  const changed = picks.filter(changedClub)
  const lockedIn = picks.filter((shot) => shot.lockedByLooper || shot.clubSource === 'armed').length
  const summary = changed.length > 0
    ? `You went your own way on ${changed.length} of ${picks.length} ${picks.length === 1 ? 'pick' : 'picks'}.`
    : lockedIn > 0 ? 'You never locked in a different club from Looper’s pick.'
      : 'No club was locked in this round, so Looper can’t tell where you went your own way.'
  return { changed, summary }
}
