import { clubForNumber, type VoiceCommand } from '../liveCaddie/voiceCommands'

/** What a voice command does on the Practice Range (Brian, 26 Dec). */
export type RangeVoiceStep =
  | { do: 'club'; club: string }
  | { do: 'delete' | 'perfect' | 'mishit' | 'undo' }
  | { do: 'nothing'; say: string }

/**
 * "Looper, lob wedge" switches the club; "delete", "felt perfect" and "mishit" are for the last shot hit.
 * Everything else belongs to Live Caddie and does nothing here. `bag`: the player's clubs, longest first.
 */
export const rangeVoiceStep = (
  command: Pick<VoiceCommand, 'action' | 'club' | 'number' | 'direction' | 'mark' | 'arm' | 'shot'>,
  bag: readonly string[],
  selected: string,
): RangeVoiceStep => {
  if (command.action === 'shot') {
    return command.mark === 'delete' || command.mark === 'perfect' || command.mark === 'mishit' || command.mark === 'undo'
      ? { do: command.mark } : { do: 'nothing', say: "Didn't catch that" }
  }
  if (command.action === 'arm') {
    if (command.club) return bag.includes(command.club) ? { do: 'club', club: command.club } : { do: 'nothing', say: `${command.club} isn't in your bag` }
    if (typeof command.number === 'number') {
      const { club, choices } = clubForNumber(bag, command.number)
      if (club) return { do: 'club', club }
      return { do: 'nothing', say: choices.length ? `Say which: ${choices.join(' or ')}` : `No ${command.number} in your bag` }
    }
  }
  if (command.action === 'club-step') {
    const at = bag.indexOf(selected)
    const next = at < 0 ? undefined : bag[at + (command.direction === 'up' ? -1 : 1)]
    return next ? { do: 'club', club: next } : { do: 'nothing', say: `No club ${command.direction} from ${selected}` }
  }
  return { do: 'nothing', say: 'Say a club, delete, perfect or mishit' }
}
