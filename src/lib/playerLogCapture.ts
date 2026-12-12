// GSPro 4's Player.log, saved to the cloud for the admin account only (Brian, 9 Dec 2026: "pull that
// Player.log and see what we are missing across everything"). Live Caddie already reads the new part
// of the log as the round goes (browserGsproCourseStateCore.readPlayerLog); this keeps a copy of that
// text so it can be studied after GSPro is closed, when the log itself is gone.
//
// Admin only: other players' logs stay on their PCs. Windows user names in file paths are blanked.
// Sent in pieces every couple of minutes (and when a piece gets big), at most a few MB per page.

/** A piece is sent once it holds this much text... */
export const PLAYER_LOG_CHUNK_CHARS = 120_000
/** ...or this long after its first line arrived. */
export const PLAYER_LOG_FLUSH_MS = 120_000
/** Per page load, so a runaway log can't fill the table. */
export const PLAYER_LOG_PAGE_CAP_CHARS = 6_000_000

/** Blank the Windows account name in paths (C:\Users\brian\... → C:\Users\~\...). */
export const redactPlayerLog = (text: string) =>
  text.replace(/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\r\n"']+/gi, '$1~')

type Sender = (piece: { fromChar: number; toChar: number; text: string; part: number }) => Promise<void>

let capturedTo = 0
let buffer = ''
let bufferFrom = 0
let firstAt = 0
let sentChars = 0
let part = 0
let timer: ReturnType<typeof setTimeout> | null = null
let allowed: Promise<boolean> | null = null
let sender: Sender | null = null
let allowedCheck: (() => Promise<boolean>) | null = null

const isAllowed = () => {
  if (!allowed) allowed = (allowedCheck ?? defaultAllowed)().catch(() => false)
  return allowed
}

const defaultAllowed = async () => {
  const { getCurrentLooperUser, getAllowedUserRecord } = await import('../cloud/supabaseClient')
  const user = await getCurrentLooperUser()
  if (!user) return false
  return (await getAllowedUserRecord(user))?.is_admin === true
}

const defaultSender: Sender = async ({ fromChar, toChar, text, part: index }) => {
  const { writeDiagnosticEventToCloud } = await import('../cloud/cloudPersistence')
  await writeDiagnosticEventToCloud({
    component: 'gspro-player-log',
    modelVersion: 'player-log-v1',
    result: 'piece',
    reason: `chars ${fromChar}-${toChar} (part ${index})`,
    metadata: { fromChar, toChar, part: index, text },
  })
}

const flush = async () => {
  if (timer) { clearTimeout(timer); timer = null }
  if (!buffer) return
  const text = buffer
  const from = bufferFrom
  buffer = ''
  firstAt = 0
  if (!(await isAllowed())) return
  part += 1
  sentChars += text.length
  try {
    await (sender ?? defaultSender)({ fromChar: from, toChar: from + text.length, text: redactPlayerLog(text), part })
  } catch {
    // diagnostics must never disturb the round
  }
}

/**
 * The text Live Caddie just read from Player.log, starting at character `from` (the log is ASCII, so
 * bytes and characters agree). Overlap with what was already kept is dropped. `restarted`: GSPro was
 * reopened and the log began again.
 */
export const capturePlayerLogText = (text: string, from: number, restarted = false) => {
  if (restarted) {
    void flush()
    capturedTo = 0
  }
  if (sentChars >= PLAYER_LOG_PAGE_CAP_CHARS) return
  listenForPageHide()
  const start = Math.max(0, capturedTo - from)
  if (start >= text.length) return
  const fresh = text.slice(start)
  if (!buffer) { bufferFrom = from + start; firstAt = Date.now() }
  // A gap (more was written than was read): send what came before it on its own.
  else if (bufferFrom + buffer.length !== from + start) {
    void flush()
    bufferFrom = from + start
    firstAt = Date.now()
  }
  buffer += fresh
  capturedTo = from + text.length
  if (buffer.length >= PLAYER_LOG_CHUNK_CHARS) { void flush(); return }
  if (!timer) timer = setTimeout(() => { void flush() }, Math.max(0, PLAYER_LOG_FLUSH_MS - (Date.now() - firstAt)))
}

let listening = false
const listenForPageHide = () => {
  if (listening || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  listening = true
  window.addEventListener('pagehide', () => { void flush() })
}

/** Send what's waiting now (the page is closing or the round ended). */
export const flushPlayerLogCapture = () => flush()

/** Tests only. */
export const __setPlayerLogCaptureForTests = (next: { send?: Sender | null; allowed?: (() => Promise<boolean>) | null } | null) => {
  capturedTo = 0
  buffer = ''
  bufferFrom = 0
  firstAt = 0
  sentChars = 0
  part = 0
  if (timer) clearTimeout(timer)
  timer = null
  allowed = null
  sender = next?.send ?? null
  allowedCheck = next?.allowed ?? null
}
