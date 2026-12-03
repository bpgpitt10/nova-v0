import { getSupabaseClient } from '../cloud/supabaseClient'
import { courseNameMatchScore } from './courseNameMatch'

/**
 * The course crosswalk (Supabase `course_crosswalk`, built by
 * tools/course_model/build_crosswalk.py from SGT's public GSPro course
 * manifest): GSPro's course folder key -> the real course on OpenStreetMap,
 * matched once near the course's own coordinates. Loading a course reads this
 * before any name search, so "Greywolf" can't turn into Point Grey.
 */

export type CrosswalkStatus = 'matched' | 'review' | 'no-map' | 'fictional'

export type CrosswalkCandidate = Readonly<{
  type: 'way' | 'relation'
  id: number
  name: string
  distanceM: number
  score: number
}>

export type CrosswalkRow = Readonly<{
  sgt_id: number
  name: string
  location: string
  lat: number | null
  lon: number | null
  gspro_folder: string | null
  status: CrosswalkStatus
  osm_type: 'way' | 'relation' | null
  osm_id: number | null
  osm_name: string | null
  candidates: readonly CrosswalkCandidate[]
  verified: boolean
}>

const COLUMNS = 'sgt_id, name, location, lat, lon, gspro_folder, status, osm_type, osm_id, osm_name, candidates, verified'

/** The crosswalk row for a GSPro course key (GSPro's course folder), or null. */
export const crosswalkForGsproKey = async (courseKey: string): Promise<CrosswalkRow | null> => {
  const key = courseKey.trim()
  if (!key) return null
  const client = await getSupabaseClient()
  const { data, error } = await client
    .from<CrosswalkRow[]>('course_crosswalk')
    .select(COLUMNS)
    .eq('gspro_folder', key)
    .limit(1)
  if (error) throw new Error(error.message)
  return data?.[0] ?? null
}

/** Crosswalk rows for many GSPro course keys at once (the Load page's list). */
export const crosswalkForGsproKeys = async (courseKeys: readonly string[]): Promise<Map<string, CrosswalkRow>> => {
  const keys = [...new Set(courseKeys.map((k) => k.trim()).filter(Boolean))]
  const out = new Map<string, CrosswalkRow>()
  if (!keys.length) return out
  const client = await getSupabaseClient()
  for (let i = 0; i < keys.length; i += 100) {
    const { data, error } = await client
      .from<CrosswalkRow[]>('course_crosswalk')
      .select(COLUMNS)
      .in('gspro_folder', keys.slice(i, i + 100))
    if (error) throw new Error(error.message)
    for (const row of data ?? []) if (row.gspro_folder) out.set(row.gspro_folder, row)
  }
  return out
}

export type CrosswalkDecision =
  | Readonly<{ kind: 'load'; name: string; location: string; lat: number; lon: number; osmType: 'way' | 'relation'; osmId: number }>
  | Readonly<{ kind: 'pick'; candidates: ReadonlyArray<{ name: string; location: string; lat: number; lon: number; osmType: 'way' | 'relation'; osmId: number; distanceM: number | null }> }>
  | Readonly<{ kind: 'not-on-map'; reason: string }>
  | Readonly<{ kind: 'unknown' }>

/** What the Load button should do for this crosswalk row. */
export const crosswalkDecision = (row: CrosswalkRow | null): CrosswalkDecision => {
  if (!row) return { kind: 'unknown' }
  if (row.status === 'fictional') return { kind: 'not-on-map', reason: 'a fictional course (no real place to map)' }
  if (row.status === 'no-map') return { kind: 'not-on-map', reason: "the real course isn't mapped yet" }
  if (row.lat == null || row.lon == null) return { kind: 'unknown' }
  const { lat, lon } = row
  if (row.status === 'matched' && row.osm_type && row.osm_id) {
    return { kind: 'load', name: row.name, location: row.location, lat, lon, osmType: row.osm_type, osmId: row.osm_id }
  }
  const candidates = (row.candidates ?? []).filter((c) => (c.type === 'way' || c.type === 'relation') && c.id)
  if (candidates.length === 0) return { kind: 'unknown' }
  return {
    kind: 'pick',
    candidates: candidates.map((c) => ({
      name: c.name || `${row.name} (outline with no name, ${Math.round(c.distanceM / 100) / 10} km away)`,
      location: row.location,
      lat, lon, osmType: c.type, osmId: c.id,
      distanceM: Number.isFinite(c.distanceM) ? c.distanceM : null,
    })),
  }
}

