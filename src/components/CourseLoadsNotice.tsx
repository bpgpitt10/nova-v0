import { useEffect, useState } from 'react'
import { getCurrentLooperUser } from '../cloud/supabaseClient'
import { courseRegistry } from '../courseGeometry/courseCatalog'
import {
  acknowledgeCourseLoads,
  listMyUnseenCourseLoads,
  loadQuestion,
  myLoadLine,
  requestCourseLoad,
  type CourseChoice,
  type MyCourseLoad,
} from '../courseLoading/courseLoads'
import './CourseLoadsNotice.css'

/**
 * "Your courses": what happened to the course loads you asked for, the next time you open the site
 * (24 Nov: a player asked for three loads and walked away before any finished). One line per course.
 * "Got it" marks the finished ones as seen for good; a load still running comes back until it ends.
 */

const HIDDEN_KEY = 'looper.course-loads-notice-hidden'

const hiddenThisVisit = () => {
  try {
    return window.sessionStorage.getItem(HIDDEN_KEY) === '1'
  } catch {
    return false
  }
}

export function CourseLoadsNotice() {
  const [rows, setRows] = useState<MyCourseLoad[]>([])
  const [hidden, setHidden] = useState(hiddenThisVisit)
  const [saving, setSaving] = useState(false)
  // Answers to "which course?": the load row id -> what happened when the player picked.
  const [answers, setAnswers] = useState<Record<string, string>>({})

  useEffect(() => {
    if (hidden) return undefined
    let alive = true
    const look = () => {
      if (document.visibilityState === 'hidden') return
      void (async () => {
        const user = await getCurrentLooperUser()
        if (!user) return
        const mine = await listMyUnseenCourseLoads(user.id)
        if (alive) setRows(mine)
      })().catch((error: unknown) => console.warn('[Looper] Your course loads could not be read.', error))
    }
    look()
    // Kept fresh while the site is open (14 Dec): a load asked for a minute ago can come back with a
    // question ("which course do you play?") after the player has moved on to their Bag or Live Caddie.
    const timer = window.setInterval(look, 30000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [hidden])

  // A course that failed once but plays with a full map now (loaded another way since) needs no line.
  const loaded = new Set(courseRegistry.filter((entry) => entry.source !== 'gspro-only').map((entry) => entry.slug))
  const shown = rows.filter((row) => !(row.status === 'failed' && row.slug && loaded.has(row.slug)))
  if (hidden || !shown.length) return null

  const pickCourse = async (row: MyCourseLoad, choice: CourseChoice) => {
    setAnswers((current) => ({ ...current, [row.id]: `Starting ${choice.name}…` }))
    try {
      await requestCourseLoad({
        name: choice.name, location: row.location ?? '', lat: choice.lat, lon: choice.lon,
        osmType: choice.osmType, osmId: choice.osmId, gsproCourseKey: row.gspro_course_key,
      })
      await acknowledgeCourseLoads([row.id, ...(row.olderIds ?? [])]).catch(() => undefined)
      setAnswers((current) => ({ ...current, [row.id]: `⏳ Loading ${choice.name}. It's usually ready in about 10 minutes; this box tells you how it went next time.` }))
    } catch (error) {
      console.warn('[Looper] Course load request failed.', error)
      setAnswers((current) => ({ ...current, [row.id]: `Couldn't start ${choice.name}. Try it from the Load page.` }))
    }
  }

  // Both courses of a two-course outline (a club's North and South), one load each.
  const pickCourses = async (row: MyCourseLoad, choices: readonly CourseChoice[]) => {
    setAnswers((current) => ({ ...current, [row.id]: 'Starting both…' }))
    const started: string[] = []
    for (const choice of choices) {
      try {
        await requestCourseLoad({
          name: choice.name, location: row.location ?? '', lat: choice.lat, lon: choice.lon,
          osmType: choice.osmType, osmId: choice.osmId, gsproCourseKey: null,
        })
        started.push(choice.name)
      } catch (error) {
        console.warn('[Looper] Course load request failed.', error)
      }
    }
    if (started.length) await acknowledgeCourseLoads([row.id, ...(row.olderIds ?? [])]).catch(() => undefined)
    setAnswers((current) => ({ ...current, [row.id]: started.length
      ? `⏳ Loading ${started.join(' and ')}. Each usually takes about 10 minutes; this box tells you how it went next time.`
      : "Couldn't start those. Try them from the Load page." }))
  }

  /** "Never mind": this one question goes away for good; nothing is loaded. */
  const neverMind = async (row: MyCourseLoad) => {
    setAnswers((current) => ({ ...current, [row.id]: 'OK, nothing loaded.' }))
    await acknowledgeCourseLoads([row.id, ...(row.olderIds ?? [])]).catch(() => undefined)
  }

  const gotIt = async () => {
    setSaving(true)
    try {
      await acknowledgeCourseLoads(rows.flatMap((row) => [...(row.finished_at != null ? [row.id] : []), ...(row.olderIds ?? [])]))
    } catch (error) {
      console.warn('[Looper] Could not mark your course loads as seen.', error)
    } finally {
      setSaving(false)
      setHidden(true)
      try {
        window.sessionStorage.setItem(HIDDEN_KEY, '1')
      } catch {
        // stays hidden until the page reloads
      }
    }
  }

  return (
    <aside className="course-loads-notice" aria-label="Your course loads">
      <div className="course-loads-notice__text">
        <strong className="course-loads-notice__title">Your courses</strong>
        <ul>
          {shown.map((row) => {
            const line = myLoadLine(row)
            const question = loadQuestion(row)
            const answer = answers[row.id]
            return (
              <li key={row.id} className={`course-loads-notice__line is-${line.tone}`}>
                <span aria-hidden="true">{line.icon}</span>
                <span>
                  {line.text}
                  {question && !answer ? (
                    <span className="course-loads-notice__question">
                      <span>{question.prompt}</span>
                      {question.choices.map((choice) => (
                        <button type="button" key={`${choice.osmType}/${choice.osmId}/${choice.name}`} onClick={() => { void pickCourse(row, choice) }}>
                          {choice.name}
                        </button>
                      ))}
                      {question.choices.length === 2 && question.choices.every((choice) => choice.part) ? (
                        <button type="button" onClick={() => { void pickCourses(row, question.choices) }}>Both</button>
                      ) : null}
                      <a href={`/courses?q=${encodeURIComponent(row.course_name)}`}>Something else</a>
                      <button type="button" onClick={() => { void neverMind(row) }}>Never mind</button>
                    </span>
                  ) : null}
                  {answer ? <span className="course-loads-notice__answer">{answer}</span> : null}
                </span>
              </li>
            )
          })}
        </ul>
      </div>
      <div className="course-loads-notice__actions">
        <a className="course-loads-notice__open" href="/courses">Load a course</a>
        <button type="button" className="course-loads-notice__ok" disabled={saving} onClick={() => { void gotIt() }}>
          {saving ? 'Saving…' : 'Got it'}
        </button>
      </div>
    </aside>
  )
}
