// Course full swings count the same as range swings (Brian, 8 and 9 Dec 2026): carry, left/right
// spread and mishits all come from the same numbers, so a Driver that finds fairways on the course
// isn't judged only by how it sprays on the range.
//
// The swings are the ones the Bag page's Course column already counts (lib/courseClubNumbers):
// locked-in club, full swing, not from sand, rounds that count. Each becomes a Shot flown flat and
// calm from its own ball speed, launch, start direction, spin and spin axis, and a day's
// swings make one session, like a day at the range. Mishits stay in: the mishit classifier sorts
// them with the club's range swings, exactly as it does on the range.
//
// These sessions are built when they're needed and never saved, so nothing about them reaches the
// player's saved range history or the cloud.
import { simulateFlight } from '../liveCaddie/flightPhysics'
import { buildLiveCaddieProfileSet } from '../liveCaddie/profileProvider'
import type { SavedSession, Shot } from '../types'
import type { Club } from './bagConfig'
import { fullCourseSwings, totalSpinRpm } from './courseClubNumbers'
import { flatCarryFromLaunch } from './looperLock'
import { GSPRO_SIMREAD_MEASUREMENT_PROFILE, MUNI_SIM_MEASUREMENT_PROFILE } from './measurementProfiles'
import type { QuickBagPrior } from './quickBag'
import type { RoundShotRecord } from './roundHistory'
import { TEE_SHOT_VARIANT_ID } from './shotVariants'

export const COURSE_SESSION_PREFIX = 'course-'

export const isCourseSession = (session: Pick<SavedSession, 'id' | 'metadata'>) =>
  session.metadata?.origin === 'course' || session.id.startsWith(COURSE_SESSION_PREFIX)

export const isCourseShot = (shot: Pick<Shot, 'source'>) => shot.source === 'course'

const DEG = Math.PI / 180

/**
 * Carry and left/right miss of one course swing, flat and calm, against the aim line. The flight is
 * flown straight out (so the curve is measured from the start line) and then turned by the start
 * direction. How far it carries is GSPro's own number (lib/looperLock); the flight model gives the curve. Null when the launch numbers aren't all there.
 */
export const flatCourseFlight = (record: RoundShotRecord): { carryYds: number; offlineYds: number | null } | null => {
  // Muni writes its own calm, flat carry and left/right on each shot (13 Dec): its flight, not ours.
  if (record.sim === 'muni') {
    return record.simFlatCarryYds != null && record.simFlatCarryYds > 0
      ? { carryYds: record.simFlatCarryYds, offlineYds: record.simFlatOfflineYds ?? null }
      : null
  }
  const speed = record.rawBallSpeedMph ?? record.ballSpeedMph
  const spin = totalSpinRpm(record)
  const carryYds = flatCarryFromLaunch(speed, record.launchDeg, spin)
  if (speed == null || record.launchDeg == null || spin == null || carryYds == null) return null
  const flight = simulateFlight({
    ballSpeedMph: speed,
    vlaDeg: record.launchDeg,
    hlaDeg: 0,
    totalSpinRpm: spin,
    spinAxisDeg: record.spinAxisDegrees ?? 0,
  })
  if (flight.carryYds == null || !Number.isFinite(flight.carryYds) || flight.carryYds <= 0) return null
  const curve = record.spinAxisDegrees != null && flight.offlineYds != null && Number.isFinite(flight.offlineYds)
    ? flight.offlineYds * (carryYds / flight.carryYds)
    : null
  const start = record.startDirectionDeg
  if (start == null || curve == null) {
    // Without a start direction there is no left/right to give; the carry still counts.
    return { carryYds, offlineYds: null }
  }
  const angle = start * DEG
  return {
    carryYds: carryYds * Math.cos(angle) - curve * Math.sin(angle),
    offlineYds: carryYds * Math.sin(angle) + curve * Math.cos(angle),
  }
}

const localDay = (iso: string) => {
  const date = new Date(iso)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * The player's full course swings as range-style sessions, one per day.
 * `stockCarryOf`: the bag's number for a club before course swings are added (range swings and the
 * starting bag), used to tell a full swing from one taken off. `kept`: clubs the player pinned with
 * "Keep my number"; their course swings stay out, so the typed number stands.
 */
