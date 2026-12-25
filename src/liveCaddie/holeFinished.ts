/**
 * Is GSPro's "holed" (or gimme) mark on a shot real?
 *
 * GSPro also marks some putts that didn't drop: Looper went to the next tee with a putt still to hit
 * (two players, 24 Dec 2026: 2.4 yd left on 13, a putt that ran 5 yd off the green on 15). In 45 days of
 * saved rounds, a marked putt whose ball stopped somewhere new:
 *  - inside GSPro's own gimme distance: done 74 of 85 times;
 *  - outside it: hit again 52 of 84 times.
 * A ball that is really in keeps the distance it was hit from, and so does the stroke GSPro adds for a
 * gimme. Off the green the mark is right (102 of 103), so a chip-in counts as it always has.
 */

/** GSPro's gimme distance until its log names this round's (5 ft, its usual setting). */
export const USUAL_GIMME_M = 1.525
const GREEN = 5
/** Same distance as before the shot: the file rounds to centimetres, the ball never stops that close. */
const UNCHANGED_M = 0.14

export const holedMarkIsReal = (shot: Readonly<{
  /** Metres to the pin GSPro gives for this shot, and for the stroke before it on the hole. */
  leftM: number | null
  previousLeftM: number | null
  /** GSPro's surface code the shot was hit from. */
  fromSurface: number | null
  gimmeM?: number | null
}>): boolean => {
  if (shot.leftM == null || shot.previousLeftM == null) return true
  if (shot.fromSurface !== GREEN) return true
  if (Math.abs(shot.leftM - shot.previousLeftM) <= UNCHANGED_M) return true
  return shot.leftM <= Math.max(0.3, shot.gimmeM ?? USUAL_GIMME_M) + 0.01
}
