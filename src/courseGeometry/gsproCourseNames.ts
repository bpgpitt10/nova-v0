/**
 * GSPro's own name and location for each course folder key ("BondHeadNorth" is
 * "The Club at Bond Head - North", Bond Head, Ontario, Canada), from the
 * player's installed-course list: the companion on the sim PC, or the copy
 * saved to the account (`gspro_library`) on any other device.
 *
 * The course lookup (resolveCourseIdFromGsproName) uses it when a folder key
 * matches no loaded course: GSPro's own name, exactly as a loaded course is
 * named, links them. 6 Dec: Bond Head North was loaded and played the same
 * evening, but `BondHeadNorth` matched none of its names, so the round ran
 * without the map. Exact names only: looser name matches linked the wrong
 * course 6 times in 9 on the players' libraries (Pinehurst 8 → No. 2, Sand
 * Valley → Mammoth Dunes, Country Club at Castle Pines → Castle Pines Golf Club).
 */

export type GsproCourseName = Readonly<{ courseKey: string; courseName: string; location: string }>

const CACHE_KEY = 'looper.gspro-course-names.v1'

/** Course names compared the way the course catalog compares them. */
export const normalizeGsproCourseName = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const PLACE_ABBREVIATIONS: Readonly<Record<string, string>> = {
  al: 'alabama', ak: 'alaska', az: 'arizona', ar: 'arkansas', ca: 'california', co: 'colorado',
  ct: 'connecticut', de: 'delaware', fl: 'florida', ga: 'georgia', hi: 'hawaii', id: 'idaho',
  il: 'illinois', in: 'indiana', ia: 'iowa', ks: 'kansas', ky: 'kentucky', la: 'louisiana', me: 'maine',
  md: 'maryland', ma: 'massachusetts', mi: 'michigan', mn: 'minnesota', ms: 'mississippi', mo: 'missouri',
  mt: 'montana', ne: 'nebraska', nv: 'nevada', nh: 'new hampshire', nj: 'new jersey', nm: 'new mexico',
  ny: 'new york', nc: 'north carolina', nd: 'north dakota', oh: 'ohio', ok: 'oklahoma', or: 'oregon',
  pa: 'pennsylvania', ri: 'rhode island', sc: 'south carolina', sd: 'south dakota', tn: 'tennessee',
  tx: 'texas', ut: 'utah', vt: 'vermont', va: 'virginia', wa: 'washington', wv: 'west virginia',
  wi: 'wisconsin', wy: 'wyoming', dc: 'district of columbia',
  on: 'ontario', bc: 'british columbia', ab: 'alberta', qc: 'quebec', ns: 'nova scotia', nb: 'new brunswick',
  mb: 'manitoba', sk: 'saskatchewan', pe: 'prince edward island', nl: 'newfoundland and labrador',
}
const PLACE_FILLER = new Set(['usa', 'us', 'united', 'states', 'america', 'of', 'the', 'and', 'canada', 'uk', 'kingdom', 'county', 'island'])

const placeWords = (location: string | null | undefined): Set<string> => {
  const words = new Set<string>()
  for (const part of (location ?? '').split(',')) {
    const normalized = normalizeGsproCourseName(part)
    if (!normalized) continue
    for (const word of (PLACE_ABBREVIATIONS[normalized] ?? normalized).split(' ')) {
      if (word.length > 1 && !PLACE_FILLER.has(word)) words.add(word)
    }
  }
  return words
}

/**
 * False only when both places are known and share no word ("Bond Head, Ontario, Canada" and
 * "New Tecumseth, Ontario" share Ontario; "Harrison, ID" is Idaho). Same-named courses in
 * different places stay apart; a missing location never blocks a match.
 */
export const samePlace = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const left = placeWords(a)
  const right = placeWords(b)
  if (left.size === 0 || right.size === 0) return true
  for (const word of left) if (right.has(word)) return true
  return false
}

const byKey = new Map<string, GsproCourseName>()

const valid = (row: unknown): row is GsproCourseName => {
  const r = row as Partial<GsproCourseName> | null
  return Boolean(r && typeof r.courseKey === 'string' && r.courseKey.trim() && typeof r.courseName === 'string')
}

const put = (row: GsproCourseName) => {
  const key = normalizeGsproCourseName(row.courseKey)
  if (!key || !row.courseName.trim()) return
  byKey.set(key, { courseKey: row.courseKey.trim(), courseName: row.courseName.trim(), location: (row.location ?? '').trim() })
}

try {
  const raw = typeof window !== 'undefined' ? window.localStorage.getItem(CACHE_KEY) : null
  const parsed = raw ? JSON.parse(raw) as unknown : null
  if (Array.isArray(parsed)) parsed.filter(valid).forEach(put)
} catch {
  // no cache
}

/** GSPro's name for a course folder key, if the player's course list has it. */
export const gsproCourseNameFor = (courseKey: string): GsproCourseName | null =>
  byKey.get(normalizeGsproCourseName(courseKey)) ?? null

/** Add courses from an installed-course list (newer rows replace older ones for the same key). */
export const addGsproCourseNames = (rows: ReadonlyArray<Partial<GsproCourseName> & { courseKey: string }>) => {
  let changed = false
  for (const row of rows) {
    const next = { courseKey: row.courseKey, courseName: row.courseName ?? '', location: row.location ?? '' }
    if (!valid(next)) continue
    const before = byKey.get(normalizeGsproCourseName(next.courseKey))
    put(next)
    const after = byKey.get(normalizeGsproCourseName(next.courseKey))
    if (after && (before?.courseName !== after.courseName || before?.location !== after.location)) changed = true
  }
  if (!changed) return
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify([...byKey.values()].slice(0, 3000)))
  } catch {
    // memory copy is enough
  }
}

/** Tests only. */
export const clearGsproCourseNames = () => byKey.clear()
