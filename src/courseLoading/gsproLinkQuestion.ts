import { courseNameMatchScore } from './courseNameMatch'

/**
 * "Which of your GSPro courses is this?" for a course loaded by name search that no
 * GSPro course of the player's leads to: no GSPro key on the load, and the crosswalk
 * didn't link one (six full loads were in that state on 30 Nov, e.g. Inverness Club and
 * Winged Foot West). The answer is saved as a GSPro link, so the player's rounds there
 * use the loaded map.
 */

export type GsproLibraryCourse = Readonly<{ courseKey: string; courseName: string }>

export type FinishedLoad = Readonly<{
  status: string
  slug: string | null
  course_name: string
  gspro_course_key: string | null
}>

/**
 * The player's GSPro courses to offer for a finished load, best name match first, or null
 * when there's nothing to ask: the load isn't ready, came from a GSPro course, isn't in the
 * catalog yet, or one of the player's GSPro courses already leads to it. `resolve` is the
 * catalog's GSPro-name lookup (resolveCourseIdFromGsproName) and `courseIdForSlug` the
 * catalog id of a loaded slug.
 */
export const gsproCoursesToAsk = <T extends GsproLibraryCourse>(
  load: FinishedLoad,
  library: readonly T[],
  resolve: (gsproKeyOrName: string) => string | null,
  courseIdForSlug: (slug: string) => string | null,
): T[] | null => {
  if (load.status !== 'ready' || !load.slug || load.gspro_course_key) return null
  const courseId = courseIdForSlug(load.slug)
  if (!courseId || library.length === 0) return null
  if (library.some((course) => resolve(course.courseKey) === courseId)) return null
  // Offer only GSPro courses that don't already lead to a loaded course.
  const open = library.filter((course) => resolve(course.courseKey) == null)
  if (open.length === 0) return null
  return [...open].sort((a, b) =>
    courseNameMatchScore(b.courseName, load.course_name) - courseNameMatchScore(a.courseName, load.course_name)
    || a.courseName.localeCompare(b.courseName))
}
