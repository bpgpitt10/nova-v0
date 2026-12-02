import { useEffect, useState } from 'react'
import { readLooperCompanionCourseLibrary } from '../adapters/looperCompanion'
import {
  COURSES_UPDATED_EVENT, UNSELECTED_COURSE_ID, courseGsproAliases, courseRegistry, getCourseCatalogEntry,
  resolveCourseIdFromGsproName, type CourseId,
} from '../courseGeometry/courseCatalog'
import { saveLastSelectedCourseId } from '../courseGeometry/courseSelection'
import { gsproOnlyCourseKey } from '../courseGeometry/gsproOnlyCourse'
import { GSPRO_LINKS_UPDATED_EVENT } from '../courseGeometry/gsproLinks'
import { gsproCourseFitsMap } from '../courseGeometry/nativeCourseRuntime'
import { linkGsproCourse, refreshGsproLinks } from '../courseLoading/courseLoads'
import { loadedCourseCandidates, unknownCourseVerdict, type MapFit, type UnknownCourseVerdict } from '../courseLoading/unknownCourseMatch'
import { AskNotice, MissingNotice } from './UnknownCourseNotices'

/**
 * GSPro is on a course The Looper doesn't know by name (2 Dec 2026). A re-released course
 * (FarmLinks HD) is linked to its map without a word when GSPro's course file fits it; when
 * that can't be checked the player is asked "Is this FarmLinks?"; with nothing close the
 * player is told The Looper doesn't have the course, instead of a round of picks made for
 * another one. Shown once a shot has been hit on the course while Live Caddie was watching:
 * GSPro's round file still names the last course played until then.
 */
const DISMISSED_KEY = 'looper.unknownCourse.dismissed.v1'

const dismissed = (): string[] => {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(DISMISSED_KEY) ?? '[]') as unknown
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : []
  } catch {
    return []
  }
}
const dismiss = (courseKey: string) => {
  try {
    window.sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...new Set([...dismissed(), courseKey.toLowerCase()])]))
  } catch {
    // asked again on the next visit
  }
}

const keyAsName = (key: string) => key.replace(/_gsp$/i, '').replace(/[_-]+/g, ' ').trim()

type Found = Readonly<{ courseKey: string; gsproName: string; verdict: UnknownCourseVerdict }>
const checked = new Map<string, Promise<Found>>()

const check = (courseKey: string, selectedCourseId: CourseId): Promise<Found> => {
  const cacheKey = `${courseKey.toLowerCase()}|${selectedCourseId}`
  const running = checked.get(cacheKey)
  if (running) return running
  const work = (async (): Promise<Found> => {
    const library = await readLooperCompanionCourseLibrary(8000).catch(() => null)
    const installed = library?.courses.find((course) => course.courseKey.toLowerCase() === courseKey.toLowerCase()) ?? null
    const gsproName = installed?.courseName?.trim() || keyAsName(courseKey)
    const loaded = courseRegistry
      .filter((entry) => entry.source !== 'gspro-only' && entry.packageStatus === 'ready')
      .map((entry) => ({ id: entry.id, name: entry.name, aliases: courseGsproAliases(entry) }))
    const candidates = loadedCourseCandidates(courseKey, installed?.courseName ?? null, loaded,
      selectedCourseId === UNSELECTED_COURSE_ID ? null : selectedCourseId)
    const fits: Record<string, MapFit> = {}
    for (const candidate of candidates) {
      fits[candidate.id] = await gsproCourseFitsMap(candidate.id as CourseId, courseKey).catch(() => 'unknown' as const)
      if (fits[candidate.id] === 'yes') break
    }
    return { courseKey, gsproName, verdict: unknownCourseVerdict(candidates, fits) }
  })()
  checked.set(cacheKey, work)
  // A failed check is tried again next time, not remembered.
  work.catch(() => checked.delete(cacheKey))
  return work
}

