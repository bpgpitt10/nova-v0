/**
 * Multiplayer Live Caddie, phase 1 (plan: project doc multiplayer-plan-2026-12-02): with others in
 * the round, Looper follows its own player's ball and pauses while someone else is up.
 *
 * What GSPro's round file gives (saved putts of two shared-sim rounds, 18 Nov 2026):
 * - every record names its player (PlayerName, UserGuid; each profile has its own id);
 * - GlobalShotNumber and HoleShot count each player's own shots, so they can't order shots across
 *   players. Before this, "the latest shot" was whoever's counter was highest, which is why a
 *   two-player round got a pick on each tee shot and nothing after (Coach, 1 Dec).
 *
 * Whose turn: GSPro's CurrentShot (the shot about to be hit). By its player when it names one;
 * otherwise by where it starts (a ball only one player has there). On a tee every ball starts on
 * the same spot, so without a name it stays unknown there.
 *
 * Solo (one player in the round) changes nothing: `multiplayerView` returns null.
 */
import { decideRound, type PlayerClaims } from '../lib/gsproPlayers'
import { holedMarkIsReal } from './holeFinished'

export type RecordLike = {
  PlayerName?: unknown
  UserGuid?: unknown
  Hole?: unknown
  HoleShot?: unknown
  GlobalShotNumber?: unknown
  StartingPOS?: unknown
  EndingPOS?: unknown
  DistanceToPin?: unknown
  StartingSurface?: unknown
  activeShot?: { sd?: { isHoled?: unknown; isGimme?: unknown } | null } | null
}

export type RoundPlayerKey = Readonly<{ key: string; name: string | null; guid: string | null }>

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null
const num = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(n) ? n : null
}
const point = (value: unknown): { x: number; z: number } | null => {
  if (!value || typeof value !== 'object') return null
  const v = value as { x?: unknown; z?: unknown }
  const x = num(v.x)
  const z = num(v.z)
  return x == null || z == null ? null : { x, z }
}

const EMPTY_GUID = /^[0-]*$/

/** The same player key as saved rounds use (browserGsproCourseArchive.gsproPlayerOf). */
export const playerKeyOf = (record: Pick<RecordLike, 'PlayerName' | 'UserGuid'>): RoundPlayerKey => {
  const rawGuid = text(record.UserGuid)
  const guid = rawGuid && !EMPTY_GUID.test(rawGuid) ? rawGuid.toLowerCase() : null
  const name = text(record.PlayerName)
  return { key: guid ?? (name ? `name:${name.toLowerCase()}` : 'unknown'), name, guid }
}

export type LivePlayer = Readonly<{
  key: string
  name: string | null
  /** This browser's Looper player (claimed in gspro_players). */
  host: boolean
  /** GSPro's next shot is theirs. */
  up: boolean
  /** Shots so far this round. */
  shots: number
  /** The hole of their latest shot (from 1, as Live Caddie counts), and yards to the pin after it (null before their first shot). */
  lastHole?: number | null
  distanceYds?: number | null
  /** Strokes on each hole they've finished (holes from 1), for honors on the next tee. */
  holeScores?: Readonly<Record<number, number>>
  /** Where their tee shot on each hole sits in the round file (the file is in the order shots were hit). */
  teeOrder?: Readonly<Record<number, number>>
  /** A linked Looper player (phase 2): their account, whose bag their picks come from. */
  linkedUserId?: string | null
}>

export type MultiplayerView = Readonly<{
  players: LivePlayer[]
  /** The host's GSPro player keys; empty while Looper doesn't know which player is this account. */
  hostKeys: ReadonlySet<string>
  /** host: the host is up; other: someone else is; unknown: can't tell (Looper keeps showing the pick). */
  turn: 'host' | 'other' | 'unknown'
  upKey: string | null
  /** Nobody in the round is known to be this account: ask "Which one is you?". */
  askWhichPlayer: boolean
  /** 'log': whose turn came from GSPro's Player.log (exact). 'order': golf's order, from where the balls lie. */
  turnSource?: 'log' | 'order'
  /** A linked player is up (phase 2): Looper caddies their ball, from their bag. Null: the host's ball. */
  followKey?: string | null
  /** GSPro players the Start a Round lineup doesn't have (a name that doesn't match): the lineup is off. */
  lineupStrays?: readonly string[]
  /** The newest shot in the round file, whoever hit it (Start a Round's hold on hole 1 ends with it). */
  newestShotId?: string | null
}>

