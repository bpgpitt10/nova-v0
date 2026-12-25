/**
 * Which club is out of the rack, from a camera looking down at it.
 *
 * Plain image matching, no AI model: each club is a small patch of the setup photo, and every frame
 * looks for that patch near where the club sits. Four things make it hold up in a real sim room:
 *  - brightness-free colours (log ratios), because the projector changes the light all the time;
 *  - the whole view is lined up with the setup photo first, so a bumped tripod is fine;
 *  - nothing is decided until the view is clear, so an arm over the rack isn't a pulled club;
 *  - a club that comes back leaning differently is learned again where it now sits.
 */

/** Saved with every shared session, so a replay knows which rules made the calls. Bump on any change to them. */
export const DETECTOR_VERSION = '2026-12-24.2'

export type RackMark = {
  id: string
  /** Ellipse over the club's head, in pixels of the setup photo at working size. */
  cx: number
  cy: number
  /** Half length and half width. */
  a: number
  b: number
  /** Direction of the long side, radians. */
  angle: number
  /** Tucked behind another club: never matched, worked out from what else is still there. */
  hidden?: boolean
}

export type RgbaFrame = { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

export type RackEvent = { atMs: number; id: string; kind: 'out' | 'back'; guess: boolean; score: number }

export type RackStep = {
  events: RackEvent[]
  /** Why nothing is being decided right now, if so. */
  status: 'watching' | 'busy' | 'lost'
  out: string[]
  scores: Record<string, number>
  /** Nothing has moved near any club for half a second. */
  quiet: boolean
}

/** Frame size the matching works at: about 410,000 pixels whatever the camera's shape. */
export function workingSize(width: number, height: number): { width: number; height: number } {
  const s = Math.sqrt(410_000 / (width * height))
  return { width: Math.round(width * s), height: Math.round(height * s) }
}

type Features = { w: number; h: number; f: Float32Array }
/** Setup photo to frame: x' = p·x − q·y + tx, y' = q·x + p·y + ty. */
type Similarity = { p: number; q: number; tx: number; ty: number }

const LOG = new Float32Array(1024)
for (let i = 0; i < LOG.length; i += 1) LOG[i] = Math.log(i / 4 + 4)

export function features(frame: RgbaFrame): Features {
  const { width: w, height: h, data } = frame
  // Two passes of a 1-2-1 blur, 0..255 scaled by 4 so the log table can be indexed directly.
  const src = new Float32Array(w * h * 3)
  for (let i = 0, j = 0; j < src.length; i += 4, j += 3) {
    src[j] = data[i]; src[j + 1] = data[i + 1]; src[j + 2] = data[i + 2]
  }
  const tmp = new Float32Array(src.length)
  const row = w * 3
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 0; y < h; y += 1) {
      const o = y * row
      for (let x = 0; x < row; x += 1) {
        const l = x < 3 ? src[o + x] : src[o + x - 3]
        const r = x >= row - 3 ? src[o + x] : src[o + x + 3]
        tmp[o + x] = (l + 2 * src[o + x] + r) * 0.25
      }
    }
    for (let y = 0; y < h; y += 1) {
      const o = y * row
      const u = y === 0 ? o : o - row
      const d = y === h - 1 ? o : o + row
      for (let x = 0; x < row; x += 1) src[o + x] = (tmp[u + x] + 2 * tmp[o + x] + tmp[d + x]) * 0.25
    }
  }
  const f = new Float32Array(src.length)
  for (let j = 0; j < src.length; j += 3) {
    const r = LOG[(src[j] * 4) | 0]
    const g = LOG[(src[j + 1] * 4) | 0]
    const b = LOG[(src[j + 2] * 4) | 0]
    f[j] = (r + g + b) / 3
    f[j + 1] = 1.2 * (r - b)
    f[j + 2] = 1.2 * (g - r)
  }
  return { w, h, f }
}

const apply = (t: Similarity, x: number, y: number): [number, number] => [t.p * x - t.q * y + t.tx, t.q * x + t.p * y + t.ty]
const IDENTITY: Similarity = { p: 1, q: 0, tx: 0, ty: 0 }

const at = (img: Features, x: number, y: number): number => {
  const xi = x < 0 ? 0 : x >= img.w - 0.5 ? img.w - 1 : (x + 0.5) | 0
  const yi = y < 0 ? 0 : y >= img.h - 0.5 ? img.h - 1 : (y + 0.5) | 0
  return (yi * img.w + xi) * 3
}