const linkAndSwitch = async (found: Found, courseId: string, selectedCourseId: CourseId) => {
  const entry = getCourseCatalogEntry(courseId as CourseId)
  try {
    await linkGsproCourse({ gsproCourseKey: found.courseKey, gsproCourseName: found.gsproName, courseSlug: entry.slug })
  } catch (error) {
    // Another player may have linked it a moment ago (their link can't be overwritten): read the links back.
    await refreshGsproLinks().catch(() => undefined)
    if (resolveCourseIdFromGsproName(found.courseKey) == null) throw error
  }
  const linked = resolveCourseIdFromGsproName(found.courseKey, { includeGsproOnly: false }) ?? (courseId as CourseId)
  if (linked !== selectedCourseId) saveLastSelectedCourseId(linked)
}

export default function UnknownCoursePrompt({ gsproCourseKey, roundId, latestShotKey, selectedCourseId }: Readonly<{
  gsproCourseKey: string | null
  roundId: number | null
  latestShotKey: string | null
  selectedCourseId: CourseId
}>) {
  const [, setCatalogVersion] = useState(0)
  const [found, setFound] = useState<Found | null>(null)
  const [closedKey, setClosedKey] = useState<string | null>(null)
  const [saying, setSaying] = useState<'ask' | 'none' | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  useEffect(() => {
    const bump = () => setCatalogVersion((version) => version + 1)
    window.addEventListener(GSPRO_LINKS_UPDATED_EVENT, bump)
    window.addEventListener(COURSES_UPDATED_EVENT, bump)
    return () => {
      window.removeEventListener(GSPRO_LINKS_UPDATED_EVENT, bump)
      window.removeEventListener(COURSES_UPDATED_EVENT, bump)
    }
  }, [])

  // A shot hit (or a round started) on this course while watching: GSPro really is on it.
  const [firstSeen, setFirstSeen] = useState({ courseKey: gsproCourseKey, roundId, shotKey: latestShotKey })
  if (firstSeen.courseKey !== gsproCourseKey) setFirstSeen({ courseKey: gsproCourseKey, roundId, shotKey: latestShotKey })
  const playing = gsproCourseKey != null && firstSeen.courseKey === gsproCourseKey
    && (firstSeen.roundId !== roundId || firstSeen.shotKey !== latestShotKey)

  const unknown = gsproCourseKey != null
    && resolveCourseIdFromGsproName(gsproCourseKey) == null
    && gsproOnlyCourseKey(selectedCourseId)?.toLowerCase() !== gsproCourseKey.toLowerCase()
  const wanted = playing && unknown && closedKey !== gsproCourseKey && !dismissed().includes(gsproCourseKey!.toLowerCase())
    ? gsproCourseKey : null

  useEffect(() => {
    if (!wanted) return
    let cancelled = false
    void check(wanted, selectedCourseId).then(async (result) => {
      if (cancelled) return
      if (result.verdict.kind === 'link') {
        // GSPro's course file fits this map: it is this course, for everyone.
        try {
          await linkAndSwitch(result, result.verdict.courseId, selectedCourseId)
          return
        } catch {
          if (cancelled) return
          setFound({ ...result, verdict: { ...result.verdict, kind: 'ask' } })
          setSaying('ask')
          return
        }
      }
      setFound(result)
      setSaying(result.verdict.kind === 'ask' ? 'ask' : 'none')
    }).catch(() => { /* checked again on the next shot */ })
    return () => { cancelled = true }
  }, [wanted, selectedCourseId])

  if (!wanted || !found || found.courseKey !== wanted || !saying) return null
  const close = () => {
    dismiss(wanted)
    setClosedKey(wanted)
    setSaying(null)
  }
  const selectedName = selectedCourseId === UNSELECTED_COURSE_ID ? null : getCourseCatalogEntry(selectedCourseId).name
  if (saying === 'ask' && found.verdict.kind !== 'none') {
    const verdict = found.verdict
    const yes = () => {
      setSaveFailed(false)
      void linkAndSwitch(found, verdict.courseId, selectedCourseId).then(() => setSaying(null)).catch(() => setSaveFailed(true))
    }
    return <AskNotice gsproName={found.gsproName} courseName={verdict.courseName} saveFailed={saveFailed} onYes={yes} onNo={() => setSaying('none')} />
  }
  return <MissingNotice gsproName={found.gsproName} selectedName={selectedName} onClose={close} />
}
