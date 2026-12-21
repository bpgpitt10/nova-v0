// Which sim Live Caddie and Start a Round are beside (20 Dec): with neither running, the one last
// seen running on this PC, so a Muni player who opens Looper first isn't told GSPro isn't connected.
import assert from 'node:assert/strict'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
const store = new Map()
globalThis.window = globalThis.window ?? {
  localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
  dispatchEvent: () => true,
}
try {
  const { resolveSim, noteSimSeen, loadLastSimSeen } = await load('/src/muni/simChoice.ts')
  const none = { muniRunning: false, gsproRunning: false }
  assert.equal(resolveSim('auto', none), 'gspro', 'nothing known: GSPro, as before')
  assert.equal(resolveSim('auto', { ...none, lastSeen: 'muni' }), 'muni', 'a Muni player opening Looper first')
  assert.equal(resolveSim('auto', { muniRunning: true, gsproRunning: false, lastSeen: 'gspro' }), 'muni', 'what is running wins')
  assert.equal(resolveSim('auto', { muniRunning: false, gsproRunning: true, lastSeen: 'muni' }), 'gspro')
  assert.equal(resolveSim('auto', { muniRunning: true, gsproRunning: true, lastSeen: 'muni' }), 'gspro', 'both: GSPro, as before')
  assert.equal(resolveSim('muni', { muniRunning: false, gsproRunning: true }), 'muni', "the player's pick wins")

  assert.equal(loadLastSimSeen(), null)
  noteSimSeen({ muniRunning: true, gsproRunning: false })
  assert.equal(loadLastSimSeen(), 'muni')
  noteSimSeen({ muniRunning: true, gsproRunning: true }) // both: no change
  noteSimSeen(none) // neither: no change
  assert.equal(loadLastSimSeen(), 'muni')
  noteSimSeen({ muniRunning: false, gsproRunning: true })
  assert.equal(loadLastSimSeen(), 'gspro')
  console.log('sim choice: ok')
} finally {
  await server?.close()
}
