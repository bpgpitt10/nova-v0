/**
 * Signing in while the database is in trouble (23 Dec 2026). A new player sat on "Checking your
 * account…" for minutes with nothing to say why, and asked if that was normal. A check that gets no
 * answer now gives up, says so, and goes again by itself.
 */

/** One check gets this long. A healthy one takes a tenth of a second. */
export const CHECK_TIMEOUT_MS = 20_000
/** Say it is slow after this long, before anything has failed. */
export const CHECK_SLOW_MS = 8_000
/** Loading a player's data can take a while the first time: give that longer before saying so. */
export const DATA_SLOW_MS = 20_000

export const CHECK_TIMED_OUT = 'Looper did not get an answer in time.'

const statusOf = (error: unknown): number | null => {
  const status = (error as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : null
}

/**
 * The account service or the connection is in trouble, so the same check may well work in a minute.
 * False for a real answer (a wrong password, an expired link): trying again can't change those.
 */
export const isServiceTrouble = (error: unknown): boolean => {
  const status = statusOf(error)
  if (status != null && (status === 0 || status >= 500)) return true
  if (status != null && status >= 400) return false
  const text = (error instanceof Error ? error.message : String(error ?? '')).trim()
  if (text === '' || text === '{}') return true // how the sign-in service's own 5xx pages read
  return /failed to fetch|fetch failed|load failed|networkerror|did not get an answer|time(d)?[ -]?out|deadline exceeded|error code: 5\d\d|<!doctype|<html|upstream|schema cache|connection (pool|refused|reset|terminated)|not accepting connections|starting up|service unavailable|bad gateway|database error/i
    .test(text)
}

/** 5 s, 10 s, 20 s, 40 s, then every minute: enough to notice it's back, not enough to hold it down. */
export const checkRetryDelayMs = (failures: number) => Math.min(60_000, 5_000 * 2 ** Math.max(0, failures - 1))

export const withTimeout = <T,>(task: Promise<T>, ms = CHECK_TIMEOUT_MS): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(CHECK_TIMED_OUT)), ms)
    task.then(resolve, reject).finally(() => clearTimeout(timer))
  })

/** Another sign-in, or leaving the page, took over from this check. */
export class CheckSuperseded extends Error {}

/** Run a check until it gets a real answer. Anything that isn't service trouble is thrown at once. */
export const keepTrying = async <T,>(check: () => Promise<T>, options: {
  isCurrent: () => boolean
  onTrouble: () => void
  wait?: (ms: number) => Promise<void>
}): Promise<T> => {
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  for (let failures = 0; ;) {
    try {
      const answer = await check()
      if (!options.isCurrent()) throw new CheckSuperseded()
      return answer
    } catch (error) {
      if (!options.isCurrent()) throw new CheckSuperseded()
      if (error instanceof CheckSuperseded || !isServiceTrouble(error)) throw error
      failures += 1
      options.onTrouble()
      await wait(checkRetryDelayMs(failures))
      if (!options.isCurrent()) throw new CheckSuperseded()
    }
  }
}
