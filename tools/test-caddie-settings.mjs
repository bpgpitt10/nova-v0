// Settings (21 Dec): Looper's voice and Aim for me. What it says out loud, and that a bad or old
// saved value falls back to how Looper has always worked (no voice, aim on Arm).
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
  const s = await load('/src/lib/caddieSettings.ts')
  // Defaults: silent, aim on Arm, like before.
  assert.deepEqual(s.parseCaddieSettings(null), { voice: 'off', voiceDetail: 'full', voiceStyle: 'facts', autoAim: 'arm' })
  assert.deepEqual(s.parseCaddieSettings('not json'), s.DEFAULT_CADDIE_SETTINGS)
  assert.deepEqual(s.parseCaddieSettings('[1,2]'), s.DEFAULT_CADDIE_SETTINGS)
  assert.deepEqual(s.parseCaddieSettings('{"voice":"elvis","autoAim":"always"}'), s.DEFAULT_CADDIE_SETTINGS)
  assert.deepEqual(s.parseCaddieSettings('{"voice":"scottish","voiceDetail":"club","voiceStyle":"cheeky","autoAim":"every-shot"}'),
    { voice: 'scottish', voiceDetail: 'club', voiceStyle: 'cheeky', autoAim: 'every-shot' })
  assert.equal(s.parseCaddieSettings('{"voiceStyle":"savage"}').voiceStyle, 'facts')
  // Saved and read back.
  s.saveCaddieSettings({ voice: 'english', voiceDetail: 'full', voiceStyle: 'cheeky', autoAim: 'never' })
  assert.deepEqual(s.loadCaddieSettings(), { voice: 'english', voiceDetail: 'full', voiceStyle: 'cheeky', autoAim: 'never' })

  // Every club in a Looper bag has a spoken name.
  const clubs = ['Driver', 'Mini Driver', '2W', '3W', '4W', '5W', '7W', '9W', '2H', '3H', '4H', '5H', '6H', '7H',
    '1i', '2i', '3i', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'AW', 'GW', 'SW', 'LW']
  for (const club of clubs) assert.match(s.spokenClub(club), /^[a-z ]+$/, club)
  assert.equal(s.spokenClub('7i'), 'seven iron')
  assert.equal(s.spokenClub('3W'), 'three wood')
  assert.equal(s.spokenClub('4H'), 'four hybrid')
  assert.equal(s.spokenClub('PW'), 'pitching wedge')
  assert.equal(s.spokenClub('Driver'), 'driver')

  // The line: club, then the number that matters, then the aim if it's off the line.
  const pick = { club: '7i', playsLikeYds: 158.4, leavesYds: null, aimSideYds: 4, inTrees: false }
  assert.equal(s.pickSpeechLine(pick, 'full'), 'Seven iron. Plays like 158, aim 4 yards right.')
  assert.equal(s.pickSpeechLine(pick, 'club'), 'Seven iron.')
  assert.equal(s.pickSpeechLine({ ...pick, aimSideYds: -6 }, 'full'), 'Seven iron. Plays like 158, aim 6 yards left.')
  assert.equal(s.pickSpeechLine({ ...pick, aimSideYds: 1 }, 'full'), 'Seven iron. Plays like 158.')
  // A tee shot or layup: what it leaves, never "plays like".
  assert.equal(s.pickSpeechLine({ club: 'Driver', playsLikeYds: null, leavesYds: 142, aimSideYds: null, inTrees: false }, 'full'),
    'Driver. Leaves about 142.')
  assert.equal(s.pickSpeechLine({ club: 'Driver', playsLikeYds: null, leavesYds: 8, aimSideYds: null, inTrees: false }, 'full'), 'Driver.')
  assert.equal(s.pickSpeechLine({ ...pick, inTrees: true }, 'full'), 'In the trees. Punch it back out.')
  // Cheeky: the facts first, word for word, then one jab; the same shot always gets the same jab.
  const cheeky = s.pickSpeechLine(pick, 'full', 'cheeky', 'r1|farm|7|2|k')
  assert.ok(cheeky.startsWith('Seven iron. Plays like 158, aim 4 yards right. '), cheeky)
  assert.equal(s.pickSpeechLine(pick, 'full', 'cheeky', 'r1|farm|7|2|k'), cheeky)
  const jabs = new Set(Array.from({ length: 40 }, (_, i) => s.pickSpeechLine(pick, 'full', 'cheeky', `shot${i}`)))
  assert.ok(jabs.size >= 4, 'varies from shot to shot')
  assert.match(s.pickSpeechLine({ club: 'Driver', playsLikeYds: null, leavesYds: 142, aimSideYds: null, inTrees: false }, 'full', 'cheeky', 'x'),
    /^Driver\. Leaves about 142\. /)
  assert.ok(!s.pickSpeechLine({ ...pick, inTrees: true }, 'full', 'cheeky', 'x').includes('Seven iron'))
  // Every jab is a plain line the companion will say as written (no characters it strips).
  for (let i = 0; i < 200; i += 1) {
    for (const club of ['Driver', '3W', '4H', '7i', 'PW']) {
      const line = s.pickSpeechLine({ club, playsLikeYds: 150, leavesYds: 60, aimSideYds: 3, inTrees: i % 7 === 0 }, 'full', 'cheeky', `k${i}`)
      assert.match(line, /^[A-Za-z0-9 ,.'\u2019!?-]+$/, line)
    }
  }
  // Off says nothing.
  assert.deepEqual(await s.sayLine('Seven iron.', 'off', true), { by: 'none', status: 'off' })
  console.log('caddie settings: ok')
} finally {
  await server?.close()
}
