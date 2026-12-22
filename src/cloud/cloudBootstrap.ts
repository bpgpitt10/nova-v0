import { loadBagConfig, saveBagConfig } from '../lib/bagConfig'
import { hydrateQuickBagForUser, loadQuickBagInput, syncQuickBagToCloud } from '../lib/quickBagStore'
import {
  activateLocalUserScope,
  clearPreservedLegacyBackups,
  persistCacheValueForUser,
  SHOT_VARIANTS_DIRTY_STORAGE_KEY,
  SHOT_VARIANTS_STORAGE_KEY,
} from '../lib/localUserScope'
import { loadSavedSessions, saveSessionHistory } from '../lib/sessions'
import {
  getCustomShotVariants,
  normalizeCustomShotVariants,
  saveCustomShotVariants,
} from '../lib/shotVariants'
import type { SavedSession } from '../types'
import {
  hydrateDefaultBagForUser,
  hydrateSessionsForUser,
} from './cloudHydration'
import {
  syncBagConfigToCloud,
  syncSavedSessionToCloud,
} from './cloudPersistence'
import {
  deletedElsewhere,
  flushPendingRangeDeletes,
  loadCloudSeen,
  saveCloudSeen,
  withoutDeleted,
} from './rangeDeletes'
import {
  loadShotVariantsForUser,
  syncShotVariantsToCloud,
} from './shotVariantCloud'

const BOOTSTRAP_VERSION = 3
const bootstrapKey = (userId: string) => `looper-cloud-bootstrap-v${BOOTSTRAP_VERSION}:${userId}`