// ---- From a map outline back to GSPro (course loaded by name search) ------

/** One GSPro course on the outline: its name must match (same name, or one contains the other). */
export const CROSSWALK_NAME_MATCH = 0.8
/**
 * Several GSPro courses share the outline (Streamsong Red and Blue, Oakland Hills South and North):
 * only one named exactly like the course. "Links" is a filler word, so RTJ Grand National's Links
 * Course "contains" its Lake Course; only an exact name tells them apart. Same rule as the load
 * worker (tools/course_model/course_load_worker.py, crosswalk_keys_for_name).
 */
export const CROSSWALK_SHARED_OUTLINE_MATCH = 1

export type OutlineCrosswalkRow = Readonly<{
  name: string
  gspro_folder: string | null
  gspro_keys: readonly string[] | null
  osm_type: 'way' | 'relation' | null
  osm_id: number | null
}>

/** Matched crosswalk rows on these map outlines (the search results' outlines). */
export const crosswalkForOutlines = async (
  outlines: ReadonlyArray<Readonly<{ osmType: string; osmId: number }>>,
): Promise<OutlineCrosswalkRow[]> => {
  const ids = [...new Set(outlines.map((o) => o.osmId).filter((id) => Number.isFinite(id) && id > 0))]
  if (!ids.length) return []
  const client = await getSupabaseClient()
  const { data, error } = await client
    .from<OutlineCrosswalkRow[]>('course_crosswalk')
    .select('name, gspro_folder, gspro_keys, osm_type, osm_id')
    .eq('status', 'matched')
    .in('osm_id', ids.slice(0, 100))
  if (error) throw new Error(error.message)
  return data ?? []
}

/** The GSPro keys of the crosswalk rows on this outline that are this course, by name. */
export const gsproKeysForOutline = (
  rows: readonly OutlineCrosswalkRow[],
  outline: Readonly<{ osmType: string; osmId: number; name: string }>,
): string[] => {
  const onOutline = rows.filter((row) => row.osm_type === outline.osmType && row.osm_id === outline.osmId)
  const need = onOutline.length > 1 ? CROSSWALK_SHARED_OUTLINE_MATCH : CROSSWALK_NAME_MATCH
  const keys = onOutline
    .filter((row) => courseNameMatchScore(row.name, outline.name) >= need)
    .flatMap((row) => [...(row.gspro_keys ?? []), row.gspro_folder ?? ''])
    .map((key) => key.trim())
    .filter(Boolean)
  return [...new Set(keys)]
}

/**
 * The player's own GSPro course for a search result, when the crosswalk says it is that
 * course: "This is your GSPro course Wildwood Green". Null when none, or when the outline's
 * keys point at more than one of the player's courses.
 */
export const yourGsproCourseForOutline = <T extends Readonly<{ courseKey: string; courseName: string }>>(
  rows: readonly OutlineCrosswalkRow[],
  outline: Readonly<{ osmType: string; osmId: number; name: string }>,
  library: readonly T[],
): T | null => {
  const keys = new Set(gsproKeysForOutline(rows, outline).map((key) => key.toLowerCase()))
  if (!keys.size) return null
  const yours = library.filter((course) => keys.has(course.courseKey.trim().toLowerCase()))
  return yours.length === 1 ? yours[0] : null
}