/** Points inside an ellipse, about `target` of them, relative to its centre. */
function ellipsePoints(a: number, b: number, angle: number, target: number): Float32Array {
  const step = Math.max(1, Math.sqrt((Math.PI * a * b) / target))
  const c = Math.cos(angle), s = Math.sin(angle)
  const pts: number[] = []
  for (let v = -b; v <= b; v += step) {
    for (let u = -a; u <= a; u += step) {
      if ((u / a) ** 2 + (v / b) ** 2 <= 1) pts.push(u * c - v * s, u * s + v * c)
    }
  }
  return Float32Array.from(pts)
}

type Patch = { pts: Float32Array; vals: Float32Array; mean: number[]; norm: number }

function learnPatch(img: Features, t: Similarity, cx: number, cy: number, pts: Float32Array): Patch {
  const n = pts.length / 2
  const vals = new Float32Array(n * 3)
  const mean = [0, 0, 0]
  for (let i = 0; i < n; i += 1) {
    const [x, y] = apply(t, cx + pts[2 * i], cy + pts[2 * i + 1])
    const o = at(img, x, y)
    for (let k = 0; k < 3; k += 1) { vals[3 * i + k] = img.f[o + k]; mean[k] += img.f[o + k] / n }
  }
  let norm = 0
  for (let i = 0; i < vals.length; i += 1) { vals[i] -= mean[i % 3]; norm += vals[i] * vals[i] }
  return { pts, vals, mean, norm: Math.sqrt(norm) || 1e-6 }
}

/** How alike the patch and the frame are at one place, −1 to 1. */
function matchPatch(img: Features, t: Similarity, patch: Patch, cx: number, cy: number, rot: number): number {
  const c = Math.cos(rot), s = Math.sin(rot)
  // Patch offsets straight to frame pixels.
  const m00 = t.p * c - t.q * s, m01 = -t.p * s - t.q * c
  const ox = t.p * cx - t.q * cy + t.tx, oy = t.q * cx + t.p * cy + t.ty
  const { pts, vals } = patch
  const n = pts.length / 2
  const f = img.f
  let s0 = 0, s1 = 0, s2 = 0, sq = 0, dot = 0
  for (let i = 0; i < n; i += 1) {
    const px = pts[2 * i], py = pts[2 * i + 1]
    const o = at(img, ox + m00 * px + m01 * py, oy - m01 * px + m00 * py)
    const a = f[o], b = f[o + 1], d = f[o + 2]
    s0 += a; s1 += b; s2 += d
    sq += a * a + b * b + d * d
    dot += a * vals[3 * i] + b * vals[3 * i + 1] + d * vals[3 * i + 2]
  }
  const varSum = sq - (s0 * s0 + s1 * s1 + s2 * s2) / n
  return varSum <= 1e-6 ? 0 : dot / (patch.norm * Math.sqrt(varSum))
}

/**
 * How much of a spot still looks as it did when learned, 0 to 1. A reflection on a shiny sole, or a
 * neighbour leaning over, changes part of a head; taking the club away changes nearly all of it.
 * `drift` is how far the phone's own exposure and colour have moved since.
 */
function sameShare(img: Features, t: Similarity, patch: Patch, cx: number, cy: number, drift: number[]): number {
  const light: number[] = [], colour: number[] = []
  for (let i = 0; i < patch.pts.length / 2; i += 1) {
    const [x, y] = apply(t, cx + patch.pts[2 * i], cy + patch.pts[2 * i + 1])
    if (x < 1 || y < 1 || x > img.w - 2 || y > img.h - 2) continue
    const o = at(img, x, y)
    const off = (k: number) => img.f[o + k] - patch.vals[3 * i + k] - patch.mean[k] - drift[k]
    light.push(off(0))
    colour.push(Math.abs(off(1)) + Math.abs(off(2)))
  }
  if (light.length < patch.pts.length / 8) return 0
  // An arm's shadow darkens the whole head evenly: take that out, up to a point.
  const shade = Math.max(-0.7, Math.min(0.3, [...light].sort((p, q) => p - q)[light.length >> 1]))
  let same = 0
  for (let i = 0; i < light.length; i += 1) if (Math.abs(light[i] - shade) < 0.22 && colour[i] < 0.12) same += 1
  return same / light.length
}

/** Whether these points look the same in two views, both lined up with the setup photo. */
function sameView(a: Features, ta: Similarity, b: Features, tb: Similarity, pts: Float32Array, cx: number, cy: number, rot: number): boolean {
  const c = Math.cos(rot), s = Math.sin(rot)
  const off: number[] = []
  for (let i = 0; i < pts.length; i += 2) {
    const x = cx + pts[i] * c - pts[i + 1] * s, y = cy + pts[i] * s + pts[i + 1] * c
    const p = at(a, ...apply(ta, x, y)), q = at(b, ...apply(tb, x, y))
    off.push(Math.abs(a.f[p] - b.f[q]) * 0.5 + Math.abs(a.f[p + 1] - b.f[q + 1]) + Math.abs(a.f[p + 2] - b.f[q + 2]))
  }
  off.sort((p, q) => p - q)
  return off[off.length >> 1] < 0.12
}

