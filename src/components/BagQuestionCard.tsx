import { useEffect, useMemo, useRef, useState } from 'react'
import { buildLiveCaddieProfileSet } from '../liveCaddie/profileProvider'
import { measuredClubsOf } from '../liveCaddie/quickBagProfiles'
import { answerBagQuestion, answeredClubs, answeredHere, applyAutoSwitch, bagAutoSwitch, bagQuestion, bagQuestionTitle, rememberAnswered, setKeepNumber, switchSeen, undoBagAnswer } from '../lib/bagQuestion'
import { courseClubNumbers } from '../lib/courseClubNumbers'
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

  const [orderDone, setOrderDone] = useState<string | null>(null)
  const [shotName, setShotName] = useState('Half')

  const { question, autoSwitch, orderFlag } = useMemo((): {
    question: ReturnType<typeof bagQuestion>
    autoSwitch: ReturnType<typeof bagAutoSwitch>
    orderFlag: OrderFlag | null
  } => {
    if (!prior) return { question: null, autoSwitch: null, orderFlag: null }
    const measured = measuredClubsOf(buildLiveCaddieProfileSet(sessions, Date.now()))
    const flags = bagOrderFlags(prior, measured)
    // A club out of order doesn't move the rest of the bag while it waits for an answer.
    // Nor does one the player kept ("No, that's my full swing"): it's his number, not evidence for the rest.
    const flagged = outOfOrderClubs(prior, measured)
    const range = measured.filter((club) => !flagged.has(club.club))
    const stock = new Map<string, number>(prior.clubs.map((club) => [club.club as string, club.carryYds]))
    range.forEach((club) => stock.set(club.club, club.carryYds))
    const course = courseClubNumbers(records, (club) => stock.get(club) ?? null)
    return {
      // Step 3 first: 15+ course shots still 10+ yd off switch on their own; the question is for the rest.
      autoSwitch: records.length ? bagAutoSwitch(prior, range, course) : null,
      question: bagQuestion(prior, range, course, answeredClubs(prior.input.rescale, answeredHere())),
      orderFlag: flags[0] ?? null,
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
