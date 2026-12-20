// Club data for course shots (18 Dec 2026).
//
// GSPro's round file (currentRound.dat) only carries ball data. GSPro has the club data
// (the Portal shows club speed, path and face for every round shot), and GSPro.db's
// DrivingRangeShot table stores the launch monitor's full ShotData JSON, club fields
// included, for range and On Course practice shots. If GSPro also logs real round shots
// there, this matches each course shot to its row by ball speed and start direction and
// keeps the club numbers on the shot as rawMetrics.club.
//
// No match leaves the shot as it was. Club fields of 0 are kept as reported: on some
// monitors 0 means "not read" (attack angle, impact), so readers decide what 0 means.
import {
  readGsproDatabaseState,
  readRecentGsproRangeShots,
  type BrowserDirectoryHandle,
} from './browserGsproAccess'
import type { BrowserGsproCourseArchiveShot } from './browserGsproCourseArchive'

const RECENT_ROWS = 6000
const SPEED_TOLERANCE_MPH = 0.1
const DIRECTION_TOLERANCE_DEG = 0.05

export type GsproDbShotRow = {
  rowId: number
  dateCreated: string | number | null
  shotData: Record<string, unknown>
}

export type GsproCourseShotClubData = {
  source: 'gspro-db'
  rowId: number
  dateCreated: string | number | null
  clubSpeedMph: number | null
  smashFactor: number | null
  pathDeg: number | null
  attackAngleDeg: number | null
  faceToTargetDeg: number | null
  /** As GSPro stored it. On sim-reader range rows this field is often a copy of path, so prefer faceToPathDeg. */
  faceToPathReportedDeg: number | null
  /** Face to target minus path. */
  faceToPathDeg: number | null
  dynamicLoftDeg: number | null
  closureRate: number | null
  impactHorizontal: number | null
  impactVertical: number | null
}

export type ClubDataMatchSummary = {
  eligible: number
  matched: number
  ambiguous: number
  alreadyHad: number
  rowsRead: number
}

const num = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

const isPutt = (shot: BrowserGsproCourseArchiveShot) => Boolean((shot.rawMetrics as { putt?: unknown }).putt)

const hasClubData = (shot: BrowserGsproCourseArchiveShot) => Boolean((shot.rawMetrics as { club?: unknown }).club)

/** The club numbers in one ShotData payload, or null when the monitor sent none. */
export const clubDataFromShotData = (row: GsproDbShotRow): GsproCourseShotClubData | null => {
  const d = row.shotData
  const clubSpeedMph = num(d.ClubSpeed)
  const pathDeg = num(d.Path)
  const faceToTargetDeg = num(d.FaceToTarget)
  const hasAny = (clubSpeedMph != null && clubSpeedMph > 0) || pathDeg != null || faceToTargetDeg != null
  if (!hasAny) return null
  return {
    source: 'gspro-db',
    rowId: row.rowId,
    dateCreated: row.dateCreated,
    clubSpeedMph,
    smashFactor: num(d.SmashFactor),
    pathDeg,
    attackAngleDeg: num(d.AoA),
    faceToTargetDeg,
    faceToPathReportedDeg: num(d.FaceToPath),
    faceToPathDeg: faceToTargetDeg != null && pathDeg != null ? faceToTargetDeg - pathDeg : null,
    dynamicLoftDeg: num(d.DynamicLoft),
    closureRate: num(d.CR),
    impactHorizontal: num(d.HI),
    impactVertical: num(d.VI),
  }
}

const speedsOf = (shot: BrowserGsproCourseArchiveShot): number[] => {
  const raw = shot.rawMetrics as { ballSpeedRaw?: unknown; lmfSP?: unknown }
  return [num(raw.ballSpeedRaw), num(raw.lmfSP), shot.ballSpeedMph].filter((v): v is number => v != null && v > 0)
}

/**
 * Pure matching: each full swing without club data gets the one GSPro.db row whose
 * ball speed and start direction agree with it. Two or more candidates: skipped.
 * A row is used at most once.
 */
export const attachClubData = (
  shots: readonly BrowserGsproCourseArchiveShot[],
  rows: readonly GsproDbShotRow[],
): { shots: BrowserGsproCourseArchiveShot[]; summary: ClubDataMatchSummary } => {
  const summary: ClubDataMatchSummary = { eligible: 0, matched: 0, ambiguous: 0, alreadyHad: 0, rowsRead: rows.length }
  const candidates = rows.flatMap((row) => {
    const speed = num(row.shotData.BallSpeed)
    const direction = num(row.shotData.HLA)
    const club = clubDataFromShotData(row)
    return speed != null && direction != null && club ? [{ row, speed, direction, club }] : []
  })
  const used = new Set<number>()
  const out = shots.map((shot) => {
    if (isPutt(shot)) return shot
    if (hasClubData(shot)) {
      summary.alreadyHad += 1
      return shot
    }
    const direction = shot.horizontalLaunchAngleDegrees
    const speeds = speedsOf(shot)
    if (direction == null || speeds.length === 0) return shot
    summary.eligible += 1
    const hits = candidates.filter((c) => !used.has(c.row.rowId)
      && Math.abs(c.direction - direction) <= DIRECTION_TOLERANCE_DEG
      && speeds.some((speed) => Math.abs(c.speed - speed) <= SPEED_TOLERANCE_MPH))
    if (hits.length !== 1) {
      if (hits.length > 1) summary.ambiguous += 1
      return shot
    }
    used.add(hits[0].row.rowId)
    summary.matched += 1
    return { ...shot, rawMetrics: { ...shot.rawMetrics, club: hits[0].club } }
  })
  return { shots: out, summary }
}

let cache: { size: number; lastModified: number; rows: GsproDbShotRow[] } | null = null

/** The newest DrivingRangeShot rows, re-read only when GSPro.db has changed. */
export const readRecentGsproDbShots = async (
  directoryHandle: BrowserDirectoryHandle,
  limit = RECENT_ROWS,
): Promise<GsproDbShotRow[]> => {
  const state = await readGsproDatabaseState(directoryHandle)
  if (cache && cache.size === state.size && cache.lastModified === state.lastModified) {
    return cache.rows
  }
  const rows = (await readRecentGsproRangeShots(directoryHandle, limit)).flatMap((row): GsproDbShotRow[] => {
    const data = row.shotData
    if (!data || typeof data !== 'object' || Array.isArray(data)) return []
    return [{ rowId: row.rowId, dateCreated: row.dateCreated, shotData: data as Record<string, unknown> }]
  })
  cache = { size: state.size, lastModified: state.lastModified, rows }
  return rows
}

/**
 * Adds club data to the shots that lack it, when GSPro.db is readable and has the rows.
 * Never throws: any failure returns the shots unchanged.
 */
export const withGsproClubData = async (
  directoryHandle: BrowserDirectoryHandle | null,
  shots: BrowserGsproCourseArchiveShot[],
): Promise<BrowserGsproCourseArchiveShot[]> => {
  if (!directoryHandle) return shots
  const needsData = shots.some((shot) => !isPutt(shot) && !hasClubData(shot))
  if (!needsData) return shots
  try {
    const rows = await readRecentGsproDbShots(directoryHandle)
    const { shots: out, summary } = attachClubData(shots, rows)
    if (summary.eligible > 0) {
      console.info('[GSPro club data] course shots matched to GSPro.db', summary)
    }
    return out
  } catch (error) {
    console.info('[GSPro club data] GSPro.db not readable for course shots; ball data only.', error)
    return shots
  }
}