const SAME_SPOT_M = 0.75
const YARDS_PER_METRE = 1.0936133

/** Whose shot GSPro's CurrentShot is: by name, else by a starting spot only one player's ball is on. */
export const currentShotPlayer = (current: RecordLike | null, records: readonly RecordLike[]): string | null => {
  if (!current) return null
  const named = playerKeyOf(current)
  if (named.key !== 'unknown') return named.key
  const start = point(current.StartingPOS)
  const hole = num(current.Hole)
  if (!start || hole == null) return null
  const lastByPlayer = new Map<string, RecordLike>()
  for (const record of records) {
    if (num(record.Hole) !== hole) continue
    const key = playerKeyOf(record).key
    const known = lastByPlayer.get(key)
    if (!known || (num(record.HoleShot) ?? 0) >= (num(known.HoleShot) ?? 0)) lastByPlayer.set(key, record)
  }
  const at = [...lastByPlayer.entries()].filter(([, record]) => {
    const end = point(record.EndingPOS)
    return end != null && Math.hypot(end.x - start.x, end.z - start.z) <= SAME_SPOT_M
  })
  return at.length === 1 ? at[0][0] : null
}

/**
 * Who is in this round and whose turn it is, or null when one player (solo: nothing changes).
 * `records`: this round's shot records; `claims`: this account's GSPro player verdicts.
 */
