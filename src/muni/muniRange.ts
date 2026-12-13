/**
 * EXPERIMENTAL (13 Dec 2026): Practice Range shots from Muni Golf.
 *
 * Muni keeps its range (and course-practice) shots in the same store as its rounds, marked as practice
 * rounds, with the full ball data (checked on Brian's PC, 13 Dec: 2 sessions, 10 shots). The companion
 * already hands that store to Looper (`muni-rounds`), so a Muni range session reads it every few
 * seconds and takes each practice shot hit since the session started.
 */
import type { Club } from '../lib/bagConfig'
import { mapSimReadFinalShotToShot, type SimReadFinalShotEvent } from '../adapters/simreadFinalShot'
import type { Shot } from '../types'
import { muniClub, type MuniPayload, type MuniShotRow } from './muniRounds'

const FEET_PER_YARD = 3

const num = (value: unknown): number | undefined => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(n) ? n : undefined
}

const takenAtMs = (shot: MuniShotRow): number | null => {
  const seconds = Number(shot.taken_at)
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null
}

type MuniBallRow = MuniShotRow & {
  club_used?: string | null
  ball_speed?: number | null
  vla?: number | null
  hla?: number | null
  total_spin?: number | null
  spin_axis?: number | null
  back_spin?: number | null
  side_spin?: number | null
  club_speed?: number | null
  angle_of_attack?: number | null
  face_to_target?: number | null
  dynamic_loft?: number | null
  club_path?: number | null
  carry_yards?: number | null
  total_yards?: number | null
  offline_yards?: number | null
  apex_feet?: number | null
}

/**
 * The practice shots the active Muni player hit at or after `sinceMs`, oldest first, as range shots.
 * The club is Muni's own when Looper knows it; else the club picked on the range page.
 */
export const muniRangeShots = (
  payload: MuniPayload,
  sinceMs: number,
  options: { selectedClub: Club; selectedShotVariantId: string; clubs?: readonly string[] },
): Shot[] => {
  if (payload.status !== 'ok') return []
  const active = new Set((payload.players ?? []).filter((player) => player.is_active === 1).map((player) => player.id))
  const practice = new Set((payload.rounds ?? [])
    .filter((round) => round.is_practice === 1 && (active.size === 0 || (round.profile_id != null && active.has(round.profile_id))))
    .map((round) => round.id))
  return (payload.shots ?? [])
    .filter((shot) => practice.has(shot.round_id) && shot.is_putt !== 1 && shot.is_mulligan !== 1 && shot.ignored !== 1)
    .map((shot) => ({ shot: shot as MuniBallRow, at: takenAtMs(shot) }))
    .filter((row): row is { shot: MuniBallRow; at: number } => row.at != null && row.at >= sinceMs)
    .sort((a, b) => a.at - b.at)
    .map(({ shot, at }) => {
      const capturedAt = new Date(at).toISOString()
      const apexFeet = num(shot.apex_feet)
      const event: SimReadFinalShotEvent = {
        event: 'final-shot',
        timestamp: capturedAt,
        source: 'gspro-range-db',
        rowId: 0,
        resolvedShot: {
          club: shot.club_used ?? undefined,
          carry: num(shot.carry_yards),
          totalDistance: num(shot.total_yards),
          offline: num(shot.offline_yards),
          ballSpeed: num(shot.ball_speed),
          vla: num(shot.vla),
          hla: num(shot.hla),
          spin: num(shot.total_spin),
          spinAxis: num(shot.spin_axis),
          backSpin: num(shot.back_spin),
          sideSpin: num(shot.side_spin),
          peakHeight: apexFeet == null ? undefined : apexFeet / FEET_PER_YARD,
          clubSpeed: num(shot.club_speed),
          clubAoa: num(shot.angle_of_attack),
          faceToTarget: num(shot.face_to_target),
          dynamicLoft: num(shot.dynamic_loft),
          clubPath: num(shot.club_path),
        },
        visibleFields: [],
        ogcEligibility: null,
        layoutSupport: null,
      }
      const mapped = mapSimReadFinalShotToShot(event, { ...options, capturedAt })
      const club = muniClub(shot.club_used)
      const known = club != null && (options.clubs == null || options.clubs.includes(club))
      return { ...mapped, id: `muni-range-${shot.id}`, club: known ? club as Club : options.selectedClub }
    })
}
