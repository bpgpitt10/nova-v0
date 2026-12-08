import { useEffect, useMemo, useState } from 'react'
import { buildLiveCaddieProfileSet } from '../liveCaddie/profileProvider'
import { measuredClubsOf } from '../liveCaddie/quickBagProfiles'
import { bagEvidence, rescalePreview, rescaleQuestion, type BagEvidence } from '../lib/quickBagRescale'
import { saveQuickBagRescale } from '../lib/quickBagStore'
import { SESSION_HISTORY_UPDATED_EVENT, loadSavedSessions } from '../lib/sessions'
import { useQuickBagPrior } from '../lib/useQuickBag'
import { buildQuickBagPrior, type QuickBagPrior } from '../lib/quickBag'
import { LooperNoticeModal } from './LooperNoticeModal'

/**
 * "Your 6 iron is carrying 160, not the 172 we expected. Adjust the rest of your starting bag?"
 * (Brian, 1 Dec). Asked once per club that is clearly off, away from Live Caddie (never mid-round)
 * and not while range balls are still being hit. When three or more clubs are off the same way the
 * bag follows the data without asking; the player is told once what moved.
 */
const QUIET_AFTER_LAST_SHOT_MS = 2 * 60_000
const TOLD_KEY = 'looper.bagRescale.told.v1'
/**
 * Clubs already asked about on this browser, kept apart from the bag itself. The answer is also saved
 * with the bag, but if that save doesn't stick (another device's copy arrives, the bag is saved again
 * from the Quick Bag page) the question must still not come back (Jason, 1 Dec: stuck on it, both
 * buttons and four reloads).
 */
const ANSWERED_KEY = 'looper.bagRescale.answered.v1'

const answeredHere = (): string[] => {
  try {
    const raw = window.localStorage.getItem(ANSWERED_KEY)
    const parsed = raw ? JSON.parse(raw) as unknown : []
    return Array.isArray(parsed) ? parsed.filter((club): club is string => typeof club === 'string') : []
  } catch {
    return []
  }
}

const rememberAnswered = (clubs: readonly string[]) => {
  try {
    window.localStorage.setItem(ANSWERED_KEY, JSON.stringify([...new Set([...answeredHere(), ...clubs])]))
  } catch {
    // the bag's own copy of the answer still counts
  }
}

const clubName = (club: string) => {
  const iron = /^(\d)i$/.exec(club)
  if (iron) return `${iron[1]} iron`
  const wood = /^(\d)W$/.exec(club)
  if (wood) return `${wood[1]} wood`
  const hybrid = /^(\d)H$/.exec(club)
  return hybrid ? `${hybrid[1]} hybrid` : club
}

const lastShotMs = (sessions: ReturnType<typeof loadSavedSessions>) =>
  sessions.reduce((latest, session) => session.shots.reduce((inner, shot) => Math.max(inner, Date.parse(shot.capturedAt) || 0), latest), 0)

const autoSignature = (evidence: BagEvidence) => evidence.clubs.map((c) => `${c.club}:${Math.round(c.measuredYds)}`).join(',')

export default function BagRescalePrompt({ paused = false }: Readonly<{ paused?: boolean }>) {
  const prior = useQuickBagPrior()
  const [sessions, setSessions] = useState(() => loadSavedSessions())
  const [now, setNow] = useState(() => Date.now())
  const [closed, setClosed] = useState<string | null>(null)
  useEffect(() => {
    const refresh = () => setSessions(loadSavedSessions())
    window.addEventListener(SESSION_HISTORY_UPDATED_EVENT, refresh)
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      window.removeEventListener(SESSION_HISTORY_UPDATED_EVENT, refresh)
      window.clearInterval(timer)
    }
  }, [])

  const evidence = useMemo(
    () => (prior ? bagEvidence(prior, measuredClubsOf(buildLiveCaddieProfileSet(sessions, now))) : null),
    // Rebuilt when the sessions or the bag change, not every half minute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [prior, sessions],
  )
  if (paused || !prior || !evidence || now - lastShotMs(sessions) < QUIET_AFTER_LAST_SHOT_MS) return null

  const saved = prior.input.rescale ?? null
  const answered = { choice: saved?.choice ?? 'leave', clubs: [...(saved?.clubs ?? []), ...answeredHere()], at: saved?.at ?? '' } as const
  if (rescaleQuestion(evidence, answered)) {
    const key = `ask:${evidence.off.map((c) => c.club).join(',')}`
    if (closed === key) return null
    if (rescalePreview(prior, evidence).length === 0) return null
    const answer = (choice: 'adjust' | 'leave') => {
      // Closed first and remembered here, so nothing below can keep it on screen.
      setClosed(key)
      rememberAnswered(evidence.off.map((c) => c.club))
      try {
        saveQuickBagRescale(choice, evidence.off.map((c) => c.club))
      } catch (error) {
        console.warn('[Quick Bag] could not save the adjust answer', error)
      }
    }
    return <AskNotice prior={prior} evidence={evidence} onAnswer={answer} />
  }

  if (evidence.verdict === 'auto') {
    const signature = autoSignature(evidence)
    let told: string | null = null
    try { told = window.localStorage.getItem(TOLD_KEY) } catch { /* shown again next visit */ }
    // Told once for this set of clubs (a club added later, or a big move, tells again).
    const toldClubs = new Set((told ?? '').split(',').map((part) => part.split(':')[0]).filter(Boolean))
    const news = evidence.clubs.some((c) => !toldClubs.has(c.club))
    if (!news || closed === signature || rescalePreview(prior, evidence).length === 0) return null
    const done = () => {
      try { window.localStorage.setItem(TOLD_KEY, signature) } catch { /* shown again next visit */ }
      setClosed(signature)
    }
    return <AutoNotice prior={prior} evidence={evidence} onDone={done} />
  }
  return null
}

