/**
 * A chip's heights: GSPro's ball-to-pin height against Looper's green map (30 Nov 2026).
 *
 * GSPro's number (the player box: "20 yds, 1.9 yds up") is the height it will play the shot on.
 * Looper's map is good for the green's shape (ridges, tiers, which way it leans) but its level can
 * be off, and the ground under a ball off the green comes from coarser data still. So:
 *
 *   - the total rise, ball to pin, is GSPro's;
 *   - the shape along the line is the map's;
 *   - what the two disagree by is spread evenly along the whole line, as one extra tilt.
 *
 * Map flat, GSPro 5.7 ft up over 20 yd: the whole line climbs, and the chip stalls as it does
 * in GSPro. A ridge and then a flat shelf: the ridge is still the map's, so a ball landed past it
 * has only the small tilt left.
 *
 * Before this the run used the map's grade alone and GSPro's height only sized the swing, capped
 * at 1.5 times the map's (and ignored when the map showed under 0.3 ft): an uphill chip onto a
 * green the map had flat was played as flat (Brian, 30 Nov).
 *
 * Not proven on saved chips yet: where the missing height really sits (the green, or the bank in
 * front of it) is the open question, and the card now saves both heights to settle it.
 */

/** A disagreement bigger than this is a misread, not a slope: GSPro's height is left out. */
export const MAX_HEIGHT_GAP_FT = 18
/** The extra tilt is never steeper than this (rise over run). */
export const MAX_EXTRA_TILT = 0.12

export type ChipHeights = Readonly<{
  /** Pin above (+) the ball, feet: GSPro's when read, else the map's, else null. */
  riseFt: number | null
  /** GSPro's rise less the map's (feet); 0 when either is missing. */
  gapFt: number
  /** The gap as a grade along the line (rise over run, + uphill toward the pin). */
  extraTilt: number
}>

const finite = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value)

export const chipHeights = (hudRiseFt: number | null | undefined, mapRiseFt: number | null | undefined, distanceYds: number): ChipHeights => {
  const hud = finite(hudRiseFt) ? hudRiseFt : null
  const map = finite(mapRiseFt) ? mapRiseFt : null
  const runFt = distanceYds * 3
  const gap = hud != null && map != null && runFt > 0 && Math.abs(hud - map) <= MAX_HEIGHT_GAP_FT ? hud - map : 0
  const tilt = runFt > 0 ? Math.max(-MAX_EXTRA_TILT, Math.min(MAX_EXTRA_TILT, gap / runFt)) : 0
  // The tilt that is used and the gap that is reported are the same thing (after the cap).
  return { riseFt: hud ?? map, gapFt: tilt * runFt, extraTilt: tilt }
}

/** How far above (+) the ball a spot `carryYds` along the line is, from the map's height there (feet above the ball). */
export const landingRiseFt = (heights: ChipHeights, mapRiseAtFt: number, carryYds: number, distanceYds: number) =>
  mapRiseAtFt + heights.gapFt * Math.max(0, Math.min(1, distanceYds > 0 ? carryYds / distanceYds : 0))

/** The grade the ball runs over from a landing spot to the hole, from the map's grade for that stretch. */
export const runGrade = (heights: ChipHeights, mapGrade: number) => mapGrade + heights.extraTilt
