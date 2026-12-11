// The pin in play from GSPro 4's Player.log (Pebble 1-2, 9 Dec 2026).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const m = await server.ssrLoadModule('/src/adapters/gsproLogPin.ts')
  const hole1 = 'SCM_ShotWPPos0: (1893.38, 23.96, 858.21) pinPos: (1763.98, 26.41, 854.80)'
  const hole2 = 'SCM_ShotWPPos0: (1606.48, 20.60, 926.11) ShotWPPos1: (1492.15, 21.69, 958.01) pinPos: (1388.26, 23.50, 972.46)'
  assert.deepEqual(m.parseLogPin(`noise\r\n${hole2}\r\n`), {
    pin: { x: 1388.26, y: 23.5, z: 972.46 },
    waypoints: [{ x: 1606.48, y: 20.6, z: 926.11 }, { x: 1492.15, y: 21.69, z: 958.01 }],
  })
  assert.equal(m.parseLogPin('ActivePlayer: 0  currentHole: 0  strokes: 1  Previous Score: 0'), null)
  m.__resetLogPinForTests()
  m.noteLogPinText(`${hole1}\r\n${hole1}\r\n * ------- Shot Fired! ------- *`)
  assert.equal(m.latestLogPin().seq, 1)
  m.noteLogPinText(hole1)          // written again before the next shot: the same pin
  assert.equal(m.latestLogPin().seq, 1)
  m.noteLogPinText(`Hole out !!!\r\n${hole2}`)
  assert.equal(m.latestLogPin().seq, 2, 'hole 2 loads: a new pin')
  assert.equal(m.latestLogPin().pin.x, 1388.26)
  m.noteLogPinText('', true)
  assert.equal(m.latestLogPin(), null, 'GSPro reopened')
  // The pin day, from which day's pin each logged pin is (the log never names it).
  m.__resetLogPinForTests()
  assert.deepEqual(m.logPinDay('c:1'), { day: null, holes: 0, mixed: false })
  m.noteLogPinDays('c:1', 1, ['Friday', 'Saturday'])   // two days share hole 1's pin
  assert.deepEqual(m.logPinDay('c:1'), { day: null, holes: 1, mixed: false }, 'one hole names no day')
  m.noteLogPinDays('c:1', 2, ['Friday'])
  assert.deepEqual(m.logPinDay('c:1'), { day: 'Friday', holes: 2, mixed: false })
  m.noteLogPinDays('c:1', 2, ['Friday'])               // the same hole again: still 2
  assert.equal(m.logPinDay('c:1').holes, 2)
  m.noteLogPinDays('c:1', 3, ['Sunday'])
  assert.deepEqual(m.logPinDay('c:1'), { day: null, holes: 3, mixed: true }, 'random pins')
  assert.equal(m.logPinDay('c:2').holes, 0, 'another round starts clean')
  m.noteLogPinDays('c:2', 1, [])
  assert.equal(m.logPinDay('c:2').mixed, true, 'a pin of no day')
  console.log('log pin: ok')
} finally {
  await server.close()
}
