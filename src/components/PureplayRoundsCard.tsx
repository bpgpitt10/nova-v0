// EXPERIMENTAL (13 Dec 2026): Pureplay rounds in Looper. No box to tick first (Brian, 13 Dec): the
// Looper Companion listens whenever Pureplay runs and keeps the round on the sim PC. Pureplay's terms
// (3.5 / 4.3) need the player's clear OK before a round is stored off the PC, so Looper asks once,
// wherever the player is, when the first round turns up (PureplayAsk). The row on Rounds (default
// export) only shows how things stand, and only to a player who has Pureplay.
import { useEffect, useState } from 'react'
import { getCurrentLooperUser } from '../cloud/supabaseClient'
import {
  PUREPLAY_STATUS_EVENT,
  choosePureplayPlayer,
  dismissPureplayPlayers,
  pureplayRecorderStatus,
  pureplayStatusLine,
  readPureplaySettings,
  setPureplayRecording,
  type PureplayRecorderStatus,
} from '../pureplay/pureplayRecorder'
import { MUNI_PROFILE_EVENT, answerMuniProfile, muniProfilesToAsk } from '../muni/muniSync'
import './PureplayRoundsCard.css'

type Choice = 'yes' | 'no' | 'unasked'

const usePureplay = () => {
  const [status, setStatus] = useState<PureplayRecorderStatus>(() => pureplayRecorderStatus())
  const [choice, setChoice] = useState<Choice>('unasked')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    const readChoice = () => {
      void getCurrentLooperUser().then((user) => {
        if (!live || !user) return
        const settings = readPureplaySettings(user.id)
        setChoice(settings.declinedAt ? 'no' : settings.enabled ? 'yes' : 'unasked')
      }).catch(() => undefined)
    }
    readChoice()
    const onStatus = () => { setStatus(pureplayRecorderStatus()); readChoice() }
    window.addEventListener(PUREPLAY_STATUS_EVENT, onStatus)
    return () => { live = false; window.removeEventListener(PUREPLAY_STATUS_EVENT, onStatus) }
  }, [])
  const answer = (save: boolean) => {
    setBusy(true)
    void setPureplayRecording(save).then(() => setChoice(save ? 'yes' : 'no')).catch(() => undefined).finally(() => setBusy(false))
  }
  return { status, choice, busy, answer }
}

const WhichOne = ({ names }: { names: string[] }) => (
  <p className="pureplay-card__choose">
    {names.length === 1 ? `A Pureplay round was played as ${names[0]}. Is that you?` : 'A Pureplay round is waiting. Which one is you?'}{' '}
    {names.map((name) => (
      <button key={name} type="button" onClick={() => { void choosePureplayPlayer(name) }}>{names.length === 1 ? 'Yes, save it' : name}</button>
    ))}
    <button type="button" onClick={() => { void dismissPureplayPlayers(names) }}>{names.length === 1 ? 'Not me' : 'None of these'}</button>
  </p>
)

/** Shown on every page: the one question, and "which one is you?" when a round's player isn't known. */
export function PureplayAsk() {
  const { status, choice, busy, answer } = usePureplay()
  if (status.askToSave && choice === 'unasked') {
    return (
      <aside className="pureplay-ask" role="dialog" aria-label="Pureplay rounds">
        <p>
          The Looper Companion found a Pureplay round on this PC. Save your Pureplay rounds to your Looper account?
          <small> Your score, shots, clubs, distances and the course conditions, shown only to you. They never change your bag numbers.</small>
        </p>
        <button type="button" disabled={busy} onClick={() => answer(true)}>Save them</button>
        <button type="button" disabled={busy} onClick={() => answer(false)}>No thanks</button>
      </aside>
    )
  }
  if (choice === 'yes' && status.choosePlayer) {
    return <aside className="pureplay-ask" role="dialog" aria-label="Pureplay rounds"><WhichOne names={status.choosePlayer} /></aside>
  }
  return null
}

/** The same question for Muni Golf: a round under a Muni profile that isn't known to be this account's. */
export function MuniProfileAsk() {
  const [ask, setAsk] = useState(() => muniProfilesToAsk())
  useEffect(() => {
    const onChange = () => setAsk(muniProfilesToAsk())
    window.addEventListener(MUNI_PROFILE_EVENT, onChange)
    return () => window.removeEventListener(MUNI_PROFILE_EVENT, onChange)
  }, [])
  const profile = ask[0]
  if (!profile) return null
  return (
    <aside className="pureplay-ask" role="dialog" aria-label="Muni Golf rounds">
      <p>
        {profile.rounds === 1 ? 'A Muni Golf round' : `${profile.rounds} Muni Golf rounds`} on this PC {profile.rounds === 1 ? 'was' : 'were'} played as {profile.name}. Is that you?
        <small> Yes saves them to your Looper account. No leaves them on this PC.</small>
      </p>
      <button type="button" onClick={() => { void answerMuniProfile(profile.id, true) }}>Yes, save them</button>
      <button type="button" onClick={() => { void answerMuniProfile(profile.id, false) }}>Not me</button>
    </aside>
  )
}

export default function PureplayRoundsCard() {
  const { status, choice, busy, answer } = usePureplay()
  const connected = status.via === 'companion' && ['pairing', 'waiting-approval', 'listening', 'refused', 'unsupported'].includes(status.state)
  if (choice === 'no') {
    return (
      <p className="pureplay-card pureplay-card__note">
        Pureplay rounds are off. <button type="button" disabled={busy} onClick={() => answer(true)}>Save my Pureplay rounds</button>
      </p>
    )
  }
  // Nothing to show a player who doesn't have Pureplay.
  if (!connected && choice !== 'yes' && !status.lastSavedAt) return null
  return (
    <div className="pureplay-card">
      <p className="pureplay-card__status" role="status">
        <strong>Pureplay</strong> <span className="pureplay-card__tag">Experimental</span>{' '}
        {pureplayStatusLine(status) || 'Your Pureplay rounds are saved here when the Looper Companion has one.'}
      </p>
      {status.lastSavedAt ? (
        <p className="pureplay-card__note">
          Last saved {new Date(status.lastSavedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
          {status.lastSavedCourse ? `: ${status.lastSavedCourse}` : ''}.
        </p>
      ) : null}
      {status.saveError ? <p className="pureplay-card__note">The latest shots aren't saved yet. They're kept on this PC and The Looper will try again.</p> : null}
      <p className="pureplay-card__note">
        Pureplay rounds have no shot map (Pureplay doesn't share where the ball is), and they never change your bag numbers.
        {choice === 'yes' ? <> <button type="button" disabled={busy} onClick={() => answer(false)}>Stop saving Pureplay rounds</button></> : null}
      </p>
    </div>
  )
}
