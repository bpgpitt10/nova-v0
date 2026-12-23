import type { CSSProperties } from 'react'
import type { TurnPlayer } from '../liveCaddie/turnPlayers'
import './PlayersStack.css'

type Props = Readonly<{
  players: readonly TurnPlayer[]
  upId: string | null
  /** Tapping a player says it's their turn (when Looper guessed wrong), or, asking, that it's you. */
  onPick: (id: string) => void
  /** Looper doesn't know which player is this account yet: "Which one is you?". */
  ask?: boolean
}>

/** Whose turn it is: a fixed-order stack, the player hitting big and filled in their color. */
export default function PlayersStack({ players, upId, onPick, ask = false }: Props) {
  return (
    <div className={`live-players-stack${ask ? ' is-asking' : ''}`} role="group" aria-label={ask ? 'Which one is you?' : 'Whose turn'}>
      {ask ? <span className="live-players-ask">Which one is you?</span> : null}
      {players.map((player) => {
        const up = player.id === upId
        return (
          <button
            key={player.id}
            type="button"
            className={`live-player-pill${up ? ' up' : ''}`}
            style={{ '--player-color': player.color } as CSSProperties}
            aria-pressed={up}
            title={ask ? `I'm ${player.name}` : up ? `${player.name} is hitting` : `It's ${player.name}'s turn`}
            onClick={() => onPick(player.id)}
          >
            <i aria-hidden="true" />
            <span>{player.name}</span>
          </button>
        )
      })}
    </div>
  )
}
