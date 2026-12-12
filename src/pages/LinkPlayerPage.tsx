import { useCallback, useEffect, useState } from 'react'
import {
  claimPlayerLink,
  endPlayerLink,
  loadPlayerLinks,
  peekPlayerLinkCode,
  type LinkCodeView,
  type PlayerLink,
} from '../cloud/playerLinks'
import './LinkPlayerPage.css'

/**
 * Multiplayer phase 2, on the player's own phone. `/link/CODE`: a host's sim asks to add them to rounds
 * there; they say which GSPro player is them and allow it. `/players`: everyone they play with, either
 * way, each with Stop. Signed in to their own Looper (the app's sign-in comes first).
 */
export default function LinkPlayerPage({ code }: Readonly<{ code: string | null }>) {
  const [view, setView] = useState<LinkCodeView | null | 'missing'>(null)
  const [choice, setChoice] = useState<string | null>(null)
  // Their GSPro name, typed: for a player who hasn't hit in the host's round yet (or no round is on).
  const [typedName, setTypedName] = useState('')
  const [typing, setTyping] = useState(false)

  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'declined'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [links, setLinks] = useState<PlayerLink[] | null>(null)

  const refreshLinks = useCallback(() => {
    void loadPlayerLinks().then(setLinks).catch(() => setLinks([]))
  }, [])

  useEffect(() => {
    refreshLinks()
    if (!code) return
    let alive = true
    peekPlayerLinkCode(code)
      .then((found) => {
        if (!alive) return
        setView(found ?? 'missing')
        if (found && found.players.length === 1) setChoice(found.players[0].id)
      })
      .catch((reason: unknown) => { if (alive) setError(reason instanceof Error ? reason.message : 'Could not read the code.') })
    return () => { alive = false }
  }, [code, refreshLinks])

  const allow = async () => {
    if (!code || !view || view === 'missing') return
    const typed = typedName.trim()
    const player = view.players.find((p) => p.id === choice)
      ?? (typed ? view.players.find((p) => p.name.trim().toLowerCase() === typed.toLowerCase()) ?? { id: `name:${typed.toLowerCase()}`, name: typed } : null)
    if (!player) return
    setState('saving')
    setError(null)
    try {
      await claimPlayerLink(code, player)
      setState('done')
      refreshLinks()
    } catch (reason) {
      setState('idle')
      setError(reason instanceof Error ? reason.message : 'Could not link.')
    }
  }

  const playingOn = links?.filter((link) => link.role === 'player') ?? []
  const onMySim = links?.filter((link) => link.role === 'host') ?? []

  return (
    <main className="link-player">
      {code ? (
        <section className="link-player__card">
          {error ? <p className="link-player__error">{error}</p> : null}
          {view === null && !error ? <p>Reading the code…</p> : null}
          {view === 'missing' ? <p>That code isn&apos;t right. Ask for a new one on the sim.</p> : null}
          {view && view !== 'missing' && view.own ? <p>That&apos;s your own sim&apos;s code. Open it on the other player&apos;s phone.</p> : null}
          {view && view !== 'missing' && !view.own && view.expired && state !== 'done' ? <p>That code has run out. Ask for a new one on the sim.</p> : null}
          {view && view !== 'missing' && !view.own && !view.expired && state !== 'done' && state !== 'declined' ? (
            <>
              <h1>Play on {view.hostName}&apos;s sim?</h1>
              <p>When it&apos;s your turn there, Looper gives you your own pick from your bag, and your shots go to your Looper.</p>
              <ul className="link-player__terms">
                <li>Their sim can read your bag and club numbers, and save your shots to your account.</li>
                <li>It can&apos;t see anything else: not your rounds, settings or email.</li>
                <li>You can stop it anytime, here or under Players.</li>
              </ul>
              <h2>Which one is you in GSPro?</h2>
              {view.players.length > 0 ? (
                <div className="link-player__choices">
                  {view.players.map((player) => (
                    <label key={player.id} className={choice === player.id ? 'is-picked' : ''}>
                      <input type="radio" name="gspro-player" checked={choice === player.id} onChange={() => { setChoice(player.id); setTypedName(''); setTyping(false) }} />
                      {player.name}
                    </label>
                  ))}
                </div>
              ) : null}
              {view.players.length > 0 && !typing ? (
                <button type="button" className="link-player__escape" onClick={() => { setTyping(true); setChoice(null) }}>My name isn&apos;t listed</button>
              ) : (
                <div className="link-player__warn">
                  <strong>Type your GSPro player name exactly.</strong>
                  <span>It has to be the same name GSPro shows in its player box on that sim, letter for letter. If it&apos;s different, Looper can&apos;t tell which shots are yours: you get no picks and your shots aren&apos;t saved.</span>
                  <input type="text" value={typedName} maxLength={60} autoCapitalize="words" placeholder="Name in GSPro"
                    onChange={(event) => { setTypedName(event.target.value); if (event.target.value.trim()) setChoice(null) }} />
                  <span>Tip: play one shot on that sim first and your name will be in the list.</span>
                </div>
              )}
              <div className="link-player__actions">
                <button type="button" className="is-quiet" onClick={() => setState('declined')}>Not now</button>
                <button type="button" disabled={(!choice && !typedName.trim()) || state === 'saving'} onClick={() => void allow()}>
                  {state === 'saving' ? 'Allowing…' : !choice && typedName.trim() ? `Allow as “${typedName.trim()}”` : 'Allow'}
                </button>
              </div>
            </>
          ) : null}
          {state === 'done' ? <p className="link-player__done">Done. Your turns on that sim now use your bag.</p> : null}
          {state === 'declined' ? <p>Nothing was shared.</p> : null}
        </section>
      ) : null}

      <section className="link-player__card">
        <h2>Players</h2>
        {links == null ? <p>Loading…</p> : null}
        {links && playingOn.length === 0 && onMySim.length === 0 ? <p>Nobody yet.</p> : null}
        <p className="link-player__small">Players are added on Start a Round, on the sim&apos;s computer. They stay added for every round there.</p>
        {playingOn.length > 0 ? (
          <>
            <span className="link-player__label">Sims you play on</span>
            {playingOn.map((link) => (
              <div key={link.id} className="link-player__row">
                <span>As {link.name}</span>
                <button type="button" onClick={() => { void endPlayerLink(link.id).then(refreshLinks).catch(() => undefined) }}>Stop</button>
              </div>
            ))}
          </>
        ) : null}
        {onMySim.length > 0 ? (
          <>
            <span className="link-player__label">Players on your sim</span>
            {onMySim.map((link) => (
              <div key={link.id} className="link-player__row">
                <span>{link.name}</span>
                <button type="button" onClick={() => { void endPlayerLink(link.id).then(refreshLinks).catch(() => undefined) }}>Remove</button>
              </div>
            ))}
          </>
        ) : null}
      </section>
    </main>
  )
}
