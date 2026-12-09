// "Looper, lock seven": a number alone arms the one club in the bag with that number,
// and asks which when two clubs share it (Brian, 9 Dec).
import assert from 'node:assert/strict'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
try {
  const { clubForNumber, GSPRO_VIEW_LABELS, GSPRO_KEYS_NEEDING_CONFIRM } = await load('/src/liveCaddie/voiceCommands.ts')
  const bag = ['Driver', '3W', '5W', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW']
  assert.deepEqual(clubForNumber(bag, 7), { club: '7i', choices: ['7i'] })
  assert.deepEqual(clubForNumber(bag, 3), { club: '3W', choices: ['3W'] })
  assert.deepEqual(clubForNumber(bag, 5), { club: null, choices: ['5W', '5i'] }, 'two fives: ask')
  assert.deepEqual(clubForNumber(bag, 2), { club: null, choices: [] })
  // Every GSPro key the companion can press has a name on screen; hole skips need a confirm.
  for (const key of ['teeleft', 'teeright', 'rangefinder', 'dots', 'aimcam', 'ballcam', 'gotoball', 'prevhole', 'nexthole']) {
    assert.ok(GSPRO_VIEW_LABELS[key], key)
  }
  assert.ok(GSPRO_KEYS_NEEDING_CONFIRM.has('nexthole') && GSPRO_KEYS_NEEDING_CONFIRM.has('prevhole'))
  console.log('voice lock number: ok')
} finally {
  await server?.close()
}
