import { useEffect, useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'
import {
  createPlayerLinkCode,
  endPlayerLink,
  loadPlayerLinks,
  playerLinkUrl,
  PLAYER_LINKS_EVENT,
  type PlayerLink,
} from '../cloud/playerLinks'
import { myGsproPlayerNames, otherPlayersOnThisSim } from '../lib/gsproPlayers'
import { LooperNoticeModal } from './LooperNoticeModal'
import './AddPlayerPanel.css'

/**
 * "Add a player" on the sim (multiplayer phase 2). Shows a ten-minute code and a QR code; the player
 * opens it on their own phone, signs in to their own Looper, says which GSPro player is them and allows
 * it. From then on their turns show their pick from their bag, and their shots go to their account.
 * `roundPlayers`: GSPro players in the current round (id and name), offered on the phone.
 */
export default function AddPlayerPanel({ roundPlayers, onClose }: Readonly<{
  roundPlayers: ReadonlyArray<{ id: string; name: string }>
  onClose: () => void
}>) {
  const [code, setCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [links, setLinks] = useState<PlayerLink[]>([])
  const [startedAt] = useState(() => Date.now())
  // The round's players when the panel opened: one code per opening.
  const [offered] = useState(() => [...roundPlayers])
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const hostName = (await myGsproPlayerNames().catch(() => []))[0] ?? 'Your host'
        // Their phone lists the GSPro profiles this sim knows (this round's, or everyone who has played
        // here), so they tap their own instead of typing it. Not ones already linked.
        const known = offered.length > 0 ? offered : await otherPlayersOnThisSim().catch(() => [])
        const taken = new Set((await loadPlayerLinks().catch(() => [])).filter((link) => link.role === 'host').map((link) => link.gsproPlayerId))
        const made = await createPlayerLinkCode(hostName, known.filter((player) => !taken.has(player.id)).slice(0, 30))
        if (alive) setCode(made)
      } catch (reason) {
        if (alive) setError(reason instanceof Error ? reason.message : 'Could not make a code.')
      }
    })()
    return () => { alive = false }
  }, [offered])

  // Watch for the approval (and keep the list of players on this sim fresh).
  useEffect(() => {
    let alive = true
    const read = () => { void loadPlayerLinks().then((all) => { if (alive) setLinks(all.filter((link) => link.role === 'host')) }).catch(() => undefined) }
    read()
    const timer = window.setInterval(() => { read(); setNow(Date.now()) }, 3000)
    window.addEventListener(PLAYER_LINKS_EVENT, read)
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener(PLAYER_LINKS_EVENT, read) }
  }, [])

  const url = code ? playerLinkUrl(code) : null
  const qrSvg = useMemo(() => {
    if (!url) return null
    const qr = qrcode(0, 'M')
    qr.addData(url)
    qr.make()
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  }, [url])
  const minutesLeft = Math.max(0, 10 - Math.floor((now - startedAt) / 60000))
  const newest = links.find((link) => Date.parse(link.createdAt) >= startedAt - 5000)

  return (
    <LooperNoticeModal title="Add a player" onClose={onClose} action="Done">
      {newest ? (
        <p className="add-player__done"><strong>{newest.name}</strong> is linked. Their turns show their pick from their bag, and their shots go to their Looper.</p>
      ) : error ? (
        <p className="add-player__error">{error}</p>
      ) : (
        <>
          <p>On their phone, scan this or open <strong>{url ? url.replace(/^https?:\/\//, '') : '…'}</strong>, sign in to their Looper and allow it.</p>
          <div className="add-player__code">
            {/* qrcode-generator builds the SVG from the URL alone: no outside content. */}
            {qrSvg ? <div className="add-player__qr" dangerouslySetInnerHTML={{ __html: qrSvg }} /> : <div className="add-player__qr is-empty" />}
            <div>
              <span className="add-player__label">Code</span>
              <strong className="add-player__value">{code ?? '······'}</strong>
              <span className="add-player__small">{minutesLeft > 0 ? `Works for ${minutesLeft} more minute${minutesLeft === 1 ? '' : 's'}` : 'Expired: close and open again'}</span>
            </div>
          </div>
          <p className="add-player__small">They allow your sim to read their bag and club numbers and save their shots to their account. Nothing else of theirs. Either of you can stop it anytime.</p>
        </>
      )}
      {links.length > 0 ? (
        <div className="add-player__list">
          <span className="add-player__label">Players on your sim</span>
          {links.map((link) => (
            <div key={link.id} className="add-player__row">
              <span>{link.name}</span>
              <button type="button" onClick={() => { void endPlayerLink(link.id).catch(() => undefined) }}>Remove</button>
            </div>
          ))}
        </div>
      ) : null}
    </LooperNoticeModal>
  )
}
