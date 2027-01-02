/**
 * What Pureplay sent for the player's own round, kept in their account beside the shots read out of it
 * (Brian, 1 Jan 2027: "We store everything in the cloud"). If Looper read something wrong, the round can
 * be put right from the cloud instead of from the sim PC.
 *
 * Only this player's data goes: anyone else in the round hasn't approved Looper (Pureplay's terms 3.5), so
 * their names, shots and scores are taken out here, before anything leaves the PC.
 */
type Json = Record<string, unknown>
const obj = (value: unknown): Json | null => (value && typeof value === 'object' && !Array.isArray(value) ? value as Json : null)

/** Nothing a round is read from: device state, on-screen replays, wagers, and can-I-swing-now flags. */
const NOT_THE_ROUND = /^(launch_monitor\.|replay\.|wagers\.|shot\.ready_changed$|phase\.changed$)/
const SECTIONS_LEFT_OUT = ['launchMonitor', 'readiness', 'wagers'] as const
/** Lists with one entry a player. */
const PER_PLAYER_LISTS = ['players', 'scorecard', 'results', 'standings'] as const

/** The message with only this player's data in it, or null when it isn't kept. */
export const pureplayRawFrame = (frame: unknown, playerId: number): Json | null => {
  const message = obj(frame)
  const event = typeof message?.event === 'string' ? message.event : null
  if (!message || message.type !== 'event' || !event || NOT_THE_ROUND.test(event)) return null
  const data = obj(message.data)
  if (!data) return message
  const about = data.playerId ?? obj(data.player)?.playerId ?? obj(data.current)?.playerId
  if (typeof about === 'number' && about !== playerId) return null
  const kept: Json = { ...data }
  if (event === 'state.snapshot') {
    SECTIONS_LEFT_OUT.forEach((section) => { delete kept[section] })
    for (const section of ['shot', 'ruling'] as const) {
      const whose = obj(kept[section])?.playerId
      if (typeof whose === 'number' && whose !== playerId) kept[section] = null
    }
  }
  PER_PLAYER_LISTS.forEach((list) => {
    const entries = kept[list]
    if (Array.isArray(entries)) kept[list] = entries.filter((entry) => obj(entry)?.playerId === playerId)
  })
  // Team names can be people's names.
  const settings = obj(kept.settings)
  if (settings?.teams) kept.settings = { ...settings, teams: null }
  if (kept.teams) kept.teams = null
  return { ...message, data: kept }
}

/** Where a round's messages sit in the companion's file, and how far they have been saved. */
export type PureplayRawRange = { storeId: string; from: number; to: number; sent: number }

export const noteRawRange = (
  ranges: Record<string, PureplayRawRange>, matchId: string | null, storeId: string, seq: number,
): Record<string, PureplayRawRange> => {
  if (!matchId) return ranges
  const before = ranges[matchId]
  return {
    ...ranges,
    [matchId]: before && before.storeId === storeId
      ? { ...before, to: Math.max(before.to, seq) }
      : { storeId, from: seq, to: seq, sent: seq - 1 },
  }
}
