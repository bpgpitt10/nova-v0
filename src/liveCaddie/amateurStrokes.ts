/**
 * How many more strokes an amateur takes to finish a hole than a tour player, from a given
 * distance and lie (2 Dec 2026).
 *
 * The engine values what is left after a shot with PGA Tour tables (Broadie 2012). Nobody
 * publishes an amateur version of that table, so this ESTIMATES one from the spread model the
 * starting bag already uses:
 *
 *   play a plain hole from every distance with a player of this handicap (how far they hit it,
 *   how wide, how often they mishit, how close they chip, how they putt) and count the strokes.
 *
 * Only the DIFFERENCE from the same hole played at tour level is used, added to the tour table,
 * so the trusted tour numbers keep their shape and the model supplies the handicap part.
 *
 * What it does and doesn't do (measured 2 Dec):
 * - It raises every value (about 0.8 strokes for a 15), most from 100 yd and out, less around
 *   the green. Being farther back costs an amateur a little more than a tour player, not a lot
 *   more: 130 yd to 190 yd is 0.25 strokes on tour and about the same here.
 * - So it moves few picks: on the built-in courses with a 15-handicap starting bag, 14 of 371
 *   (Driver on 8 more par 4 and 5 tees). It did not change the Big Met and True Blue lay-up spots.
 * - Estimates, not measurements. A round on a 6,640-yd course comes out near 71 at tour level,
 *   77 scratch, 89 for a 10, 95 for a 15, 101 for a 20 (tools/test-amateur-strokes.mjs).
 * - Players on the sim score much closer to tour than their handicaps say (about a third of
 *   this model's gap in Looper's first 830 finished holes), so at full strength this is harsher
 *   than sim golf is. Each player's own rounds should replace it as they pile up.
 */

export type AmateurLie = 'fairway' | 'rough' | 'sand' | 'recovery'

/** The handicap at which this model equals the tour tables. */
export const TOUR_LEVEL_HANDICAP = -5
const MIN_HANDICAP = TOUR_LEVEL_HANDICAP
const MAX_HANDICAP = 36

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

// ---- The player (same shapes as lib/quickBag.ts's starting bag).
const lateralFraction = (h: number) => 0.04 + 0.0017 * h
const carryFraction = (h: number) => 0.033 + 0.0013 * h
const mishitRate = (h: number) => clamp(0.06 + 0.0075 * h, 0.04, 0.35)
/** The longest shot in the bag, tee to rest: about 285 yd on tour, 270 scratch, 225 for a 15. */
const longestShotYds = (h: number) => 270 - 3 * h
/**
 * Every shot valued here is the NEXT shot, so it is played off the ground, not a tee. Longer
 * clubs off the turf are wider per yard. Set so that, at tour level, the plain hole comes out
 * close to the tour table itself.
 */
const SPREAD_NEAR = 1.25
const SPREAD_FAR = 2.1
const spreadFactor = (shotYds: number) => SPREAD_NEAR + (SPREAD_FAR - SPREAD_NEAR) * clamp((shotYds - 60) / 200, 0, 1)

// ---- The plain hole.
const GREEN_RADIUS_YDS = 12
const FAIRWAY_HALF_WIDTH_YDS = 17
const SHORT_GAME_YDS = 35
const GRID_STEP_YDS = 5
const MAX_YDS = 620
const LIES: readonly AmateurLie[] = ['fairway', 'rough', 'sand', 'recovery']

/** Extra putts per handicap stroke above tour level, by first-putt distance in feet. */
const EXTRA_PUTTS_PER_STROKE: readonly (readonly [number, number])[] = [
  [1, 0], [3, 0.004], [5, 0.009], [8, 0.012], [15, 0.014], [20, 0.015], [30, 0.018], [40, 0.022], [60, 0.028], [100, 0.032],
]
/** Tour putts by distance in feet (the same public benchmark nextStateValue.ts uses), for the model's own hole. */
const TOUR_PUTTS: readonly (readonly [number, number])[] = [
  [1, 1.001], [3, 1.053], [5, 1.256], [8, 1.515], [10, 1.626], [15, 1.784], [20, 1.878], [30, 1.984], [40, 2.058], [60, 2.211], [100, 2.382],
]

const lookup = (x: number, table: readonly (readonly [number, number])[]) => {
  if (x <= table[0][0]) return table[0][1]
  for (let i = 1; i < table.length; i += 1) {
    if (x <= table[i][0]) {
      const [x0, y0] = table[i - 1]
      const [x1, y1] = table[i]
      return y0 + (y1 - y0) * ((x - x0) / (x1 - x0))
    }
  }
  return table[table.length - 1][1]
}

