// Keeps Looper's record of the running GSPro version fresh on pages that don't read GSPro's log
// themselves (the range). Live Caddie does it as part of its own log reading.
import { readGsproVersionFromLog } from '../lib/gsproVersion'
import { loadCompanionGsproDirectoryHandle } from './companionGsproFiles'
import { companionSeenBefore } from '../lib/companionPresence'

const EVERY_MS = 60_000

/** Ask the companion for GSPro's log and note the version. Null when there is no companion or no log. */
export const refreshGsproVersion = async (): Promise<string | null> => {
  try {
    // Only a browser the companion has answered in before (the sim PC): a phone never asks.
    if (!companionSeenBefore()) return null
    const folder = await loadCompanionGsproDirectoryHandle()
    if (!folder) return null
    const file = await (await folder.getFileHandle('Player.log')).getFile()
    return await readGsproVersionFromLog(file)
  } catch {
    return null
  }
}

/** Check now and once a minute until the returned function is called. */
export const watchGsproVersion = (): (() => void) => {
  void refreshGsproVersion()
  const timer = setInterval(() => { void refreshGsproVersion() }, EVERY_MS)
  return () => clearInterval(timer)
}
