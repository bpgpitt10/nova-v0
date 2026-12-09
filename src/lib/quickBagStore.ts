import {
  getAllowedUserRecord,
  getCurrentLooperUser,
  getSupabaseClient,
  isSupabaseConfigured,
} from '../cloud/supabaseClient'
import { getActiveBagClubIds, type Club } from './bagConfig'
import { QUICK_BAG_STORAGE_KEY, persistWorkingCacheValueForActiveUser, workingCacheBelongsToThisTab } from './localUserScope'
import { isShotIncludedInAnalysis } from './historicalModel'
import { STOCK_SHOT_VARIANT_ID, resolveShotVariantId } from './shotVariants'
import type { SavedSession } from '../types'
import {
  ANCHOR_CLUBS,
  BLEND_RULES,
  buildQuickBagPrior,
  type AnchorClub,
  type QuickBagInput,
  type QuickBagPrior,
  type ShotShape,
} from './quickBag'

/**
 * Where the Quick Bag lives: the browser's per-user cache (so the Live Caddie
 * workers get it synchronously) and the `quick_bags` table (one row per
 * account, so the sim PC and the MacBook agree).
 */

export const QUICK_BAG_UPDATED_EVENT = 'looper-quick-bag-updated'

const SHAPES: readonly ShotShape[] = ['draw', 'neutral', 'fade']

const parseRescale = (value: unknown): QuickBagInput['rescale'] => {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (v.choice !== 'adjust' && v.choice !== 'leave') return null
  return {
    choice: v.choice,
    clubs: Array.isArray(v.clubs) ? v.clubs.filter((c): c is string => typeof c === 'string') : [],
    at: typeof v.at === 'string' ? v.at : new Date(0).toISOString(),
    ...(v.before && typeof v.before === 'object'
      ? { before: Object.fromEntries(Object.entries(v.before as Record<string, unknown>)
          .filter(([, carry]) => carry === null || (typeof carry === 'number' && Number.isFinite(carry)))) as Record<string, number | null> }
      : {}),
    ...(Array.isArray(v.kept) ? { kept: v.kept.filter((c): c is string => typeof c === 'string') } : {}),
    ...(Array.isArray(v.switched)
      ? { switched: v.switched.flatMap((row) => {
          const r = row as Record<string, unknown>
          return typeof r?.club === 'string' && [r.fromYds, r.toYds, r.shots].every((n) => typeof n === 'number' && Number.isFinite(n))
            ? [{ club: r.club, fromYds: r.fromYds as number, toYds: r.toYds as number, shots: r.shots as number }]
            : []
        }) }
      : {}),
  }
}

const parseInput = (value: unknown): QuickBagInput | null => {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const anchorsRaw = v.anchors as Record<string, unknown> | undefined
  if (!anchorsRaw || typeof anchorsRaw !== 'object') return null
  const anchors = {} as Record<AnchorClub, { carryYds: number; shape: ShotShape }>
  for (const club of ANCHOR_CLUBS) {
    const a = anchorsRaw[club] as Record<string, unknown> | undefined
    const carry = a?.carryYds
    if (typeof carry !== 'number' || !Number.isFinite(carry)) return null
    const shape = SHAPES.includes(a?.shape as ShotShape) ? (a!.shape as ShotShape) : 'neutral'
    anchors[club] = { carryYds: carry, shape }
  }
  const clubs = Array.isArray(v.clubs) ? (v.clubs.filter((c) => typeof c === 'string') as Club[]) : []
  const overridesRaw = v.carryOverrides as Record<string, unknown> | undefined
  const carryOverrides: Partial<Record<Club, number>> = {}
  if (overridesRaw && typeof overridesRaw === 'object') {
    for (const [club, carry] of Object.entries(overridesRaw)) {
      if (typeof carry === 'number' && Number.isFinite(carry)) carryOverrides[club as Club] = carry
    }
  }
  return {
    version: 1,
    handicap: typeof v.handicap === 'number' && Number.isFinite(v.handicap) ? v.handicap : null,
    anchors,
    clubs: clubs.length ? clubs : getActiveBagClubIds(),
    carryOverrides,
    handed: v.handed === 'left' ? 'left' : 'right',
    savedAt: typeof v.savedAt === 'string' ? v.savedAt : new Date(0).toISOString(),
    rescale: parseRescale(v.rescale),
  }
}

