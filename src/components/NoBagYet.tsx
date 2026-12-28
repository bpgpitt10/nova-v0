import type { MouseEvent } from 'react'
import { OWN_SIM_MIN_SWINGS } from '../lib/bagSim'

const STARTING_BAG = '/quick-bag?returnTo=/live-caddie'

// Inside the app, not a page load: Live Caddie stays running behind the starting bag, and its card
// changes to a pick when the bag is saved. (A new-tab click still works as a plain link.)
const openStartingBag = (event: MouseEvent<HTMLAnchorElement>) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
  event.preventDefault()
  window.history.pushState({}, '', STARTING_BAG)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

/**
 * Live Caddie's card for a player whose clubs Looper has no numbers for: what's missing and the quick
 * way to fix it. `playerName`: a linked player is up, so it's their account that needs the starting bag.
 */
export default function NoBagYet({ chosenClub, playerName }: Readonly<{ chosenClub: string | null; playerName: string | null }>) {
  return (
    <div className="live-no-bag" role="status">
      <strong>{playerName ? `Looper doesn\u2019t know ${playerName}\u2019s clubs yet` : 'Looper doesn\u2019t know your clubs yet'}</strong>
      {playerName ? (
        <p>No picks until it does. They can set up a starting bag from the Bag page on their own Looper account.</p>
      ) : (
        <>
          <p>Give it your handicap and three carries and it can start picking. Your round stays open.</p>
          <a className="live-no-bag-button" href={STARTING_BAG} onClick={openStartingBag}>Set up my starting bag</a>
          <p className="live-no-bag-range">Or hit {OWN_SIM_MIN_SWINGS} shots with each club on the Practice Range.</p>
        </>
      )}
      {chosenClub ? <p>You chose <b>{chosenClub}</b>. That&rsquo;s your pick, not Looper&rsquo;s.</p> : null}
    </div>
  )
}
