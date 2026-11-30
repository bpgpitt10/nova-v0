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
    const version = parseGsproVersion(await file.slice(0, Math.min(file.size, VERSION_HEAD_BYTES)).text())
    // A log too young to have the line yet: ask again next time.
    logVersion = version ? { version, size: file.size } : null
    if (version) noteGsproVersion(version)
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
