// Warm-up swings on the Practice Range (Brian, 29 Nov): said or tapped on, they are saved but kept
// out of the bag, and deleted a week later unless the player keeps them in Manage Data.
import type { Shot } from '../types'

export const WARMUP_KEEP_DAYS = 7
const DAY_MS = 86_400_000

type WarmupShot = Pick<Shot, 'warmup' | 'included' | 'capturedAt'>

export const isWarmupShot = (shot: Pick<Shot, 'warmup' | 'included'>) => shot.warmup === true && !shot.included

/** Whole days left before a warm-up swing is deleted; null for a shot that is not a warm-up. */
export const warmupDaysLeft = (shot: WarmupShot, nowMs = Date.now()): number | null => {
  if (!isWarmupShot(shot)) return null
  const at = Date.parse(shot.capturedAt)
  if (!Number.isFinite(at)) return WARMUP_KEEP_DAYS
  return Math.max(0, Math.ceil((at + WARMUP_KEEP_DAYS * DAY_MS - nowMs) / DAY_MS))
}

export const isExpiredWarmup = (shot: WarmupShot, nowMs = Date.now()) => {
  if (!isWarmupShot(shot)) return false
  const at = Date.parse(shot.capturedAt)
  return Number.isFinite(at) && nowMs - at > WARMUP_KEEP_DAYS * DAY_MS
}

export const asWarmup = <T extends Shot>(shot: T): T => ({ ...shot, included: false, warmup: true })
export const keepWarmup = <T extends Shot>(shot: T): T => ({ ...shot, included: true, warmup: false })
