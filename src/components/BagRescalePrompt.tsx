import { useEffect, useMemo, useState } from 'react'
import { buildLiveCaddieProfileSet } from '../liveCaddie/profileProvider'
import { measuredClubsOf } from '../liveCaddie/quickBagProfiles'
import { bagEvidence, rescalePreview, rescaleQuestion, type BagEvidence } from '../lib/quickBagRescale'
import { saveQuickBagRescale } from '../lib/quickBagStore'
import { SESSION_HISTORY_UPDATED_EVENT, loadSavedSessions } from '../lib/sessions'
import { useQuickBagPrior } from '../lib/useQuickBag'
import { LooperNoticeModal } from './LooperNoticeModal'

/**
 * "Your 6 iron is carrying 160, not the 172 we expected. Adjust the rest of your starting bag?"
 * (Brian, 1 Dec). Asked once per club that is clearly off, away from Live Caddie (never mid-round)
 * and not while range balls are still being hit. When three or more clubs are off the same way the
 * bag follows the data without asking; the player is told once what moved.
 */
const QUIET_AFTER_LAST_SHOT_MS = 2 * 60_000
const TOLD_KEY = 'looper.bagRescale.told.v1'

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

  if (rescaleQuestion(evidence, prior.input.rescale)) {
    const key = `ask:${evidence.off.map((c) => c.club).join(',')}`
    if (closed === key) return null
    // The club furthest off leads; the others are listed.
    const worst = [...evidence.off].sort((a, b) => Math.abs(b.diffYds) - Math.abs(a.diffYds))[0]
    const preview = rescalePreview(prior, evidence)
    if (preview.length === 0) return null
    const answer = (choice: 'adjust' | 'leave') => {
      saveQuickBagRescale(choice, evidence.off.map((c) => c.club))
      setClosed(key)
    }
    return (
      <LooperNoticeModal
        title={`Your ${clubName(worst.club)} is carrying ${Math.round(worst.measuredYds)}, not the ${Math.round(worst.expectedYds)} we expected.`}
        action="Adjust my bag"
        cancel="Leave it"
        onAction={() => answer('adjust')}
        onClose={() => answer('leave')}
      >
        <p>Want The Looper to adjust the rest of your starting bag to match? Your recommendations will fit you better.</p>
        <ul>
          {preview.map((row) => (
            <li key={row.club}><strong>{row.club}</strong>: {row.fromYds} → {row.toYds} yd</li>
          ))}
        </ul>
        <p><small>Clubs you&rsquo;ve measured on the range aren&rsquo;t changed.</small></p>
        {/* Going to type them counts as "Leave it" for now, so the question isn't waiting on top of Quick Bag. */}
        <p><a className="looper-notice__link" href="/quick-bag" onClick={() => answer('leave')}>Or edit the numbers yourself</a></p>
      </LooperNoticeModal>
    )
  }

  if (evidence.verdict === 'auto') {
    const signature = autoSignature(evidence)
    let told: string | null = null
    try { told = window.localStorage.getItem(TOLD_KEY) } catch { /* shown again next visit */ }
    // Told once for this set of clubs (a club added later, or a big move, tells again).
    const toldClubs = new Set((told ?? '').split(',').map((part) => part.split(':')[0]).filter(Boolean))
    const news = evidence.clubs.some((c) => !toldClubs.has(c.club))
    const preview = rescalePreview(prior, evidence)
    if (!news || closed === signature || preview.length === 0) return null
    const done = () => {
      try { window.localStorage.setItem(TOLD_KEY, signature) } catch { /* shown again next visit */ }
      setClosed(signature)
    }
    const shorter = evidence.clubs.filter((c) => Math.abs(c.diffYds) >= 5)[0]?.diffYds < 0
    return (
      <LooperNoticeModal title="The Looper adjusted your starting bag to your range numbers" onClose={done}>
        <p>
          {evidence.clubs.length} of your clubs now have range numbers, and they carry {shorter ? 'shorter' : 'longer'} than
          your starting bag expected. The clubs you haven&rsquo;t hit yet were moved to match:
        </p>
        <ul>
          {preview.map((row) => (
            <li key={row.club}><strong>{row.club}</strong>: {row.fromYds} → {row.toYds} yd</li>
          ))}
        </ul>
        <p><small>Hit a club on the range and its own numbers take over.</small></p>
        <p><a className="looper-notice__link" href="/quick-bag" onClick={done}>Or edit the numbers yourself</a></p>
      </LooperNoticeModal>
    )
  }
  return null
}
