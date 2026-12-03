import { courseNameMatchScore } from './courseNameMatch'

/**
 * GSPro is on a course Looper doesn't know by name (2 Dec 2026).
 *
 * Designers re-release courses for GSPro's new graphics under a new key: FarmLinks came back
 * as farmlinks_hd, and a player got a round of nonsense picks with no sign anything was wrong
 * (30 Nov). So: find the loaded courses this could be, check GSPro's own course file against
 * each map, and
 *   - link it for everyone when the file fits the map,
 *   - ask the player "Is this FarmLinks?" when the name is close but the fit can't be checked,
 *   - otherwise say Looper doesn't have this course yet.
 */

/** Words designers add to a key that say nothing about which course it is. */
const VARIANT_WORDS = new Set([
  'gsp', 'hd', 'uhd', '4k', 'sd', 'unity', 'unity6', 'u6', 'remaster', 'remastered', 'new', 'beta', 'alpha',
  'prototype', 'final', 'update', 'updated', 'lidar', 'version', 'ver', 'tgc', 'opcd',
])

/**
 * A GSPro key or name down to the course's own words: "farmlinks_al_2_7_gsp" and
 * "farmlinks_hd" are both "farmlinks"; "FoxMeadows_HD" is "fox meadows".
 */
export const courseWordsOf = (keyOrName: string) =>
  keyOrName
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    // Version numbers ("2", "7", "v3"), two-letter state codes ("al") and variant words go.
    .filter((word) => word && !VARIANT_WORDS.has(word) && !/^v?\d+$/.test(word) && word.length > 2)
    .join(' ')

export type LoadedCourseName = Readonly<{ id: string; name: string; aliases: readonly string[] }>
export type CourseCandidate = Readonly<{ id: string; name: string; score: number; selected: boolean }>

/** Close enough in name to be worth checking or asking about. */
export const NAME_CLOSE = 0.5
const MAX_CANDIDATES = 3

const nameScore = (gsproNames: readonly string[], course: LoadedCourseName) => {
  let best = 0
  for (const gspro of gsproNames) {
    const words = courseWordsOf(gspro)
    for (const loaded of [course.name, ...course.aliases]) {
      best = Math.max(best, courseNameMatchScore(gspro, loaded), words ? courseNameMatchScore(words, courseWordsOf(loaded) || loaded) : 0)
    }
  }
  return best
}

/**
 * The loaded courses GSPro's course could be, best name match first. The course the player
 * has selected is always checked, whatever its name ("DPC Pebble" with Pebble Beach picked).
 */
export const loadedCourseCandidates = (
  gsproCourseKey: string,
  gsproCourseName: string | null,
  loaded: readonly LoadedCourseName[],
  selectedCourseId: string | null,
): CourseCandidate[] => {
  const names = [gsproCourseKey, ...(gsproCourseName ? [gsproCourseName] : [])]
  return loaded
    .map((course) => ({ id: course.id, name: course.name, score: nameScore(names, course), selected: course.id === selectedCourseId }))
    .filter((candidate) => candidate.score >= NAME_CLOSE || candidate.selected)
    .sort((a, b) => b.score - a.score || Number(b.selected) - Number(a.selected) || a.name.localeCompare(b.name))
    .slice(0, MAX_CANDIDATES)
}

/** GSPro's course file against a loaded map: it fits, it doesn't, or it couldn't be checked. */
export type MapFit = 'yes' | 'no' | 'unknown'

export type UnknownCourseVerdict =
  | Readonly<{ kind: 'link'; courseId: string; courseName: string }>
  | Readonly<{ kind: 'ask'; courseId: string; courseName: string }>
  | Readonly<{ kind: 'none' }>

/**
 * A course file that fits a map is that course: link it. A close name, or the course the
 * player has picked, that couldn't be checked is a question for the player. A file that
 * doesn't fit is never offered (Pinehurst No. 4 is not No. 2).
 */
export const unknownCourseVerdict = (
  candidates: readonly CourseCandidate[],
  fits: Readonly<Record<string, MapFit | undefined>>,
): UnknownCourseVerdict => {
  const fitted = candidates.find((candidate) => fits[candidate.id] === 'yes')
  if (fitted) return { kind: 'link', courseId: fitted.id, courseName: fitted.name }
  const close = candidates.find((candidate) => (candidate.score >= NAME_CLOSE || candidate.selected) && (fits[candidate.id] ?? 'unknown') === 'unknown')
  if (close) return { kind: 'ask', courseId: close.id, courseName: close.name }
  return { kind: 'none' }
}
