import { loadGsproDirectoryHandle, queryGsproDirectoryPermission, requestGsproDirectoryPermission, type BrowserDirectoryHandle } from '../adapters/browserGsproAccess'
import { readBrowserGsproCourseRoundArchive, type BrowserGsproCourseArchiveShot } from '../adapters/browserGsproCourseArchive'
import { loadGsproCourseStateDirectoryHandle } from '../adapters/browserGsproCourseStateCore'

/**
 * New GSPro shots, read in the browser on the sim's computer from the same GSPro folder Live Caddie
 * reads (a folder the player has allowed, or the Looper Companion if it happens to be running).
 * Nothing to install for this. Only shots that land after the page opened are passed on.
 */
export type FeedStatus =
  /** GSPro isn't connected to Looper in this browser. */
  | 'off'
  /** The browser wants a click before it lets Looper read the folder again. */
  | 'needs-ok'
  | 'on'
  /** More than one player in the round: whose shot it is can't be matched to one rack yet. */
  | 'many-players'

export type ShotFeed = { stop(): void; allow(): Promise<void> }

const ROUND_FILE = 'currentRound.dat'
const EVERY_MS = 3000

export function watchGsproShots(onShot: (shot: BrowserGsproCourseArchiveShot) => void, onStatus: (s: FeedStatus) => void): ShotFeed {
  let stopped = false
  let timer = 0
  let handle: BrowserDirectoryHandle | null = null
  let lookedAt = 0
  let modified = -1
  let seen: Set<string> | null = null
  let status: FeedStatus | null = null
  const say = (s: FeedStatus) => { if (s !== status) { status = s; onStatus(s) } }

  const find = async () => {
    if (handle || Date.now() - lookedAt < 30_000) return
    lookedAt = Date.now()
    handle = (await loadGsproDirectoryHandle().catch(() => null)) ?? (await loadGsproCourseStateDirectoryHandle().catch(() => null))
  }

  const look = async () => {
    await find()
    if (!handle) { say('off'); return }
    const allowed = await queryGsproDirectoryPermission(handle, 'read').catch(() => 'denied' as const)
    if (allowed !== 'granted') { say(allowed === 'prompt' ? 'needs-ok' : 'off'); return }
    let file: File
    try { file = await (await handle.getFileHandle(ROUND_FILE)).getFile() } catch { say('on'); return }
    if (file.lastModified === modified && seen) return
    modified = file.lastModified
    const round = await readBrowserGsproCourseRoundArchive().catch(() => null)
    // Whatever was in the file when the page opened was hit before the camera was watching.
    // An empty or unreadable file counts as that first look too, so a new round's tee shot isn't lost.
    const first = seen === null
    seen ??= new Set()
    if (!round) { say('on'); return }
    const fresh = round.shots.filter((s) => !seen!.has(s.key))
    for (const s of fresh) seen.add(s.key)
    if (round.players.length > 1) { say('many-players'); return }
    say('on')
    // One shot lands at a time. A pile of them at once is an old round being read late, not swings.
    if (!first && fresh.length <= 2) for (const s of fresh) onShot(s)
  }

  const run = () => {
    void look().catch(() => undefined).finally(() => { if (!stopped) timer = window.setTimeout(run, EVERY_MS) })
  }
  run()
  return {
    stop: () => { stopped = true; window.clearTimeout(timer) },
    allow: async () => { if (handle) await requestGsproDirectoryPermission(handle, 'read').catch(() => undefined) },
  }
}
