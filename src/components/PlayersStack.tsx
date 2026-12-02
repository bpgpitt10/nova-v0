import type { CSSProperties } from 'react'
import type { TurnPlayer } from '../liveCaddie/turnPlayers'
import './PlayersStack.css'

type Props = Readonly<{
  players: readonly TurnPlayer[]
  upId: string
  /** Tapping a player says it's their turn (when Looper guessed wrong). */
  onPick: (id: string) => void
}>

/** Whose turn it is: a fixed-order stack, the player hitting big and filled in their color. */
export default function PlayersStack({ players, upId, onPick }: Props) {
  return (
    <div className="live-players-stack" role="group" aria-label="Whose turn">
      {players.map((player) => {
        const up = player.id === upId
        const tag = player.kind === 'you' ? 'you' : player.kind === 'guest' ? 'guest' : null
        return (
          <button
            key={player.id}
            type="button"
            className={`live-player-pill${up ? ' up' : ''}`}
            style={{ '--player-color': player.color } as CSSProperties}
            aria-pressed={up}
            title={up ? `${player.name} is hitting` : `It's ${player.name}'s turn`}
            onClick={() => onPick(player.id)}
          >
            <i aria-hidden="true" />
            <span>{player.name}</span>
            {up && tag ? <small>{tag}</small> : null}
          </button>
        )
      })}
    </div>
  )
}
