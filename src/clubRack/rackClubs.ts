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

/**
 * How big a head looks from a phone over the rack, as a share of the picture's width. Only a starting
 * point: pulling the club once teaches Looper its real outline. Driver biggest, then woods, hybrids, irons.
 */
function headSize(id: string): number {
  if (id === 'Driver') return 0.054
  if (id === 'Mini Driver') return 0.05
  if (/^\d+W$/.test(id)) return 0.046
  if (/^\d+H$/.test(id)) return 0.038
  if (id === 'Putter') return 0.034
  return 0.029
}

/** A tap on a club head becomes a dot over it. */
export function markFromTap(id: string, x: number, y: number, pictureWidth: number): RackMark {
  const r = Math.max(6, headSize(id) * pictureWidth)
  return { id, cx: x, cy: y, a: r, b: r, angle: 0 }
}

/** "8i" → "an 8 iron", for a sentence. */
export function aClub(id: string): string {
  return `${/^8/.test(id) ? 'an' : 'a'} ${clubName(id)}`
}
