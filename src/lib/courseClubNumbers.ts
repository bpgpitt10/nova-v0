// "Use real course shots" (Brian, 8 Dec 2026; project doc course-shots-plan-2026-12-08).
// What a player's own course shots say each club carries. Step 1: shown on the Bag page and counted
// beside Live Caddie. Nothing here changes a pick.
//
// A shot counts only when:
//   - the player locked in the club beside Live Caddie (never a guessed club), or Looper did by itself
//     ("Every shot") and the ball looks like that club (lib/looperLock);
//   - it was a full swing: a Driver or 3W off the tee, or any club from a spot at least its stock carry
//     from the pin (nearer than that and a player naturally takes a little off). It needn't be Looper's
//     pick (Brian, 29 Dec): on 146 such swings the club a player changed to carried 98% of its number,
//     and Looper's pick 97%;
//   - it wasn't from sand. Rough counts (Brian, 29 Dec): the swing is off the same mat, and GSPro takes
//     speed and spin off afterwards. The numbers used are from before that. Rough and deep rough came out
//     at 96% and 97% of the club, the fairway at 96%;
//   - it wasn't a mishit: ball speed within 8% of the club's usual on the course.
// The carry is worked out flat and calm from ball speed, launch and spin, so a downhill or downwind
// hole doesn't inflate it.
import { flatCarryFromLaunch, looperLockFits } from './looperLock'
import { GSPRO_PUTTER_CLUB_INDEX, isRangeRound, median, type RoundShotRecord } from './roundHistory'

/** Course shots with a club before Looper asks about its number (step 2 of the plan). */
export const COURSE_SHOTS_TO_ASK = 5
/** A ball this much slower than the club's usual course speed is a mishit. */
export const MISHIT_SPEED_SHARE = 0.92
/** ...and this much slower, a severe one (about a quarter of the carry gone, as on the range). */
export const SEVERE_SPEED_SHARE = 0.85
/** Fairway, rough, deep rough, cart path, semi-rough. A tee shot counts from whatever it's on. */
const FULL_SWING_LIES = new Set([2, 1, 3, 4, 12])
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

/** Total spin off the club: the record keeps backspin, and the axis says how much is on top of it. */
export const totalSpinRpm = (record: Pick<RoundShotRecord, 'spinRpm' | 'spinAxisDegrees'>): number | null => {
  if (record.spinRpm == null) return null
  const axis = record.spinAxisDegrees
  return axis == null || !(Math.abs(axis) < 60) ? record.spinRpm : record.spinRpm / Math.cos(axis * Math.PI / 180)
}

const flatCarryYds = (record: RoundShotRecord): number | null => {
  // Muni: its own calm, flat carry (13 Dec), so a Muni bag is Muni's flight, not Looper's GSPro model.
  if (record.sim === 'muni') return record.simFlatCarryYds != null && record.simFlatCarryYds > 0 ? record.simFlatCarryYds : null
  return flatCarryFromLaunch(record.rawBallSpeedMph ?? record.ballSpeedMph, record.launchDeg, totalSpinRpm(record))
}

const lieLeavesTheSwing = (record: RoundShotRecord) => {
  if (record.holeShot !== 1 && !(record.startSurface != null && FULL_SWING_LIES.has(record.startSurface))) return false
  // Muni gives its own calm, flat carry, but from the lie: only a clean lie leaves the club's number in it.
  if (record.sim === 'muni') return record.holeShot === 1 || record.startSurface === 2
  // Without the launch monitor's own speed there is no telling what the lie took off.
  return record.rawBallSpeedMph != null || record.holeShot === 1 || record.startSurface === 2
}

/** Yards to the pin before the shot: the shot before it on the hole, else where this one started and finished. */
const yardsBefore = (record: RoundShotRecord, previous: RoundShotRecord | undefined): number | null => {
  if (previous?.distanceToPinYds != null) return previous.distanceToPinYds
  if (!record.start || !record.end || record.distanceToPinYds == null) return null
  const travelled = Math.hypot(record.end.x - record.start.x, record.end.z - record.start.z) * METRES_TO_YARDS
  // Never less than the true distance: right for a shot hit at the pin, generous for one hit away from it.
  return travelled + record.distanceToPinYds
}

/**
 * Farthest a club's swing can carry, flat and calm, and still be that club: 40 yd or 35% past the
 * bag's number, whichever is more. Past that the locked-in club wasn't the one swung (American Dunes,
 * 10 Dec: LW locked in, then a 143 mph, 240 yd drive), and one such swing would drag the club's
 * number a third of the way toward it. Typed numbers that are merely short (a 150 yd 6i that
 * carries 186) stay well inside.
 */
export const wrongClubCarryYds = (stockCarryYds: number) => stockCarryYds + Math.max(40, stockCarryYds * 0.35)

/** Was this a full swing with a locked-in club? `stockCarryYds`: the bag's number for the club. */
export const isFullCourseSwing = (
  record: RoundShotRecord, previous: RoundShotRecord | undefined, stockCarryYds: number | null,
): boolean => {
  if (record.clubSource !== 'armed' || !record.club || record.club === 'Putter') return false
  // Pureplay's shots never count (its terms, 3.2). Muni's count toward the Muni bag (Brian, 13 Dec);
  // which sim's swings reach a bag is decided by the caller (lib/bagSim).
  if (record.sim === 'pureplay') return false
  // Range swings never count; a round GSPro sent with no round id does, once Looper has numbered it.
  if (record.gsproClubIndex === GSPRO_PUTTER_CLUB_INDEX || isRangeRound(record.courseKey, record.roundId)) return false
  if (!lieLeavesTheSwing(record)) return false
  // Looper asked for some taken off (smoothSwing.ts), so it says nothing about the club's full number.
  if (record.smoothSwing) return false
  if (record.lockedByLooper && stockCarryYds == null) return false
  if (stockCarryYds != null) {
    const carry = flatCarryYds(record)
    if (carry != null && carry > wrongClubCarryYds(stockCarryYds)) return false
    // Looper locked it in with no tap, so "it was Looper's own pick" says nothing about the club swung:
    // the ball has to look like the club (lib/looperLock).
    if (record.lockedByLooper && looperLockFits(carry, stockCarryYds) !== true) return false
  }
  if (record.holeShot === 1 && TEE_WOODS.has(record.club)) return true
  // No pick at all is a chip, a wedge card or a shot Looper sat out.
  if (!record.recommendedClub || stockCarryYds == null) return false
  const before = yardsBefore(record, previous)
  return before != null && before >= stockCarryYds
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
  const swings: { record: RoundShotRecord & { club: string }; tee: boolean }[] = []
  byHole.forEach((list) => {
    const ordered = [...list].sort((a, b) => a.holeShot - b.holeShot || (a.observedAt ?? '').localeCompare(b.observedAt ?? ''))
    ordered.forEach((record, index) => {
      const previous = ordered[index - 1]?.holeShot === record.holeShot - 1 ? ordered[index - 1] : undefined
      if (!record.club || !isFullCourseSwing(record, previous, stockCarryOf(record.club))) return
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
