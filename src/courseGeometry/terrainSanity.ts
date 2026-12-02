import { parsePackageTerrain } from './routePackagedCourseLoader'

/**
 * Courses whose ground sits higher than about 1,075 ft above sea level were loaded with a
 * height map flattened at 1,075 ft (Dec 2026): the loader's height file topped out at
 * 327.67 m. The green's own height data wasn't capped, so Looper read every green as
 * hundreds of feet above the ball (Wynn: +983 ft, about -60 yd on every approach), and
 * the LiDAR tree heights measured against that flat ground are wrong too.
 *
 * Until those courses are reloaded, a LiDAR package with any flat hole is not used: the
 * base package (its terrain from the same USGS heights, stored without the cap) is.
 */
const FLAT_RANGE_DECI_FT = 5

type RawHoles = Record<string, { terrain?: unknown } | undefined>

/** True when any hole's terrain is one height everywhere (a capped height map). */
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
      for (const value of terrain.values) {
        if (value === terrain.nodata) continue
        if (value < min) min = value
        if (value > max) max = value
      }
      if (!Number.isFinite(min) || max - min < FLAT_RANGE_DECI_FT) return true
    } catch {
      // A hole that can't be read is the loader's problem, not a flat map.
    }
  }
  return false
}
