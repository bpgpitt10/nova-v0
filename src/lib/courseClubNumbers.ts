// "Use real course shots" (Brian, 8 Dec 2026; project doc course-shots-plan-2026-12-08).
// What a player's own course shots say each club carries. Step 1: shown on the Bag page and counted
// beside Live Caddie. Nothing here changes a pick.
//
// A shot counts only when:
//   - the player locked in the club beside Live Caddie (never a guessed club);
//   - it was a full swing: a Driver or 3W off the tee, or Looper's own pick from a spot at least the
//     club's stock carry from the pin (nearer than that and a player naturally takes a little off);
//   - it was hit from the tee or the fairway with no lie penalty;
//   - it wasn't a mishit: ball speed within 8% of the club's usual on the course.
// The carry is worked out flat and calm from ball speed, launch and spin, so a downhill or downwind
// hole doesn't inflate it.
import { simulateFlight } from '../liveCaddie/flightPhysics'
import { GSPRO_PUTTER_CLUB_INDEX, median, type RoundShotRecord } from './roundHistory'

/** Course shots with a club before Looper asks about its number (step 2 of the plan). */
export const COURSE_SHOTS_TO_ASK = 5
/** A ball this much slower than the club's usual course speed is a mishit. */
export const MISHIT_SPEED_SHARE = 0.92
/** ...and this much slower, a severe one (about a quarter of the carry gone, as on the range). */
export const SEVERE_SPEED_SHARE = 0.85
const FAIRWAY_CODE = 2
const TEE_WOODS = new Set(['Driver', '3W'])
const METRES_TO_YARDS = 1.0936133

export type CourseCarry = Readonly<{
  /** Median flat, calm carry of the shots that counted; null with none. */
  carryYds: number | null
  /** Shots that counted. */
  shots: number
  /** Full swings left out as mishits. */
  mishits: number
  /** Of those, severe ones. */
  severe?: number
}>

/**
 * A club's course number. For a fairway wood or a hybrid the top-level number is off the ground
 * (the fairway) and `tee` is the same club off a tee: players swing a wood harder off a tee
 * (Brian, 8 Dec), so the two are never blended. A Driver is all tee shots and an iron is one number,
 * so neither has `tee`.
 */
export type CourseClubNumber = CourseCarry & Readonly<{ club: string; tee?: CourseCarry }>

/** Fairway woods and hybrids: kept as two numbers, off the tee and off the ground. */
export const splitsByTee = (club: string) => /^\d+(W|H)$/.test(club)

const flatCarryYds = (record: RoundShotRecord): number | null => {
  // Muni: its own calm, flat carry (13 Dec), so a Muni bag is Muni's flight, not Looper's GSPro model.
  if (record.sim === 'muni') return record.simFlatCarryYds != null && record.simFlatCarryYds > 0 ? record.simFlatCarryYds : null
  const speed = record.rawBallSpeedMph ?? record.ballSpeedMph
  if (speed == null || record.launchDeg == null || record.spinRpm == null) return null
  if (!(speed > 30) || !(record.launchDeg > 0) || !(record.spinRpm > 0)) return null
  const flight = simulateFlight({
    ballSpeedMph: speed, vlaDeg: record.launchDeg, hlaDeg: 0, totalSpinRpm: record.spinRpm, spinAxisDeg: 0,
  })
  return flight.carryYds != null && Number.isFinite(flight.carryYds) && flight.carryYds > 0 ? flight.carryYds : null
}

const cleanLie = (record: RoundShotRecord) => {
  if (record.holeShot !== 1 && record.startSurface !== FAIRWAY_CODE) return false
  // GSPro takes speed off for a lie; a clean lie leaves the launch monitor's speed alone.
  return record.rawBallSpeedMph == null || record.ballSpeedMph == null || Math.abs(record.rawBallSpeedMph - record.ballSpeedMph) < 0.5
}