export const multiplayerView = (
  records: readonly RecordLike[],
  current: RecordLike | null,
  claims: PlayerClaims,
  /** This round's gimme distance, when GSPro's log has said it. */
  gimmeM: number | null = null,
): MultiplayerView | null => {
  const counts = new Map<string, { key: RoundPlayerKey; shots: number }>()
  // Each player's latest shot (GSPro counts each player's own shots): its hole and where it finished.
  const latest = new Map<string, { order: number; hole: number | null; yds: number | null }>()
  const byHole = new Map<string, Map<number, { strokes: number; holed: boolean; tee: number | null; leftM: number | null; previousLeftM: number | null }>>()
  records.forEach((record, index) => {
    const key = playerKeyOf(record).key
    const hole0 = num(record.Hole)
    const holeShot = num(record.HoleShot)
    if (key === 'unknown' || hole0 == null || holeShot == null) return
    const holes = byHole.get(key) ?? new Map()
    const entry = holes.get(hole0 + 1) ?? { strokes: 0, holed: false, tee: null, leftM: null, previousLeftM: null }
    if (holeShot >= entry.strokes) {
      // A re-hit is the same stroke: the ball before it is still the one it was hit from.
      if (holeShot > entry.strokes) entry.previousLeftM = entry.leftM
      entry.strokes = holeShot
      const metres = num(record.DistanceToPin)
      const sd = record.activeShot?.sd
      const inTheHole = sd?.isHoled === true || sd?.isGimme === true
      entry.leftM = metres
      entry.holed = metres != null && (metres < 0.3 || (inTheHole && holedMarkIsReal({
        leftM: metres, previousLeftM: entry.previousLeftM, fromSurface: num(record.StartingSurface), gimmeM,
      })))
    }
    if (holeShot === 1 && entry.tee == null) entry.tee = index
    holes.set(hole0 + 1, entry)
    byHole.set(key, holes)
  })
  const finishedScores = (key: string): Record<number, number> => {
    const holes = byHole.get(key)
    if (!holes) return {}
    const last = Math.max(...holes.keys())
    const out: Record<number, number> = {}
    holes.forEach((entry, hole) => { if (hole < last || entry.holed) out[hole] = entry.strokes })
    return out
  }
  const teeOrderOf = (key: string): Record<number, number> => {
    const out: Record<number, number> = {}
    byHole.get(key)?.forEach((entry, hole) => { if (entry.tee != null) out[hole] = entry.tee })
    return out
  }
  for (const record of records) {
    const key = playerKeyOf(record)
    if (key.key === 'unknown') continue
    const known = counts.get(key.key)
    if (known) {
      known.shots += 1
      if (!known.key.name && key.name) counts.set(key.key, { key, shots: known.shots })
    } else counts.set(key.key, { key, shots: 1 })
    const order = num(record.GlobalShotNumber) ?? (num(record.Hole) ?? 0) * 100 + (num(record.HoleShot) ?? 0)
    const metres = num(record.DistanceToPin)
    if (order >= (latest.get(key.key)?.order ?? -Infinity)) {
      // Hole is zero-based in GSPro's file; Live Caddie's holes start at 1.
      const hole = num(record.Hole)
      latest.set(key.key, { order, hole: hole == null ? null : hole + 1, yds: metres == null ? null : metres * YARDS_PER_METRE })
    }
  }
  // Someone with no shot yet can be up (the second player's first tee shot): count them too.
  const currentKey = current ? playerKeyOf(current) : null
  if (currentKey && currentKey.key !== 'unknown' && !counts.has(currentKey.key)) {
    counts.set(currentKey.key, { key: currentKey, shots: 0 })
  }
  if (counts.size === 0) return null
  if (counts.size === 1) {
    // One player so far. Solo, unless this account knows its own GSPro players and this isn't one
    // of them: then someone else is playing first on this sim, and Looper waits for its player
    // (the first tee, before the second player's first shot).
    const [only] = counts.values()
    const claimedKeys = [...claims.entries()].filter(([, claim]) => claim.verdict === 'mine')
    const isMine = claimedKeys.some(([key]) => key === only.key.key || (only.key.name && key === `name:${only.key.name.toLowerCase()}`))
    if (claimedKeys.length === 0 || isMine) return null
    return {
      players: [{
        key: only.key.key, name: only.key.name, shots: only.shots, host: false, up: true,
        lastHole: latest.get(only.key.key)?.hole ?? null, distanceYds: latest.get(only.key.key)?.yds ?? null,
      }],
      hostKeys: new Set(claimedKeys.map(([key]) => key)),
      turn: 'other',
      upKey: only.key.key,
      askWhichPlayer: false,
    }
  }

  const roundPlayers = [...counts.values()].map(({ key, shots }) => ({ ...key, shots }))
  const decision = decideRound(roundPlayers, claims)
  const hostKeys = decision.kind === 'mine'
    ? new Set([...decision.keys].filter((key) => key !== 'unknown' && counts.has(key)))
    : new Set<string>()
  // decideRound claims a lone player on a fresh account; with two or more it never does, so an
  // empty set here means nobody in the round is known to be this account.
  const upKey = currentShotPlayer(current, records)
  const turn = hostKeys.size === 0 || upKey == null ? 'unknown' : hostKeys.has(upKey) ? 'host' : 'other'
  return {
    players: roundPlayers.map((player) => ({
      key: player.key, name: player.name, shots: player.shots, host: hostKeys.has(player.key), up: player.key === upKey,
      lastHole: latest.get(player.key)?.hole ?? null, distanceYds: latest.get(player.key)?.yds ?? null,
      holeScores: finishedScores(player.key), teeOrder: teeOrderOf(player.key),
    })),
    hostKeys,
    turn,
    upKey,
    askWhichPlayer: hostKeys.size === 0,
  }
}

/** The host's records only (their ball), when Looper knows who the host is; otherwise all of them. */
export const hostRecords = <T extends RecordLike>(records: readonly T[], view: MultiplayerView | null): T[] =>
  !view || view.hostKeys.size === 0 ? [...records] : records.filter((record) => view.hostKeys.has(playerKeyOf(record).key))

/** What GSPro's player box says about whose turn it is (see turnFromPlayerBox). */
export type BoxTurn = Readonly<{ kind: 'player'; key: string }> | Readonly<{ kind: 'not-you' }>

