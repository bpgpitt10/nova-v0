import { useEffect, useMemo, useRef, useState } from 'react'
import { buildLiveCaddieProfileSet } from '../liveCaddie/profileProvider'
import { measuredClubsOf } from '../liveCaddie/quickBagProfiles'
import { answerBagQuestion, answeredClubs, answeredHere, applyAutoSwitch, bagAutoSwitch, bagQuestion, bagQuestionTitle, rememberAnswered, switchSeen, undoBagAnswer } from '../lib/bagQuestion'
import { courseClubNumbers } from '../lib/courseClubNumbers'
import type { RoundShotRecord } from '../lib/roundHistory'
import { loadQuickBagInput, saveQuickBagInput } from '../lib/quickBagStore'
import { SESSION_HISTORY_UPDATED_EVENT, loadSavedSessions } from '../lib/sessions'
import { useQuickBagPrior } from '../lib/useQuickBag'
import './BagQuestionCard.css'

/**
 * The one question about the starting bag (course-shots plan, step 2): on the Bag page and the
 * Rounds page, never a pop-up, never mid-round. After "Use these numbers" it says what changed and
 * offers "Put it back" until the player leaves the page.
 */
export default function BagQuestionCard({ where }: Readonly<{ where: 'bag' | 'rounds' }>) {
  const prior = useQuickBagPrior()
  const [sessions, setSessions] = useState(() => loadSavedSessions())
  const [records, setRecords] = useState<readonly RoundShotRecord[]>([])
  const [done, setDone] = useState<{ moved: number; lead: string } | null>(null)
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const refresh = () => setSessions(loadSavedSessions())
    window.addEventListener(SESSION_HISTORY_UPDATED_EVENT, refresh)
    let active = true
    void import('../lib/roundHistoryData')
      .then((data) => data.loadCountedCourseRecords())
      .then((loaded) => { if (active) setRecords(loaded) })
      .catch(() => undefined)
    return () => {
      active = false
      window.removeEventListener(SESSION_HISTORY_UPDATED_EVENT, refresh)
    }
  }, [])

  const { question, autoSwitch } = useMemo(() => {
    if (!prior) return { question: null, autoSwitch: null }
    const range = measuredClubsOf(buildLiveCaddieProfileSet(sessions, Date.now()))
    const stock = new Map<string, number>(prior.clubs.map((club) => [club.club as string, club.carryYds]))
    range.forEach((club) => stock.set(club.club, club.carryYds))
    const course = courseClubNumbers(records, (club) => stock.get(club) ?? null)
    return {
      // Step 3 first: 15+ course shots still 10+ yd off switch on their own; the question is for the rest.
      autoSwitch: records.length ? bagAutoSwitch(prior, range, course) : null,
      question: bagQuestion(prior, range, course, answeredClubs(prior.input.rescale, answeredHere())),
    }
  }, [prior, sessions, records])

  // Looper's own switch (course-shots plan, step 3): written once, then said once.
  const switchedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!autoSwitch) return
    const key = autoSwitch.moves.map((move) => `${move.club}:${move.toYds}`).join(',')
    if (switchedFor.current === key) return
    switchedFor.current = key
    const input = loadQuickBagInput()
    if (input) saveQuickBagInput(applyAutoSwitch(input, autoSwitch, new Date().toISOString()))
  }, [autoSwitch])
  const switched = prior?.input.rescale?.switched ?? []

  if (done) {
    return (
      <section className={`bag-question is-done is-${where}`} aria-live="polite">
        <p>
          <strong>Starting bag updated.</strong> {done.lead}{done.moved > 1 ? ` and ${done.moved - 1} more` : ''}.
          {' '}<button
            type="button"
            className="bag-question__link"
            onClick={() => {
              const input = loadQuickBagInput()
              const undone = input ? undoBagAnswer(input) : null
              if (undone) saveQuickBagInput(undone)
              setDone(null)
              setHidden(true)
            }}
          >Put it back</button>
        </p>
      </section>
    )
  }
  if (!hidden && switched.length > 0) {
    const lead = switched[0]
    return (
      <section className={`bag-question is-done is-${where}`} aria-live="polite">
        <p>
          <strong>Looper changed your {lead.club} from {lead.fromYds} to {lead.toYds}</strong>, from {lead.shots} full swings on the course
          {switched.length > 1 ? ` (and ${switched.length - 1} more club${switched.length > 2 ? 's' : ''})` : ''}. Your picks use it from now on.
        </p>
        <div className="bag-question__choices">
          <button type="button" className="bag-question__go" onClick={() => {
            const input = loadQuickBagInput()
            if (input) saveQuickBagInput(switchSeen(input))
            setHidden(true)
          }}>Got it</button>
          <button type="button" className="bag-question__quiet" onClick={() => {
            const input = loadQuickBagInput()
            const undone = input ? undoBagAnswer(input) : null
            if (undone) saveQuickBagInput(undone)
            setHidden(true)
          }}>Put it back</button>
        </div>
        <p className="bag-question__small">Putting it back keeps your number for good (&ldquo;Keep my number&rdquo; on the Bag page).</p>
      </section>
    )
  }
  if (hidden || !question || autoSwitch) return null

  const answer = (choice: 'adjust' | 'leave') => {
    rememberAnswered(question.off.map((club) => club.club))
    const input = loadQuickBagInput()
    if (input) saveQuickBagInput(answerBagQuestion(input, question, choice, new Date().toISOString()))
    const lead = question.moves[0]
    if (choice === 'adjust' && question.writesNumbers && lead) setDone({ moved: question.moves.length, lead: `${lead.club} ${lead.fromYds} → ${lead.toYds}` })
    else setHidden(true)
  }

  return (
    <section className={`bag-question is-${where}`} aria-label="Your starting bag">
      <h2>{bagQuestionTitle(question)}</h2>
      <p>Use your real numbers? The clubs you haven&rsquo;t hit move to match, so your picks fit you better.</p>
      <ul>
        {question.moves.map((move) => (
          <li key={move.club}>
            <strong>{move.club}</strong>: {move.fromYds} → {move.toYds} yd
            {move.source === 'course' ? <span> · from your course shots</span> : null}
          </li>
        ))}
      </ul>
      <p className="bag-question__small">Clubs with range numbers of their own aren&rsquo;t changed.</p>
      <div className="bag-question__choices">
        <button type="button" className="bag-question__quiet" onClick={() => answer('leave')}>Keep mine</button>
        <button type="button" className="bag-question__go" onClick={() => answer('adjust')}>Use these numbers</button>
      </div>
      <a className="bag-question__link" href="/quick-bag" onClick={() => rememberAnswered(question.off.map((club) => club.club))}>
        Or edit the numbers yourself
      </a>
    </section>
  )
}