/** How many more putts than a tour player, from this many feet. */
export const amateurExtraPutts = (handicap: number, feet: number) =>
  Math.max(0, clamp(handicap, MIN_HANDICAP, MAX_HANDICAP) - TOUR_LEVEL_HANDICAP) * lookup(Math.max(0, feet), EXTRA_PUTTS_PER_STROKE)

const putts = (h: number, feet: number) => lookup(feet, TOUR_PUTTS) + amateurExtraPutts(h, feet)

// Three-point and five-point stand-ins for a bell curve (value in standard deviations, share).
const BELL_5: readonly (readonly [number, number])[] = [[-1.65, 0.1], [-0.72, 0.2], [0, 0.4], [0.72, 0.2], [1.65, 0.1]]
const HALF_BELL_3: readonly (readonly [number, number])[] = [[0.32, 0.4], [0.97, 0.4], [1.9, 0.2]]

type Table = Record<AmateurLie, Float64Array>

const buildTable = (h: number): Table => {
  const n = Math.floor(MAX_YDS / GRID_STEP_YDS) + 1
  const table: Table = { fairway: new Float64Array(n), rough: new Float64Array(n), sand: new Float64Array(n), recovery: new Float64Array(n) }
  // A first guess that rises with distance; the sweeps below replace it.
  for (const lie of LIES) for (let i = 0; i < n; i += 1) table[lie][i] = 2 + (i * GRID_STEP_YDS) / 150 + (lie === 'recovery' ? 1 : lie === 'fairway' ? 0 : 0.3)
  const at = (lie: AmateurLie, yds: number) => {
    const x = clamp(yds, 0, MAX_YDS) / GRID_STEP_YDS
    const i = Math.min(n - 2, Math.floor(x))
    return table[lie][i] + (table[lie][i + 1] - table[lie][i]) * (x - i)
  }
  const level = h - TOUR_LEVEL_HANDICAP
  const miss = mishitRate(h)
  const longest = longestShotYds(h)

  /** A chip or pitch: usually onto the green and then putts; sometimes fluffed and still off it. */
  const shortGame = (lie: AmateurLie, yds: number) => {
    const lieHarder = lie === 'fairway' ? 1 : lie === 'rough' ? 1.3 : lie === 'sand' ? 1.7 : 2.2
    const fluff = clamp(miss * 0.55 * lieHarder, 0, 0.6)
    const leaveYds = 0.4 + yds * (0.085 + 0.0055 * level) * lieHarder
    let strokes = 0
    for (const [z, share] of HALF_BELL_3) strokes += share * putts(h, clamp(leaveYds * (0.45 + z * 0.85), 0.3, 30) * 3)
    const stillOff = at(lie === 'recovery' ? 'rough' : lie, Math.max(4, yds * 0.6))
    return 1 + (1 - fluff) * strokes + fluff * stillOff
  }

  /** Where a ball that missed the green by this much, this far off line, ends up. */
  const afterGoingForIt = (leftYds: number) => {
    if (leftYds <= GREEN_RADIUS_YDS) return putts(h, Math.max(1, leftYds) * 3)
    if (leftYds <= 40) return 0.3 * at('fairway', leftYds) + 0.5 * at('rough', leftYds) + 0.2 * at('sand', leftYds)
    return 0.15 * at('fairway', leftYds) + 0.67 * at('rough', leftYds) + 0.18 * at('recovery', leftYds)
  }
  /** Where a shot that wasn't trying to reach the green ends up, by how far off line it went. */
  const afterAdvancing = (leftYds: number, offlineYds: number) => {
    if (offlineYds <= FAIRWAY_HALF_WIDTH_YDS) return at('fairway', leftYds)
    if (offlineYds <= 42) return 0.84 * at('rough', leftYds) + 0.06 * at('sand', leftYds) + 0.1 * at('recovery', leftYds)
    // Well wide: trees, or a penalty and a drop.
    return 0.45 * at('rough', leftYds) + 0.43 * at('recovery', leftYds) + 0.12 * (1 + at('rough', leftYds))
  }

  const fullShot = (lie: AmateurLie, yds: number) => {
    if (lie === 'recovery') {
      // Punch back into play: most get out, some stay in.
      const out = Math.min(yds, 95)
      const stay = clamp(0.1 + 0.01 * level, 0.1, 0.45)
      const left = Math.max(0, yds - out)
      const landed = left <= GREEN_RADIUS_YDS ? afterGoingForIt(Math.max(6, left + 8)) : 0.6 * at('fairway', left) + 0.4 * at('rough', left)
      return 1 + (1 - stay) * landed + stay * at('recovery', Math.max(SHORT_GAME_YDS, yds - 15))
    }
    const reach = longest * (lie === 'fairway' ? 0.93 : lie === 'rough' ? 0.84 : 0.72)
    const shot = Math.min(yds, reach)
    const goingForIt = shot >= yds - 0.5
    const wider = lie === 'fairway' ? 1 : lie === 'rough' ? 1.25 : 1.5
    // A part swing is never as exact as its length suggests: a floor on both spreads.
    const longSd = Math.max(carryFraction(h) * shot * spreadFactor(shot), 2.5 + 0.12 * level) * wider
    const sideSd = Math.max(lateralFraction(h) * shot * spreadFactor(shot), 2 + 0.1 * level) * wider
    // Anything that finishes near the green is a green or a greenside lie, whether or not the
    // shot was trying to get there, so the value doesn't jump where the green comes into reach.
    const land = (carried: number, offline: number) => {
      const left = Math.hypot(yds - carried, offline)
      return goingForIt || left <= 40 ? afterGoingForIt(left) : afterAdvancing(left, offline)
    }
    let good = 0
    for (const [zLong, shareLong] of BELL_5) for (const [zSide, shareSide] of HALF_BELL_3) good += shareLong * shareSide * land(shot + zLong * longSd, zSide * sideSd)
    let poor = 0
    for (const [loss, shareLoss] of [[0.12, 0.75], [0.25, 0.25]] as const) {
      for (const [zSide, shareSide] of HALF_BELL_3) poor += shareLoss * shareSide * land(shot * (1 - loss), zSide * sideSd * 1.8)
    }
    return 1 + (1 - miss) * good + miss * poor
  }

  for (let sweep = 0; sweep < 5; sweep += 1) {
    for (let i = 0; i < n; i += 1) {
      const yds = i * GRID_STEP_YDS
      for (const lie of LIES) {
        // Chips below 30 yd, full swings above 45, and a blend between so there is no step.
        const full = clamp((yds - 30) / 15, 0, 1)
        table[lie][i] = (full < 1 ? (1 - full) * shortGame(lie, Math.max(2, yds)) : 0) + (full > 0 ? full * fullShot(lie, Math.max(yds, SHORT_GAME_YDS)) : 0)
      }
    }
  }
  return table
}

