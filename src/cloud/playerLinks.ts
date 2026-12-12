import { getCurrentLooperUser, getSupabaseClient } from './supabaseClient'

/**
 * Linked players (multiplayer phase 2, claude/multiplayer-plan-2026-12-02.md). A Looper player lets a
 * host add them to rounds on the host's sim, once: a code on the sim, approved on their own phone.
 * While the link is active the host's browser reads what their picks are worked out from and saves
 * their shots to their account (supabase/migrations/20261209_player_links.sql). Either side can end it.
 */

export type PlayerLink = Readonly<{
  id: string
  hostUserId: string
  playerUserId: string
  /** Which GSPro player on the host's sim they are. */
  gsproPlayerId: string
  name: string
  createdAt: string
  /** Seen from this account: 'host' (they play on my sim) or 'player' (I can be added on their sim). */
  role: 'host' | 'player'
}>

export type LinkedPlayer = Readonly<{ userId: string; name: string; linkId: string }>

type LinkRow = {
  id: string
  host_user_id: string
  player_user_id: string
  gspro_player_id: string
  gspro_player_name: string | null
  display_name: string | null
  created_at: string
}

export const PLAYER_LINKS_EVENT = 'looper:player-links-changed'
const CACHE_KEY = 'looper:player-links:v1'

let cache: { userId: string; links: PlayerLink[] } | null = null
let linksVersion = 0
/** Changes when the links do, so the live round rebuilds. */
export const playerLinksVersion = () => linksVersion

const announce = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(PLAYER_LINKS_EVENT))
}

const readLocal = (): { userId: string; links: PlayerLink[] } | null => {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(CACHE_KEY)
    return raw ? JSON.parse(raw) as { userId: string; links: PlayerLink[] } : null
  } catch {
    return null
  }
}

const writeLocal = (value: { userId: string; links: PlayerLink[] }) => {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(value)) } catch { /* best effort */ }
}

export const toPlayerLink = (row: LinkRow, me: string): PlayerLink => ({
  id: row.id,
  hostUserId: row.host_user_id,
  playerUserId: row.player_user_id,
  gsproPlayerId: row.gspro_player_id,
  name: row.display_name || row.gspro_player_name || 'Player',
  createdAt: row.created_at,
  role: row.host_user_id === me ? 'host' : 'player',
})

/** Active links on both sides, from the cloud (cached for the live round). */
export const loadPlayerLinks = async (): Promise<PlayerLink[]> => {
  const user = await getCurrentLooperUser()
  if (!user) return []
  const client = await getSupabaseClient()
  const result = await client.from<LinkRow[]>('player_links')
    .select('id, host_user_id, player_user_id, gspro_player_id, gspro_player_name, display_name, created_at')
    .is('ended_at', null)
  if (result.error) throw new Error(result.error.message)
  const links = (result.data ?? []).map((row) => toPlayerLink(row, user.id))
  const changed = JSON.stringify(cache?.links ?? null) !== JSON.stringify(links) || cache?.userId !== user.id
  cache = { userId: user.id, links }
  if (changed) {
    linksVersion += 1
    writeLocal(cache)
    announce()
  }
  return links
}

/** Players who play on this account's sim, by GSPro player id (sync, for the live round). */
export const cachedLinkedPlayers = (hostUserId: string | null): ReadonlyMap<string, LinkedPlayer> => {
  const source = cache ?? readLocal()
  if (!hostUserId || !source || source.userId !== hostUserId) return new Map()
  return new Map(source.links
    .filter((link) => link.role === 'host')
    .map((link) => [link.gsproPlayerId, { userId: link.playerUserId, name: link.name, linkId: link.id }]))
}

/** The link for a GSPro player in a round: by GSPro's id, else by name (a link made before they had hit). */
export const linkedPlayerFor = (
  linked: ReadonlyMap<string, LinkedPlayer>,
  player: Readonly<{ key: string; name: string | null }>,
): LinkedPlayer | null =>
  linked.get(player.key) ?? (player.name ? linked.get(`name:${player.name.trim().toLowerCase()}`) : undefined) ?? null