/** Yards to the pin before the shot: the shot before it on the hole, else where this one started and finished. */
const yardsBefore = (record: RoundShotRecord, previous: RoundShotRecord | undefined): number | null => {
  if (previous?.distanceToPinYds != null) return previous.distanceToPinYds
  if (!record.start || !record.end || record.distanceToPinYds == null) return null
  const travelled = Math.hypot(record.end.x - record.start.x, record.end.z - record.start.z) * METRES_TO_YARDS
  // Never less than the true distance: right for a shot hit at the pin, generous for one hit away from it.
  return travelled + record.distanceToPinYds
}

/** Was this a full swing with a locked-in club from a clean lie? `stockCarryYds`: the bag's number for the club. */
export const isFullCourseSwing = (
  record: RoundShotRecord, previous: RoundShotRecord | undefined, stockCarryYds: number | null,
): boolean => {
  if (record.clubSource !== 'armed' || !record.club || record.club === 'Putter') return false
  // Pureplay's shots never count (its terms, 3.2). Muni's count toward the Muni bag (Brian, 13 Dec);
  // which sim's swings reach a bag is decided by the caller (lib/bagSim).
  if (record.sim === 'pureplay') return false
  if (record.gsproClubIndex === GSPRO_PUTTER_CLUB_INDEX || record.roundId < 0) return false
  if (!cleanLie(record)) return false
  if (record.holeShot === 1 && TEE_WOODS.has(record.club)) return true
  if (record.recommendedClub !== record.club || stockCarryYds == null) return false
  const before = yardsBefore(record, previous)
  return before != null && before >= stockCarryYds
}

const launchKey = (record: RoundShotRecord): string | null => {
  const speed = record.rawBallSpeedMph ?? record.ballSpeedMph
  if (speed == null || record.launchDeg == null || record.spinRpm == null) return null
  return [speed, record.launchDeg, record.spinRpm, record.spinAxisDegrees ?? 0, record.startDirectionDeg ?? 0]
    .map((value) => value.toFixed(2)).join('|')
}

/**
 * Canned test shots (14 Dec): the same launch numbers to two decimals on more than one shot. No
 * launch monitor repeats a swing exactly; a test shot fired from the keyboard does, every time
 * (143.8 mph, 11.1°, 2,812 rpm, dead straight showed up nine times as a locked-in Driver and pulled
 * a real 262-yard course number down to 232). They are never course swings.
 */
export const cannedShotKeys = (records: readonly RoundShotRecord[]): ReadonlySet<string> => {
  const seen = new Map<string, number>()
  records.forEach((record) => {
    const key = launchKey(record)
    if (key) seen.set(key, (seen.get(key) ?? 0) + 1)
  })
  return new Set([...seen].filter(([, count]) => count > 1).map(([key]) => key))
}

/** Every full course swing (see isFullCourseSwing), in hole order. `tee`: a wood or hybrid off a tee. */
export const fullCourseSwings = (
  records: readonly RoundShotRecord[], stockCarryOf: (club: string) => number | null,
): { record: RoundShotRecord & { club: string }; tee: boolean }[] => {
  const byHole = new Map<string, RoundShotRecord[]>()
  records.forEach((record) => {
    const key = `${record.roundId}|${record.holeNumber}`
    const list = byHole.get(key) ?? []
    list.push(record)
    byHole.set(key, list)
  })
  const canned = cannedShotKeys(records)
  const swings: { record: RoundShotRecord & { club: string }; tee: boolean }[] = []
  byHole.forEach((list) => {
    const ordered = [...list].sort((a, b) => a.holeShot - b.holeShot || (a.observedAt ?? '').localeCompare(b.observedAt ?? ''))
    ordered.forEach((record, index) => {
      const previous = ordered[index - 1]?.holeShot === record.holeShot - 1 ? ordered[index - 1] : undefined
      if (!record.club || !isFullCourseSwing(record, previous, stockCarryOf(record.club))) return
      if (canned.has(launchKey(record) ?? '')) return
      swings.push({ record: record as RoundShotRecord & { club: string }, tee: record.holeShot === 1 && splitsByTee(record.club) })
    })
  })
  return swings
}