const tables = new Map<number, Table>()
const tableFor = (handicap: number) => {
  // To the nearest stroke: finer than the estimate deserves.
  const key = Math.round(clamp(handicap, MIN_HANDICAP, MAX_HANDICAP))
  let table = tables.get(key)
  if (!table) {
    table = buildTable(key)
    tables.set(key, table)
  }
  return table
}

const readTable = (table: Table, lie: AmateurLie, yds: number) => {
  const x = clamp(yds, 0, MAX_YDS) / GRID_STEP_YDS
  const i = Math.min(table[lie].length - 2, Math.floor(x))
  return table[lie][i] + (table[lie][i + 1] - table[lie][i]) * (x - i)
}

/** The model's own strokes to finish, for checking it against published amateur numbers. */
export const modeledStrokesToFinish = (handicap: number, lie: AmateurLie, distanceYds: number) =>
  readTable(tableFor(handicap), lie, distanceYds)

const extras = new Map<number, Table>()
/** Extra strokes over tour level on the grid, smoothed along distance so no small steps are left to chase. */
const extraFor = (handicap: number) => {
  const key = Math.round(clamp(handicap, MIN_HANDICAP, MAX_HANDICAP))
  let extra = extras.get(key)
  if (extra) return extra
  const player = tableFor(key)
  const tour = tableFor(TOUR_LEVEL_HANDICAP)
  const build = (lie: AmateurLie) => {
    const raw = player[lie].map((value, i) => Math.max(0, value - tour[lie][i]))
    const out = new Float64Array(raw.length)
    const kernel = [1, 2, 3, 2, 1]
    for (let i = 0; i < raw.length; i += 1) {
      let sum = 0
      let weight = 0
      kernel.forEach((k, j) => {
        const at = i + j - 2
        if (at < 0 || at >= raw.length) return
        sum += raw[at] * k
        weight += k
      })
      out[i] = sum / weight
    }
    return out
  }
  extra = { fairway: build('fairway'), rough: build('rough'), sand: build('sand'), recovery: build('recovery') }
  extras.set(key, extra)
  return extra
}

/**
 * Strokes to add to the tour table for a player of this handicap, from this lie and distance.
 * Zero at tour level; never negative.
 */
export const amateurExtraStrokes = (handicap: number, lie: AmateurLie, distanceYds: number) => {
  if (!Number.isFinite(handicap) || !Number.isFinite(distanceYds)) return 0
  if (handicap <= TOUR_LEVEL_HANDICAP) return 0
  return readTable(extraFor(handicap), lie, distanceYds)
}
