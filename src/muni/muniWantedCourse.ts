/**
 * The course the player picked on the start-a-round screen for Muni (14 Dec). Live Caddie follows
 * whatever round Muni has open, and Muni keeps a round the player walked away from as "in progress"
 * until a new one replaces it: a player picked Antelope Hills, opened Live Caddie, and got hole 2 of
 * the Williamsport round he had just left. With a pick, a round on another course that Muni hasn't
 * written since the pick is the old round, and Looper waits for the picked course instead.
 */
const KEY = 'looper.muni-wanted-course'
/** A pick is only believed for this long. */
export const MUNI_WANTED_COURSE_MINUTES = 45

export type MuniWantedCourse = Readonly<{ courseId: string; name: string; atMs: number }>

export const saveMuniWantedCourse = (courseId: string, name: string, nowMs = Date.now()): void => {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ courseId, name, atMs: nowMs }))
  } catch {
    // no storage: Live Caddie follows Muni as before
  }
}

export const clearMuniWantedCourse = (): void => {
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    // nothing to clear
  }
}

export const loadMuniWantedCourse = (nowMs = Date.now()): MuniWantedCourse | null => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as Partial<MuniWantedCourse> | null
    if (!parsed || typeof parsed.courseId !== 'string' || typeof parsed.atMs !== 'number') return null
    if (nowMs - parsed.atMs > MUNI_WANTED_COURSE_MINUTES * 60_000 || nowMs < parsed.atMs) return null
    return { courseId: parsed.courseId, name: typeof parsed.name === 'string' ? parsed.name : '', atMs: parsed.atMs }
  } catch {
    return null
  }
}

/** Muni's `updated_at`: seconds, milliseconds or an ISO time. Null when it can't be read. */
export const muniTimeMs = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value
  if (typeof value === 'string' && value.trim()) {
    const asNumber = Number(value)
    if (Number.isFinite(asNumber)) return asNumber < 1e11 ? asNumber * 1000 : asNumber
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * What to do with Muni's open round, given the player's pick:
 *  'play'  no pick, or the round is on the picked course, or Muni has written it since the pick
 *          (they are really playing it);
 *  'wait'  it is on another course and untouched since the pick: the round they left.
 */
export const muniRoundAgainstPick = (input: Readonly<{
  wanted: MuniWantedCourse | null
  /** Looper's course ids for Muni's round (more than one: a club's two 18s from one outline). */
  roundCourseIds: readonly string[]
  roundUpdatedAt: unknown
}>): 'play' | 'wait' => {
  const { wanted } = input
  if (!wanted || input.roundCourseIds.includes(wanted.courseId)) return 'play'
  const updated = muniTimeMs(input.roundUpdatedAt)
  // A few seconds' grace: the clocks are the PC's and the browser's, usually the same machine.
  if (updated != null && updated > wanted.atMs + 5000) return 'play'
  return 'wait'
}
