import type { RackMark } from './rackDetector'

/** The clubs offered at setup. The putter is marked by its grip or its head, whichever shows. */
export const RACK_CLUBS = [
  'Driver', 'Mini', '3W', '5W', '7W', '2H', '3H', '4H', '5H',
  '2i', '3i', '4i', '5i', '6i', '7i', '8i', '9i',
  'PW', 'GW', 'SW', 'LW', '50', '52', '54', '56', '58', '60', 'Putter',
]

const NAMES: Record<string, string> = {
  Mini: 'mini driver', PW: 'pitching wedge', GW: 'gap wedge', SW: 'sand wedge', LW: 'lob wedge',
}

/** "7i" → "7 iron", for saying it and for headlines. */
export function clubName(id: string): string {
  if (NAMES[id]) return NAMES[id]
  if (/^\d+i$/.test(id)) return `${id.slice(0, -1)} iron`
  if (/^\d+W$/.test(id)) return `${id.slice(0, -1)} wood`
  if (/^\d+H$/.test(id)) return `${id.slice(0, -1)} hybrid`
  if (/^\d+$/.test(id)) return `${id} degree`
  return id.toLowerCase()
}

/** How wide a head is against its length, seen from above. A starting point; Wider and Thinner adjust it. */
function widthShare(id: string): number {
  if (id === 'Driver' || id === 'Mini') return 0.85
  if (/W$/.test(id) && /^\d/.test(id)) return 0.75
  if (/H$/.test(id)) return 0.5
  return 0.28
}

/** A drag along the head becomes an ellipse over it. */
export function markFromDrag(id: string, x1: number, y1: number, x2: number, y2: number): RackMark {
  const a = Math.max(8, Math.hypot(x2 - x1, y2 - y1) / 2)
  return { id, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, a, b: Math.max(5, a * widthShare(id)), angle: Math.atan2(y2 - y1, x2 - x1) }
}
