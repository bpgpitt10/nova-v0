import { getCurrentLooperUser, getSupabaseClient } from '../cloud/supabaseClient'
import type { ShotVerdict } from './shotCheck'
import { DETECTOR_VERSION, type RackMark } from './rackDetector'
import type { Burst, Crop } from './rackCapture'

/**
 * Sending club rack snapshots to Looper, when the player has said yes.
 *
 * Off by default. The database turns it off again after five sessions that had calls in them
 * (supabase/migrations/20261224_club_rack_snapshots.sql). Everything a player sent can be deleted.
 */

export const SESSIONS_ASKED = 5
const BUCKET = 'club-rack'

export type Sharing = { enabled: boolean; sessionsSent: number; endedBy: 'player' | 'five-sessions' | null }
export type SharedSetup = { width: number; height: number; facing: string; marks: RackMark[]; crop: Crop }
export type SharedEvent = { n: number; club: string; kind: 'out' | 'back' | 'missed'; guess?: boolean; score?: number; outBefore: string[] }

export type SessionRow = {
  id: string; email: string | null; created_at: string; device: string | null; detector: string | null
  setup: SharedSetup; setup_photo_path: string | null; calls: number; wrong: number; missed: number; counted: boolean; by_hand: boolean
}
export type EventRow = {
  id: number; n: number; at: string; club: string; kind: string; guess: boolean; score: number | null; wrong: boolean
  out_before: string[]; frames: Burst['frames'] | null; image_path: string | null
  /** What the shot said about this call, once the column exists. */
  shot?: ShotVerdict | null
}

type Result<T> = { data: T | null; error: { message: string } | null }
type Storage = {
  from(bucket: string): {
    upload(path: string, body: Blob, options?: Record<string, unknown>): Promise<Result<unknown>>
    remove(paths: string[]): Promise<Result<unknown>>
    createSignedUrl(path: string, seconds: number): Promise<Result<{ signedUrl: string }>>
  }
}

const ok = async <T>(query: PromiseLike<Result<T>>): Promise<T | null> => {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data
}
const client = async () => {
  const c = await getSupabaseClient()
  return { db: c, files: (c as unknown as { storage: Storage }).storage.from(BUCKET) }
}
const me = async () => {
  const user = await getCurrentLooperUser()
  if (!user) throw new Error('Sign in to Looper first.')
  return user
}

type SharingRow = { enabled: boolean; sessions_sent: number; ended_by: Sharing['endedBy'] }

/** Null: this player has never been asked. */
export async function readSharing(): Promise<Sharing | null> {
  const { db } = await client()
  const user = await me()
  const row = (await db.from<SharingRow>('club_rack_sharing').select('enabled, sessions_sent, ended_by').eq('user_id', user.id).maybeSingle()).data
  return row ? { enabled: row.enabled, sessionsSent: row.sessions_sent, endedBy: row.ended_by } : null
}

/** Yes starts a fresh run of five sessions. No is remembered too, so the question isn't asked every visit. */
export async function setSharing(enabled: boolean): Promise<Sharing> {
  const { db } = await client()
  const user = await me()
  const now = new Date().toISOString()
  const values = enabled
    ? { user_id: user.id, enabled: true, sessions_sent: 0, ended_by: null, enabled_at: now, updated_at: now }
    : { user_id: user.id, enabled: false, ended_by: 'player', updated_at: now }
  const { error } = await db.from('club_rack_sharing').upsert(values, { onConflict: 'user_id' })
  if (error) throw new Error(error.message)
  // Read it back: on Brian's first phone test (24 Dec) the box went away and nothing had been saved.
  const saved = await readSharing()
  if (!saved || saved.enabled !== enabled) throw new Error('your answer did not reach Looper. Check your connection and tap again.')
  return saved
}

/** One time on the rack. The session row and setup photo are only sent with the first call. */
export class RackUpload {
  private session: Promise<{ id: string; userId: string }> | null = null
  private readonly setup: SharedSetup
  private readonly photo: () => Promise<Blob>
  private readonly byHand: boolean

  constructor(setup: SharedSetup, photo: () => Promise<Blob>, byHand: boolean) {
    this.setup = setup
    this.photo = photo
    this.byHand = byHand
  }