const sameYards = (a: number, b: number) => Math.abs(a - b) <= Math.max(3, 0.02 * Math.max(a, b))

/**
 * Whose turn it is by GSPro's player box ("Miranda · 333.7 yd · Tee"): the box always shows whoever is
 * up, but the round file only says so when its next shot names a player, and not at all before a
 * player's first shot (Brian, 9 Dec: Miranda on the tee while Looper showed his shot 2).
 * `boxYds`: the box's distance to the pin. `ownYds`: this account's ball (used when the file holds
 * only one player). Null when the box can't tell.
 */
export const turnFromPlayerBox = (
  view: MultiplayerView | null,
  boxYds: number,
  holeNumber: number,
  ownYds: number | null,
): BoxTurn | null => {
  if (!view) {
    if (ownYds == null) return null
    return sameYards(boxYds, ownYds) ? null : { kind: 'not-you' }
  }
  const onHole = view.players.filter((player) => player.lastHole === holeNumber && player.distanceYds != null && player.distanceYds > 1)
  const matches = onHole.filter((player) => sameYards(boxYds, player.distanceYds!))
  if (matches.length === 1) return { kind: 'player', key: matches[0].key }
  if (matches.length > 1) return null
  // Nobody's ball on this hole is that far out: the one player still on the tee.
  const onTee = view.players.filter((player) => player.lastHole == null || player.lastHole < holeNumber)
  if (onTee.length === 1 && onHole.every((player) => boxYds > player.distanceYds! + 3)) return { kind: 'player', key: onTee[0].key }
  if (ownYds != null && !sameYards(boxYds, ownYds)) return { kind: 'not-you' }
  return null
}

/**
 * Who tees off first on `holeNumber`, by honors (Brian, 9 Dec): the lowest score on the hole before
 * goes first; a tie keeps the order they teed off in on that hole, back to the first tee, where the
 * order is who hit first. Only when every player has finished the hole before and nobody has teed off
 * on this one yet (then all balls sit on the same tee and the player box's distance can't tell them
 * apart). After that GSPro's "farthest away goes next" is read from the player box. Null when it
 * can't say.
 */
export const honorsUp = (view: MultiplayerView | null, holeNumber: number): string | null => {
  if (!view || view.players.length < 2) return null
  if (view.players.some((player) => player.teeOrder?.[holeNumber] != null)) return null
  if (holeNumber <= 1) return null
  return honorsOrder(view, holeNumber)?.[0] ?? null
}

/** Player keys in the order they tee off on `holeNumber` (honors, ties by the order on the hole before), or null. */
export const honorsOrder = (view: MultiplayerView | null, holeNumber: number): string[] | null => {
  if (!view || view.players.length < 2) return null
  const players = view.players
  if (holeNumber > 1 && players.some((player) => player.holeScores?.[holeNumber - 1] == null)) return null
  const orderOn = (hole: number): string[] => {
    if (hole <= 1) {
      const teed = players.filter((player) => player.teeOrder?.[1] != null)
      if (teed.length !== players.length) return []
      return [...teed].sort((a, b) => a.teeOrder![1] - b.teeOrder![1]).map((player) => player.key)
    }
    if (players.some((player) => player.holeScores?.[hole - 1] == null)) return []
    const before = orderOn(hole - 1)
    if (before.length !== players.length) return []
    return [...players]
      .sort((a, b) => a.holeScores![hole - 1] - b.holeScores![hole - 1] || before.indexOf(a.key) - before.indexOf(b.key))
      .map((player) => player.key)
  }
  const order = orderOn(holeNumber)
  return order.length === players.length ? order : null
}

/**
 * Linked players (phase 2) marked on the view, and whose ball Looper follows: a linked player who is up,
 * else the host's. `linked`: this sim's linked players by GSPro player id (cloud/playerLinks).
 */
