/**
 * How wide the companion and account chips are, as --looper-chip-width on the page. They're fixed at the top
 * right and as long as the player's name and email, so a page with buttons up there can keep clear of them.
 */
export const shareChipWidth = (chips: HTMLElement | null) => {
  if (!chips || typeof ResizeObserver === 'undefined') return undefined
  const root = document.documentElement
  const share = () => root.style.setProperty('--looper-chip-width', `${Math.ceil(chips.offsetWidth)}px`)
  share()
  const watcher = new ResizeObserver(share)
  watcher.observe(chips)
  return () => { watcher.disconnect(); root.style.removeProperty('--looper-chip-width') }
}
