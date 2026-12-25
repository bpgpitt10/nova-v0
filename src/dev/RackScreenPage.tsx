import { useEffect, useRef, useState } from 'react'
import { openRackLink, type RackLink, type RackState } from '../clubRack/rackLink'
import './ClubRackPage.css'

/**
 * /rack/screen: the club rack test on the sim's own screen. The phone over the rack does the
 * watching; this shows its calls and takes "Wrong?" and "It missed a club", so nobody has to
 * reach for the phone.
 */
export default function RackScreenPage() {
  const [state, setState] = useState<RackState | null>(null)
  const [up, setUp] = useState(false)
  const [fresh, setFresh] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const link = useRef<RackLink | null>(null)
  const heardAt = useRef(0)

  useEffect(() => {
    let closed = false
    openRackLink({ state: (s) => { heardAt.current = Date.now(); setFresh(true); setState(s) } }, setUp)
      .then((l) => { if (closed) l.close(); else link.current = l })
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
    // The phone says hello every two seconds; six without one means it has gone quiet.
    const check = window.setInterval(() => setFresh(Date.now() - heardAt.current < 6000), 1000)
    return () => { closed = true; window.clearInterval(check); link.current?.close() }
  }, [])

  const live = fresh && state && state.status !== 'stopped'
  const wrongs = state?.log.filter((e) => e.wrong || e.what === 'missed').length ?? 0
  const calls = state?.log.filter((e) => e.what !== 'missed').length ?? 0

  return (
    <main className="club-rack club-rack--screen">
      <header><h1>Club rack test</h1></header>
      {problem ? <p className="club-rack__problem" role="alert">{problem}</p> : null}
      <section className="club-rack__body">
        <div className={`club-rack__call${live && state.inHand ? ' is-out' : ''}`} aria-live="polite" data-testid="screen-call">
          <strong>{!live ? 'No phone yet' : state.status === 'lost' ? 'Can’t see the rack' : state.inHand ?? 'All in'}</strong>
          <span>
            {!live ? (up ? 'On your phone, open this site’s /rack page, signed in to the same account, and start watching.' : 'Connecting…')
              : state.status === 'lost' ? 'Check where the phone is pointing.'
                : state.inHand ? `${state.guessed ? 'Best guess. ' : ''}${state.alsoOut.length ? `Also out: ${state.alsoOut.join(', ')}` : 'Out of the rack'}`
                  : state.status === 'busy' ? 'Waiting for a clear view' : `Watching ${state.clubs} clubs`}
          </span>
        </div>
        <div className="club-rack__row">
          <button type="button" disabled={!live} onClick={() => link.current?.send('command', { do: 'missed' })}>It missed a club</button>
          <p className="club-rack__sharing" data-testid="screen-tally">{calls ? `${calls} calls, ${wrongs} wrong or missed` : 'Mark a call wrong right after it happens.'}</p>
        </div>
        <ol className="club-rack__log club-rack__log--plain" data-testid="screen-log">
          {(state?.log ?? []).map((e) => (
            <li key={e.n} className={e.wrong ? 'is-wrong' : ''}>
              <span><b>{e.what === 'missed' ? 'Missed a club' : `${e.club} ${e.what}`}</b><small>{e.at}{e.guess ? ' · best guess' : ''}{e.sent === 'yes' ? ' · sent' : ''}</small></span>
              {e.what === 'missed' ? null : (
                <button type="button" disabled={!live} onClick={() => link.current?.send('command', { do: 'wrong', n: e.n })}>{e.wrong ? 'Marked wrong' : 'Wrong?'}</button>
              )}
            </li>
          ))}
        </ol>
      </section>
    </main>
  )
}