const mergeSessions = (local: SavedSession[], cloud: SavedSession[]) => {
  const byId = new Map<string, SavedSession>()

  cloud.forEach((session) => byId.set(session.id, session))
  // Within the already-isolated user scope, the browser's local copy wins for
  // an identical session id because it may contain newer offline-safe changes.
  local.forEach((session) => byId.set(session.id, session))

  return Array.from(byId.values()).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

export type CloudBootstrapResult = {
  uploadedLocalSessions: number
  downloadedCloudSessions: number
  mergedSessionCount: number
  sessionHistoryChanged: boolean
  loadedCloudBag: boolean
  loadedCloudShotVariants: boolean
  warnings: string[]
}

export const bootstrapLooperCloudData = async (
  userId: string,
  options: { claimUnscopedLegacyData?: boolean } = {},
): Promise<CloudBootstrapResult> => {
  // This must happen before any user-owned local read. It prevents a second
  // account on the same browser from seeing or uploading the first golfer's
  // local safety copy. Only an explicitly approved migration path may claim the
  // old pre-auth cache.
  const scope = activateLocalUserScope(userId, {
    claimUnscopedLegacyData: options.claimUnscopedLegacyData,
  })
  if (scope.replacedAnotherAccount) {
    // The page loaded while this browser belonged to another account, so views already hold
    // that account's sessions and bag in memory. Start again from this account's own data.
    // The reload finds the cache already this account's and carries on normally.
    window.location.reload()
    return new Promise<CloudBootstrapResult>(() => {})
  }

  const warnings: string[] = []
  const key = bootstrapKey(userId)
  const hasBootstrapped = window.localStorage.getItem(key) === 'done'

  const localSessions = loadSavedSessions()
  const localBag = loadBagConfig()
  const hadLocalShotVariantCache =
    window.localStorage.getItem(SHOT_VARIANTS_STORAGE_KEY) !== null
  const localShotVariantsDirty =
    window.localStorage.getItem(SHOT_VARIANTS_DIRTY_STORAGE_KEY) === '1'
  const localShotVariants = getCustomShotVariants()
  let uploadedLocalSessions = 0

  if (!hasBootstrapped) {
    for (const session of localSessions) {
      const result = await syncSavedSessionToCloud(session)
      if (result.status === 'synced') {
        uploadedLocalSessions += 1
      } else if (result.status === 'failed') {
        warnings.push(`Session ${session.id}: ${result.error}`)
      }
    }

    if (localBag) {
      const bagResult = await syncBagConfigToCloud(localBag.selectedClubs)
      if (bagResult.status === 'failed') {
        warnings.push(`Bag: ${bagResult.error}`)
      }
    }
  }

  // The auth gate has already resolved this exact user. Hydrate by that stable
  // user id rather than re-checking auth inside the read path and potentially
  // mistaking a startup timing gap for a genuinely empty account.
  // Deletes (22 Dec): the merge below adds every cloud session this browser doesn't have, which
  // used to bring deleted range data straight back. A delete the cloud hasn't confirmed yet is
  // finished first and kept out of what's loaded; and what the account deleted on another browser
  // (in the cloud last time this one loaded, gone now) is dropped here too.
  const pendingDeletes = await flushPendingRangeDeletes(userId)
  const accountSessions = await hydrateSessionsForUser(userId)
  const cloudSessions = withoutDeleted(accountSessions, pendingDeletes)
  const localKept = withoutDeleted(
    withoutDeleted(localSessions, pendingDeletes),
    deletedElsewhere(localSessions, loadCloudSeen(userId), accountSessions),
  )
  const mergedSessions = mergeSessions(localKept, cloudSessions)
  const sessionHistoryChanged =
    JSON.stringify(mergedSessions) !== JSON.stringify(localSessions)
  if (sessionHistoryChanged) {
    saveSessionHistory(mergedSessions)
  }
  saveCloudSeen(userId, cloudSessions)

  const cloudBag = await hydrateDefaultBagForUser(userId)
  let loadedCloudBag = false
  if (!localBag && cloudBag?.length) {
    saveBagConfig(cloudBag)
    loadedCloudBag = true
  }

  // Quick Bag: the account's copy wins when newer; a local copy the account
  // doesn't have yet (saved while offline) goes up.
  try {
    const localQuickBag = loadQuickBagInput()
    const cloudQuickBag = await hydrateQuickBagForUser(userId)
    if (localQuickBag && !cloudQuickBag) {
      const result = await syncQuickBagToCloud(localQuickBag)
      if (result.status === 'failed') warnings.push(`Quick bag: ${result.error}`)
    }
  } catch (error) {
    warnings.push(`Quick bag: ${error instanceof Error ? error.message : String(error)}`)
  }

  let loadedCloudShotVariants = false
  let canHydrateCloudShotVariants = true

  // A dirty marker means a prior browser edit may have been interrupted by a
  // rapid logout. Upload that isolated local copy before reading cloud state so
  // an older cloud row cannot overwrite the newer golfer-owned edit.
  if (localShotVariantsDirty) {
    if (hadLocalShotVariantCache) {
      const dirtyVariantResult = await syncShotVariantsToCloud(localShotVariants, userId)
      if (dirtyVariantResult.status === 'synced') {
        persistCacheValueForUser(SHOT_VARIANTS_DIRTY_STORAGE_KEY, userId, null)
      } else {
        canHydrateCloudShotVariants = false
        warnings.push(
          dirtyVariantResult.status === 'failed'
            ? `Shot variants: ${dirtyVariantResult.error}`
            : `Shot variants: deferred (${dirtyVariantResult.reason})`,
        )
      }
    } else {
      // A marker without a local payload cannot represent a newer edit.
      persistCacheValueForUser(SHOT_VARIANTS_DIRTY_STORAGE_KEY, userId, null)
    }
  }

  if (canHydrateCloudShotVariants) {
    // Shot variant definitions are account data. Cloud is canonical once a row
    // exists, except when the dirty path above proved the local copy is newer.
    const cloudShotVariantRow = await loadShotVariantsForUser(userId)
    if (cloudShotVariantRow !== null) {
      const cloudShotVariants = normalizeCustomShotVariants(cloudShotVariantRow)
      if (
        !hadLocalShotVariantCache ||
        JSON.stringify(cloudShotVariants) !== JSON.stringify(localShotVariants)
      ) {
        saveCustomShotVariants(cloudShotVariants, { syncCloud: false })
        loadedCloudShotVariants = true
      }
    } else {
      const variantsToMigrate = hadLocalShotVariantCache ? localShotVariants : []
      if (!hadLocalShotVariantCache) {
        saveCustomShotVariants(variantsToMigrate, { syncCloud: false })
      }
      const variantResult = await syncShotVariantsToCloud(variantsToMigrate, userId)
      if (variantResult.status === 'failed') {
        warnings.push(`Shot variants: ${variantResult.error}`)
      } else if (variantResult.status === 'skipped') {
        warnings.push(`Shot variants: deferred (${variantResult.reason})`)
      }
    }
  }

  // Only mark the one-time migration complete when every attempted local upload
  // succeeded. A cloud read failure throws before this point, preserving retry.
  if (warnings.length === 0) {
    clearPreservedLegacyBackups()
    window.localStorage.setItem(key, 'done')
  }

  return {
    uploadedLocalSessions,
    downloadedCloudSessions: cloudSessions.length,
    mergedSessionCount: mergedSessions.length,
    sessionHistoryChanged,
    loadedCloudBag,
    loadedCloudShotVariants,
    warnings,
  }
}
