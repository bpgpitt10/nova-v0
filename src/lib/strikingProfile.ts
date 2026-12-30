import type { SavedSession, Shot } from '../types'
import { sortClubIds, type Club } from './bagConfig'
import { isShotSourceIncluded } from './historicalModel'
import { resolveShotVariantId, STOCK_SHOT_VARIANT_ID } from './shotVariants'

/**
 * The striking profile: how far each full swing finished from the player's own stock shot, and why.
 * (Design: claude/striking-page-design-2026-12-18.md. The full-swing version of the putting page.)
 *
 * Measured from the stock shot, never from a straight line ("no one hits it straight; it's about your norm").
 * Stock is the middle (median) of the club's swings: start direction, curve and carry.
 *
 *   Start     launch direction against stock
 *   Curve     curve in the air against stock
 *   Distance  carry against stock
 *
 * Each part is a replay: put that part back to stock and see how many yards of the miss go away, with shared
 * effects split evenly (Shapley). So the three always add up to the typical miss, and one can be negative.
 * They use the ball only, so any launch monitor works. Club data only says why, and is marked as a likely cause.
 */
export type StrikePart = 'start' | 'curve' | 'distance'
export const STRIKE_PARTS: readonly StrikePart[] = ['start', 'curve', 'distance']
export type StrikeCause = 'toe' | 'heel' | 'popup' | 'speed'
export type StrikeTier = 'on-target' | 'playable' | 'costly' | 'severe'
export const STRIKE_TIERS: readonly StrikeTier[] = ['on-target', 'playable', 'costly', 'severe']

/** Fewer swings than this can't say what a club's stock shot is. */
export const STRIKE_MIN_SWINGS = 8
/** On target off the tee: a fairway around the stock shot, yards either side and long or short (Brian, 18 Dec). */
export const FAIRWAY_HALF_WIDTH_YDS = 15
export const FAIRWAY_HALF_DEPTH_YDS = 20
/** On target with everything else: a green around the stock shot, as a share of carry (5% felt brutal). */
export const GREEN_CARRY_SHARE = 0.07
export const GREEN_MIN_YDS = 6
export const PLAYABLE_CARRY_SHARE = 0.1
export const COSTLY_CARRY_SHARE = 0.2
const TEE_CLUBS: ReadonlySet<string> = new Set(['Driver', 'Mini Driver', '2W', '3W'])

export const isFairwayClub = (club: string) => TEE_CLUBS.has(club)
export const greenRadiusYds = (carryYds: number) => Math.max(GREEN_MIN_YDS, carryYds * GREEN_CARRY_SHARE)

export type StockShape = Readonly<{ startDeg: number; curveShare: number; carryYds: number; startYds: number; curveYds: number }>

export type StrikeSwing = Readonly<{
  id: string
  sessionId: string
  capturedAt: string
  club: string
  carryYds: number
  /** Where it landed from the stock landing spot, yards: + right, + long. */
  sideYds: number
  longYds: number
  missYds: number
  parts: Readonly<Record<StrikePart, number>>
  mainPart: StrikePart
  tier: StrikeTier
  cause: StrikeCause | null
  /** Yards behind the curve (path, strike) and the distance (swing speed, contact), without direction. Null without club data. */
  curveWhy: Readonly<{ path: number; strike: number }> | null
  distanceWhy: Readonly<{ speed: number; contact: number }> | null
}>

/** How a part splits between its two reasons, yards of the typical miss. */
export type StrikeWhy = Readonly<{ first: { label: string; yds: number }; second: { label: string; yds: number }; swings: number }>

export type ClubStriking = Readonly<{
  club: string
  swings: readonly StrikeSwing[]
  stock: StockShape
  typicalMissYds: number
  parts: Readonly<Record<StrikePart, number>>
  why: Readonly<{ curve: StrikeWhy | null; distance: StrikeWhy | null }>
  onTarget: number
  /** Enough swings to trust the stock shot. */
  enough: boolean
}>

export type StrikingProfile = Readonly<{
  clubs: readonly ClubStriking[]
  /** Clubs with enough swings, all together. */
  bag: Readonly<{ swings: number; typicalMissYds: number; parts: Readonly<Record<StrikePart, number>>; onTarget: number }> | null
  sessions: number
}>

