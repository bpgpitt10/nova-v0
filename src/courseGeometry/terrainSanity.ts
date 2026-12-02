import { parsePackageTerrain } from './routePackagedCourseLoader'

/**
 * Courses whose ground sits higher than about 1,075 ft above sea level were loaded with a
 * height map flattened at 1,075 ft (Dec 2026): the loader's height file topped out at
 * 327.67 m. The green's own height data wasn't capped, so Looper read every green as
 * hundreds of feet above the ball (Wynn: +983 ft, about -60 yd on every approach), and
 * the LiDAR tree heights measured against that flat ground are wrong too.
 *
 * Courses that straddle that height (Payne's Valley) were capped only where the ground is
 * higher: a plateau at exactly 1,075 ft.
 *
 * Until those courses are reloaded, a LiDAR package with any flat or capped hole is not
 * used: the base package (its terrain from the same USGS heights, stored without the cap) is.
 */
const FLAT_RANGE_DECI_FT = 5
/** The cap: 32,767 x 1 cm = 327.67 m. */
export const CAPPED_HEIGHT_FT = 327.67 / 0.3048
/** A hole with this share of its cells at the cap height was capped (no real ground sits at exactly 1,075.03 ft). */
const CAPPED_SHARE = 0.01

type RawHoles = Record<string, { terrain?: unknown } | undefined>

/** True when any hole's terrain is one height everywhere, or capped at 1,075 ft in places. */
export const packageTerrainLooksFlat = async (payload: unknown): Promise<boolean> => {
  const holes = (payload as { holes?: RawHoles } | null)?.holes
  if (!holes || typeof holes !== 'object') return false
  for (const [key, hole] of Object.entries(holes)) {
    if (!hole?.terrain) continue
    try {
      const terrain = await parsePackageTerrain(hole.terrain as never, 'course', Number(key))
      if (!terrain) continue
      let min = Number.POSITIVE_INFINITY
      let max = Number.NEGATIVE_INFINITY
      let valid = 0
      let atCap = 0
      for (const value of terrain.values) {
        if (value === terrain.nodata) continue
        valid += 1
        if (value < min) min = value
        if (value > max) max = value
        if (Math.abs(terrain.elevationOffsetFt + value / 10 - CAPPED_HEIGHT_FT) < 0.06) atCap += 1
      }
      if (!Number.isFinite(min) || max - min < FLAT_RANGE_DECI_FT) return true
      if (atCap / valid >= CAPPED_SHARE) return true
    } catch {
      // A hole that can't be read is the loader's problem, not a flat map.
    }
  }
  return false
}