export const loadQuickBagInput = (): QuickBagInput | null => {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(QUICK_BAG_STORAGE_KEY)
    return raw ? parseInput(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

let memo: { raw: string | null; clubsKey: string; prior: QuickBagPrior | null } | null = null

/**
 * The prior for the current bag, built from the saved inputs and the clubs in
 * the bag setup (the bag can change after the Quick Bag was saved; the prior
 * always covers the clubs the player carries now).
 */
export const loadQuickBagPrior = (): QuickBagPrior | null => {
  if (typeof window === 'undefined') return null
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(QUICK_BAG_STORAGE_KEY)
  } catch {
    return null
  }
  const clubs = getActiveBagClubIds()
  const clubsKey = clubs.join(',')
  if (memo && memo.raw === raw && memo.clubsKey === clubsKey) return memo.prior
  let prior: QuickBagPrior | null = null
  if (raw) {
    try {
      const input = parseInput(JSON.parse(raw))
      if (input) prior = buildQuickBagPrior({ ...input, clubs })
    } catch {
      prior = null
    }
  }
  memo = { raw, clubsKey, prior }
  return prior
}

export const hasQuickBag = (): boolean => loadQuickBagInput() != null

const SKIP_KEY = 'looper-quick-bag-skipped-v1'

/** The player chose the range over a starting bag; don't ask again on this browser. */
export const skipQuickBag = () => {
  try {
    window.localStorage.setItem(SKIP_KEY, new Date().toISOString())
  } catch {
    // storage unavailable: the step shows again next time, which is fine
  }
  window.dispatchEvent(new Event(QUICK_BAG_UPDATED_EVENT))
}

export const quickBagSkipped = (): boolean => {
  try {
    return window.localStorage.getItem(SKIP_KEY) != null
  } catch {
    return false
  }
}

/** Included Stock range swings per club, from the saved sessions. */
export const rangeSwingsByClub = (sessions: readonly SavedSession[]): Map<string, number> => {
  const counts = new Map<string, number>()
  for (const session of sessions) {
    if (session.metadata?.includeInAnalysis === false) continue
    for (const shot of session.shots) {
      if (!isShotIncludedInAnalysis(shot)) continue
      if (resolveShotVariantId(shot.shotVariantId) !== STOCK_SHOT_VARIANT_ID) continue
      counts.set(String(shot.club), (counts.get(String(shot.club)) ?? 0) + 1)
    }
  }
  return counts
}

/** Clubs in the bag whose carry is the range's (BLEND_RULES.carry.fullAt swings or more). */
export const measuredClubs = (sessions: readonly SavedSession[], clubs: readonly Club[]): Club[] => {
  const counts = rangeSwingsByClub(sessions)
  return clubs.filter((club) => (counts.get(club) ?? 0) >= BLEND_RULES.carry.fullAt)
}

/**
 * A player whose bag isn't ready (fewer than half its clubs measured on the
 * range), with no starting bag and who hasn't skipped, gets the starting-bag
 * step before the app. Someone with two sessions on three clubs can't play a
 * round any more than someone with none (Dave and Nathan, 11/6).
 */
export const needsQuickBagStep = (sessions: readonly SavedSession[]): boolean => {
  if (hasQuickBag() || quickBagSkipped()) return false
  const clubs = getActiveBagClubIds()
  if (clubs.length === 0) return false
  return measuredClubs(sessions, clubs).length < clubs.length / 2
}

const writeLocal = (input: QuickBagInput | null) => {
  const serialized = input ? JSON.stringify(input) : null
  if (!workingCacheBelongsToThisTab()) return
  if (serialized) window.localStorage.setItem(QUICK_BAG_STORAGE_KEY, serialized)
  else window.localStorage.removeItem(QUICK_BAG_STORAGE_KEY)
  persistWorkingCacheValueForActiveUser(QUICK_BAG_STORAGE_KEY, serialized)
  memo = null
  window.dispatchEvent(new Event(QUICK_BAG_UPDATED_EVENT))
}

export type QuickBagSyncResult =
  | { status: 'synced' }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; error: string }

