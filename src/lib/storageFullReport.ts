// Which saved items fill the browser's storage, sent once per visit when a save is refused (Brian's
// console, 8 Dec: the round archive no longer fit). Item names and sizes only: account ids are cut
// from the names and no values are sent.
let reported = false

export const storageSizes = (storage: Pick<Storage, 'length' | 'key' | 'getItem'>) => {
  const items: { name: string; kb: number }[] = []
  let total = 0
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key == null) continue
    const size = (key.length + (storage.getItem(key)?.length ?? 0)) * 2 // UTF-16
    total += size
    items.push({ name: key.replace(/:user:[^:]+$/, ':user:…'), kb: Math.round(size / 1024) })
  }
  items.sort((a, b) => b.kb - a.kb)
  return { totalKb: Math.round(total / 1024), largest: items.slice(0, 8) }
}

export const reportStorageFull = (where: string) => {
  if (reported || typeof window === 'undefined') return
  reported = true
  try {
    const sizes = storageSizes(window.localStorage)
    console.warn('[Looper] browser storage is full:', where, sizes)
    void import('../cloud/cloudPersistence')
      .then((cloud) => cloud.writeDiagnosticEventToCloud({
        component: 'storage-full',
        modelVersion: 'storage-full-v1',
        result: where,
        metadata: sizes,
      }))
      .catch(() => undefined)
  } catch {
    // Reading storage can throw in a locked-down browser: nothing to report then.
  }
}
