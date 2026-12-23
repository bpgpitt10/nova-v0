import type { CourseGreenDetail } from './courseGreenDetail'
import type { CourseGeometryBounds, CourseHoleGeometry, CoursePointYds, CourseTerrainGrid } from './types'

/**
 * Bring a hole's map into GSPro's own yards. `factor`: map yards per GSPro yard
 * (nativeRegistration.gsproYardFactor), with the hole's origin fixed. Live Caddie's ball, pin and aim
 * use the same yards (NativeRegistration.inGsproYards), so a 176-yd shot is 176 yd on the map too.
 * Heights are left alone: only the ground plan is brought in. The Rounds page keeps the map's yards.
 */
const point = (p: CoursePointYds, k: number): CoursePointYds => [p[0] / k, p[1] / k]
const line = (points: readonly CoursePointYds[], k: number) => points.map((p) => point(p, k))
const lines = (all: readonly (readonly CoursePointYds[])[], k: number) => all.map((points) => line(points, k))
const box = (b: CourseGeometryBounds, k: number): CourseGeometryBounds =>
  ({ minX: b.minX / k, maxX: b.maxX / k, minY: b.minY / k, maxY: b.maxY / k })
const grid = (t: CourseTerrainGrid, k: number): CourseTerrainGrid =>
  ({ ...t, minX: t.minX / k, minY: t.minY / k, runtimeSpacingYds: t.runtimeSpacingYds / k })

export const holeInGsproYards = (hole: CourseHoleGeometry, factor: number): CourseHoleGeometry => {
  if (factor === 1) return hole
  const k = factor
  return {
    ...hole,
    bounds: box(hole.bounds, k),
    ...(hole.viewBounds ? { viewBounds: box(hole.viewBounds, k) } : {}),
    markers: { ...hole.markers, tee: point(hole.markers.tee, k), ...(hole.markers.pin ? { pin: point(hole.markers.pin, k) } : {}) },
    ...(hole.teeCandidates ? {
      teeCandidates: hole.teeCandidates.map((tee) => ({
        ...tee,
        coursePoint: point(tee.coursePoint, k),
        ...(tee.polygons ? { polygons: lines(tee.polygons, k) } : {}),
      })),
    } : {}),
    surfaces: hole.surfaces.map((surface) => ({ ...surface, polygons: lines(surface.polygons, k) })),
    ...(hole.contextLayers ? {
      contextLayers: hole.contextLayers.map((layer) => ({ ...layer, polygons: lines(layer.polygons, k) })),
    } : {}),
    ...(hole.mapFeatures ? {
      mapFeatures: hole.mapFeatures.map((feature) => ({
        ...feature,
        ...(feature.lines ? { lines: lines(feature.lines, k) } : {}),
        ...(feature.polygons ? { polygons: lines(feature.polygons, k) } : {}),
      })),
    } : {}),
    ...(hole.contours ? { contours: hole.contours.map((contour) => ({ ...contour, points: line(contour.points, k) })) } : {}),
    ...(hole.terrain ? { terrain: grid(hole.terrain, k) } : {}),
  }
}

export const greenDetailInGsproYards = (detail: CourseGreenDetail, factor: number): CourseGreenDetail => {
  if (factor === 1) return detail
  const four = (b: readonly [number, number, number, number]) =>
    [b[0] / factor, b[1] / factor, b[2] / factor, b[3] / factor] as const
  return {
    ...detail,
    greenBoundsYds: four(detail.greenBoundsYds),
    sectors: detail.sectors.map((sector) => ({ ...sector, boundsYds: four(sector.boundsYds) })),
    grid: {
      ...detail.grid,
      minX: detail.grid.minX / factor, minY: detail.grid.minY / factor, spacingYds: detail.grid.spacingYds / factor,
    },
  }
}