/** A ten-minute code for the sim's screen. `players`: GSPro players in the current round. */
export const createPlayerLinkCode = async (hostName: string, players: ReadonlyArray<{ id: string; name: string }>) => {
  const client = await getSupabaseClient()
  const result = await client.rpc<string>('create_player_link_code', { p_host_name: hostName, p_gspro_players: players })
  if (result.error || !result.data) throw new Error(result.error?.message ?? 'No code.')
  return result.data
}

export type LinkCodeView = Readonly<{
  hostName: string
  players: ReadonlyArray<{ id: string; name: string }>
  expired: boolean
  own: boolean
}>

/** What a code says, for the approval screen on the player's phone. Null: no such code. */
export const peekPlayerLinkCode = async (code: string): Promise<LinkCodeView | null> => {
  const client = await getSupabaseClient()
  const result = await client.rpc<Array<{ host_name: string | null; gspro_players: unknown; expired: boolean; own: boolean }>>(
    'peek_player_link_code', { p_code: code })
  if (result.error) throw new Error(result.error.message)
  const row = result.data?.[0]
  if (!row) return null
  const players = Array.isArray(row.gspro_players)
    ? (row.gspro_players as Array<{ id?: unknown; name?: unknown }>)
      .filter((p) => typeof p?.id === 'string' && p.id.length > 0)
      .map((p) => ({ id: p.id as string, name: typeof p.name === 'string' && p.name ? p.name : 'Player' }))
    : []
  return { hostName: row.host_name || 'Someone', players, expired: row.expired, own: row.own }
}

export const claimPlayerLink = async (code: string, player: { id: string; name: string }) => {
  const client = await getSupabaseClient()
  const result = await client.rpc<string>('claim_player_link',
    { p_code: code, p_gspro_player_id: player.id, p_gspro_player_name: player.name })
  if (result.error) throw new Error(result.error.message)
  await loadPlayerLinks().catch(() => undefined)
}

/**
 * A link made from a typed GSPro name, locked to the GSPro profile the first time that name plays on
 * the sim (its id from GSPro's round file). False when it can't be (already bound, or that profile is
 * another link's).
 */
export const bindPlayerLink = async (linkId: string, gsproPlayerId: string) => {
  const client = await getSupabaseClient()
  const result = await client.rpc<boolean>('bind_player_link', { p_link_id: linkId, p_gspro_player_id: gsproPlayerId })
  if (result.error) throw new Error(result.error.message)
  if (result.data) await loadPlayerLinks().catch(() => undefined)
  return result.data === true
}

/** A link found by its typed name whose GSPro profile is now known: the id to lock it to. */
export const profileToBind = (
  linked: ReadonlyMap<string, LinkedPlayer>,
  player: Readonly<{ key: string; name: string | null }>,
): { link: LinkedPlayer; gsproPlayerId: string } | null => {
  if (player.key.startsWith('name:') || player.key === 'unknown' || linked.has(player.key)) return null
  const link = linkedPlayerFor(linked, player)
  return link ? { link, gsproPlayerId: player.key } : null
}

export const endPlayerLink = async (linkId: string) => {
  const client = await getSupabaseClient()
  const result = await client.rpc<null>('end_player_link', { p_link_id: linkId })
  if (result.error) throw new Error(result.error.message)
  await loadPlayerLinks().catch(() => undefined)
}

/** The link a code opens on a phone. */
export const playerLinkUrl = (code: string) =>
  `${typeof window === 'undefined' ? 'https://thelooper.golf' : window.location.origin}/link/${encodeURIComponent(code)}`

/** Tests only. */
export const __setPlayerLinksForTests = (userId: string, links: PlayerLink[]) => { cache = { userId, links } }
