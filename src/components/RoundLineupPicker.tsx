import { useEffect, useState } from 'react'
import { loadPlayerLinks, PLAYER_LINKS_EVENT, type PlayerLink } from '../cloud/playerLinks'
import { lastLineup, type LineupPlayer } from '../liveCaddie/roundLineup'
import { otherPlayersOnThisSim } from '../lib/gsproPlayers'
import AddPlayerPanel from './AddPlayerPanel'
import './RoundLineupPicker.css'

const YOU: LineupPlayer = { kind: 'you', name: 'You' }

/**
 * Start a Round: who's playing, in GSPro's order (Brian, 9 Dec). The only place players are added.
 * Looper players already on this sim are one tap; a new one scans a code once; anyone else is a guest
 * (Looper waits on their turns). The order matters on the first tee only: GSPro tees off in the order
 * its players were added.
 */
export default function RoundLineupPicker({ value, onChange }: Readonly<{
  value: readonly LineupPlayer[]
  onChange: (players: LineupPlayer[]) => void
}>) {
  const [links, setLinks] = useState<PlayerLink[]>([])
  const [guest, setGuest] = useState('')
  const [adding, setAdding] = useState(false)
  // GSPro profiles this sim has seen: suggestions for a guest's name, so it matches GSPro's.
  const [knownNames, setKnownNames] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    void otherPlayersOnThisSim().then((all) => { if (alive) setKnownNames([...new Set(all.map((player) => player.name))]) }).catch(() => undefined)
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    const read = () => { void loadPlayerLinks().then((all) => { if (alive) setLinks(all.filter((link) => link.role === 'host')) }).catch(() => undefined) }
    read()
    window.addEventListener(PLAYER_LINKS_EVENT, read)
    return () => { alive = false; window.removeEventListener(PLAYER_LINKS_EVENT, read) }
  }, [])

  const players = value.length > 0 ? [...value] : [YOU]
  const others = players.length > 1
  const inLineup = (link: PlayerLink) => players.some((player) => player.kind === 'linked' && player.gsproPlayerId === link.gsproPlayerId)
  const move = (index: number, by: number) => {
    const next = [...players]
    const [player] = next.splice(index, 1)
    next.splice(index + by, 0, player)
    onChange(next)
  }
  const addGuest = () => {
    const name = guest.trim()
    if (!name) return
    onChange([...players, { kind: 'guest', name }])
    setGuest('')
  }
  const previous = lastLineup()
  const canReuse = !others && previous.length > 1

  return (
    <section className="round-lineup" aria-label="Who's playing">
      <span className="round-setup-label">Who&apos;s playing?</span>
      {others ? <p className="round-lineup__hint">Put everyone in the same order as in GSPro. That&apos;s the order on the first tee.</p> : null}
      <ol className="round-lineup__list">
        {players.map((player, index) => (
          <li key={`${player.kind}:${player.gsproPlayerId ?? player.name}`} className={`is-${player.kind}`}>
            <span className="round-lineup__name">{player.name}</span>
            <span className="round-lineup__kind">{player.kind === 'you' ? 'your bag' : player.kind === 'linked' ? 'their Looper bag' : 'guest, no picks'}</span>
            {others ? (
              <span className="round-lineup__moves">
                <button type="button" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
                <button type="button" aria-label="Move down" disabled={index === players.length - 1} onClick={() => move(index, 1)}>↓</button>
                {player.kind !== 'you' ? <button type="button" aria-label={`Remove ${player.name}`} onClick={() => onChange(players.filter((_, at) => at !== index))}>✕</button> : null}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      <div className="round-lineup__add">
        {canReuse ? (
          <button type="button" onClick={() => onChange(previous.filter((player) => player.kind !== 'linked'
            || links.some((link) => link.gsproPlayerId === player.gsproPlayerId)))}>
            Same group as last time
          </button>
        ) : null}
        {links.filter((link) => !inLineup(link)).map((link) => (
          <button key={link.id} type="button" onClick={() => onChange([...players, { kind: 'linked', name: link.name, gsproPlayerId: link.gsproPlayerId }])}>
            + {link.name}
          </button>
        ))}
        <button type="button" onClick={() => setAdding(true)}>+ New Looper player</button>
        <span className="round-lineup__guest">
          <datalist id="round-lineup-known">{knownNames.map((name) => <option key={name} value={name} />)}</datalist>
          <input type="text" list="round-lineup-known" placeholder="Guest's GSPro name" value={guest} maxLength={60}
            onChange={(event) => setGuest(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addGuest() } }} />
          <button type="button" disabled={!guest.trim()} onClick={addGuest}>+ Guest</button>
        </span>
      </div>
      {guest.trim() && !knownNames.some((name) => name.toLowerCase() === guest.trim().toLowerCase()) ? (
        <p className="round-lineup__hint is-warn">This sim hasn&apos;t seen that name. It must match the name in GSPro exactly, or Looper can&apos;t follow the turns on the first tee.</p>
      ) : null}
      {adding ? <AddPlayerPanel roundPlayers={[]} onClose={() => setAdding(false)} /> : null}
    </section>
  )
}
