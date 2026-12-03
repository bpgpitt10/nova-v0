/** Shown-once flags, per browser. Missing storage just means it shows again. */
export const seenOnce = (key: string): boolean => {
  try { return window.localStorage.getItem(key) === '1' } catch { return false }
}
export const markSeen = (key: string) => {
  try { window.localStorage.setItem(key, '1') } catch { /* shows again next time */ }
}
