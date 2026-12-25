import { getCurrentLooperUser, getSupabaseClient } from '../cloud/supabaseClient'
import type { ShotVerdict } from './shotCheck'

/**
 * The phone over the rack and the screen at the sim talk to each other here: the phone says what it
 * sees, the screen sends back "that was wrong" and "you missed one". Both are signed in to the same
 * Looper account. Messages are passed along live and not stored; they carry club names, no pictures.
 */

export type RackLogLine = { n: number; at: string; club: string; what: 'out' | 'back' | 'missed'; guess?: boolean; wrong?: boolean; sent?: string; shot?: ShotVerdict }
export type RackState = {
  status: 'watching' | 'busy' | 'lost' | 'stopped' | 'learning'
  inHand: string | null
  guessed: boolean
  alsoOut: string[]
  clubs: number
  log: RackLogLine[]
  /** While Looper is learning the clubs: which one it's on and what it's waiting for. */
  teach?: { club: string; phase: 'steady' | 'pull' | 'putBack'; n: number; of: number; blocked: boolean } | null
  /** Clubs Looper could barely see leave. Tape behind them helps. */
  weak?: string[]
}
export type RackCommand = { do: 'wrong'; n: number } | { do: 'missed' } | { do: 'skip'; tucked: boolean } | { do: 'teach'; clubs: 'weak' | 'all' }
  /** The sim's computer saw a shot and checked it against the club the camera called. */
  | { do: 'shot'; shot: ShotVerdict }

type Channel = {
  on(kind: 'broadcast', filter: { event: string }, heard: (message: { payload: unknown }) => void): Channel
  subscribe(status?: (state: string) => void): Channel
  send(message: { type: 'broadcast'; event: string; payload: unknown }): Promise<unknown>
}
type Realtime = { channel(name: string, options?: unknown): Channel; removeChannel(channel: Channel): Promise<unknown> }

export type RackLink = { send(event: 'state' | 'command', payload: RackState | RackCommand): void; close(): void }

/** `hear` gets the other side's messages. `joined` says whether the line is up. */
export async function openRackLink(
  hear: { state?: (s: RackState) => void; command?: (c: RackCommand) => void },
  joined?: (up: boolean) => void,
): Promise<RackLink> {
  const client = (await getSupabaseClient()) as unknown as Realtime
  const user = await getCurrentLooperUser()
  if (!user) throw new Error('Sign in to Looper first.')
  const channel = client.channel(`club-rack:${user.id}`, { config: { broadcast: { self: false } } })
  channel
    .on('broadcast', { event: 'state' }, (m) => hear.state?.(m.payload as RackState))
    .on('broadcast', { event: 'command' }, (m) => hear.command?.(m.payload as RackCommand))
    .subscribe((state) => joined?.(state === 'SUBSCRIBED'))
  return {
    send: (event, payload) => { void channel.send({ type: 'broadcast', event, payload }).catch(() => undefined) },
    close: () => { void client.removeChannel(channel).catch(() => undefined) },
  }
}
