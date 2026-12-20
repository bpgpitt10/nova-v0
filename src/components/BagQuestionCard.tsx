import { recordsForSim, sessionsForSim, useBagSim } from '../lib/bagSim'
import { useEffect, useMemo, useState } from 'react'
import { buildLiveCaddieProfileSet } from '../liveCaddie/profileProvider'
import { measuredClubsOf } from '../liveCaddie/quickBagProfiles'
import { answerBagQuestion, answeredClubs, answeredHere, bagQuestion, bagQuestionTitle, rememberAnswered, setKeepNumber, switchSeen, undoBagAnswer } from '../lib/bagQuestion'
import { stockCarryLookup, withCourseSessions } from '../lib/courseSessions'
import { bagOrderFlags, clubInWords, outOfOrderClubs, flaggedSwingCount, moveFlaggedSwings, shotVariantFor, skipFlaggedSwings, type OrderFlag } from '../lib/bagOrderCheck'
import type { Club } from '../lib/bagConfig'
import { getCustomShotVariants, saveCustomShotVariants } from '../lib/shotVariants'
import type { RoundShotRecord } from '../lib/roundHistory'
import { loadQuickBagInput, saveQuickBagInput } from '../lib/quickBagStore'
import { SESSION_HISTORY_UPDATED_EVENT, loadSavedSessions, saveSessionHistory } from '../lib/sessions'
import { useQuickBagPrior } from '../lib/useQuickBag'
import './BagQuestionCard.css'

/**
 * The one question about the starting bag (course-shots plan, step 2): on the Bag page, the Rounds
 * page and right after a range session, never a pop-up, never mid-round. After "Use these numbers"
 * it says what changed and offers "Put it back" until the player leaves the page.
 *
 * First, a club whose range number is out of loft order (lib/bagOrderCheck, Brian 9 Dec): save those
 * swings as their own shot, skip them, or keep the number. Every answer closes it.
 */
export default function BagQuestionCard({ where }: Readonly<{ where: 'bag' | 'rounds' | 'session' }>) {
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

  const bagSim = useBagSim(sessions, records)
  const [orderDone, setOrderDone] = useState<string | null>(null)
  const [shotName, setShotName] = useState('Half')

  const { question, orderFlag, whereFor } = useMemo((): {
    question: ReturnType<typeof bagQuestion>
    orderFlag: OrderFlag | null
    whereFor: (club: string) => string | null
  } => {
    const none = () => null
    if (!prior) return { question: null, orderFlag: null, whereFor: none }
    // Course full swings count like range swings (Brian, 9 Dec): they reach the picks on their own,
    // so the question is the range one: move the untested clubs, only when range swings would ask.
    // The bag of the sim shown on the Bag (lib/bagSim): one sim's swings only.
    const simSessions = sessionsForSim(sessions, bagSim.sim)
    const merged = withCourseSessions(simSessions, recordsForSim(records, bagSim.sim), stockCarryLookup(simSessions, prior), prior.input.rescale?.kept ?? [])
    const rangeMeasured = measuredClubsOf(buildLiveCaddieProfileSet(simSessions, Date.now()))
    const measured = merged.length === simSessions.length ? rangeMeasured : measuredClubsOf(buildLiveCaddieProfileSet(merged, Date.now()))
    // Out of loft order is about range swings: those are the swings the card can move or skip.
    const flags = bagOrderFlags(prior, rangeMeasured)
    // A club out of order doesn't move the rest of the bag while it waits for an answer.
    // Nor does one the player kept ("No, that's my full swing"): it's his number, not evidence for the rest.
    const flagged = outOfOrderClubs(prior, rangeMeasured)
    const swings = measured.filter((club) => !flagged.has(club.club))
    const counts = new Map<string, { range: number; course: number }>()
    merged.forEach((session) => session.shots.forEach((shot) => {
      const count = counts.get(shot.club) ?? { range: 0, course: 0 }
      if (shot.source === 'course') count.course += 1
      else count.range += 1
      counts.set(shot.club, count)
    }))
    return {
      question: bagQuestion(prior, swings, new Map(), answeredClubs(prior.input.rescale, answeredHere())),
      orderFlag: flags[0] ?? null,
      whereFor: (club) => {
        const count = counts.get(club)
        if (!count || count.course === 0) return null
        return count.range === 0 ? 'on the course' : 'on the range and course'
      },
    }
  }, [prior, sessions, records, bagSim.sim])

  const switched = prior?.input.rescale?.switched ?? []

  if (orderDone) {
    return (
      <section className={`bag-question is-done is-${where}`} aria-live="polite">
        <p>{orderDone}</p>
      </section>
    )
  }
  if (orderFlag) {
    return <OrderFlagCard flag={orderFlag} where={where} name={shotName} setName={setShotName} sessions={sessions} onDone={setOrderDone} />
  }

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
  if (hidden || !question) return null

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
      <h2>{bagQuestionTitle(question, whereFor)}</h2>
      <p>Use your real numbers? The clubs you haven&rsquo;t hit move to match, so your picks fit you better.</p>
      <ul>
        {question.moves.map((move) => (
          <li key={move.club}>
            <strong>{move.club}</strong>: {move.fromYds} → {move.toYds} yd
            {move.source === 'course' ? <span> · from your course shots</span> : null}
          </li>
        ))}
      </ul>
      <p className="bag-question__small">Clubs with swings of their own aren&rsquo;t changed.</p>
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

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `variant-${Date.now()}`)
const RESERVED_NAMES = new Set(['full', 'stock', ''])