export const withLinkedPlayers = (
  view: MultiplayerView,
  linked: ReadonlyMap<string, Readonly<{ userId: string; name: string }>>,
  /** Who the page says is up (a tapped pill, the player box), when that differs from the view. */
  upKeyHint: string | null = null,
): MultiplayerView => {
  if (linked.size === 0) return view
  const players = view.players.map((player) => {
    const link = linked.get(player.key) ?? (player.name ? linked.get(`name:${player.name.toLowerCase()}`) : undefined)
    return link && !player.host ? { ...player, linkedUserId: link.userId, name: player.name ?? link.name } : player
  })
  const up = players.find((player) => player.key === (upKeyHint ?? view.upKey))
  return { ...view, players, followKey: up?.linkedUserId ? up.key : null }
}

// Who the Live Caddie page says is up (a tapped pill or the player box), good until the next shot by
// anyone: `shots` is the round's shot count when it was said.
let upHint: { key: string; shots: number; by?: string } | null = null
let upHintVersion = 0
export const setUpPlayerHint = (hint: { key: string; shots: number; by?: string } | null) => {
  if (hint?.key === upHint?.key && hint?.shots === upHint?.shots) return
  upHint = hint
  upHintVersion += 1
}
export const upPlayerHintVersion = () => upHintVersion
export const upPlayerHintFor = (view: MultiplayerView): string | null => {
  const shots = view.players.reduce((sum, player) => sum + player.shots, 0)
  return upHint && upHint.shots === shots ? upHint.key : null
}
/** The same, with what the page went by (a tap, the player box): for the turn trail. */
export const upPlayerSaid = (view: MultiplayerView): { key: string; by: string } | null => {
  const key = upPlayerHintFor(view)
  return key == null ? null : { key, by: upHint?.by ?? 'page' }
}

/** The view the ball is built from: the followed linked player's, as if they were the host. */
export const followedView = (view: MultiplayerView): MultiplayerView =>
  view.followKey ? { ...view, hostKeys: new Set([view.followKey]), turn: 'host' } : view

/**
 * The lineup set on Start a Round (roundLineup), laid over what GSPro's file shows. GSPro names nobody
 * until they have hit, and tees off the round's first hole in the order its players were added: so
 * until everyone has teed off, the first lineup player without a shot is up. After that the view is
 * GSPro's own (the log decides turns). A file player the lineup doesn't know means the lineup is wrong:
 * it is left out of it.
 */
export const withLineup = (
  view: MultiplayerView | null,
  records: readonly RecordLike[],
  lineup: ReadonlyArray<Readonly<{ kind: 'you' | 'linked' | 'guest'; name: string; gsproPlayerId?: string }>>,
  claims: PlayerClaims,
): MultiplayerView | null => {
  if (lineup.length < 2) return view
  const mine = [...claims.entries()].filter(([, claim]) => claim.verdict === 'mine').map(([key]) => key)
  const isMine = (key: string, name: string | null) => mine.includes(key) || (name != null && mine.includes(`name:${name.toLowerCase()}`))
  // The file's players: the view's, or (one player or none so far) straight from the records.
  let filePlayers: LivePlayer[]
  if (view) filePlayers = view.players
  else {
    const seen = new Map<string, LivePlayer>()
    records.forEach((record) => {
      const key = playerKeyOf(record)
      if (key.key === 'unknown') return
      const hole = num(record.Hole)
      const metres = num(record.DistanceToPin)
      const prior = seen.get(key.key)
      seen.set(key.key, {
        key: key.key, name: key.name ?? prior?.name ?? null, host: isMine(key.key, key.name), up: false,
        shots: (prior?.shots ?? 0) + 1,
        lastHole: hole == null ? prior?.lastHole ?? null : hole + 1,
        distanceYds: metres == null ? prior?.distanceYds ?? null : metres * YARDS_PER_METRE,
      })
    })
    filePlayers = [...seen.values()]
  }
  const same = (a: string | null | undefined, b: string) => a != null && a.trim().toLowerCase() === b.trim().toLowerCase()
  const used = new Set<string>()
  const lined = lineup.map((entry): LivePlayer => {
    const found = filePlayers.find((player) => !used.has(player.key) && (
      entry.kind === 'you' ? player.host
        : entry.kind === 'linked'
          ? player.key === entry.gsproPlayerId || entry.gsproPlayerId === `name:${(player.name ?? '').toLowerCase()}` || same(player.name, entry.name)
          : !player.host && same(player.name, entry.name)))
    if (found) { used.add(found.key); return found }
    const key = entry.kind === 'you' ? mine[0] ?? 'lineup:you'
      : entry.kind === 'linked' ? entry.gsproPlayerId ?? `name:${entry.name.trim().toLowerCase()}`
        : `name:${entry.name.trim().toLowerCase()}`
    return { key, name: entry.kind === 'you' ? null : entry.name, host: entry.kind === 'you', up: false, shots: 0, lastHole: null, distanceYds: null }
  })
  const strays = filePlayers.filter((player) => !used.has(player.key))
  if (strays.length > 0) return view ? { ...view, lineupStrays: strays.map((player) => player.name ?? 'A player') } : view
  const holes = new Set(records.map((record) => num(record.Hole)).filter((hole) => hole != null))
  const teeing = holes.size <= 1 && lined.every((player) => player.shots <= 1) && lined.some((player) => player.shots === 0)
  if (!teeing) return view
  const up = lined.find((player) => player.shots === 0)!
  const hostKeys = new Set([...(view?.hostKeys ?? mine), ...lined.filter((player) => player.host).map((player) => player.key)])
  return {
    players: lined.map((player) => ({ ...player, up: player.key === up.key })),
    hostKeys,
    turn: up.host ? 'host' : 'other',
    upKey: up.key,
    askWhichPlayer: false,
    turnSource: 'log',
  }
}

