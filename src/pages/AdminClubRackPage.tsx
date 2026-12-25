import { useEffect, useState } from 'react'
import { isCurrentLooperAdmin } from '../cloud/adminUsers'
import { listEventsForAdmin, listSessionsForAdmin, pictureUrl, type EventRow, type SessionRow } from '../clubRack/rackShare'
import './AdminClubRackPage.css'

/** /admin/club-rack: what the club rack testers sent, with each call's snapshots. Looper admins only. */
export default function AdminClubRackPage() {
  const [sessions, setSessions] = useState<SessionRow[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [events, setEvents] = useState<(EventRow & { url: string | null })[]>([])
  const [setupUrl, setSetupUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        if (!(await isCurrentLooperAdmin())) throw new Error('This Looper account is not an admin.')
        setSessions(await listSessionsForAdmin())
      } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    })()
  }, [])

  const show = async (s: SessionRow) => {
    setOpen(s.id); setEvents([]); setSetupUrl(null)
    try {
      const rows = await listEventsForAdmin(s.id)
      setSetupUrl(s.setup_photo_path ? await pictureUrl(s.setup_photo_path) : null)
      setEvents(await Promise.all(rows.map(async (e) => ({ ...e, url: e.image_path ? await pictureUrl(e.image_path) : null }))))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  const real = (sessions ?? []).filter((s) => s.calls + s.missed > 0)
  const calls = real.reduce((n, s) => n + s.calls, 0), wrong = real.reduce((n, s) => n + s.wrong, 0), missed = real.reduce((n, s) => n + s.missed, 0)
  const phone = (device: string | null) => (/iPhone|iPad/.test(device ?? '') ? 'iPhone' : /Android/.test(device ?? '') ? 'Android' : 'Computer')

  return (
    <main className="admin-rack">
      <h1>Club rack test</h1>
      {error ? <p className="admin-rack__error" role="alert">{error}</p> : null}
      {sessions ? (
        <p>
          {new Set(real.map((s) => s.email)).size} players, {real.length} sessions, {calls} calls.{' '}
          {calls ? `${wrong} marked wrong (${Math.round(100 * wrong / calls)}%), ${missed} missed.` : ''} Only what players chose to send.
        </p>
      ) : !error ? <p>Loading…</p> : null}
      <div className="admin-rack__table">
        <table>
          <thead><tr><th>When</th><th>Player</th><th>Phone</th><th>Clubs</th><th>Calls</th><th>Wrong</th><th>Missed</th><th>Rules</th><th /></tr></thead>
          <tbody>
            {real.map((s) => (
              <tr key={s.id} className={open === s.id ? 'is-open' : ''}>
                <td>{new Date(s.created_at).toLocaleString()}</td>
                <td>{s.email}{s.by_hand ? ' (sent by hand)' : ''}</td>
                <td>{phone(s.device)}</td>
                <td>{s.setup.marks.length}{s.setup.marks.some((m) => m.hidden) ? ` (${s.setup.marks.filter((m) => m.hidden).length} tucked)` : ''}</td>
                <td>{s.calls}</td><td>{s.wrong}</td><td>{s.missed}</td><td>{s.detector}</td>
                <td><button type="button" onClick={() => void show(s)}>Open</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open ? (
        <section className="admin-rack__session">
          <h2>Setup photo</h2>
          {setupUrl ? <img className="admin-rack__setup" src={setupUrl} alt="The rack area from the setup photo" /> : <p>No setup photo.</p>}
          <h2>Calls</h2>
          <p>Each strip reads left to right, top to bottom: the rack before the reach, then 5 frames a second up to the call. Everything away from the clubs was blacked out on the phone.</p>
          {events.map((e) => (
            <article key={e.id} className={e.wrong || e.kind === 'missed' ? 'is-wrong' : ''}>
              <h3>
                {e.n}. {e.kind === 'missed' ? 'Player says a club was missed' : `${e.club} ${e.kind}`}
                {e.guess ? ' (worked out, not seen)' : ''}{e.wrong ? ': marked wrong' : ''}
              </h3>
              <small>{new Date(e.at).toLocaleTimeString()}{e.score != null ? ` · match ${e.score}` : ''}{e.out_before.length ? ` · already out: ${e.out_before.join(', ')}` : ''}{e.shot?.verdict === 'agrees' ? ' · shot agrees' : e.shot?.verdict === 'differs' ? ` · shot flew like ${e.shot.likely}` : ''}</small>
              {e.url ? <img src={e.url} alt={`Snapshots around call ${e.n}`} loading="lazy" /> : <p>No picture.</p>}
            </article>
          ))}
        </section>
      ) : null}
    </main>
  )
}
