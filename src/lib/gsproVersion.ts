/**
 * Which GSPro version a shot was hit on (30 Nov 2026).
 *
 * GSPro's physics keep changing between versions, so every saved shot carries the version it
 * was hit on: without it the library of shots can't be compared across updates.
 *
 * GSPro writes one line near the top of its log each time it opens:
 *
 *   GSPro Version: 4.1.13
 *
 * Looper keeps the stretches of time it has seen each version running. GSPro only changes
 * version when it opens (and opening restarts the log), so:
 *   - while the same log keeps growing, the version is the one at its top;
 *   - a shot between two sightings of the same version was hit on that version;
 *   - a shot Looper can't place (before its first sighting, or after the last one by more than
 *     VERSION_GRACE_MS) is left without a version rather than guessed.
 */

export type GsproVersionSpan = Readonly<{ version: string; fromMs: number; toMs: number }>

const STORAGE_KEY = 'looper.gsproVersionSpans.v1'
const MAX_SPANS = 40
/** A shot this soon after the last sighting is the same GSPro session (a shot is saved a moment after the log line). */
export const VERSION_GRACE_MS = 10 * 60_000
/** The version line sits about 280 KB into the log; this much of its top is read. */
export const VERSION_HEAD_BYTES = 1_500_000

const VERSION_LINE = /GSPro Version:\s*(\d+(?:\.\d+){1,3})/g

/** The version in a stretch of GSPro's log (the last one named), or null. */
export const parseGsproVersion = (logText: string): string | null => {
  let found: string | null = null
  VERSION_LINE.lastIndex = 0
  for (let match = VERSION_LINE.exec(logText); match; match = VERSION_LINE.exec(logText)) found = match[1]
  return found
}

/**
 * When this opening of GSPro started, from the first dated line after the version line
 * ("11/19/2026 8:43:57 PM", about 30 lines on). The date is written the sim PC's own way, so
 * 3/4 can be March or April: the reading that isn't in the future and is nearest `nowMs` wins,
 * and one that can't be told is left out. The clock is the PC's, as the browser's is.
 */
const DATED = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})[ ,T]+(\d{1,2}):(\d{2}):(\d{2})(?:\s*([AaPp])\.?[Mm]\.?)?/
const DATED_YEAR_FIRST = /(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})[ ,T]+(\d{1,2}):(\d{2}):(\d{2})/
export const parseGsproLaunchMs = (logText: string, nowMs: number): number | null => {
  VERSION_LINE.lastIndex = 0
  let after = -1
  for (let match = VERSION_LINE.exec(logText); match; match = VERSION_LINE.exec(logText)) after = match.index
  if (after < 0) return null
  const rest = logText.slice(after, after + 20_000)
  const candidates: number[] = []
  const local = (year: number, month: number, day: number, hour: number, minute: number, second: number) => {
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23) return
    const ms = new Date(year, month - 1, day, hour, minute, second).getTime()
    if (Number.isFinite(ms)) candidates.push(ms)
  }
  const iso = DATED_YEAR_FIRST.exec(rest)
  const dated = DATED.exec(rest)
  if (iso && (!dated || iso.index <= dated.index)) {
    local(Number(iso[1]), Number(iso[2]), Number(iso[3]), Number(iso[4]), Number(iso[5]), Number(iso[6]))
  } else if (dated) {
    const [a, b, year] = [Number(dated[1]), Number(dated[2]), Number(dated[3])]
    let hour = Number(dated[4])
    const half = dated[7]?.toLowerCase()
    if (half === 'p' && hour < 12) hour += 12
    if (half === 'a' && hour === 12) hour = 0
    local(year, a, b, hour, Number(dated[5]), Number(dated[6])) // month first
    if (a !== b) local(year, b, a, hour, Number(dated[5]), Number(dated[6])) // day first
  }
  // A launch is in the past, and this log is the latest opening: not months old either.
  const possible = candidates.filter((ms) => ms <= nowMs + 5 * 60_000 && nowMs - ms < 45 * 24 * 3_600_000)
  if (possible.length === 0) return null
  if (possible.length === 2 && Math.abs(possible[0] - possible[1]) > 0 && Math.abs((nowMs - possible[0]) - (nowMs - possible[1])) < 36 * 3_600_000) return null
  return possible.reduce((best, ms) => (nowMs - ms < nowMs - best ? ms : best))
}