type NoticeProps = Readonly<{ prior: QuickBagPrior; evidence: BagEvidence }>

const Moves = ({ prior, evidence }: NoticeProps) => (
  <ul>
    {rescalePreview(prior, evidence).map((row) => (
      <li key={row.club}><strong>{row.club}</strong>: {row.fromYds} → {row.toYds} yd</li>
    ))}
  </ul>
)

function AskNotice({ prior, evidence, onAnswer }: NoticeProps & { onAnswer: (choice: 'adjust' | 'leave') => void }) {
  // The club furthest off leads.
  const worst = [...evidence.off].sort((a, b) => Math.abs(b.diffYds) - Math.abs(a.diffYds))[0]
  return (
    <LooperNoticeModal
      title={`Your ${clubName(worst.club)} is carrying ${Math.round(worst.measuredYds)}, not the ${Math.round(worst.expectedYds)} we expected.`}
      action="Adjust my bag"
      cancel="Leave it"
      onAction={() => onAnswer('adjust')}
      onClose={() => onAnswer('leave')}
    >
      <p>Want The Looper to adjust the rest of your starting bag to match? Your recommendations will fit you better.</p>
      <Moves prior={prior} evidence={evidence} />
      <p><small>Clubs you&rsquo;ve measured on the range aren&rsquo;t changed.</small></p>
      {/* Going to type them counts as "Leave it" for now, so the question isn't waiting on top of Quick Bag. */}
      <p><a className="looper-notice__link" href="/quick-bag" onClick={() => onAnswer('leave')}>Or edit the numbers yourself</a></p>
    </LooperNoticeModal>
  )
}

function AutoNotice({ prior, evidence, onDone }: NoticeProps & { onDone: () => void }) {
  const shorter = evidence.clubs.filter((c) => Math.abs(c.diffYds) >= 5)[0]?.diffYds < 0
  return (
    <LooperNoticeModal title="The Looper adjusted your starting bag to your range numbers" onClose={onDone}>
      <p>
        {evidence.clubs.length} of your clubs now have range numbers, and they carry {shorter ? 'shorter' : 'longer'} than
        your starting bag expected. The clubs you haven&rsquo;t hit yet were moved to match:
      </p>
      <Moves prior={prior} evidence={evidence} />
      <p><small>Hit a club on the range and its own numbers take over.</small></p>
      <p><a className="looper-notice__link" href="/quick-bag" onClick={onDone}>Or edit the numbers yourself</a></p>
    </LooperNoticeModal>
  )
}

/**
 * /dev/bag-rescale: both pop-ups with made-up numbers, to look at from any computer or phone
 * (no account, nothing saved). `?case=auto` shows the three-club notice.
 */
export function BagRescalePreview() {
  const auto = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('case') === 'auto'
  const [answer, setAnswer] = useState<string | null>(null)
  const prior = useMemo(() => buildQuickBagPrior({
    version: 1, handicap: 12, handed: 'right', savedAt: new Date(0).toISOString(),
    anchors: { Driver: { carryYds: 255, shape: 'neutral' }, '7i': { carryYds: 162, shape: 'neutral' }, PW: { carryYds: 125, shape: 'neutral' } },
    clubs: ['Driver', '3W', '5W', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW'],
  }), [])
  const evidence = bagEvidence(prior, auto
    ? [{ club: 'Driver', carryYds: 230, shots: 8 }, { club: '6i', carryYds: 160.5, shots: 19 }, { club: 'PW', carryYds: 118, shots: 10 }]
    : [{ club: '6i', carryYds: 160.5, shots: 19 }])
  return (
    <main style={{ minHeight: '100vh', padding: 24, background: '#0f1a14', color: '#ffffff', fontFamily: 'system-ui, sans-serif' }}>
      <h1 style={{ fontSize: 20 }}>Bag adjustment pop-up (preview, made-up numbers)</h1>
      <p><a style={{ color: '#e8c547' }} href={auto ? '/dev/bag-rescale' : '/dev/bag-rescale?case=auto'}>Show the {auto ? 'one-club question' : 'three-club notice'}</a></p>
      {answer ? <p>You tapped: <strong>{answer}</strong>. <button type="button" onClick={() => setAnswer(null)}>Show it again</button></p> : null}
      {answer ? null : auto
        ? <AutoNotice prior={prior} evidence={evidence} onDone={() => setAnswer('Got it')} />
        : <AskNotice prior={prior} evidence={evidence} onAnswer={(choice) => setAnswer(choice === 'adjust' ? 'Adjust my bag' : 'Leave it')} />}
    </main>
  )
}
