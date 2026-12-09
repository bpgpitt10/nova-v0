import { useEffect, useState } from 'react'
import { hydrateDefaultBagForUser, hydrateSessionsForUser } from '../cloud/cloudHydration'
import { activeBagClubIds, type Club } from '../lib/bagConfig'
import { loadCountedCourseRecordsForUser } from '../lib/roundHistoryData'
import { fetchQuickBagPriorForUser } from '../lib/quickBagStore'
import type { QuickBagPrior } from '../lib/quickBag'
import type { RoundShotRecord } from '../lib/roundHistory'
import type { SavedSession } from '../types'
import { loadPlayerShortGame, type PlayerShortGame } from './playerShortGame'

/**
 * Everything a linked player's picks are worked out from (multiplayer phase 2): their range sessions,
 * counted course shots, Quick Bag and bag, and short game. Read from their account through the link
 * (supabase/migrations/20261209_player_links.sql); nothing of theirs is kept in this browser.
 */
export type PlayerKit = Readonly<{
  userId: string
  sessions: SavedSession[]
  courseRecords: RoundShotRecord[]
  quickBagPrior: QuickBagPrior | null
  bagClubs: Club[]
  shortGame: PlayerShortGame | null
}>

const kits = new Map<string, { at: number; kit: Promise<PlayerKit> }>()
const KIT_MS = 15 * 60 * 1000

export const loadPlayerKit = (userId: string): Promise<PlayerKit> => {
  const held = kits.get(userId)
  if (held && Date.now() - held.at < KIT_MS) return held.kit
  const kit = (async () => {
    const [sessions, bag, courseRecords, shortGame] = await Promise.all([
      hydrateSessionsForUser(userId),
      hydrateDefaultBagForUser(userId).catch(() => null),
      loadCountedCourseRecordsForUser(userId).catch(() => []),
      loadPlayerShortGame(userId).catch(() => null),
    ])
    // A player with no bag saved yet carries the default set.
    const bagClubs = bag && bag.length > 0 ? bag : [...activeBagClubIds]
    const quickBagPrior = await fetchQuickBagPriorForUser(userId, bagClubs).catch(() => null)
    return { userId, sessions, courseRecords, quickBagPrior, bagClubs, shortGame }
  })()
  kits.set(userId, { at: Date.now(), kit })
  kit.catch(() => kits.delete(userId))
  return kit
}

/** Drop a held kit (after their round, to pick up new shots). */
export const forgetPlayerKit = (userId: string) => { kits.delete(userId) }

/** The kit of the linked player Looper is caddying now; null for the host (the page's own data). */
export const usePlayerKit = (userId: string | null): { kit: PlayerKit | null; loading: boolean; error: string | null } => {
  const [state, setState] = useState<{ userId: string | null; kit: PlayerKit | null; error: string | null }>({ userId: null, kit: null, error: null })
  useEffect(() => {
    if (!userId) return
    let alive = true
    loadPlayerKit(userId)
      .then((kit) => { if (alive) setState({ userId, kit, error: null }) })
      .catch((reason: unknown) => {
        if (alive) setState({ userId, kit: null, error: reason instanceof Error ? reason.message : 'Could not load their bag.' })
      })
    return () => { alive = false }
  }, [userId])
  if (!userId) return { kit: null, loading: false, error: null }
  const current = state.userId === userId ? state : { kit: null, error: null }
  return { kit: current.kit, loading: current.kit == null && current.error == null, error: current.error }
}
