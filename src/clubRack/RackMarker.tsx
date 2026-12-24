import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { RackMark } from './rackDetector'
import { markFromDrag } from './rackClubs'

type Props = {
  photo: string
  width: number
  height: number
  marks: RackMark[]
  selected: string | null
  onMark: (mark: RackMark) => void
}

type Point = { x: number; y: number }

/** The setup photo: one finger draws along a club head, two fingers move and zoom. */
export default function RackMarker({ photo, width, height, marks, selected, onMark }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const fingers = useRef(new Map<number, Point>())
  const pinch = useRef<{ gap: number; mid: Point; zoom: number; x: number; y: number } | null>(null)
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 })
  const [drag, setDrag] = useState<{ from: Point; to: Point } | null>(null)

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
      setDrag(null)
    } else if (fingers.current.size === 1 && selected) {
      const p = toPhoto(local(e))
      setDrag({ from: p, to: p })
    }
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
    } else if (drag && !start) setDrag({ from: drag.from, to: toPhoto(local(e)) })
  }
  const up = (e: ReactPointerEvent) => {
    fingers.current.delete(e.pointerId)
    if (drag && selected && !pinch.current && Math.hypot(drag.to.x - drag.from.x, drag.to.y - drag.from.y) > 10) {
      onMark(markFromDrag(selected, drag.from.x, drag.from.y, drag.to.x, drag.to.y))
    }
    setDrag(null)
    if (fingers.current.size === 0) pinch.current = null
  }
  const zoomBy = (f: number) => {
    const w = box.current!.clientWidth / 2, h = box.current!.clientHeight / 2
    const z = Math.min(5, Math.max(1, view.zoom * f))
    setView(clamp(z, w - (w - view.x) * z / view.zoom, h - (h - view.y) * z / view.zoom))
  }

  const live = drag && selected ? markFromDrag(selected, drag.from.x, drag.from.y, drag.to.x, drag.to.y) : null
  const line = width / 160 / view.zoom
  // The finger hides the club, so a corner shows what's under it.
  const loupe = drag ? { x: drag.to.x, y: drag.to.y, size: width / 6 } : null
  const loupeRight = drag ? drag.to.x < width / 2 && drag.to.y < height / 2 : false

  return (
    <div className="rack-marker">
      <div ref={box} className="rack-marker__view" style={{ aspectRatio: `${width} / ${height}` }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} data-testid="rack-photo">
        <div className="rack-marker__sheet" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          <img src={photo} alt="Your rack, from the setup photo" draggable={false} />
          <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
            {[...marks, ...(live ? [live] : [])].map((m, i) => (
              <g key={`${m.id}-${i}`} className={m.id === selected ? 'is-selected' : ''}>
                <ellipse cx={m.cx} cy={m.cy} rx={m.a} ry={m.b} transform={`rotate(${m.angle * 180 / Math.PI} ${m.cx} ${m.cy})`}
                  strokeWidth={line * (m.id === selected ? 1.5 : 1)} strokeDasharray={m.hidden ? `${line * 3} ${line * 2}` : undefined} />
                <text x={m.cx} y={m.cy} fontSize={Math.max(9, 22 / view.zoom)} strokeWidth={4 / view.zoom}>{m.id}</text>
              </g>
            ))}
          </svg>
        </div>
        {loupe ? (
          <svg className={`rack-marker__loupe${loupeRight ? ' is-right' : ''}`} viewBox={`${loupe.x - loupe.size / 2} ${loupe.y - loupe.size / 2} ${loupe.size} ${loupe.size}`} aria-hidden="true">
            <image href={photo} width={width} height={height} />
            <circle cx={loupe.x} cy={loupe.y} r={loupe.size / 30} />
          </svg>
        ) : null}
      </div>
      <div className="rack-marker__zoom">
        <button type="button" onClick={() => zoomBy(1 / 1.6)} aria-label="Zoom out" disabled={view.zoom <= 1}>−</button>
        <button type="button" onClick={() => zoomBy(1.6)} aria-label="Zoom in" disabled={view.zoom >= 5}>+</button>
      </div>
    </div>
  )
}