const DEG = Math.PI / 180
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const mean = (values: readonly number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0)

type Raw = Readonly<{
  shot: Shot
  sessionId: string
  startDeg: number
  /** Sideways yards of curve for each yard of carry. */
  curveShare: number
  carryYds: number
  faceToPathDeg: number | null
}>

/**
 * Face to path. Many sim-reader rows hold a copy of the path here (450 swings, 11 players), so it is worked out
 * from face and path when both are there.
 */
export const strikeFaceToPathDeg = (shot: Pick<Shot, 'clubPathDegrees' | 'faceToTargetDegrees' | 'faceToPathDegrees'>): number | null => {
  const path = shot.clubPathDegrees
  const face = shot.faceToTargetDegrees
  if (finite(face) && finite(path) && !(face === 0 && path === 0)) return face - path
  const given = shot.faceToPathDegrees
  return finite(given) && given !== 0 && given !== path ? given : null
}

const rawOf = (shot: Shot, sessionId: string): Raw | null => {
  const carryYds = shot.carryYards
  const startDeg = shot.horizontalLaunchAngleDegrees
  const side = shot.offlineYards
  if (!finite(carryYds) || carryYds < 20 || !finite(startDeg) || !finite(side)) return null
  if (Math.abs(startDeg) > 45 || Math.abs(side) > carryYds) return null
  return { shot, sessionId, startDeg, curveShare: (side - carryYds * Math.sin(startDeg * DEG)) / carryYds, carryYds, faceToPathDeg: strikeFaceToPathDeg(shot) }
}

type Ball = Readonly<{ startDeg: number; curveShare: number; carryYds: number }>
const landing = (ball: Ball) => ({
  side: ball.carryYds * (Math.sin(ball.startDeg * DEG) + ball.curveShare),
  long: ball.carryYds * Math.cos(ball.startDeg * DEG),
})

const ORDERS: readonly (readonly StrikePart[])[] = [
  ['start', 'curve', 'distance'], ['start', 'distance', 'curve'], ['curve', 'start', 'distance'],
  ['curve', 'distance', 'start'], ['distance', 'start', 'curve'], ['distance', 'curve', 'start'],
]

/** Yards of the miss each part is worth: the average saving from fixing it, over every order of fixing. */
const splitMiss = (ball: Ball, stock: Ball) => {
  const home = landing(stock)
  const missWith = (fixed: Readonly<Record<StrikePart, boolean>>) => {
    const spot = landing({
      startDeg: fixed.start ? stock.startDeg : ball.startDeg,
      curveShare: fixed.curve ? stock.curveShare : ball.curveShare,
      carryYds: fixed.distance ? stock.carryYds : ball.carryYds,
    })
    return Math.hypot(spot.side - home.side, spot.long - home.long)
  }
  const parts: Record<StrikePart, number> = { start: 0, curve: 0, distance: 0 }
  ORDERS.forEach((order) => {
    const fixed: Record<StrikePart, boolean> = { start: false, curve: false, distance: false }
    let before = missWith(fixed)
    order.forEach((part) => {
      fixed[part] = true
      const after = missWith(fixed)
      parts[part] += (before - after) / ORDERS.length
      before = after
    })
  })
  const spot = landing(ball)
  return { parts, side: spot.side - home.side, long: spot.long - home.long, miss: missWith({ start: false, curve: false, distance: false }) }
}

const tierOf = (club: string, side: number, long: number, stockCarry: number): StrikeTier => {
  const miss = Math.hypot(side, long)
  const onTarget = isFairwayClub(club)
    ? Math.abs(side) <= FAIRWAY_HALF_WIDTH_YDS && Math.abs(long) <= FAIRWAY_HALF_DEPTH_YDS
    : miss <= greenRadiusYds(stockCarry)
  if (onTarget) return 'on-target'
  return miss <= stockCarry * PLAYABLE_CARRY_SHARE ? 'playable' : miss <= stockCarry * COSTLY_CARRY_SHARE ? 'costly' : 'severe'
}

