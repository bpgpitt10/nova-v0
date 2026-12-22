/**
 * Deleting range data so it stays deleted (22 Dec 2026).
 *
 * Manage Data's Delete removed sessions and shots from this browser only. The account's copy stayed
 * in the cloud, and the next page load merged it straight back (cloudBootstrap: every cloud session
 * this browser doesn't have is added). So deleted data kept coming back, here and on every other
 * browser.
 *
 * Now a delete:
 *   1. is noted on this browser first, so a reload before the cloud answers can't bring it back;
 *   2. is removed from the account (sessions take their shots with them);
 *   3. reaches the account's other browsers: each one remembers what the cloud held last time it
 *      loaded, and anything the cloud no longer has was deleted somewhere, so it goes there too.
 *
 * Only Manage Data's own Delete buttons delete from the cloud. Nothing here runs from a merge or a
 * background save, so a browser with an old copy can never delete on its own.
 */
import type { SavedSession } from '../types'
import { getActiveLocalUserId } from '../lib/localUserScope'
import { getAllowedSignedInUser } from './cloudPersistence'
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient'

export type RangeDeletes = { sessions: string[]; shots: string[] }

const PENDING_KEY = 'looper-range-deletes-pending-v1'
const SEEN_KEY = 'looper-range-cloud-seen-v1'
/** The cloud returns at most this many rows a read; a full page may be cut short, so it proves nothing is gone. */
export const CLOUD_PAGE_ROWS = 1000
const CHUNK = 150

const keyFor = (base: string, userId: string) => `${base}:user:${userId}`

const readJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) as T : fallback
  } catch {
    return fallback
  }
}
const writeJson = (key: string, value: unknown) => {
  try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* full browser: the delete still goes to the cloud */ }
}

const cleanIds = (value: unknown): string[] =>
  (Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))] : [])

// ---- Pure pieces (tested in tools/test-range-deletes.mjs) ----

/** What a change to the saved sessions removed: whole sessions, and shots from sessions that stayed. */
export const removedBetween = (before: readonly SavedSession[], after: readonly SavedSession[]): RangeDeletes => {
  const afterById = new Map(after.map((session) => [session.id, session]))
  const sessions: string[] = []
  const shots: string[] = []
  before.forEach((session) => {
    const kept = afterById.get(session.id)
    if (!kept) { sessions.push(session.id); return }
    const keptShots = new Set(kept.shots.map((shot) => shot.id))
    session.shots.forEach((shot) => { if (!keptShots.has(shot.id)) shots.push(shot.id) })
  })
  return { sessions, shots }
}

/** Sessions without the deleted ones, and without deleted shots. Sessions aren't dropped for being empty. */
export const withoutDeleted = (sessions: readonly SavedSession[], deletes: RangeDeletes): SavedSession[] => {
  if (deletes.sessions.length === 0 && deletes.shots.length === 0) return [...sessions]
  const goneSessions = new Set(deletes.sessions)
  const goneShots = new Set(deletes.shots)
  return sessions
    .filter((session) => !goneSessions.has(session.id))
    .map((session) => (session.shots.some((shot) => goneShots.has(shot.id))
      ? { ...session, shots: session.shots.filter((shot) => !goneShots.has(shot.id)) }
      : session))
}

export const mergeDeletes = (a: RangeDeletes, b: RangeDeletes): RangeDeletes => ({
  sessions: cleanIds([...a.sessions, ...b.sessions]),
  shots: cleanIds([...a.shots, ...b.shots]),
})

/** A short stand-in for an id, so thousands of shot ids fit in the browser's storage. */
export const shortId = (id: string): string => {
  let a = 0x811c9dc5
  let b = 0x1b873593
  for (let i = 0; i < id.length; i += 1) {
    const code = id.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b + code, 0x85ebca6b) >>> 0
    b = (b ^ (b >>> 13)) >>> 0
  }
  return a.toString(36) + b.toString(36)
}

export type CloudSeen = { sessions: string[]; shots: string[] }

export const seenFrom = (cloud: readonly SavedSession[]): CloudSeen => ({
  sessions: cloud.map((session) => shortId(session.id)),
  shots: cloud.flatMap((session) => session.shots.map((shot) => shortId(shot.id))),
})

/**
 * What this browser still holds that the account deleted somewhere else: it was in the cloud the
 * last time this browser loaded and isn't now. Something never seen in the cloud (saved here while
 * offline) is never in this list. A cut-short or empty cloud read proves nothing, so it names nothing.
 */
