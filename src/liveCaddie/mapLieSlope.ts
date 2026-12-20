// The slope under the ball from Looper's own height map, for a sim that doesn't hand it over
// (Muni Golf: it is on Muni's screen only, and the screen read can miss). Fine LiDAR maps only:
// a coarse map can't tell a 2 degree lie from flat ground.
import { estimateGreywolfTerrain as estimateCourseTerrain } from '../courseGeometry/lidar'
import type { CourseHoleGeometry, CoursePointYds } from '../courseGeometry/types'

/** A map coarser than this says nothing about the few yards around the ball. */
export const MAP_LIE_MAX_GRID_YDS = 3
/** Slopes steeper than this are a wall or a bunker lip between two samples, not a lie. */
export const MAP_LIE_MAX_DEG = 25

export type MapLieSlope = Readonly<{
  /** Up is +: the ground rises toward the target. */
  upDownDeg: number
  /** Looper's convention, + is "Left": the low side is left of the line (the ball starts left). */
  leftRightDeg: number
  gridSpacingYds: number
}>

const deg = (riseFt: number, runYds: number) => Math.atan2(riseFt, runYds * 3) * 180 / Math.PI

export const mapLieSlope = (
  hole: CourseHoleGeometry | null | undefined,
  ball: CoursePointYds,
  toward: CoursePointYds,
): MapLieSlope | null => {
  if (!hole) return null
  const here = estimateCourseTerrain(hole, ball)
  if (!here || here.source !== 'lidar-dem' || here.gridSpacingYds > MAP_LIE_MAX_GRID_YDS) return null
  const length = Math.hypot(toward[0] - ball[0], toward[1] - ball[1])
  if (!(length > 1)) return null
  const fx = (toward[0] - ball[0]) / length, fy = (toward[1] - ball[1]) / length
  const reach = Math.max(3, here.gridSpacingYds)
  const at = (alongYds: number, rightYds: number) => {
    const sample = estimateCourseTerrain(hole, [ball[0] + fx * alongYds + fy * rightYds, ball[1] + fy * alongYds - fx * rightYds])
    return sample && sample.source === 'lidar-dem' ? sample.elevationFt : null
  }
  const ahead = at(reach, 0), behind = at(-reach, 0), right = at(0, reach), left = at(0, -reach)
  if (ahead == null || behind == null || right == null || left == null) return null
  const upDownDeg = deg(ahead - behind, reach * 2)
  const leftRightDeg = deg(right - left, reach * 2)
  if (Math.abs(upDownDeg) > MAP_LIE_MAX_DEG || Math.abs(leftRightDeg) > MAP_LIE_MAX_DEG) return null
  return { upDownDeg, leftRightDeg, gridSpacingYds: here.gridSpacingYds }
}