  private open() {
    this.session ??= (async () => {
      const { db, files } = await client()
      const user = await me()
      const row = await ok(db.from<{ id: string }>('club_rack_sessions').insert({
        user_id: user.id, email: user.email ?? null, device: navigator.userAgent.slice(0, 300), detector: DETECTOR_VERSION,
        setup: this.setup, by_hand: this.byHand,
      }).select('id').single())
      if (!row) throw new Error('Looper could not start the upload.')
      const path = `${user.id}/${row.id}/setup.jpg`
      const sent = await files.upload(path, await this.photo(), { contentType: 'image/jpeg', upsert: true })
      if (!sent.error) await ok(db.from('club_rack_sessions').update({ setup_photo_path: path }).eq('id', row.id))
      return { id: row.id, userId: user.id }
    })()
    // A failed start is tried again with the next call.
    this.session.catch(() => { this.session = null })
    return this.session
  }

  /** Send one call. Returns its id, for marking it wrong later. */
  async send(event: SharedEvent, burst: Burst | null): Promise<number> {
    const { db, files } = await client()
    const session = await this.open()
    let path: string | null = null
    if (burst) {
      path = `${session.userId}/${session.id}/${String(event.n).padStart(3, '0')}.jpg`
      const sent = await files.upload(path, burst.blob, { contentType: 'image/jpeg', upsert: true })
      if (sent.error) path = null
    }
    const row = await ok(db.from<{ id: number }>('club_rack_events').insert({
      session_id: session.id, user_id: session.userId, n: event.n, club: event.club, kind: event.kind,
      guess: Boolean(event.guess), score: event.score ?? null, out_before: event.outBefore,
      frames: burst && path ? burst.frames : null, image_path: path,
    }).select('id').single())
    if (!row) throw new Error('Looper could not save that call.')
    return row.id
  }

  async markWrong(id: number, wrong: boolean) {
    const { db } = await client()
    await ok(db.from('club_rack_events').update({ wrong }).eq('id', id))
  }

  /** What the shot said about this call. It's the label a call gets with nobody tapping. */
  async markShot(id: number, shot: ShotVerdict) {
    const { db } = await client()
    await ok(db.from('club_rack_events').update({ shot }).eq('id', id))
  }
}

/** How much this player has sent. */
export async function readSent(): Promise<{ sessions: number; pictures: number }> {
  const { db } = await client()
  const user = await me()
  const sessions = (await ok(db.from<{ id: string }[]>('club_rack_sessions').select('id').eq('user_id', user.id))) ?? []
  const events = (await ok(db.from<{ id: number }[]>('club_rack_events').select('id').eq('user_id', user.id).not('image_path', 'is', null))) ?? []
  return { sessions: sessions.length, pictures: events.length }
}

/** Delete every picture and record this player sent. Leaves the switch as it is. */
export async function deleteEverythingSent(): Promise<void> {
  const { db, files } = await client()
  const user = await me()
  const sessions = (await ok(db.from<{ setup_photo_path: string | null }[]>('club_rack_sessions').select('setup_photo_path').eq('user_id', user.id))) ?? []
  const events = (await ok(db.from<{ image_path: string | null }[]>('club_rack_events').select('image_path').eq('user_id', user.id))) ?? []
  const paths = [...sessions.map((s) => s.setup_photo_path), ...events.map((e) => e.image_path)].filter((p): p is string => Boolean(p))
  for (let i = 0; i < paths.length; i += 100) {
    const gone = await files.remove(paths.slice(i, i + 100))
    if (gone.error) throw new Error(gone.error.message)
  }
  // The calls go with their sessions.
  await ok(db.from('club_rack_sessions').delete().eq('user_id', user.id))
}

// ---- Looper admin: every tester's sessions ----

export async function listSessionsForAdmin(): Promise<SessionRow[]> {
  const { db } = await client()
  return (await ok(db.from<SessionRow[]>('club_rack_sessions').select('*').order('created_at', { ascending: false }).limit(200))) ?? []
}

export async function listEventsForAdmin(sessionId: string): Promise<EventRow[]> {
  const { db } = await client()
  return (await ok(db.from<EventRow[]>('club_rack_events').select('*').eq('session_id', sessionId).order('n', { ascending: true }))) ?? []
}

export async function pictureUrl(path: string): Promise<string | null> {
  const { files } = await client()
  return (await files.createSignedUrl(path, 3600)).data?.signedUrl ?? null
}