/**
 * How much of a club's spot looks different from when it was found empty, 0 to 1, with the phone's
 * own exposure and colour drift taken out. A club that comes back turned or leaning a long way
 * doesn't look like it did (Brian's hybrid, 24 Dec), but something new is plainly sitting there.
 */
function filledShare(a: Features, ta: Similarity, b: Features, tb: Similarity, pts: Float32Array, cx: number, cy: number): number {
  const n = pts.length / 2
  const diff = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
  for (let i = 0; i < n; i += 1) {
    const x = cx + pts[2 * i], y = cy + pts[2 * i + 1]
    const p = at(a, ...apply(ta, x, y)), q = at(b, ...apply(tb, x, y))
    for (let k = 0; k < 3; k += 1) diff[k][i] = a.f[p + k] - b.f[q + k]
  }
  const drift = diff.map((d) => Float32Array.from(d).sort()[n >> 1])
  let changed = 0
  for (let i = 0; i < n; i += 1) {
    if (Math.abs(diff[0][i] - drift[0]) * 0.5 + Math.abs(diff[1][i] - drift[1]) + Math.abs(diff[2][i] - drift[2]) > 0.3) changed += 1
  }
  return n ? changed / n : 0
}

// ---------------------------------------------------------------- lining the view up

type Anchor = { x: number; y: number; patch: Patch }

function chooseAnchors(img: Features, count = 90): Anchor[] {
  // The strongest corners in each cell of a grid, so one shiny club can't hold them all.
  const cell = Math.round(Math.sqrt((img.w * img.h) / (count * 1.8)))
  const found: { x: number; y: number; s: number }[] = []
  for (let gy = 14; gy < img.h - 14; gy += cell) {
    for (let gx = 14; gx < img.w - 14; gx += cell) {
      let best = { x: 0, y: 0, s: 0 }
      for (let y = gy; y < Math.min(gy + cell, img.h - 14); y += 3) {
        for (let x = gx; x < Math.min(gx + cell, img.w - 14); x += 3) {
          let xx = 0, yy = 0, xy = 0
          for (let v = -4; v <= 4; v += 2) {
            for (let u = -4; u <= 4; u += 2) {
              const o = ((y + v) * img.w + x + u) * 3
              const dx = img.f[o + 6] - img.f[o - 6]
              const dy = img.f[o + 6 * img.w] - img.f[o - 6 * img.w]
              xx += dx * dx; yy += dy * dy; xy += dx * dy
            }
          }
          const s = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy)
          if (s > best.s) best = { x, y, s }
        }
      }
      if (best.s > 0) found.push(best)
    }
  }
  found.sort((p, q) => q.s - p.s)
  const pts = ellipsePoints(9, 9, 0, 90)
  return found.slice(0, count).map(({ x, y }) => ({ x, y, patch: learnPatch(img, IDENTITY, x, y, pts) }))
}

function fitSimilarity(pairs: number[][]): Similarity | null {
  // Least squares from [x, y, x', y'] pairs.
  const n = pairs.length
  if (n < 2) return null
  let mx = 0, my = 0, ux = 0, uy = 0
  for (const [x, y, u, v] of pairs) { mx += x / n; my += y / n; ux += u / n; uy += v / n }
  let a = 0, b = 0, d = 0
  for (const [x, y, u, v] of pairs) {
    const px = x - mx, py = y - my, qx = u - ux, qy = v - uy
    a += px * qx + py * qy; b += px * qy - py * qx; d += px * px + py * py
  }
  if (d < 1) return null
  const p = a / d, q = b / d
  return { p, q, tx: ux - p * mx + q * my, ty: uy - q * mx - p * my }
}