/**
 * Whose turn by golf's order, when GSPro's log doesn't say: still to tee off (honors), then farthest from
 * the hole. The file has every ball's hole and distance the moment it stops, so nobody waits on a read of
 * the screen (a tester's first two-player round, 23 Dec). The player box can still say otherwise.
 * `knowsEveryone`: a lineup was set, so nobody unseen is still to hit on the first tee.
 */
export const withGolfOrder = (view: MultiplayerView, knowsEveryone: boolean): MultiplayerView => {
  if (view.turn !== 'unknown' || view.upKey != null || view.players.length < 2) return view
  if (!knowsEveryone && view.players.every((player) => player.shots <= 1)) return view
  const hole = Math.max(...view.players.map((player) => player.lastHole ?? 0))
  if (hole < 1) return view
  const holed = (player: LivePlayer) => player.holeScores?.[hole] != null
  const onTee = view.players.filter((player) => player.lastHole !== hole)
  let up: string | null
  if (onTee.length === 1) up = onTee[0].key
  else if (onTee.length > 1) up = honorsOrder(view, hole)?.find((key) => onTee.some((player) => player.key === key)) ?? null
  else if (view.players.every(holed)) up = honorsOrder(view, hole + 1)?.[0] ?? null
  else {
    const playing = view.players.filter((player) => !holed(player))
    up = playing.some((player) => player.distanceYds == null) ? null
      : playing.reduce((far, player) => (player.distanceYds! > far.distanceYds! ? player : far)).key
  }
  if (up == null) return view
  return {
    ...view, upKey: up, turnSource: 'order',
    turn: view.hostKeys.size === 0 ? 'unknown' : view.hostKeys.has(up) ? 'host' : 'other',
    players: view.players.map((player) => ({ ...player, up: player.key === up })),
  }
}

/**
 * What a tap or a player-box read holds for: until anyone hits, or GSPro says someone else is up. It must
 * not change with whose ball is on screen: it did (the followed ball's shot and hole were in it), so
 * following the other player ended the very read that said to follow them, and Live Caddie went back and
 * forth between the two (a tester's first hole, 23 Dec).
 */
export const turnKeyOf = (view: MultiplayerView | null, holeNumber: number, latestShotKey: string | null): string => (
  view ? `${view.newestShotId ?? '-'}|${view.players.reduce((sum, player) => sum + player.shots, 0)}|${view.upKey ?? '-'}`
    : `${holeNumber}|-|${latestShotKey ?? '-'}|0`)
