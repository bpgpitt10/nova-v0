import { useEffect, useRef, useState } from 'react'
import { openRackLink, type RackLink, type RackState } from '../clubRack/rackLink'
import { aClub } from '../clubRack/rackClubs'
import { holdsForShot, judgeAgainst, noteHold, type Hold, type ShotVerdict } from '../clubRack/shotCheck'
import { watchGsproShots, type FeedStatus, type ShotFeed } from '../clubRack/shotFeed'
import { inferClubForGsproShot } from '../lib/liveClubAttribution'
import { loadQuickBagPrior } from '../lib/quickBagStore'
import { loadSavedSessions } from '../lib/sessions'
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
  const latest = useRef<RackState | null>(null)
  const holds = useRef<Hold[]>([])
  const feed = useRef<ShotFeed | null>(null)
  const [shots, setShots] = useState<FeedStatus>('off')
  /** A shot nobody seems to have pulled a club for. */
  const [stray, setStray] = useState<ShotVerdict | null>(null)

  useEffect(() => {
    let closed = false
    openRackLink({
      state: (s) => {
        heardAt.current = Date.now()
        latest.current = s
        if (s.status !== 'learning') holds.current = noteHold(holds.current, s.status === 'stopped' ? null : s.inHand, Date.now())
        setFresh(true)
        setState(s)
      },
    }, setUp)
      .then((l) => { if (closed) l.close(); else link.current = l })
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
    // The phone says hello every two seconds; six without one means it has gone quiet.
    const check = window.setInterval(() => setFresh(Date.now() - heardAt.current < 6000), 1000)
    return () => { closed = true; window.clearInterval(check); link.current?.close() }
  }, [])

  // The shot as a second opinion: GSPro's new shots, read in this browser, checked against the camera's club.
  useEffect(() => {
    feed.current = watchGsproShots((shot) => {
      const s = latest.current
      const now = Date.now()
      if (!s || now - heardAt.current > 6000 || s.status === 'stopped' || s.status === 'learning') return
      const putt = Boolean((shot.rawMetrics as { putt?: { isPutt?: unknown } }).putt?.isPutt)
      const guess = inferClubForGsproShot(loadSavedSessions(), shot, new Date(now).toISOString(), loadQuickBagPrior())
      const verdict = judgeAgainst(holdsForShot(holds.current, now), putt, guess)
      if (verdict.verdict === 'no-club') { if (!putt) setStray(verdict); return }
      setStray(null)
      if (verdict.verdict !== 'unsure') link.current?.send('command', { do: 'shot', shot: verdict })
    }, setShots)
    return () => feed.current?.stop()
  }, [])

  const live = fresh && state && state.status !== 'stopped'
  const teach = live && state.status === 'learning' ? state.teach ?? null : null
  const weak = (live && state.weak) || []
  const wrongs = state?.log.filter((e) => e.wrong || e.what === 'missed').length ?? 0
  const calls = state?.log.filter((e) => e.what !== 'missed').length ?? 0

  return (
    <main className="club-rack club-rack--screen">
      <header><h1>Club rack test</h1></header>
      {problem ? <p className="club-rack__problem" role="alert">{problem}</p> : null}
      <section className="club-rack__body">
        {teach ? (
          <>
            <div className={`club-rack__call${teach.phase === 'steady' ? '' : ' is-out'}`} aria-live="polite" data-testid="screen-teach">
              <strong>{teach.phase === 'putBack' ? 'Put it back' : teach.phase === 'pull' ? `Pull the ${teach.club}` : `Next: ${teach.club}`}</strong>
              <span>
                {teach.blocked ? 'Step aside so the phone can see the rack.'
                  : teach.phase === 'steady' ? 'Hands off the rack for a moment.'
                    : teach.phase === 'pull' ? `Club ${teach.n} of ${teach.of}. Take it right out and step back.` : `Club ${teach.n} of ${teach.of}. Same slot it came from.`}
              </span>
            </div>
            <div className="club-rack__row">
              <button type="button" onClick={() => link.current?.send('command', { do: 'skip', tucked: false })}>Skip this club</button>
              <button type="button" onClick={() => link.current?.send('command', { do: 'skip', tucked: true })}>Its head is hidden</button>
            </div>
            <p className="club-rack__sharing">Looper is learning your clubs: it needs to see each one leave its spot once.</p>
          </>
        ) : null}
        {weak.length && !teach ? (
          <div className="club-rack__ask" data-testid="screen-tape">
            <p><b>Hard to see: {weak.join(', ')}.</b> Stick a strip of bright tape (painter’s tape is fine) in the slot where {weak.length > 1 ? 'each club' : 'the club'} covers it, so the tape shows only when the club is out. Then teach {weak.length > 1 ? 'them' : 'it'} again.</p>
            <button type="button" onClick={() => link.current?.send('command', { do: 'teach', clubs: 'weak' })}>Teach {weak.length > 1 ? 'those clubs' : `the ${weak[0]}`} again</button>
          </div>
        ) : null}
        <div hidden={Boolean(teach)} className={`club-rack__call${live && state.inHand ? ' is-out' : ''}`} aria-live="polite" data-testid="screen-call">
          <strong>{!live ? 'No phone yet' : state.status === 'lost' ? 'Can’t see the rack' : state.inHand ?? 'All in'}</strong>
          <span>
            {!live ? (up ? 'On your phone, open this site’s /rack page, signed in to the same account, and start watching.' : 'Connecting…')
              : state.status === 'lost' ? 'Check where the phone is pointing.'
                : state.inHand ? `${state.guessed ? 'Best guess. ' : ''}${state.alsoOut.length ? `Also out: ${state.alsoOut.join(', ')}` : 'Out of the rack'}`
                  : state.status === 'busy' ? 'Waiting for a clear view' : `Watching ${state.clubs} clubs`}
          </span>
        </div>
        <div className="club-rack__row" hidden={Boolean(teach)}>
          <button type="button" disabled={!live} onClick={() => link.current?.send('command', { do: 'missed' })}>It missed a club</button>
          <p className="club-rack__sharing" data-testid="screen-tally">{calls ? `${calls} calls, ${wrongs} wrong or missed` : 'Mark a call wrong right after it happens.'}</p>
        </div>
        {stray && live && !teach ? (
          <div className="club-rack__ask" data-testid="screen-stray">
            <p><b>A shot was hit with every club in the rack.</b> It flew like {aClub(stray.likely ?? '')}. If you pulled a club for it, the camera missed it.</p>
            <div className="club-rack__row">
              <button type="button" onClick={() => { link.current?.send('command', { do: 'missed' }); setStray(null) }}>It missed a club</button>
              <button type="button" onClick={() => setStray(null)}>No, ignore</button>
            </div>
          </div>
        ) : null}
        <p className="club-rack__sharing" data-testid="screen-shots" hidden={Boolean(teach)}>
          {shots === 'on' ? 'Shot check is on: each GSPro shot is compared with the club the camera called.'
            : shots === 'many-players' ? 'Shot check is paused: it only works with one player in the round for now.'
              : shots === 'needs-ok' ? <>Shot check is off until this browser is allowed to read GSPro again. <button type="button" onClick={() => void feed.current?.allow()}>Allow</button></>
                : 'Shot check is off: GSPro isn’t connected to Looper in this browser. Connect it once in Live Caddie and it turns on here.'}
        </p>
        <ol className="club-rack__log club-rack__log--plain" data-testid="screen-log">
          {(state?.log ?? []).map((e) => (
            <li key={e.n} className={e.wrong ? 'is-wrong' : ''}>
              <span><b>{e.what === 'missed' ? 'Missed a club' : `${e.club} ${e.what}`}</b><small>{e.at}{e.guess ? ' · best guess' : ''}{e.sent === 'yes' ? ' · sent' : ''}{e.shot?.verdict === 'agrees' ? ' · shot agrees' : ''}</small>{e.shot?.verdict === 'differs' && !e.wrong ? <em>The shot flew like {aClub(e.shot.likely ?? '')}. Wrong club?</em> : null}</span>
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