/** A repeatable random source, so the same frames always give the same calls. */
function seeded(seed: number): () => number {
  let s = seed
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

function refine(img: Features, anchors: Anchor[], start: Similarity, radius: number): { t: Similarity; share: number } | null {
  const scale = Math.hypot(start.p, start.q)
  const pairs: number[][] = []
  for (const k of anchors) {
    const [cx, cy] = apply(start, k.x, k.y)
    if (cx < 6 || cy < 6 || cx > img.w - 6 || cy > img.h - 6) continue
    let best = -1, bx = 0, by = 0
    const score = (dx: number, dy: number) => {
      const s = matchPatch(img, { ...start, tx: start.tx + dx, ty: start.ty + dy }, k.patch, k.x, k.y, 0)
      if (s > best) { best = s; bx = dx; by = dy }
    }
    const coarse = radius > 6 ? 2 : 1
    for (let dy = -radius; dy <= radius; dy += coarse) for (let dx = -radius; dx <= radius; dx += coarse) score(dx, dy)
    if (coarse > 1) {
      const fx = bx, fy = by
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) score(fx + dx, fy + dy)
    }
    if (best > 0.7) pairs.push([k.x, k.y, cx + bx, cy + by])
  }
  if (pairs.length < 10) return null
  const random = seeded(7)
  let inliers: number[][] = []
  const limit = 3 * Math.max(1, scale)
  for (let i = 0; i < 160; i += 1) {
    const p1 = pairs[(random() * pairs.length) | 0], p2 = pairs[(random() * pairs.length) | 0]
    if (Math.hypot(p1[0] - p2[0], p1[1] - p2[1]) < 40) continue
    const t = fitSimilarity([p1, p2])
    if (!t) continue
    const near = pairs.filter(([x, y, u, v]) => { const [a, b] = apply(t, x, y); return Math.hypot(a - u, b - v) < limit })
    if (near.length > inliers.length) inliers = near
  }
  const t = fitSimilarity(inliers)
  if (!t || inliers.length < 10) return null
  return { t, share: inliers.length / anchors.length }
}

/** A small copy for the rough, whole-picture search. */
function shrink(img: Features, by: number): Features {
  const w = Math.floor(img.w / by), h = Math.floor(img.h / by)
  const f = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let k = 0; k < 3; k += 1) {
    let s = 0
    for (let v = 0; v < by; v += 2) for (let u = 0; u < by; u += 2) s += img.f[((y * by + v) * img.w + x * by + u) * 3 + k]
    f[(y * w + x) * 3 + k] = s / Math.ceil(by / 2) ** 2
  }
  return { w, h, f }
}

const SMALL = 8

/** Rough guesses at how the camera moved: any quarter turn, up to 24° more, and a third of the view. */
function roughSearch(ref: Features, img: Features, quarters: boolean): Similarity[] {
  const a = shrink(ref, SMALL), b = shrink(img, SMALL)
  const pts: number[] = []
  for (let y = 2; y < a.h - 2; y += 3) for (let x = 2; x < a.w - 2; x += 3) pts.push(x - a.w / 2, y - a.h / 2)
  const patch = learnPatch(a, IDENTITY, a.w / 2, a.h / 2, Float32Array.from(pts))
  const found: { s: number; t: Similarity }[] = []
  for (const quarter of quarters ? [0, 1, 2, 3] : [0]) {
    for (let deg = -24; deg <= 24; deg += 6) {
      for (const zoom of [0.92, 1, 1.09]) {
        const r = quarter * Math.PI / 2 + deg * Math.PI / 180
        const p = zoom * Math.cos(r), q = zoom * Math.sin(r)
        let best = { s: -1, t: IDENTITY }
        for (let dy = -b.h * 0.3; dy <= b.h * 0.3; dy += 3) {
          for (let dx = -b.w * 0.3; dx <= b.w * 0.3; dx += 3) {
            const mx = a.w / 2, my = a.h / 2
            const t = { p, q, tx: b.w / 2 + dx - p * mx + q * my, ty: b.h / 2 + dy - q * mx - p * my }
            const s = matchPatch(b, t, patch, mx, my, 0) - 0.0008 * Math.hypot(dx, dy)
            if (s > best.s) best = { s, t }
          }
        }
        found.push({ s: best.s, t: { p, q, tx: best.t.tx * SMALL, ty: best.t.ty * SMALL } })
      }
    }
  }
  return found.sort((x, y) => y.s - x.s).slice(0, 5).map((c) => c.t)
}

// ---------------------------------------------------------------- watching the rack

/**
 * Below this a club isn't where it was. On Brian's five clips (24 Dec, tools/test-club-rack.mjs has a
 * made-up version) pulled clubs scored 0.2 to 0.7 and clubs in the rack mostly 0.86 up.
 */
const HERE = 0.75
const SURE = 0.86
/** This much of the head unchanged means the club is there, whatever the match says. */
const STILL_THERE = 0.42
const degrees = (list: number[]) => list.map((d) => d * Math.PI / 180)
const TILTS = degrees([-8, 0, 8])
const RETURN_TILTS = degrees([-21, -14, -7, 0, 7, 14, 21])

