import type { MulliganState, TakeBackShot } from '../adapters/gsproMulligan'
import './MulliganButton.css'

type Props = Readonly<{
  state: MulliganState | null | undefined
  /** With others in the round: whose shot it is. */
  showName?: boolean
  onTake: (shot: TakeBackShot) => void
  onUndo: (shot: TakeBackShot) => void
}>

/** Took a mulligan in GSPro? One tap puts the ball back; it waits there until the replay (Brian, 26 Dec). */
export default function MulliganButton({ state, showName = false, onTake, onUndo }: Props) {
  if (state?.taken) {
    const shot = state.taken
    return (
      <button type="button" className="live-mulligan is-taken" onClick={() => onUndo(shot)}>
        Mulligan: ball is back · <b>Undo</b>
      </button>
    )
  }
  if (!state?.newest) return null
  const shot = state.newest
  return (
    <button type="button" className="live-mulligan" onClick={() => onTake(shot)}>
      Mulligan{showName && shot.playerName ? `: ${shot.playerName}` : ''}
    </button>
  )
}