/** Curve (as a share of carry) for each degree the face is open to the path, from this club's own swings. */
const curvePerDegree = (raws: readonly Raw[], stockCurve: number, stockFace: number) => {
  const sum = raws.reduce((total, raw) => {
    if (raw.faceToPathDeg == null) return total
    const dx = raw.faceToPathDeg - stockFace
    return { xy: total.xy + dx * (raw.curveShare - stockCurve), xx: total.xx + dx * dx }
  }, { xy: 0, xx: 0 })
  return sum.xx > 0 ? Math.max(0, sum.xy / sum.xx) : 0
}

/** Carry changes a little faster than swing speed. */
const SPEED_POWER = 1.1

const partsOf = (swings: readonly StrikeSwing[]) =>
  Object.fromEntries(STRIKE_PARTS.map((part) => [part, mean(swings.map((swing) => swing.parts[part]))])) as Record<StrikePart, number>

const summarizeClub = (base: Pick<ClubStriking, 'club' | 'stock' | 'enough'>, swings: readonly StrikeSwing[]): ClubStriking => {
  const parts = partsOf(swings)
  const why = (part: number, a: string, first: readonly number[], b: string, second: readonly number[]): StrikeWhy | null => {
    const total = mean(first) + mean(second)
    if (!first.length || part <= 0 || !(total > 0)) return null
    const one = { label: a, yds: part * (mean(first) / total) }
    const two = { label: b, yds: part * (mean(second) / total) }
    return one.yds >= two.yds ? { first: one, second: two, swings: first.length } : { first: two, second: one, swings: first.length }
  }
  const curve = swings.flatMap((swing) => swing.curveWhy ?? [])
  const distance = swings.flatMap((swing) => swing.distanceWhy ?? [])
  return {
    ...base, swings, parts,
    typicalMissYds: mean(swings.map((swing) => swing.missYds)),
    why: {
      curve: why(parts.curve, 'Strike', curve.map((item) => item.strike), 'Face to path', curve.map((item) => item.path)),
      distance: why(parts.distance, 'Contact', distance.map((item) => item.contact), 'Swing speed', distance.map((item) => item.speed)),
    },
    onTarget: swings.filter((swing) => swing.tier === 'on-target').length,
  }
}