/** A club's range number out of loft order: save the swings as a shot, skip them, or keep the number. */
function OrderFlagCard({ flag, where, name, setName, sessions, onDone }: Readonly<{
  flag: OrderFlag
  where: string
  name: string
  setName: (name: string) => void
  sessions: ReturnType<typeof loadSavedSessions>
  onDone: (message: string) => void
}>) {
  const club = clubInWords(flag.club)
  const swings = flaggedSwingCount(sessions, flag.club)
  const starting = flag.startingYds != null ? Math.round(flag.startingYds) : null
  const comparison = flag.direction === 'short' ? 'shorter' : 'longer'
  const nameOk = !RESERVED_NAMES.has(name.trim().toLowerCase())

  const saveAsShot = () => {
    if (!nameOk) return
    const custom = getCustomShotVariants()
    const { variant, isNew } = shotVariantFor(custom, flag.club, name, newId)
    if (isNew) saveCustomShotVariants([...custom, { ...variant, club: variant.club as Club }])
    saveSessionHistory(moveFlaggedSwings(loadSavedSessions(), flag.club, variant.id))
    onDone(`Saved as ${flag.club} · ${variant.name}.${starting != null ? ` Your ${club} is back on ${starting} for full swings.` : ''}`)
  }
  const skip = () => {
    saveSessionHistory(skipFlaggedSwings(loadSavedSessions(), flag.club))
    onDone(`Skipped. Looper won\u2019t use those ${swings} ${flag.club} swing${swings === 1 ? '' : 's'}.`)
  }
  const keep = () => {
    const input = loadQuickBagInput()
    if (input) saveQuickBagInput(setKeepNumber(input, flag.club, true))
    onDone(`Kept. Your ${club} is ${Math.round(flag.carryYds)} yd.`)
  }

  return (
    <section className={`bag-question is-order is-${where}`} aria-label="A club out of order">
      <h2>
        Your {club} carried {Math.round(flag.carryYds)} on the range, {comparison} than your {clubInWords(flag.neighbor)} ({Math.round(flag.neighborYds)}).
      </h2>
      <p>
        {flag.direction === 'short' ? 'Were these shorter swings? ' : ''}
        Save them as their own shot{starting != null ? <>, and your {club} stays at {starting} for full swings</> : null}.
      </p>
      <label className="bag-question__name">
        <span>Name this shot</span>
        <input type="text" value={name} maxLength={24} onChange={(event) => setName(event.target.value)} />
      </label>
      <div className="bag-question__choices">
        <button type="button" className="bag-question__go" disabled={!nameOk} onClick={saveAsShot}>Save as a shot</button>
        <button type="button" className="bag-question__quiet" onClick={skip}>Skip</button>
      </div>
      <p className="bag-question__small">
        Skip leaves {swings === 1 ? 'this swing' : `these ${swings} swings`} out of your numbers. Until you choose, Live Caddie uses {starting != null ? `${starting} for your ${club}` : 'your starting bag'}.
      </p>
      <button type="button" className="bag-question__link" onClick={keep}>No, that&rsquo;s my full swing</button>
    </section>
  )
}
