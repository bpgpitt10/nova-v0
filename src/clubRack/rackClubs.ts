import type { RackMark } from './rackDetector'

/** Every club Looper knows, in bag order, plus the putter. The ids are the bag's, so a call can lock in that club later. */
export const ALL_RACK_CLUBS = [
  'Driver', 'Mini Driver', '2W', '3W', '4W', '5W', '7W', '9W', '2H', '3H', '4H', '5H', '6H', '7H',
  '1i', '2i', '3i', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'AW', 'GW', 'SW', 'LW', 'Putter',
]

/** The putter isn't in a Looper bag, but it is in the rack. */
export const rackClubsFor = (bag: readonly string[]) => [...bag, 'Putter']

const NAMES: Record<string, string> = {
  'Mini Driver': 'mini driver', PW: 'pitching wedge', AW: 'approach wedge', GW: 'gap wedge', SW: 'sand wedge', LW: 'lob wedge',
}

/** "7i" → "7 iron", for saying it. */
export function clubName(id: string): string {
  if (NAMES[id]) return NAMES[id]
  if (/^\d+i$/.test(id)) return `${id.slice(0, -1)} iron`
  if (/^\d+W$/.test(id)) return `${id.slice(0, -1)} wood`
  if (/^\d+H$/.test(id)) return `${id.slice(0, -1)} hybrid`
  return id.toLowerCase()
}

/** How wide a head is against its length, seen from above. A starting point; Wider and Thinner adjust it. */
function widthShare(id: string): number {
  if (id === 'Driver' || id === 'Mini Driver') return 0.85
  if (/^\d+W$/.test(id)) return 0.75
  if (/^\d+H$/.test(id)) return 0.5
  return 0.28
}

/** A drag along the head becomes an ellipse over it. */
export function markFromDrag(id: string, x1: number, y1: number, x2: number, y2: number): RackMark {
  const a = Math.max(8, Math.hypot(x2 - x1, y2 - y1) / 2)
  return { id, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, a, b: Math.max(5, a * widthShare(id)), angle: Math.atan2(y2 - y1, x2 - x1) }
}
