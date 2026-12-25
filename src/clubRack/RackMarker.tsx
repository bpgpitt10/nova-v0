import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { RackMark } from './rackDetector'

type Props = {
  photo: string
  width: number
  height: number
  marks: RackMark[]
  selected: string | null
  /** A tap on the photo, in the photo's own pixels. */
  onTap: (x: number, y: number) => void
}

type Point = { x: number; y: number }

/** The setup photo: a tap puts a dot on a club head, two fingers move and zoom. */
export default function RackMarker({ photo, width, height, marks, selected, onTap }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const fingers = useRef(new Map<number, Point>())
  const pinch = useRef<{ gap: number; mid: Point; zoom: number; x: number; y: number } | null>(null)
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 })
  const touch = useRef<{ at: Point; moved: boolean } | null>(null)

  const clamp = (zoom: number, x: number, y: number) => {
    const w = box.current?.clientWidth ?? 1, h = box.current?.clientHeight ?? 1
    const z = Math.min(5, Math.max(1, zoom))
    return { zoom: z, x: Math.min(0, Math.max(w - w * z, x)), y: Math.min(0, Math.max(h - h * z, y)) }
  }
  const local = (e: ReactPointerEvent): Point => {
    const r = box.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const toPhoto = (p: Point): Point => {
    const w = box.current!.clientWidth
    const s = width / (w * view.zoom)
    return { x: (p.x - view.x) * s, y: (p.y - view.y) * s }
  }

  const down = (e: ReactPointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    fingers.current.set(e.pointerId, local(e))
    if (fingers.current.size === 2) {
      const [a, b] = [...fingers.current.values()]
      pinch.current = { gap: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, ...view }
      touch.current = null
    } else if (fingers.current.size === 1) touch.current = { at: local(e), moved: false }
  }
  const move = (e: ReactPointerEvent) => {
    if (!fingers.current.has(e.pointerId)) return
    fingers.current.set(e.pointerId, local(e))
    const start = pinch.current
    if (start && fingers.current.size >= 2) {
      const [a, b] = [...fingers.current.values()]
      const zoom = Math.min(5, Math.max(1, start.zoom * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(20, start.gap)))
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      setView(clamp(zoom, mid.x - (start.mid.x - start.x) * zoom / start.zoom, mid.y - (start.mid.y - start.y) * zoom / start.zoom))
    } else if (touch.current) {
      const p = local(e)
      if (Math.hypot(p.x - touch.current.at.x, p.y - touch.current.at.y) > 12) touch.current.moved = true
    }
  }
  const up = (e: ReactPointerEvent) => {
    fingers.current.delete(e.pointerId)
    const t = touch.current
    touch.current = null
    if (t && !t.moved && !pinch.current && selected && e.type === 'pointerup') {
      const p = toPhoto(t.at)
      onTap(p.x, p.y)
    }
    if (fingers.current.size === 0) pinch.current = null
  }
  const zoomBy = (f: number) => {
    const w = box.current!.clientWidth / 2, h = box.current!.clientHeight / 2
    const z = Math.min(5, Math.max(1, view.zoom * f))
    setView(clamp(z, w - (w - view.x) * z / view.zoom, h - (h - view.y) * z / view.zoom))
  }

  const line = width / 160 / view.zoom

  return (
    <div className="rack-marker">
      <div ref={box} className="rack-marker__view" style={{ aspectRatio: `${width} / ${height}` }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} data-testid="rack-photo">
        <div className="rack-marker__sheet" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          <img src={photo} alt="Your rack, from the setup photo" draggable={false} />
          <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
            {marks.map((m, i) => (
              <g key={`${m.id}-${i}`} className={m.id === selected ? 'is-selected' : ''}>
                <circle cx={m.cx} cy={m.cy} r={Math.max(m.a, m.b)} strokeWidth={line * (m.id === selected ? 1.5 : 1)} strokeDasharray={m.hidden ? `${line * 3} ${line * 2}` : undefined} />
                <circle className="rack-marker__dot" cx={m.cx} cy={m.cy} r={line * 1.6} />
                <text x={m.cx} y={m.cy - Math.max(m.a, m.b) - line * 2} fontSize={Math.max(9, 22 / view.zoom)} strokeWidth={4 / view.zoom}>{m.id}</text>
              </g>
            ))}
          </svg>
        </div>
      </div>
      <div className="rack-marker__zoom">
        <button type="button" onClick={() => zoomBy(1 / 1.6)} aria-label="Zoom out" disabled={view.zoom <= 1}>−</button>
        <button type="button" onClick={() => zoomBy(1.6)} aria-label="Zoom in" disabled={view.zoom >= 5}>+</button>
      </div>
    </div>
  )
}