type Look = { drift: number[]; cx: number; cy: number; rot: number; wide: Patch; tight: Patch; core: Patch }
type Club = {
  mark: RackMark
  state: 'in' | 'out'
  looks: Look[]
  /** Points for telling whether something is moving over this club. */
  motion: Float32Array
  votes: number
  /** Frames in a row that something new has sat in this club's spot while it's out. */
  filled: number
  /** Its spot, less the parts other clubs sit in. */
  zone: Float32Array
  /** Frames since something last moved over this club. */
  still: number
  /** Frames something moved over it since the last decision about it. Only used for hidden clubs. */
  touched: number
  /** Its usual score while it sits in the rack, and how much that wanders. */
  usual: { n: number; mean: number; spread: number }
  /** The view when this club was found gone. It's back only where something new has appeared since. */
  empty: { img: Features; t: Similarity } | null
}
/** The score a club has to keep: stricter for one that usually scores high and steady. */
const bar = (c: Club) => (c.usual.n < 15 ? HERE : Math.min(SURE, Math.max(HERE, c.usual.mean - 0.06 - 4 * c.usual.spread)))

type Hit = { same?: boolean; score: number; cx: number; cy: number; rot: number; look: Look }

export class RackWatcher {
  private readonly ref: Features
  private readonly anchors: Anchor[]
  private readonly clubs: Club[]
  private t: Similarity = IDENTITY
  private history: Float32Array[] = []
  private lostFrames = 0
  private manyLow = 0
  /** Frames in a row with every visible club where it was. */
  private settled = 0
  /** How the phone's exposure and colour have moved since the setup photo. */
  private drift = [0, 0, 0]
  /** For tuning: how much of each doubtful club still looked the same. */
  readonly shares: Record<string, number> = {}
  private setupView: Float32Array | null = null

  constructor(setup: RgbaFrame, marks: RackMark[]) {
    this.ref = features(setup)
    this.anchors = chooseAnchors(this.ref)
    const inAnother = (mark: RackMark, x: number, y: number) => marks.some((o) => {
      if (o === mark || o.hidden) return false
      const cos = Math.cos(o.angle), sin = Math.sin(o.angle), dx = x - o.cx, dy = y - o.cy
      return ((dx * cos + dy * sin) / (o.a + 4)) ** 2 + ((dy * cos - dx * sin) / (o.b + 4)) ** 2 < 1
    })
    const zoneOf = (mark: RackMark) => {
      const all = ellipsePoints(mark.a + 12, mark.b + 12, mark.angle, 220)
      const own: number[] = []
      for (let i = 0; i < all.length; i += 2) if (!inAnother(mark, mark.cx + all[i], mark.cy + all[i + 1])) own.push(all[i], all[i + 1])
      return Float32Array.from(own)
    }
    this.clubs = marks.map((mark) => ({
      mark,
      state: 'in',
      looks: mark.hidden ? [] : [this.learn(this.ref, IDENTITY, mark, mark.cx, mark.cy, 0)],
      motion: ellipsePoints(mark.a + 14, mark.b + 14, mark.angle, 110),
      votes: 0,
      filled: 0,
      zone: zoneOf(mark),
      still: 0,
      touched: 0,
      usual: { n: 0, mean: 0, spread: 0 },
      empty: null,
    }))
  }

  private learn(img: Features, t: Similarity, m: RackMark, cx: number, cy: number, rot: number): Look {
    const angle = m.angle + rot
    return {
      cx, cy, rot,
      drift: this.drift,
      wide: learnPatch(img, t, cx, cy, ellipsePoints(m.a + 4, m.b + 4, angle, 320)),
      tight: learnPatch(img, t, cx, cy, ellipsePoints(m.a + 1, m.b + 1, angle, 320)),
      core: learnPatch(img, t, cx, cy, ellipsePoints(m.a * 0.85, m.b * 0.85, angle, 240)),
    }
  }

  /**
   * Find the rack again from scratch: after the phone goes back on the tripod, or a big bump.
   * `relearn` takes this frame as how the clubs look from here on.
   */
  locate(frame: RgbaFrame, relearn = true): { found: boolean; seen: string[]; missing: string[] } {
    const img = features(frame)
    let best: { t: Similarity; share: number } | null = null
    for (const start of [this.t, ...roughSearch(this.ref, img, true)]) {
      let r = refine(img, this.anchors, start, 14)
      r = r && refine(img, this.anchors, r.t, 4)
      if (r && (!best || r.share > best.share)) best = r
      if (best && best.share > 0.6) break
    }
    this.history = []
    const visible = this.clubs.filter((c) => !c.mark.hidden)
    if (!best) return { found: false, seen: [], missing: visible.map((c) => c.mark.id) }
    this.t = best.t
    this.lostFrames = 0
    const hits = this.findAll(img, 34)
    const seen = visible.filter((c) => (hits.get(c)?.score ?? 0) >= HERE)
    if (relearn) {
      for (const c of seen) {
        const h = hits.get(c)!
        c.looks = [c.looks[0], this.learn(img, this.t, c.mark, h.cx, h.cy, h.rot)]
        c.state = 'in'
      }
    }
    return { found: true, seen: seen.map((c) => c.mark.id), missing: visible.filter((c) => !seen.includes(c)).map((c) => c.mark.id) }
  }

