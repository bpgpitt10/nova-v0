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
  assert.equal(s.parseCaddieSettings('{"voiceSpeed":"slow"}').voiceSpeed, 'slow')
  assert.equal(s.voiceSpeedTimes('slow'), 0.85, 'a clear step under Relaxed (23 Dec)')
  assert.deepEqual(s.VOICE_SPEEDS.map((choice) => choice.label), ['Slow', 'Relaxed', 'Normal', 'Quick'])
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

  // ---- The cheeky caddie's book of lines (22 Dec: "that's not 25 things, that's 400 or 500, maybe more") ----
  const b = await load('/src/lib/caddieBanter.ts')
  const all = Object.values(b.BANTER).flat()
  assert.ok(b.banterLineCount() >= 1300, `${b.banterLineCount()} lines`)
  assert.equal(new Set(all).size, all.length, 'no line is in the book twice')
  for (const [group, lines] of Object.entries(b.BANTER)) {
    assert.ok(lines.length >= 8, `${group} has ${lines.length}`)
    // Plain lines the companion says as written, short enough to say in a breath.
    for (const line of lines) {
      assert.match(line, /^[A-Za-z0-9 ,.'!?-]+$/, line)
      assert.ok(line.length <= 80, line)
      assert.doesNotMatch(line, /\d/, `no numbers in a jab: ${line}`)
    }
  }
  // A line said lately is skipped; when a whole group has been said, the one said longest ago comes back.
  const first = b.banterLine('afterWater', 3)
  assert.equal(b.banterLine('afterWater', 3), first, 'the same shot gets the same line')
  assert.notEqual(b.banterLine('afterWater', 3, [first]), first)
  const wholeGroup = [...b.BANTER.punchOut]
  assert.equal(b.banterLine('punchOut', 2, wholeGroup), wholeGroup[0], 'all said: the oldest')
  assert.equal(b.banterLine('punchOut', 2, [...wholeGroup, ...b.BANTER.any]), wholeGroup[0], 'still a punch-out line, never a borrowed one')
  // The situation picks the group, so a line always fits; and a line only comes back once every
  // line in its group has been said (22 Dec: no borrowing a general line when a group runs out).
  const saidSoFar = []
  const groupOf = (line) => Object.entries(b.BANTER).find(([, lines]) => lines.includes(line))[0]
  let comeBacks = 0
  for (let i = 0; i < 220; i += 1) {
    const built = s.buildPickSpeech(pick, 'full', 'cheeky', `round|${i}`, saidSoFar)
    assert.equal(built.banter.length, 1)
    const line = built.banter[0]
    const group = groupOf(line)
    assert.ok(group === 'midIron' || group === 'any', `a seven iron from a clean lie: ${group}`)
    if (saidSoFar.includes(line)) {
      comeBacks += 1
      assert.ok(b.BANTER[group].every((other) => saidSoFar.includes(other)), `${line} came back before ${group} had gone round`)
      // ...and it is the one said longest ago.
      const lastSaid = (other) => saidSoFar.lastIndexOf(other)
      assert.ok(b.BANTER[group].every((other) => lastSaid(other) >= lastSaid(line)), `${line} was not the oldest in ${group}`)
    }
    saidSoFar.push(line)
  }
  assert.ok(comeBacks > 0, '220 seven irons is more than the two groups hold')

  // ---- Lines with a bit of home in them (22 Dec: "if someone chose the English or Scottish one, have
  // things with their slang in it"; the American voice keeps to the main book) ----
  const v = await load('/src/lib/caddieBanterVoices.ts')
  const mainBook = new Set(all)
  for (const [name, pack] of Object.entries({ british: v.BRITISH, english: v.ENGLISH, scottish: v.SCOTTISH, northern: v.NORTHERN })) {
    const lines = Object.values(pack).flat()
    assert.equal(new Set(lines).size, lines.length, `${name}: no line twice`)
    for (const [group, groupLines] of Object.entries(pack)) {
      assert.ok(group in b.BANTER, `${name}: ${group} is a real group`)
      for (const line of groupLines) {
        assert.ok(!mainBook.has(line), `${name}: "${line}" is already in the main book`)
        assert.match(line, /^[A-Za-z0-9 ,.'!?-]+$/, line)
        assert.ok(line.length <= 80, line)
        assert.doesNotMatch(line, /\d/, line)
        // Nobody is "he", "sir", "lad" or "lass", and no jokes about the people.
        assert.doesNotMatch(line, /\b(sir|lad|laddie|lass|lassie|son|mate|whisky|whiskey|pint|haggis|kilt|tight|stingy)\b/i, line)
      }
    }
  }
  for (const voice of ['english', 'scottish', 'northern']) {
    assert.ok(v.voiceBanterCount(voice) >= 150, `${voice} has ${v.voiceBanterCount(voice)} lines of its own`)
    // No line is shared between a voice's own pack and the British one it also draws from.
    const own = { english: v.ENGLISH, scottish: v.SCOTTISH, northern: v.NORTHERN }[voice]
    const shared = new Set(Object.values(v.BRITISH).flat())
    for (const line of Object.values(own).flat()) assert.ok(!shared.has(line), `${voice}: "${line}" is in the British set too`)
  }
  assert.equal(v.voiceBanter('american', 'afterWater').length, 0, 'the American voice keeps to the main book')
  assert.equal(v.voiceBanter(null, 'afterWater').length, 0)
  assert.ok(v.voiceBanter('scottish', 'afterWater').includes("Och. That's in the burn."))
  // In play: the American voice never says one; a British voice says one a fair share of the time,
  // always for the right moment, and never twice before the whole lot (main and home) has gone round.
  for (const voice of ['american', 'english', 'scottish', 'northern']) {
    const saidHere = []
    let home = 0
    const pool = [...b.BANTER.afterWater, ...v.voiceBanter(voice, 'afterWater')]
    for (let i = 0; i < pool.length; i += 1) {
      const line = b.banterLine('afterWater', (i * 2654435761) >>> 0, saidHere, voice)
      assert.ok(pool.includes(line), `${voice}: ${line} is a water line`)
      assert.ok(!saidHere.includes(line), `${voice}: ${line} came back before the group had gone round`)
      if (!b.BANTER.afterWater.includes(line)) home += 1
      saidHere.push(line)
    }
    if (voice === 'american') assert.equal(home, 0)
    else assert.equal(home, v.voiceBanter(voice, 'afterWater').length, `${voice}: every home line gets its turn`)
    // Then the oldest comes back.
    assert.equal(b.banterLine('afterWater', 7, saidHere, voice), saidHere[0])
  }
  {
    // Early in a round it is seasoning, not every line: between one in five and three in five.
    let home = 0
    for (let i = 0; i < 400; i += 1) {
      const line = b.banterLine('any', (i * 2654435761) >>> 0, [], 'scottish')
      if (!b.BANTER.any.includes(line)) home += 1
    }
    assert.ok(home > 80 && home < 240, `${home} of 400`)
    const spoken = s.buildPickSpeech({ ...pick, lastShot: 'penalty' }, 'full', 'cheeky', 'burn|1', [], 'scottish')
    assert.ok(spoken.line.length <= 300)
  }

  // Cheeky after a bad one: a quick word on it, then the facts.
  const after = s.pickSpeechLine({ ...rough, lastShot: 'penalty' }, 'full', 'cheeky', 'k1')
  assert.ok(b.BANTER.afterWater.some((line) => after.startsWith(`${line} Seven iron. Plays like 170.`)), after)
  assert.equal(s.pickSpeechLine({ ...rough, lastShot: 'penalty' }, 'full', 'facts', 'k1'), 'Seven iron. Plays like 170.')
  // On the tee: a word on the hole just played, whatever it was.
  const teeAfter = (lastHole) => s.pickSpeechLine({ ...tee, teeShot: true, par: 4, lastHole }, 'full', 'cheeky', 'tee1')
  for (const [result, group] of [['eagle', 'lastHoleEagle'], ['birdie', 'lastHoleBirdie'], ['par', 'lastHolePar'], ['bogey', 'lastHoleBogey'], ['double', 'lastHoleDouble'], ['blowup', 'lastHoleBlowup']]) {
    assert.ok(b.BANTER[group].some((line) => teeAfter(result).startsWith(`${line} Driver. Leaves about 142`)), `${result}: ${teeAfter(result)}`)
  }
  assert.ok(b.BANTER.firstTee.some((line) => s.pickSpeechLine({ ...tee, teeShot: true, firstTee: true }, 'full', 'cheeky', 'tee1').startsWith(line)))
  // A good one gets a word most of the time, not every time.
  const praised = Array.from({ length: 60 }, (_, i) => s.buildPickSpeech({ ...pick, lastShot: 'fairway' }, 'full', 'cheeky', `f${i}`))
    .filter((built) => b.BANTER.afterFairway.includes(built.banter[0])).length
  assert.ok(praised >= 25 && praised <= 50, `${praised} of 60`)
  assert.equal(s.lastHoleResult(3, 4), 'birdie')
  assert.equal(s.lastHoleResult(2, 4), 'eagle')
  assert.equal(s.lastHoleResult(4, 4), 'par')
  assert.equal(s.lastHoleResult(5, 4), 'bogey')
  assert.equal(s.lastHoleResult(6, 4), 'double')
  assert.equal(s.lastHoleResult(9, 4), 'blowup')
  assert.equal(s.lastHoleResult(null, 4), null)
  assert.equal(s.lastHoleResult(4, null), null, 'no par, no word on it')

  // ---- Around the green and on it (22 Dec: the voice went quiet inside 50 yards) ----
  const chip = { type: 'pitch', toPinYds: 18.2, carryYds: 11.6, runYds: 6.4, fromSand: false }
  assert.equal(s.buildShortGameSpeech(chip, 'club').line, 'Pitch.')
  assert.equal(s.buildShortGameSpeech(chip, 'full').line, 'Pitch. Carry 12, runs 6.')
  assert.equal(s.buildShortGameSpeech(chip, 'read').line, 'Pitch. 18 yards to the pin. Carry 12, runs 6.')
  assert.equal(s.buildShortGameSpeech({ ...chip, type: 'flop', fromSand: true, runYds: 0.3 }, 'full').line, 'Flop from the sand. Carry 12, and it stops.')
  assert.equal(s.buildShortGameSpeech({ ...chip, type: 'standard', toPinYds: 62, carryYds: 58, runYds: 4 }, 'full').line, 'Standard wedge. Carry 58, runs 4.')
  assert.equal(s.buildShortGameSpeech({ type: 'feel', toPinYds: 47, carryYds: 47, runYds: 0, fromSand: true, playsLikeYds: 52 }, 'full').line, '47 yards from the sand, plays like 52.')
  const bunkerLine = s.buildShortGameSpeech({ ...chip, fromSand: true, lastShot: 'sand' }, 'full', 'cheeky', 'b1')
  assert.ok(b.BANTER.afterSand.some((line) => bunkerLine.line.startsWith(`${line} Pitch from the sand. Carry 12, runs 6.`)), bunkerLine.line)
  const chipLine = s.buildShortGameSpeech(chip, 'full', 'cheeky', 'c1')
  assert.ok(b.BANTER.pitch.some((line) => chipLine.line === `Pitch. Carry 12, runs 6. ${line}`), chipLine.line)

  // The putt: pace only, like the card. Never a line to start it on.
  const putt = { distanceFt: 22.1, playsLikeFt: 15.2, riseIn: -5, runaway: false }
  assert.equal(s.buildPuttSpeech(putt, 'club').line, 'Putts like 15 feet.')
  assert.equal(s.buildPuttSpeech(putt, 'full').line, '22 feet to the hole … putts like 15.')
  assert.equal(s.buildPuttSpeech(putt, 'more').line, '22 feet to the hole … putts like 15, downhill.')
  assert.equal(s.buildPuttSpeech(putt, 'read').line, '22 feet to the hole … putts like 15 feet on a flat green. It drops 5 inches.')
  // The beat between the two numbers is a second line to the companion (Brian, 26 Dec: "it's so fast").
  const sent = []
  const wasFetch = globalThis.fetch
  Object.assign(globalThis.window, { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout })
  globalThis.fetch = async (request) => { sent.push(JSON.parse(await request.text()).text); return new Response(JSON.stringify({ status: 'speaking' })) }
  try {
    const said = s.buildPuttSpeech(putt, 'full').line
    assert.equal((await s.sayLine(said, 'english', true)).by, 'companion')
    assert.deepEqual(sent, ['22 feet to the hole,', 'Putts like 15.'])
    // Still saying that one: the second part would push the first out, so it goes as one.
    await s.sayLine(said, 'english', true)
    assert.deepEqual(sent.slice(2), ['22 feet to the hole, putts like 15.'])
  } finally { globalThis.fetch = wasFetch }
  // Every number says what it is (Brian, 26 Dec), on a flat putt and before the slope is read.
  const flatPutt = { distanceFt: 14, playsLikeFt: 14, riseIn: 0, runaway: false }
  assert.equal(s.buildPuttSpeech(flatPutt, 'full').line, '14 feet to the hole … putts like 14.')
  assert.equal(s.buildPuttSpeech(flatPutt, 'more').line, '14 feet to the hole … putts like 14, flat.')
  for (const detail of ['club', 'full', 'more', 'read']) {
    assert.match(s.buildPuttSpeech({ ...flatPutt, playsLikeFt: null, riseIn: null }, detail).line, /^14 feet to the hole\.$/)
    assert.match(s.buildPuttSpeech({ ...putt, runaway: true }, detail).line, /^22 feet to the hole[.,]/)
  }
  // The word after the facts never names the club or shot again ("Driver. Leaves about 109. Driver. Don't be soft with it.").
  const packs = await load('/src/lib/caddieBanterVoices.ts')
  const closers = ['driver', 'teeLessThanDriver', 'par3Tee', 'longClub', 'midIron', 'shortIron', 'wedge', 'layup', 'chip', 'bump', 'pitch', 'flop', 'partWedge', 'bunker']
  const again = /^(just )?(a |an |the )?(little |wee |gentle |mid |short |long |part |half )*(driver|iron|wood|hybrid|wedge|chip|pitch|pitch shot|bump and run|flop|flop shot)( in hand| out| game)?[.,]/i
  for (const book of [b.BANTER, packs.BRITISH, packs.ENGLISH, packs.SCOTTISH, packs.NORTHERN]) for (const group of closers) for (const said of book[group] ?? []) {
    assert.doesNotMatch(said, again, `says it twice: ${said}`)
    if (group === 'driver') assert.doesNotMatch(said, /\bdriver\b/i, `says it twice: ${said}`)
  }
  assert.equal(s.buildPuttSpeech({ distanceFt: 6.4, playsLikeFt: 6.2, riseIn: 0.2, runaway: false }, 'more').line, '6 feet to the hole … putts like 6, flat.')
  assert.equal(s.buildPuttSpeech({ distanceFt: 30, playsLikeFt: null, riseIn: null, runaway: false }, 'full').line, '30 feet to the hole.')
  assert.equal(s.buildPuttSpeech({ distanceFt: 7, playsLikeFt: null, riseIn: -4, runaway: true }, 'full').line, '7 feet to the hole, steep downhill. Just get it rolling.')
  for (let i = 0; i < 80; i += 1) {
    const line = s.buildPuttSpeech({ ...putt, forScore: 'birdie', lastShot: i % 2 ? 'close' : null }, 'read', 'cheeky', `p${i}`).line
    assert.doesNotMatch(line, /\b(aim|left|right|break)\b.*\b(inch|cup|ball)s?\b/i, `no putting aim: ${line}`)
    assert.ok(line.length <= 300)
  }
  assert.ok(b.BANTER.puttTapIn.some((line) => s.buildPuttSpeech({ distanceFt: 2, playsLikeFt: 2, riseIn: 0, runaway: false }, 'club', 'cheeky', 'p').line === `Putts like 2 feet. ${line}`))
  assert.equal(s.puttForScore(3, 4), 'birdie')
  assert.equal(s.puttForScore(2, 4), 'eagle')
  assert.equal(s.puttForScore(4, 4), 'par')
  assert.equal(s.puttForScore(5, 4), 'bogey')
  assert.equal(s.puttForScore(7, 4), 'worse')
  assert.equal(s.puttForScore(3, null), null)

  // How the shot before went, for the word on it. Only what Looper can tell for sure.
  const from = { finishedInWater: false, lie: null, onFairway: false, shotNumber: 2, kind: 'full', toPinYds: 150, before: null }
  const drive = { kind: 'full', toPinYds: 400, expectedYds: 240, drive: true, aimedAtPin: false }
  assert.equal(s.lastShotResult(from), null)
  assert.equal(s.lastShotResult({ ...from, shotNumber: 1, lie: 'sand' }), null, 'never on a tee shot')
  assert.equal(s.lastShotResult({ ...from, finishedInWater: true }), 'penalty')
  assert.equal(s.lastShotResult({ ...from, lie: 'sand' }), 'sand')
  assert.equal(s.lastShotResult({ ...from, lie: 'deep rough' }), 'deep-rough')
  assert.equal(s.lastShotResult({ ...from, lie: 'rough' }), null, 'rough with nothing known about the shot before')
  assert.equal(s.lastShotResult({ ...from, before: drive, toPinYds: 360 }), 'duff')
  assert.equal(s.lastShotResult({ ...from, before: drive, toPinYds: 165, onFairway: true }), 'fairway')
  assert.equal(s.lastShotResult({ ...from, before: drive, toPinYds: 140, onFairway: true }), 'bomb', '260 where 240 was expected')
  assert.equal(s.lastShotResult({ ...from, before: drive, toPinYds: 165, lie: 'rough' }), 'rough')
  assert.equal(s.lastShotResult({ ...from, before: { ...drive, drive: false }, toPinYds: 165, onFairway: true }), null, 'a layup to the fairway is just a layup')
  const approach = { kind: 'full', toPinYds: 150, expectedYds: 150, drive: false, aimedAtPin: true }
  assert.equal(s.lastShotResult({ ...from, shotNumber: 3, kind: 'putt', toPinYds: 2, before: approach }), 'close')
  assert.equal(s.lastShotResult({ ...from, shotNumber: 3, kind: 'putt', toPinYds: 9, before: approach }), 'green')
  assert.equal(s.lastShotResult({ ...from, shotNumber: 3, kind: 'short', toPinYds: 14, before: approach }), 'missed-green')
  assert.equal(s.lastShotResult({ ...from, shotNumber: 3, kind: 'short', toPinYds: 14, before: { ...approach, aimedAtPin: false } }), null)
  const chipBefore = { kind: 'short', toPinYds: 18, expectedYds: null, drive: false, aimedAtPin: false }
  assert.equal(s.lastShotResult({ ...from, shotNumber: 4, kind: 'putt', toPinYds: 1, before: chipBefore }), 'chip-close')
  assert.equal(s.lastShotResult({ ...from, shotNumber: 4, kind: 'putt', toPinYds: 4, before: chipBefore }), null)
  const puttBefore = { kind: 'putt', toPinYds: 10, expectedYds: null, drive: false, aimedAtPin: false }
  assert.equal(s.lastShotResult({ ...from, shotNumber: 5, kind: 'putt', toPinYds: 1, before: puttBefore }), 'lag-good', '30 ft to 3 ft')
  // A long putt left a long way short of close gets its own word; a middling one gets none.
  assert.equal(s.lastShotResult({ ...from, shotNumber: 5, kind: 'putt', toPinYds: 2.5, before: puttBefore }), 'lag-poor', '30 ft to 7.5 ft')
  assert.equal(s.lastShotResult({ ...from, shotNumber: 5, kind: 'putt', toPinYds: 1.8, before: puttBefore }), null, '30 ft to 5 ft: just a putt')
  assert.ok(b.BANTER.afterLagPoor.length >= 12)
  assert.equal(s.lastShotResult({ ...from, shotNumber: 5, kind: 'putt', toPinYds: 1, before: { ...puttBefore, toPinYds: 3 } }), 'putt-missed', 'a 9-footer left 3 ft is a miss, not a lag')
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
