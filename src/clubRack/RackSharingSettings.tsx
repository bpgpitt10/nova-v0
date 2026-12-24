import { useEffect, useState } from 'react'
import { SESSIONS_ASKED, deleteEverythingSent, readSent, readSharing, setSharing, type Sharing } from './rackShare'

/** Settings: the club rack snapshot switch, and deleting what was sent. Only shown to players who were asked. */
export default function RackSharingSettings() {
  const [sharing, setState] = useState<Sharing | null>(null)
  const [sent, setSent] = useState<{ sessions: number; pictures: number } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    readSharing().then(setState).catch(() => undefined)
    readSent().then(setSent).catch(() => undefined)
  }, [])
  // Jumped to from the rack page.
  useEffect(() => {
    if (sharing && window.location.hash === '#club-rack') document.getElementById('club-rack')?.scrollIntoView()
  }, [sharing])

  if (!sharing) return null
  const run = async (work: () => Promise<void>, done: string) => {
    setNote(null)
    try { await work(); setNote(done) } catch (e) { setNote(`That didn’t work: ${e instanceof Error ? e.message : String(e)}`) }
  }
  const choices = [
    { on: true, label: 'Send snapshots', note: `Your setup photo and a short burst around each call. Only the clubs and a hand’s width around them. Stops by itself after ${SESSIONS_ASKED} sessions.` },
    { on: false, label: 'Off', note: 'Pictures stay on your phone.' },
  ]

  return (
    <section className="settings-section" id="club-rack" aria-labelledby="settings-rack">
      <h2 id="settings-rack">Club rack snapshots <span className="settings-experimental">Test</span></h2>
      <p className="settings-note">
        For the club rack camera test. {sharing.enabled
          ? `On: session ${Math.min(SESSIONS_ASKED, sharing.sessionsSent + 1)} of ${SESSIONS_ASKED}.`
          : sharing.endedBy === 'five-sessions' ? `Off: it stopped by itself after ${SESSIONS_ASKED} sessions.` : 'Off.'}
      </p>
      <div className="settings-choices settings-choices-across" role="radiogroup" aria-labelledby="settings-rack">
        {choices.map((c) => (
          <button type="button" role="radio" key={c.label} aria-checked={sharing.enabled === c.on} className="settings-choice"
            onClick={() => void run(async () => setState(await setSharing(c.on)), c.on ? 'On.' : 'Off.')}>
            <strong>{c.label}</strong><small>{c.note}</small>
          </button>
        ))}
      </div>
      <p className="settings-hint">
        {sent ? `You’ve sent ${sent.sessions} session${sent.sessions === 1 ? '' : 's'} with ${sent.pictures} picture${sent.pictures === 1 ? '' : 's'}.` : ''}
      </p>
      {sent && sent.sessions > 0 ? (
        confirming ? (
          <div className="settings-choice-row">
            <button type="button" className="settings-try" onClick={() => { setConfirming(false); void run(async () => { await deleteEverythingSent(); setSent({ sessions: 0, pictures: 0 }) }, 'Deleted.') }}>
              Yes, delete all of it
            </button>
            <button type="button" className="settings-try" onClick={() => setConfirming(false)}>Keep it</button>
          </div>
        ) : (
          <button type="button" className="settings-try" style={{ minHeight: 44 }} onClick={() => setConfirming(true)}>Delete everything I sent</button>
        )
      ) : null}
      {note ? <p className="settings-hint" role="status">{note}</p> : null}
    </section>
  )
}