  /** The best place for one club near where it belongs, keeping off spots other clubs hold. */
  private find(img: Features, club: Club, radius: number, returning: boolean, taken: Hit[], owners: Club[]): Hit {
    let best: Hit = { score: -1, cx: 0, cy: 0, rot: 0, look: club.looks[0] }
    const blocked = (x: number, y: number) => taken.some((h, i) => {
      if (owners[i] === club) return false
      const m = owners[i].mark
      const c = Math.cos(m.angle + h.rot), s = Math.sin(m.angle + h.rot)
      const dx = x - h.cx, dy = y - h.cy
      return ((dx * c + dy * s) / m.a) ** 2 + ((dy * c - dx * s) / (1.7 * m.b)) ** 2 < 1
    })
    for (const look of club.looks) {
      const patch = returning ? look.tight : look.wide
      const tilts = returning ? RETURN_TILTS : TILTS
      const probe = (dx: number, dy: number, tilt: number) => {
        const x = look.cx + dx, y = look.cy + dy
        if (blocked(x, y)) return
        let score = matchPatch(img, this.t, patch, x, y, tilt) - 0.0024 * Math.hypot(dx, dy)
        // The rack's edge around a head can look right with the head gone, so the inside must agree too.
        if (!returning && score > best.score) score = Math.min(score, matchPatch(img, this.t, look.core, x, y, tilt) + 0.08)
        if (score > best.score) best = { score, cx: x, cy: y, rot: look.rot + tilt, look }
      }
      for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) probe(dx, dy, 0)
      if (best.score >= SURE) return best
      for (let dy = -radius; dy <= radius; dy += 3) {
        for (let dx = -radius; dx <= radius; dx += 3) for (const tilt of tilts) probe(dx, dy, tilt)
      }
      const c = best
      if (c.look === look && c.score > 0) {
        const fx = c.cx - look.cx, fy = c.cy - look.cy, tilt = c.rot - look.rot
        for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) for (const e of [-0.06, 0, 0.06]) probe(fx + dx, fy + dy, tilt + e)
      }
    }
    return best
  }

  private findAll(img: Features, radius: number): Map<Club, Hit> {
    const hits = new Map<Club, Hit>()
    const taken: Hit[] = [], owners: Club[] = []
    const visible = this.clubs.filter((c) => !c.mark.hidden)
    const first = visible.map((club) => ({ club, hit: this.find(img, club, radius, club.state === 'out', [], []) }))
    // The surest clubs hold their places; the rest look again around them.
    first.sort((a, b) => (a.club.state === b.club.state ? b.hit.score - a.hit.score : a.club.state === 'in' ? -1 : 1))
    for (const { club, hit } of first) {
      const final = hit.score >= SURE && club.state === 'in' ? hit : this.find(img, club, radius, club.state === 'out', taken, owners)
      hits.set(club, final)
      if (final.score >= HERE) { taken.push(final); owners.push(club) }
    }
    // A club that seems gone may only be partly covered by one that came back leaning over it, or
    // look odd because the club beside it left. If most of its spot is still as it was, it's there.
    for (const club of visible) {
      const hit = hits.get(club)!
      if (club.state !== 'in' || hit.score >= bar(club) || hit.score < 0.2) continue
      let share = 0, still = club.looks[0]
      for (const look of club.looks) {
        const v = sameShare(img, this.t, look.tight, look.cx, look.cy, this.drift.map((d, k) => d - look.drift[k]))
        if (v > share) { share = v; still = look }
      }
      this.shares[club.mark.id] = share
      if (share >= STILL_THERE || (share >= 0.25 && hit.score >= 0.6)) hits.set(club, { same: true, score: hit.score, cx: still.cx, cy: still.cy, rot: still.rot, look: still })
    }
    return hits
  }

  /** Note what moved over each club during the last 0.4 seconds. */
  private noteMovement(img: Features) {
    const now: number[] = []
    for (const c of this.clubs) {
      for (let i = 0; i < c.motion.length; i += 2) {
        const [x, y] = apply(this.t, c.mark.cx + c.motion[i], c.mark.cy + c.motion[i + 1])
        for (let k = 0; k < 3; k += 1) {
          now.push((img.f[at(img, x - 2, y) + k] + img.f[at(img, x + 2, y) + k] + img.f[at(img, x, y - 2) + k] + img.f[at(img, x, y + 2) + k]) / 4)
        }
      }
    }
    const next = Float32Array.from(now)
    if (!this.setupView) this.setupView = next
    const setup = this.setupView
    this.drift = [0, 1, 2].map((k) => {
      const list = new Float32Array(next.length / 3)
      for (let i = 0; i < list.length; i += 1) list[i] = next[3 * i + k] - setup[3 * i + k]
      return list.sort()[list.length >> 1]
    })
    this.history.push(next)
    if (this.history.length > 3) this.history.shift()
    if (this.history.length < 3) return
    const old = this.history[0]
    // The phone re-balances brightness and colour by itself; that shifts everything at once and isn't movement.
    const shift = [0, 1, 2].map((k) => {
      const list = new Float32Array(next.length / 3)
      for (let i = 0; i < list.length; i += 1) list[i] = next[3 * i + k] - old[3 * i + k]
      return list.sort()[list.length >> 1]
    })
    const change = new Float32Array(next.length / 3)
    for (let i = 0; i < change.length; i += 1) {
      const j = 3 * i
      change[i] = Math.abs(next[j] - old[j] - shift[0]) + Math.abs(next[j + 1] - old[j + 1] - shift[1]) + Math.abs(next[j + 2] - old[j + 2] - shift[2])
    }
    // A dark room makes every pixel jump about; only count change well above that.
    const usual = Float32Array.from(change).sort()[change.length >> 1]
    const limit = Math.max(0.4, usual * 5.5)
    let o = 0
    for (const c of this.clubs) {
      const n = c.motion.length / 2
      let here = 0
      for (let i = 0; i < n; i += 1, o += 1) if (change[o] > limit) here += 1
      c.still = here / n > 0.2 ? 0 : c.still + 1
      if (here / n > 0.3) c.touched += 1
    }
  }

  /** Where a point of the setup photo is in the latest frame. */
  place(x: number, y: number): [number, number] {
    return apply(this.t, x, y)
  }

  /** Where each club is in the latest frame, for drawing over it. */
  outlines(): (RackMark & { out: boolean })[] {
    const turn = Math.atan2(this.t.q, this.t.p), scale = Math.hypot(this.t.p, this.t.q)
    return this.clubs.map((c) => {
      const look = c.looks[c.looks.length - 1] ?? { cx: c.mark.cx, cy: c.mark.cy, rot: 0 }
      const [cx, cy] = apply(this.t, look.cx, look.cy)
      return { ...c.mark, cx, cy, a: c.mark.a * scale, b: c.mark.b * scale, angle: c.mark.angle + look.rot + turn, out: c.state === 'out' }
    })
  }

  /** The player says a call was wrong: put the club back to how it really is. */
  correct(id: string) {
    const c = this.clubs.find((x) => x.mark.id === id)
    if (!c) return
    c.state = c.state === 'in' ? 'out' : 'in'
    c.votes = 0
    c.touched = 0
    c.empty = null
  }

  /** One frame, about five a second. */
  step(frame: RgbaFrame, atMs: number): RackStep {
    const img = features(frame)
    const events: RackEvent[] = []
    const aligned = refine(img, this.anchors, this.t, 5)
    if (aligned && aligned.share > 0.25) { this.t = aligned.t; this.lostFrames = 0 } else this.lostFrames += 1
    if (this.lostFrames === 10 || (this.lostFrames > 10 && this.lostFrames % 25 === 0)) this.locate(frame, false)

    this.noteMovement(img)
    const hits = this.findAll(img, 26)
    const scores: Record<string, number> = {}
    for (const [c, h] of hits) scores[c.mark.id] = Math.round(h.score * 100) / 100

    const visible = this.clubs.filter((c) => !c.mark.hidden)
    const isLow = (c: Club) => { const h = hits.get(c)!; return !h.same && h.score < bar(c) }
    const low = visible.filter((c) => c.state === 'in' && isLow(c))
    const outNow = () => this.clubs.filter((c) => c.state === 'out').map((c) => c.mark.id)
    const quiet = this.clubs.every((c) => c.still >= 3)

    // Half the rack gone at once is the camera or somebody standing there, not four clubs in a hand.
    this.manyLow = low.length >= Math.max(4, visible.length / 2) ? this.manyLow + 1 : 0
    if (this.manyLow > 0 || this.lostFrames > 0) {
      this.settled = 0
      for (const c of this.clubs) c.votes = 0
      return { events, status: this.manyLow > 12 || this.lostFrames > 10 ? 'lost' : 'busy', out: outNow(), scores, quiet: false }
    }

    for (const c of visible) {
      const h = hits.get(c)!
      const changed = c.state === 'in'
        ? isLow(c)
        : h.score >= HERE && !(c.empty && sameView(img, this.t, c.empty.img, c.empty.t, h.look.tight.pts, h.cx, h.cy, h.rot - h.look.rot))
      // Out, and it doesn't look like itself anywhere near: is something new sitting still in its spot?
      const somethingThere = c.state === 'out' && !changed && c.empty !== null && c.zone.length >= 40 && c.still >= 3
        && filledShare(img, this.t, c.empty.img, c.empty.t, c.zone, c.mark.cx, c.mark.cy) >= 0.22
      c.filled = somethingThere ? c.filled + 1 : 0
      if (c.filled >= 8 && low.length === 0) {
        c.filled = 0
        c.votes = 0
        c.state = 'in'
        c.empty = null
        events.push({ atMs, id: c.mark.id, kind: 'back', guess: false, score: scores[c.mark.id] })
        // However it sits now is how it looks from here on.
        c.looks = [c.looks[0], this.learn(img, this.t, c.mark, c.mark.cx, c.mark.cy, 0)]
        c.usual = { n: 0, mean: 0, spread: 0 }
        continue
      }
      c.votes = changed ? c.votes + 1 : 0
      // The view over this club has to be clear first. Several gone at once is usually an arm: wait longer.
      // A club already in the player's hand is the likeliest thing to be covering this one (a shaft
      // held across the rack for two seconds did, 24 Dec), so a second club out has to stay gone longer.
      const inHand = this.clubs.some((o) => o !== c && o.state === 'out')
      const wait = c.state === 'out' ? 3 : inHand ? 13 : low.length <= 1 ? 4 : 10
      if (c.votes < wait || (c.still < 3 && c.votes < 15)) continue
      // An arm at another slot throws shadows over this one. Movement on a club that's plainly still
      // there is only a reflection, so that doesn't count.
      const armElsewhere = this.clubs.some((o) => o !== c && o.still < 5 && (o.state === 'out' || o.mark.hidden || low.includes(o)))
      if (c.state === 'in' && armElsewhere && c.votes < 25) continue
      c.votes = 0
      c.state = c.state === 'in' ? 'out' : 'in'
      c.empty = c.state === 'out' ? { img, t: this.t } : null
      events.push({ atMs, id: c.mark.id, kind: c.state === 'out' ? 'out' : 'back', guess: false, score: scores[c.mark.id] })
      if (c.state === 'in') {
        c.looks = [c.looks[0], this.learn(img, this.t, c.mark, h.cx, h.cy, h.rot)]
        c.usual = { n: 0, mean: 0, spread: 0 }
      }
      // The clubs right beside it look different now: learn them as they are.
      for (const o of visible) {
        const g = hits.get(o)!
        const near = Math.hypot(g.cx - h.cx, g.cy - h.cy) < o.mark.a + c.mark.a
        if (o === c || o.state !== 'in' || !near || isLow(o) || o.still < 3 || g.score > 0.93) continue
        o.looks = [o.looks[0], this.learn(img, this.t, o.mark, g.cx, g.cy, g.rot)]
        o.usual = { n: 0, mean: 0, spread: 0 }
      }
    }
    for (const c of visible) {
      if (c.state !== 'in' || c.still < 3 || isLow(c)) continue
      const u = c.usual, k = Math.max(1 / (u.n + 1), 0.03), d = hits.get(c)!.score - u.mean
      u.n += 1
      u.mean += k * d
      u.spread += k * (Math.abs(d) - u.spread)
    }

    const hidden = this.clubs.filter((c) => c.mark.hidden)
    // Somebody took a club we can see: that explains the arm, so it says nothing about the hidden one.
    if (events.length) for (const c of hidden) c.touched = 0
    this.settled = events.length || low.length || visible.some((c) => c.votes > 0) ? 0 : this.settled + 1
    // Something moved over it, the view is clear again, and every club that can be seen is where it was.
    // With more than one hidden club, the one the arm covered longest is the best guess.
    const ready = hidden.filter((c) => c.touched >= 2 && c.still >= 6 && this.settled >= 7).sort((x, y) => y.touched - x.touched)
    if (ready.length) {
      const c = ready[0]
      for (const o of hidden) o.touched = 0
      c.state = c.state === 'in' ? 'out' : 'in'
      events.push({ atMs, id: c.mark.id, kind: c.state === 'out' ? 'out' : 'back', guess: true, score: 0 })
    }
    const blocked = low.length > 0 || visible.some((c) => c.votes > 0)
    return { events, status: blocked ? 'busy' : 'watching', out: outNow(), scores, quiet: quiet && !blocked }
  }
}