export const courseClubNumbers = (
  records: readonly RoundShotRecord[], stockCarryOf: (club: string) => number | null,
): Map<string, CourseClubNumber> => {
  // Key: the club, or `club|tee` for a wood or hybrid off a tee.
  const full = new Map<string, { carry: number; speed: number }[]>()
  fullCourseSwings(records, stockCarryOf).forEach(({ record, tee }) => {
    const carry = flatCarryYds(record)
    const speed = record.rawBallSpeedMph ?? record.ballSpeedMph
    if (carry == null || speed == null) return
    const key = tee ? `${record.club}|tee` : record.club
    const shots = full.get(key) ?? []
    shots.push({ carry, speed })
    full.set(key, shots)
  })
  const summed = (shots: { carry: number; speed: number }[] | undefined): CourseCarry => {
    if (!shots || shots.length === 0) return { carryYds: null, shots: 0, mishits: 0, severe: 0 }
    const usual = shots.length >= 3 ? median(shots.map((shot) => shot.speed)) : null
    const kept = usual == null ? shots : shots.filter((shot) => shot.speed >= usual * MISHIT_SPEED_SHARE)
    const severe = usual == null ? 0 : shots.filter((shot) => shot.speed < usual * SEVERE_SPEED_SHARE).length
    const carry = median(kept.map((shot) => shot.carry))
    return { carryYds: carry == null ? null : Math.round(carry), shots: kept.length, mishits: shots.length - kept.length, severe }
  }
  const out = new Map<string, CourseClubNumber>()
  new Set([...full.keys()].map((key) => key.split('|')[0])).forEach((club) => {
    const tee = full.get(`${club}|tee`)
    out.set(club, { club, ...summed(full.get(club)), ...(tee ? { tee: summed(tee) } : {}) })
  })
  return out
}

const carryLine = (label: string, carry: CourseCarry | null | undefined): string | null => {
  if (!carry || carry.shots === 0 || carry.carryYds == null) return null
  return carry.shots < COURSE_SHOTS_TO_ASK
    ? `${label}: ${carry.carryYds} · ${carry.shots} of ${COURSE_SHOTS_TO_ASK}`
    : `${label}: ${carry.carryYds} · ${carry.shots} ${carry.shots === 1 ? 'shot' : 'shots'}`
}

/** The lines a club's Bag row shows; none with no course shots. A wood or hybrid gets one per lie. */
export const courseNumberLines = (number: CourseClubNumber | null | undefined): string[] => {
  if (!number) return []
  const lines = splitsByTee(number.club)
    ? [carryLine('Course, tee', number.tee), carryLine('Course, ground', number)]
    : [carryLine('Course', number)]
  return lines.filter((line): line is string => line != null)
}

/** "12 shots"; null with no shots. (Brian, 8 Dec: no "3 of 5" on the Bag page, just the count.) */
export const courseShotCount = (carry: CourseCarry | null | undefined): string | null =>
  !carry || carry.shots === 0 || carry.carryYds == null ? null
    : `${carry.shots} ${carry.shots === 1 ? 'shot' : 'shots'}`

export type BlendedMishits = Readonly<{ rate: number; severeRate: number; classifiedShots: number; rangeShots: number; courseShots: number }>

/**
 * One mishit number per Bag row from the range and the course together (Brian, 8 Dec), shot for
 * shot like the carries. Course full swings only count once the club has three (before that there
 * is no usual speed to call one a mishit).
 */
export const blendMishits = (
  range: Readonly<{ rate: number; severeRate: number; classifiedShots: number }> | null | undefined,
  course: CourseCarry | null | undefined,
): BlendedMishits | null => {
  const rangeShots = range?.classifiedShots ?? 0
  const courseShots = course ? course.shots + course.mishits : 0
  const judged = courseShots >= 3 ? courseShots : 0
  const total = rangeShots + judged
  if (total === 0) return null
  const rangeMishits = range ? range.rate * rangeShots : 0
  const rangeSevere = range ? range.severeRate * rangeShots : 0
  const courseMishits = judged ? course?.mishits ?? 0 : 0
  const courseSevere = judged ? course?.severe ?? 0 : 0
  return {
    rate: (rangeMishits + courseMishits) / total,
    severeRate: (rangeSevere + courseSevere) / total,
    classifiedShots: total,
    rangeShots,
    courseShots: judged,
  }
}