const buildClub = (club: string, raws: readonly Raw[], leftHanded: boolean): ClubStriking => {
  const startDeg = median(raws.map((raw) => raw.startDeg))
  const curveShare = median(raws.map((raw) => raw.curveShare))
  const carryYds = median(raws.map((raw) => raw.carryYds))
  const stock: StockShape = { startDeg, curveShare, carryYds, startYds: carryYds * Math.sin(startDeg * DEG), curveYds: carryYds * curveShare }
  const enough = raws.length >= STRIKE_MIN_SWINGS
  const stockOf = (values: readonly (number | null | undefined)[], least = -Infinity) => {
    const usable = values.filter((value): value is number => finite(value) && value > least)
    return usable.length >= STRIKE_MIN_SWINGS ? median(usable) : null
  }
  const stockFace = stockOf(raws.map((raw) => raw.faceToPathDeg))
  const stockSpeed = stockOf(raws.map((raw) => raw.shot.clubSpeed), 20)
  const stockSpin = stockOf(raws.map((raw) => raw.shot.totalSpinRpm), 200)
  const stockLaunch = stockOf(raws.map((raw) => raw.shot.verticalLaunchAngleDegrees))
  const perDegree = stockFace == null ? 0 : curvePerDegree(raws, curveShare, stockFace)

  const swings = raws.map((raw): StrikeSwing => {
    const split = splitMiss(raw, stock)
    const tier = tierOf(club, split.side, split.long, carryYds)
    const mainPart = STRIKE_PARTS.reduce((best, part) => (split.parts[part] > split.parts[best] ? part : best))
    let strike: number | null = null
    let curveWhy: StrikeSwing['curveWhy'] = null
    let distanceWhy: StrikeSwing['distanceWhy'] = null
    if (stockFace != null && raw.faceToPathDeg != null) {
      const fromPath = perDegree * (raw.faceToPathDeg - stockFace) * carryYds
      strike = (raw.curveShare - curveShare) * carryYds - fromPath
      curveWhy = { path: Math.abs(fromPath), strike: Math.abs(strike) }
    }
    const speed = raw.shot.clubSpeed
    let speedOff = 0
    if (stockSpeed != null && finite(speed) && speed > 20) {
      speedOff = speed / stockSpeed - 1
      const fromSpeed = carryYds * ((speed / stockSpeed) ** SPEED_POWER - 1)
      distanceWhy = { speed: Math.abs(fromSpeed), contact: Math.abs(raw.carryYds - carryYds - fromSpeed) }
    }
    const spinOff = stockSpin != null && finite(raw.shot.totalSpinRpm) ? raw.shot.totalSpinRpm / stockSpin - 1 : null
    const launchOff = stockLaunch != null && finite(raw.shot.verticalLaunchAngleDegrees) ? raw.shot.verticalLaunchAngleDegrees - stockLaunch : null
    // Off the toe draws and loses spin; off the heel fades and gains it.
    const drawYds = strike == null ? 0 : leftHanded ? strike : -strike
    const strikeNeeded = Math.max(5, carryYds * 0.04)
    const cause: StrikeCause | null = tier === 'on-target' || !enough ? null
      : split.long < -carryYds * 0.06 && launchOff != null && launchOff >= 4 && spinOff != null && spinOff >= 0.2 ? 'popup'
        : mainPart === 'distance' && Math.abs(speedOff) >= 0.07 && Math.sign(speedOff) === Math.sign(split.long) ? 'speed'
          : drawYds >= strikeNeeded && spinOff != null && spinOff < 0 ? 'toe'
            : drawYds <= -strikeNeeded && spinOff != null && spinOff > 0 ? 'heel' : null
    return {
      id: raw.shot.id, sessionId: raw.sessionId, capturedAt: raw.shot.capturedAt, club, carryYds: raw.carryYds,
      sideYds: split.side, longYds: split.long, missYds: split.miss, parts: split.parts, mainPart, tier, cause, curveWhy, distanceWhy,
    }
  })
  return summarizeClub({ club, stock, enough }, swings)
}

const summarizeBag = (clubs: readonly ClubStriking[], sessions: number): StrikingProfile => {
  const counted = clubs.filter((club) => club.enough).flatMap((club) => club.swings)
  return {
    clubs, sessions,
    bag: counted.length ? {
      swings: counted.length,
      typicalMissYds: mean(counted.map((swing) => swing.missYds)),
      parts: partsOf(counted),
      onTarget: counted.filter((swing) => swing.tier === 'on-target').length,
    } : null,
  }
}

/** Swings that count: Stock swings the player hasn't taken out. Mishits stay in; they are what the page is about. */
export const strikingShots = (session: SavedSession): Shot[] => (session.metadata?.includeInAnalysis === false ? [] : session.shots.filter((shot) =>
  isShotSourceIncluded(shot) && resolveShotVariantId(shot.shotVariantId) === STOCK_SHOT_VARIANT_ID && String(shot.club) !== 'Putter'))

export const buildStrikingProfile = (sessions: readonly SavedSession[], { leftHanded = false }: { leftHanded?: boolean } = {}): StrikingProfile => {
  const byClub = new Map<string, Raw[]>()
  const seen = new Set<string>()
  sessions.forEach((session) => strikingShots(session).forEach((shot) => {
    const raw = rawOf(shot, session.id)
    if (!raw) return
    seen.add(session.id)
    byClub.set(shot.club, [...(byClub.get(shot.club) ?? []), raw])
  }))
  return summarizeBag(sortClubIds([...byClub.keys()] as Club[]).map((club) => buildClub(club, byClub.get(club) as Raw[], leftHanded)), seen.size)
}

/** The same stock shots, only these sessions' swings: a new session is judged against the player's norm, not its own. */
export const strikingInSessions = (profile: StrikingProfile, sessionIds: ReadonlySet<string>): StrikingProfile =>
  summarizeBag(profile.clubs
    .map((club) => summarizeClub(club, club.swings.filter((swing) => sessionIds.has(swing.sessionId))))
    .filter((club) => club.swings.length > 0), sessionIds.size)
