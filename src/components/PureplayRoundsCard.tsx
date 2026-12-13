// EXPERIMENTAL (12 Dec 2026): the player's switch for recording Pureplay rounds, on the Rounds page.
// Pureplay's terms need the player's clear OK before their rounds are stored off the sim PC, so
// nothing connects until this box is ticked.
import { useEffect, useState } from 'react'
import { getCurrentLooperUser } from '../cloud/supabaseClient'
import {
  PUREPLAY_STATUS_EVENT,
  choosePureplayPlayer,
  pureplayRecorderStatus,
  pureplayStatusLine,
  readPureplaySettings,
  setPureplayRecording,
  type PureplayRecorderStatus,
} from '../pureplay/pureplayRecorder'
import './PureplayRoundsCard.css'

export default function PureplayRoundsCard() {
  const [enabled, setEnabled] = useState(false)
  const [status, setStatus] = useState<PureplayRecorderStatus>(() => pureplayRecorderStatus())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    void getCurrentLooperUser().then((user) => { if (live && user) setEnabled(readPureplaySettings(user.id).enabled) }).catch(() => undefined)
    const onStatus = () => setStatus(pureplayRecorderStatus())
    window.addEventListener(PUREPLAY_STATUS_EVENT, onStatus)
    return () => { live = false; window.removeEventListener(PUREPLAY_STATUS_EVENT, onStatus) }
  }, [])

  const toggle = (next: boolean) => {
    setBusy(true)
    setEnabled(next)
    void setPureplayRecording(next).catch(() => setEnabled(!next)).finally(() => setBusy(false))
  }

  return (
    <details className="pureplay-card" open={enabled || undefined}>
      <summary>Play Pureplay too? <span className="pureplay-card__tag">Experimental</span></summary>
      <div className="pureplay-card__body">
        <label className="pureplay-card__switch">
          <input type="checkbox" checked={enabled} disabled={busy} onChange={(event) => toggle(event.target.checked)} />
          <span>Save my Pureplay rounds to my Looper account</span>
        </label>
        {enabled ? (
          <>
            <p className="pureplay-card__status" role="status">{pureplayStatusLine(status)}</p>
            {status.choosePlayer ? (
              <p className="pureplay-card__choose">
                Which one is you?{' '}
                {status.choosePlayer.map((name) => (
                  <button key={name} type="button" onClick={() => { void choosePureplayPlayer(name) }}>{name}</button>
                ))}
              </p>
            ) : null}
            {status.lastSavedAt ? (
              <p className="pureplay-card__note">
                Last saved {new Date(status.lastSavedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                {status.lastSavedCourse ? `: ${status.lastSavedCourse}` : ''}.
              </p>
            ) : null}
            {status.saveError ? <p className="pureplay-card__note">The latest shots aren't saved yet. They're kept on this PC and The Looper will try again.</p> : null}
            <p className="pureplay-card__note">
              {status.via === 'companion'
                ? 'The Looper Companion listens while you play, so no Looper tab has to be open. Open The Looper afterward to save the round to your account.'
                : "Keep a Looper tab open on your sim PC while you play: Pureplay only sends shots while The Looper is listening, and a round it missed can't be fetched later."}
            </p>
          </>
        ) : (
          <p className="pureplay-card__note">
            Works with Pureplay. The Looper listens while you play and keeps each round here with your others: your score, every shot, the club, the lie and the distance.
          </p>
        )}
        <p className="pureplay-card__note">
          Pureplay rounds have no shot map (Pureplay doesn't share where the ball is), and they never change your bag numbers.
        </p>
      </div>
    </details>
  )
}