/** The spans after seeing `version` running at `atMs`. */
export const withSighting = (spans: readonly GsproVersionSpan[], version: string, atMs: number): GsproVersionSpan[] => {
  const last = spans[spans.length - 1]
  if (last && last.version === version) {
    // Seen again: it was this version all the while in between (versions don't go back).
    return [...spans.slice(0, -1), { version, fromMs: Math.min(last.fromMs, atMs), toMs: Math.max(last.toMs, atMs) }]
  }
  // A new version started no earlier than the last time the old one was seen.
  return [...spans, { version, fromMs: Math.max(atMs, last?.toMs ?? atMs), toMs: Math.max(atMs, last?.toMs ?? atMs) }].slice(-MAX_SPANS)
}

/** The version GSPro was on at `atMs`, or null when Looper can't say. */
export const versionAt = (spans: readonly GsproVersionSpan[], atMs: number): string | null => {
  if (!Number.isFinite(atMs)) return null
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const span = spans[i]
    if (atMs >= span.fromMs && atMs <= span.toMs + VERSION_GRACE_MS) {
      // Past the end of a span and already into the next version's time: not this one.
      const next = spans[i + 1]
      return next && atMs >= next.fromMs ? next.version : span.version
    }
  }
  return null
}

// ---- This browser's record ---------------------------------------------------

let memory: GsproVersionSpan[] | null = null

const load = (): GsproVersionSpan[] => {
  if (memory) return memory
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) as unknown : []
    memory = Array.isArray(parsed)
      ? parsed.filter((span): span is GsproVersionSpan => Boolean(span) && typeof span.version === 'string'
        && Number.isFinite(span.fromMs) && Number.isFinite(span.toMs))
      : []
  } catch {
    memory = []
  }
  return memory
}

/** GSPro was seen running this version just now (or at `atMs`). */
export const noteGsproVersion = (version: string, atMs = Date.now()) => {
  memory = withSighting(load(), version, atMs)
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(memory))
  } catch {
    // kept in memory for this visit
  }
}

/** The GSPro version a shot at this time was hit on, or null when unknown. */
export const gsproVersionAt = (at: number | string | null | undefined): string | null => {
  const atMs = typeof at === 'string' ? Date.parse(at) : at
  return typeof atMs === 'number' ? versionAt(load(), atMs) : null
}

// One log is one opening of GSPro: its version is read once and then only kept alive.
let logVersion: { version: string; size: number } | null = null

/**
 * Take the version from GSPro's log (Player.log). Reads the top of the log the first time and
 * whenever GSPro has reopened (the log got shorter); otherwise a log that is still the same one
 * just confirms the version is still running. Never throws.
 */
export const readGsproVersionFromLog = async (file: File | null): Promise<string | null> => {
  if (!file) return null
  try {
    if (logVersion && file.size >= logVersion.size) {
      logVersion = { version: logVersion.version, size: file.size }
      noteGsproVersion(logVersion.version)
      return logVersion.version
    }
    const head = await file.slice(0, Math.min(file.size, VERSION_HEAD_BYTES)).text()
    const version = parseGsproVersion(head)
    // A log too young to have the line yet: ask again next time.
    logVersion = version ? { version, size: file.size } : null
    if (version) {
      // Running since it opened, not just since Looper looked: shots hit before this page was open
      // (the companion keeps them) are this version too.
      const launchedMs = parseGsproLaunchMs(head, Date.now())
      if (launchedMs != null) noteGsproVersion(version, launchedMs)
      noteGsproVersion(version)
    }
    return version
  } catch {
    return null
  }
}

/** Tests only. */
export const __resetGsproVersionForTests = () => {
  memory = null
  logVersion = null
  try { if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY) } catch { /* nothing kept */ }
}