export const syncQuickBagToCloud = async (input: QuickBagInput): Promise<QuickBagSyncResult> => {
  if (!isSupabaseConfigured()) return { status: 'skipped', reason: 'not-configured' }
  try {
    const user = await getCurrentLooperUser()
    if (!user) return { status: 'skipped', reason: 'signed-out' }
    if (!(await getAllowedUserRecord(user))) return { status: 'skipped', reason: 'not-allowed' }
    const client = await getSupabaseClient()
    const result = await client.from<unknown>('quick_bags').upsert(
      {
        user_id: user.id,
        handicap: input.handicap,
        anchors: input.anchors,
        clubs: input.clubs,
        carry_overrides: input.carryOverrides ?? {},
        bag_rescale: input.rescale ?? null,
        handed: input.handed,
        saved_at: input.savedAt,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    )
    if (result.error) return { status: 'failed', error: result.error.message }
    return { status: 'synced' }
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
}

/** Save the player's answers locally and to the account. */
export const saveQuickBag = (input: Omit<QuickBagInput, 'version' | 'savedAt'>): QuickBagInput => {
  // The Quick Bag page doesn't know about the "adjust the rest of your bag?" answer: keep it, or saving
  // the bag (the pop-up's own "edit the numbers yourself" link) wipes it and the question comes back.
  const rescale = input.rescale !== undefined ? input.rescale : loadQuickBagInput()?.rescale ?? null
  const full: QuickBagInput = { ...input, rescale, version: 1, savedAt: new Date().toISOString() }
  writeLocal(full)
  void syncQuickBagToCloud(full).then((result) => {
    if (result.status === 'failed') console.warn('[Quick Bag] cloud save failed; local copy kept', result.error)
  })
  return full
}

/**
 * The player's answer to "adjust the rest of your starting bag?". Kept with the bag (the answers
 * typed at signup aren't touched: the adjustment is worked out from them each time).
 */
export const saveQuickBagRescale = (choice: 'adjust' | 'leave', clubs: readonly string[]): QuickBagInput | null => {
  const input = loadQuickBagInput()
  if (!input) return null
  const kept = input.rescale?.kept
  const full: QuickBagInput = { ...input, rescale: { choice, clubs: [...clubs], at: new Date().toISOString(), ...(kept ? { kept } : {}) }, savedAt: new Date().toISOString() }
  writeLocal(full)
  void syncQuickBagToCloud(full).then((result) => {
    if (result.status === 'failed') console.warn('[Quick Bag] cloud save failed; local copy kept', result.error)
  })
  return full
}

/** Save a whole new bag input (the bag question's answer, or putting it back), locally and to the account. */
export const saveQuickBagInput = (input: QuickBagInput): QuickBagInput => {
  const full: QuickBagInput = { ...input, savedAt: new Date().toISOString() }
  writeLocal(full)
  void syncQuickBagToCloud(full).then((result) => {
    if (result.status === 'failed') console.warn('[Quick Bag] cloud save failed; local copy kept', result.error)
  })
  return full
}

export const clearQuickBagLocal = () => {
  if (typeof window === 'undefined') return
  writeLocal(null)
}

type QuickBagRow = {
  handicap: number | null
  anchors: unknown
  clubs: unknown
  carry_overrides: unknown
  bag_rescale?: unknown
  handed: string | null
  saved_at: string | null
}

/** The account's Quick Bag, applied to this browser when newer than the local copy. */
export const hydrateQuickBagForUser = async (userId: string): Promise<QuickBagInput | null> => {
  const client = await getSupabaseClient()
  const result = await client
    .from<QuickBagRow>('quick_bags')
    .select('handicap, anchors, clubs, carry_overrides, bag_rescale, handed, saved_at')
    .eq('user_id', userId)
    .maybeSingle()
  if (result.error) throw new Error(result.error.message)
  if (!result.data) return null
  const parsed = parseInput({
    handicap: result.data.handicap,
    anchors: result.data.anchors,
    clubs: result.data.clubs,
    carryOverrides: result.data.carry_overrides,
    rescale: result.data.bag_rescale,
    handed: result.data.handed,
    savedAt: result.data.saved_at,
  })
  if (!parsed) return null
  const local = loadQuickBagInput()
  if (!local || new Date(parsed.savedAt).getTime() > new Date(local.savedAt).getTime()) {
    writeLocal(parsed)
  }
  return parsed
}

/** A linked player's Quick Bag prior for their clubs (multiplayer phase 2). Read only: this browser's
 * own Quick Bag is untouched. */
export const fetchQuickBagPriorForUser = async (userId: string, clubs: readonly Club[]): Promise<QuickBagPrior | null> => {
  const client = await getSupabaseClient()
  const result = await client
    .from<QuickBagRow>('quick_bags')
    .select('handicap, anchors, clubs, carry_overrides, bag_rescale, handed, saved_at')
    .eq('user_id', userId)
    .maybeSingle()
  if (result.error) throw new Error(result.error.message)
  if (!result.data) return null
  const input = parseInput({
    handicap: result.data.handicap,
    anchors: result.data.anchors,
    clubs: result.data.clubs,
    carryOverrides: result.data.carry_overrides,
    rescale: result.data.bag_rescale,
    handed: result.data.handed,
    savedAt: result.data.saved_at,
  })
  return input ? buildQuickBagPrior({ ...input, clubs: [...clubs] }) : null
}