export const courseSessionsFromRecords = (
  records: readonly RoundShotRecord[],
  stockCarryOf: (club: string) => number | null,
  kept: readonly string[] = [],
): SavedSession[] => {
  const pinned = new Set(kept)
  const byDay = new Map<string, Shot[]>()
  fullCourseSwings(records, stockCarryOf).forEach(({ record, tee }) => {
    if (pinned.has(record.club) || !record.observedAt) return
    const flight = flatCourseFlight(record)
    if (!flight) return
    const shot: Shot = {
      id: `course-${record.roundId}-${record.holeNumber}-${record.holeShot}`,
      club: record.club as Club,
      included: true,
      capturedAt: record.observedAt,
      enrichmentStatus: 'raw_only',
      source: 'course',
      ballSpeedMph: record.rawBallSpeedMph ?? record.ballSpeedMph ?? undefined,
      verticalLaunchAngleDegrees: record.launchDeg ?? undefined,
      launchAngleDeg: record.launchDeg ?? undefined,
      horizontalLaunchAngleDegrees: record.startDirectionDeg ?? undefined,
      totalSpinRpm: totalSpinRpm(record) ?? undefined,
      spinRpm: totalSpinRpm(record) ?? undefined,
      spinAxisDegrees: record.spinAxisDegrees ?? undefined,
      carryYards: flight.carryYds,
      ...(flight.offlineYds != null ? { offlineYards: flight.offlineYds } : {}),
      ...(tee ? { shotVariantId: TEE_SHOT_VARIANT_ID } : {}),
    }
    // One session per day and sim: a Muni day is a Muni session (lib/bagSim).
    const day = record.sim === 'muni' ? `muni-${localDay(record.observedAt)}` : localDay(record.observedAt)
    const list = byDay.get(day) ?? []
    list.push(shot)
    byDay.set(day, list)
  })
  return [...byDay.entries()]
    .map(([day, shots]): SavedSession => {
      const times = shots.map((shot) => shot.capturedAt).sort()
      return {
        id: `${COURSE_SESSION_PREFIX}${day}`,
        startedAt: times[0],
        endedAt: times[times.length - 1],
        shots,
        metadata: {
          app: 'nova-validation',
          schemaVersion: 1,
          source: day.startsWith('muni-') ? 'muni' : 'gspro',
          measurementProfile: day.startsWith('muni-') ? MUNI_SIM_MEASUREMENT_PROFILE : GSPRO_SIMREAD_MEASUREMENT_PROFILE,
          includeInAnalysis: true,
          origin: 'course',
        },
      }
    })
    .sort((a, b) => b.endedAt.localeCompare(a.endedAt))
}

/** Saved range sessions plus the course swings, newest first, for anything that builds the bag. */
export const withCourseSessions = (
  sessions: readonly SavedSession[],
  records: readonly RoundShotRecord[],
  stockCarryOf: (club: string) => number | null,
  kept: readonly string[] = [],
): SavedSession[] => {
  const range = sessions.filter((session) => !isCourseSession(session))
  const course = records.length ? courseSessionsFromRecords(records, stockCarryOf, kept) : []
  if (course.length === 0) return range
  return [...range, ...course].sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))
}

/**
 * Each club's number before course swings are added: its range number, else the starting bag's.
 * Used only to tell a full course swing from one taken off.
 */
export const stockCarryLookup = (
  rangeSessions: readonly SavedSession[],
  prior: QuickBagPrior | null | undefined,
  nowMs = Date.now(),
): ((club: string) => number | null) => {
  const stock = new Map<string, number>()
  prior?.clubs.forEach((club) => stock.set(club.club as string, club.carryYds))
  buildLiveCaddieProfileSet(rangeSessions.filter((session) => !isCourseSession(session)) as SavedSession[], nowMs)
    .clubs.forEach((club) => {
      if (typeof club.stock_carry_yds === 'number' && Number.isFinite(club.stock_carry_yds)) stock.set(club.club, club.stock_carry_yds)
    })
  return (club) => stock.get(club) ?? null
}
