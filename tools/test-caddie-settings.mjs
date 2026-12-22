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
  assert.deepEqual(s.parseCaddieSettings(null), { voice: 'off', voiceDetail: 'full', voiceStyle: 'facts', voiceSpeed: 'normal', autoAim: 'arm' })
  assert.deepEqual(s.parseCaddieSettings('not json'), s.DEFAULT_CADDIE_SETTINGS)
  assert.deepEqual(s.parseCaddieSettings('[1,2]'), s.DEFAULT_CADDIE_SETTINGS)
  assert.deepEqual(s.parseCaddieSettings('{"voice":"elvis","autoAim":"always"}'), s.DEFAULT_CADDIE_SETTINGS)
  assert.deepEqual(s.parseCaddieSettings('{"voice":"scottish","voiceDetail":"club","voiceStyle":"cheeky","autoAim":"every-shot"}'),
    { voice: 'scottish', voiceDetail: 'club', voiceStyle: 'cheeky', voiceSpeed: 'normal', autoAim: 'every-shot' })
  assert.equal(s.parseCaddieSettings('{"voiceSpeed":"quick"}').voiceSpeed, 'quick')
  assert.equal(s.voiceSpeedTimes('normal'), 1.15, '15% faster than the voice itself is the usual pace')
  assert.equal(s.voiceSpeedTimes('relaxed'), 1)
  assert.equal(s.parseCaddieSettings('{"voiceStyle":"savage"}').voiceStyle, 'facts')
  // Saved and read back.
  s.saveCaddieSettings({ voice: 'english', voiceDetail: 'full', voiceStyle: 'cheeky', voiceSpeed: 'quick', autoAim: 'never' })
  assert.deepEqual(s.loadCaddieSettings(), { voice: 'english', voiceDetail: 'full', voiceStyle: 'cheeky', voiceSpeed: 'quick', autoAim: 'never' })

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
  // How much it explains (21 Dec): four steps. Each says everything the step before it did about the club,
  // and the two longer ones say why, from the same numbers as the card.
  const pw = s.SAMPLE_PICK
  assert.deepEqual(s.VOICE_DETAIL_STEPS.map((step) => step.id), ['club', 'full', 'more', 'read'])
  assert.equal(s.pickSpeechLine(pw, 'club'), 'Pitching wedge.')
  assert.equal(s.pickSpeechLine(pw, 'full'), 'Pitching wedge. Plays like 140, aim 4 yards left.')
  assert.equal(s.pickSpeechLine(pw, 'more'),
    'Pitching wedge. Plays like 140, into the wind. Aim 9 yards left of the right bunker, allowing for the wind off the left.')
  assert.equal(s.pickSpeechLine(pw, 'read'),
    'Pitching wedge. 132 to the pin, plays like 140. The wind costs you 6 and uphill costs you 3. '
    + 'Aim 9 yards left of the right bunker. That allows 6 right for the wind off the left and 3 left for your usual pitching wedge.')
  assert.equal(s.parseCaddieSettings('{"voiceDetail":"read"}').voiceDetail, 'read')
  // Nothing worth saying (under 3 yd) is left out, not padded.
  const calm = { club: '9i', toPinYds: 141, playsLikeYds: 141, leavesYds: null, aimSideYds: 0, aimText: 'Aim 3 yd right of the pin', inTrees: false,
    carry: { wind: 0, elevation: 1, altitude: 0, lie: 0 }, side: { wind: 0, lie: 0, shape: 1 } }
  assert.equal(s.pickSpeechLine(calm, 'more'), 'Nine iron. Plays like 141. Aim 3 yards right of the pin.')
  assert.equal(s.pickSpeechLine(calm, 'read'), 'Nine iron. 141 to the pin, and it plays its number. Aim 3 yards right of the pin.')
  // A tee shot: what it leaves, the same words for wind and slope, the fairway in plain words.
  const tee = { club: 'Driver', toPinYds: 412, playsLikeYds: null, leavesYds: 142, aimSideYds: 6, aimText: 'Aim left-center fairway', inTrees: false,
    carry: { wind: 9, elevation: 4, altitude: 2, lie: 0 }, side: { wind: -8, lie: 0, shape: 7 } }
  assert.equal(s.pickSpeechLine(tee, 'more'), 'Driver. Leaves about 142, downwind. Aim at the left-center of the fairway, allowing for the wind off the right.')
  assert.equal(s.pickSpeechLine(tee, 'read'),
    'Driver. 412 to the pin. Leaves about 142. The wind gives you 9 and downhill gives you 4. Aim at the left-center of the fairway. '
    + 'That allows 8 left for the wind off the right and 7 right for your usual driver.')
  // From the rough, with water about: the lie is the reason, and the full read says the water is there.
  const rough = { club: '7i', toPinYds: 158, playsLikeYds: 170, leavesYds: null, aimSideYds: 0, aimText: 'Aim at the pin', inTrees: false, lie: 'rough',
    carry: { wind: -1, elevation: 0, altitude: 0, lie: -11 }, side: { wind: 1, lie: -4, shape: 0 }, waterShare: 0.14 }
  assert.equal(s.pickSpeechLine(rough, 'read'),
    'Seven iron. 158 to the pin, plays like 170. The rough costs you 11. Aim at the pin. That allows 4 left for the slope under the ball. Water is in play.')
  // No landmark Looper trusts: the aim falls back to yards off the line.
  assert.equal(s.pickSpeechLine({ ...pw, aimText: null }, 'more'), 'Pitching wedge. Plays like 140, into the wind. Aim 4 yards left, allowing for the wind off the left.')
  // Every line fits what the companion will say (300 characters).
  for (const shot of [pw, calm, tee, rough]) for (const step of s.VOICE_DETAIL_STEPS) for (let i = 0; i < 30; i += 1) {
    assert.ok(s.pickSpeechLine(shot, step.id, 'cheeky', `k${i}`).length <= 300)
  }

  // Cheeky after a bad one: a quick word on it, then the facts, and no second jab.
  const after = s.pickSpeechLine({ ...rough, lastShot: 'penalty' }, 'full', 'cheeky', 'k1')
  assert.match(after, /^(Well, that one\u2019s gone\.|Expensive swing, that\.|We don\u2019t talk about that one\.) Seven iron\. Plays like 170\.$/)
  assert.equal(s.pickSpeechLine({ ...rough, lastShot: 'penalty' }, 'full', 'facts', 'k1'), 'Seven iron. Plays like 170.')
  // What counts as a bad one: only what Looper can tell for sure.
  const base = { finishedInWater: false, lie: null, shotNumber: 2, before: null, toPinYds: 150 }
  assert.equal(s.lastShotTrouble(base), null)
  assert.equal(s.lastShotTrouble({ ...base, shotNumber: 1, lie: 'sand' }), null, 'never on a tee shot')
  assert.equal(s.lastShotTrouble({ ...base, finishedInWater: true }), 'penalty')
  assert.equal(s.lastShotTrouble({ ...base, lie: 'sand' }), 'sand')
  assert.equal(s.lastShotTrouble({ ...base, lie: 'deep rough' }), 'deep-rough')
  assert.equal(s.lastShotTrouble({ ...base, lie: 'rough' }), null)
  // A 240 yd drive that went 40: a duff. One that went 200, or a lay-up that was only meant to go 60: not.
  assert.equal(s.lastShotTrouble({ ...base, before: { toPinYds: 400, expectedYds: 240 }, toPinYds: 360 }), 'duff')
  assert.equal(s.lastShotTrouble({ ...base, before: { toPinYds: 400, expectedYds: 240 }, toPinYds: 200 }), null)
  assert.equal(s.lastShotTrouble({ ...base, before: { toPinYds: 400, expectedYds: 60 }, toPinYds: 390 }), null)

  // Off says nothing.
  assert.deepEqual(await s.sayLine('Seven iron.', 'off', true), { by: 'none', status: 'off' })
  console.log('caddie settings: ok')
} finally {
  await server?.close()
}
