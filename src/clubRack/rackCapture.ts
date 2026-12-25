import type { RackMark, RgbaFrame } from './rackDetector'

/**
 * The pictures a player can choose to send: small, and only the area around the clubs. Everything
 * more than a hand's width from a marked club is blacked out before a picture exists.
 *
 * Nothing here uploads. It keeps the last few frames in memory, cut down to the rack, and can
 * turn them into one JPEG (a strip of tiles) when a club is called.
 */

export type Crop = { x: number; y: number; w: number; h: number }

/** How far from a marked club the picture is kept, in working pixels: room for the reach, not for the room. */
const KEEP = 38
export type Burst = { blob: Blob; frames: { tiles: number; cols: number; tileW: number; tileH: number; everyMs: number; firstIsBefore: boolean; origins: number[][] } }

const RING = 12
const COLS = 4

/** The box around every marked club, with a little room, in setup-photo pixels. */
export function cropAround(marks: RackMark[], width: number, height: number): Crop {
  let x0 = width, y0 = height, x1 = 0, y1 = 0
  for (const m of marks) {
    const r = Math.max(m.a, m.b)
    x0 = Math.min(x0, m.cx - r); y0 = Math.min(y0, m.cy - r)
    x1 = Math.max(x1, m.cx + r); y1 = Math.max(y1, m.cy + r)
  }
  const room = KEEP
  x0 = Math.max(0, Math.floor(x0 - room)); y0 = Math.max(0, Math.floor(y0 - room))
  x1 = Math.min(width, Math.ceil(x1 + room)); y1 = Math.min(height, Math.ceil(y1 + room))
  return { x: x0, y: y0, w: Math.max(8, x1 - x0), h: Math.max(8, y1 - y0) }
}

/** Cut a box out of a frame. Parts of the box outside the frame come out black. */
export function cutOut(frame: RgbaFrame, left: number, top: number, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y += 1) {
    const sy = top + y
    if (sy < 0 || sy >= frame.height) continue
    const from = Math.max(0, left), to = Math.min(frame.width, left + w)
    if (to <= from) continue
    out.set(frame.data.subarray((sy * frame.width + from) * 4, (sy * frame.width + to) * 4), (y * w + from - left) * 4)
  }
  return out
}

/** Which pixels of the crop are near a club: 1 keeps, 0 blacks out. */
export function keepMask(marks: RackMark[], crop: Crop): Uint8Array {
  const mask = new Uint8Array(crop.w * crop.h)
  for (const m of marks) {
    const a = m.a + KEEP, b = m.b + KEEP, r = Math.max(a, b)
    const cos = Math.cos(m.angle), sin = Math.sin(m.angle)
    for (let y = Math.max(0, Math.floor(m.cy - r - crop.y)); y < Math.min(crop.h, m.cy + r - crop.y); y += 1) {
      for (let x = Math.max(0, Math.floor(m.cx - r - crop.x)); x < Math.min(crop.w, m.cx + r - crop.x); x += 1) {
        const dx = x + crop.x - m.cx, dy = y + crop.y - m.cy
        if (((dx * cos + dy * sin) / a) ** 2 + ((dy * cos - dx * sin) / b) ** 2 <= 1) mask[y * crop.w + x] = 1
      }
    }
  }
  return mask
}

const blackOut = (data: Uint8ClampedArray, mask: Uint8Array) => {
  for (let i = 0; i < mask.length; i += 1) if (!mask[i]) { data[4 * i] = 0; data[4 * i + 1] = 0; data[4 * i + 2] = 0; data[4 * i + 3] = 255 }
  return data
}

type Kept = { data: Uint8ClampedArray; origin: number[]; calm: boolean }

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This browser could not make the picture.'))), 'image/jpeg', quality))

export class RackCapture {
  readonly crop: Crop
  private ring: Kept[] = []
  /** The last quiet frame from before the ones in the ring: what the rack looked like before the reach. */
  private before: Kept | null = null
  /** The frames from the last time something moved and nothing was called, for "It missed a club". */
  private lastQuietReach: { before: Kept | null; ring: Kept[] } | null = null
  private wasBusy = false

  private readonly mask: Uint8Array

  constructor(marks: RackMark[], width: number, height: number) {
    this.crop = cropAround(marks, width, height)
    this.mask = keepMask(marks, this.crop)
  }

  /** Keep one frame. `place` says where the setup photo's crop corner is in this frame. */
  push(frame: RgbaFrame, place: (x: number, y: number) => [number, number], calm: boolean, called: boolean) {
    const [px, py] = place(this.crop.x, this.crop.y)
    const origin = [Math.round(px), Math.round(py)]
    this.ring.push({ data: blackOut(cutOut(frame, origin[0], origin[1], this.crop.w, this.crop.h), this.mask), origin, calm })
    if (this.ring.length > RING) {
      const old = this.ring.shift()!
      if (old.calm) this.before = old
    }
    if (called) this.lastQuietReach = null
    else if (this.wasBusy && calm) this.lastQuietReach = { before: this.before, ring: [...this.ring] }
    this.wasBusy = !calm
  }

  /** The frames around a call, or around the last reach that was not called (`missed`). */
  async burst(missed = false): Promise<Burst | null> {
    const source = missed && this.lastQuietReach ? this.lastQuietReach : { before: this.before, ring: [...this.ring] }
    const tiles = [...(source.before ? [source.before] : []), ...source.ring]
    if (!tiles.length) return null
    const { w, h } = this.crop
    const canvas = document.createElement('canvas')
    canvas.width = w * Math.min(COLS, tiles.length)
    canvas.height = h * Math.ceil(tiles.length / COLS)
    const g = canvas.getContext('2d')!
    tiles.forEach((t, i) => g.putImageData(new ImageData(new Uint8ClampedArray(t.data), w, h), (i % COLS) * w, Math.floor(i / COLS) * h))
    let blob = await toJpeg(canvas, 0.62)
    if (blob.size > 600_000) blob = await toJpeg(canvas, 0.4)
    if (blob.size > 680_000) return null
    return {
      blob,
      frames: { tiles: tiles.length, cols: COLS, tileW: w, tileH: h, everyMs: 200, firstIsBefore: Boolean(source.before), origins: tiles.map((t) => t.origin) },
    }
  }
}

/** The setup photo, cut to the same box, for sending. */
export async function croppedPhoto(photo: string, width: number, height: number, marks: RackMark[]): Promise<Blob> {
  const crop = cropAround(marks, width, height)
  const img = new Image()
  await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('The setup photo could not be opened.')); img.src = photo })
  const canvas = document.createElement('canvas')
  canvas.width = crop.w; canvas.height = crop.h
  const sx = img.naturalWidth / width, sy = img.naturalHeight / height
  const g = canvas.getContext('2d')!
  g.drawImage(img, crop.x * sx, crop.y * sy, crop.w * sx, crop.h * sy, 0, 0, crop.w, crop.h)
  const cut = g.getImageData(0, 0, crop.w, crop.h)
  blackOut(cut.data, keepMask(marks, crop))
  g.putImageData(cut, 0, 0)
  return toJpeg(canvas, 0.8)
}