export const deletedElsewhere = (
  local: readonly SavedSession[],
  seenBefore: CloudSeen | null,
  cloudNow: readonly SavedSession[],
): RangeDeletes => {
  if (!seenBefore) return { sessions: [], shots: [] }
  // An account that reads back empty is far more likely a sign-in that lapsed than a player who
  // deleted everything elsewhere: drop nothing, and let the next good load decide.
  if (cloudNow.length === 0) return { sessions: [], shots: [] }
  const cloudShotCount = cloudNow.reduce((count, session) => count + session.shots.length, 0)
  const sessionsComplete = cloudNow.length < CLOUD_PAGE_ROWS
  const shotsComplete = cloudShotCount < CLOUD_PAGE_ROWS
  const wasSession = new Set(seenBefore.sessions)
  const wasShot = new Set(seenBefore.shots)
  const nowSession = new Set(cloudNow.map((session) => shortId(session.id)))
  const nowShot = new Set(cloudNow.flatMap((session) => session.shots.map((shot) => shortId(shot.id))))
  const sessions: string[] = []
  const shots: string[] = []
  local.forEach((session) => {
    const key = shortId(session.id)
    if (sessionsComplete && wasSession.has(key) && !nowSession.has(key)) { sessions.push(session.id); return }
    if (!shotsComplete) return
    session.shots.forEach((shot) => {
      const shotKey = shortId(shot.id)
      if (wasShot.has(shotKey) && !nowShot.has(shotKey)) shots.push(shot.id)
    })
  })
  return { sessions, shots }
}

// ---- This browser's notes ----

export const loadPendingDeletes = (userId = getActiveLocalUserId()): RangeDeletes => {
  if (!userId || typeof window === 'undefined') return { sessions: [], shots: [] }
  const raw = readJson<Partial<RangeDeletes>>(keyFor(PENDING_KEY, userId), {})
  return { sessions: cleanIds(raw.sessions), shots: cleanIds(raw.shots) }
}

const savePendingDeletes = (userId: string, deletes: RangeDeletes) => {
  if (deletes.sessions.length === 0 && deletes.shots.length === 0) {
    try { window.localStorage.removeItem(keyFor(PENDING_KEY, userId)) } catch { /* nothing to clear */ }
    return
  }
  writeJson(keyFor(PENDING_KEY, userId), deletes)
}

export const loadCloudSeen = (userId: string): CloudSeen | null => {
  const raw = readJson<Partial<CloudSeen> | null>(keyFor(SEEN_KEY, userId), null)
  return raw && Array.isArray(raw.sessions) && Array.isArray(raw.shots)
    ? { sessions: cleanIds(raw.sessions), shots: cleanIds(raw.shots) } : null
}

export const saveCloudSeen = (userId: string, cloud: readonly SavedSession[]) => {
  // A cut-short read isn't the whole account: keep the last full picture instead.
  const shotCount = cloud.reduce((count, session) => count + session.shots.length, 0)
  if (cloud.length >= CLOUD_PAGE_ROWS || shotCount >= CLOUD_PAGE_ROWS) return
  writeJson(keyFor(SEEN_KEY, userId), seenFrom(cloud))
}

// ---- The cloud ----

export type RangeDeleteResult =
  | { status: 'deleted' }
  | { status: 'nothing' }
  /** Gone from this browser; the account's copy goes the next time Looper can reach the cloud. */
  | { status: 'pending'; reason: string }

const chunks = <T>(list: readonly T[]): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK))
  return out
}

const deleteFromCloud = async (userId: string, deletes: RangeDeletes) => {
  const client = await getSupabaseClient()
  // A session's shots go with it (the database removes them).
  for (const ids of chunks(deletes.sessions)) {
    const result = await client.from<unknown>('sessions').delete().eq('user_id', userId).in('id', ids)
    if (result.error) throw new Error(result.error.message)
  }
  for (const ids of chunks(deletes.shots)) {
    const result = await client.from<unknown>('shots').delete().eq('user_id', userId).in('id', ids)
    if (result.error) throw new Error(result.error.message)
  }
}

/**
 * Remove these sessions and shots from the account. They are noted on this browser first and the
 * note is only cleared once the cloud has confirmed, so they cannot come back in between.
 */
export const deleteRangeDataEverywhere = async (deletes: RangeDeletes): Promise<RangeDeleteResult> => {
  const wanted: RangeDeletes = { sessions: cleanIds(deletes.sessions), shots: cleanIds(deletes.shots) }
  if (wanted.sessions.length === 0 && wanted.shots.length === 0) return { status: 'nothing' }
  const localUserId = getActiveLocalUserId()
  if (localUserId) savePendingDeletes(localUserId, mergeDeletes(loadPendingDeletes(localUserId), wanted))
  if (!isSupabaseConfigured()) return { status: 'pending', reason: 'not-configured' }
  try {
    const user = await getAllowedSignedInUser()
    if (!user) return { status: 'pending', reason: 'signed-out' }
    await deleteFromCloud(user.id, wanted)
    const still = loadPendingDeletes(user.id)
    const done = { sessions: new Set(wanted.sessions), shots: new Set(wanted.shots) }
    savePendingDeletes(user.id, {
      sessions: still.sessions.filter((id) => !done.sessions.has(id)),
      shots: still.shots.filter((id) => !done.shots.has(id)),
    })
    return { status: 'deleted' }
  } catch (error) {
    return { status: 'pending', reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * At sign-in: finish any delete the cloud hasn't confirmed. Returns what is still waiting, which the
 * caller keeps out of what it loads from the cloud.
 */
export const flushPendingRangeDeletes = async (userId: string): Promise<RangeDeletes> => {
  const pending = loadPendingDeletes(userId)
  if (pending.sessions.length === 0 && pending.shots.length === 0) return pending
  try {
    await deleteFromCloud(userId, pending)
    savePendingDeletes(userId, { sessions: [], shots: [] })
    return { sessions: [], shots: [] }
  } catch {
    return pending
  }
}
