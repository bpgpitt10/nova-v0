// GSPro 4's Player.log kept in the cloud for the admin account (Brian, 9 Dec 2026), so turns and
// everything else GSPro logs can be studied after GSPro closes.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const m = await server.ssrLoadModule('/src/lib/playerLogCapture.ts')
  const sent = []
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

  // Paths lose the Windows account name; nothing else changes.
  assert.equal(m.redactPlayerLog('Loading C:\\Users\\brian\\AppData\\LocalLow\\GSPro x'), 'Loading C:\\Users\\~\\AppData\\LocalLow\\GSPro x')
  assert.equal(m.redactPlayerLog('C:/Users/Brian G/Documents'), 'C:/Users/~/Documents')
  assert.equal(m.redactPlayerLog('ActivePlayer: 1  currentHole: 0'), 'ActivePlayer: 1  currentHole: 0')

  // Overlapping reads keep each character once, in order; a piece goes once it's big enough.
  m.__setPlayerLogCaptureForTests({ send: async (piece) => { sent.push(piece) }, allowed: async () => true })
  m.capturePlayerLogText('abcdef', 0)
  m.capturePlayerLogText('defghi', 3)          // the reader re-reads a little to catch cut lines
  await m.flushPlayerLogCapture(); await settle()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].text, 'abcdefghi')
  assert.deepEqual([sent[0].fromChar, sent[0].toChar, sent[0].part], [0, 9, 1])
  m.capturePlayerLogText('x'.repeat(m.PLAYER_LOG_CHUNK_CHARS), 9)
  await settle()
  assert.equal(sent.length, 2, 'a full piece goes at once')
  assert.equal(sent[1].fromChar, 9)

  // GSPro reopened: the log starts again from 0.
  m.capturePlayerLogText('new log', 0, true)
  await m.flushPlayerLogCapture(); await settle()
  assert.equal(sent.at(-1).text, 'new log')

  // Not the admin account: nothing leaves the PC.
  sent.length = 0
  m.__setPlayerLogCaptureForTests({ send: async (piece) => { sent.push(piece) }, allowed: async () => false })
  m.capturePlayerLogText('private', 0)
  await m.flushPlayerLogCapture(); await settle()
  assert.equal(sent.length, 0)
  m.__setPlayerLogCaptureForTests(null)
  console.log('player log capture: ok')
} finally {
  await server.close()
}
