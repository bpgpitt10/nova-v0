// Replay the saved club rack sessions through the detector and compare with what really happened.
// Run before changing anything in src/clubRack/rackDetector.ts:  node tools/club-rack-replay.mjs
// Needs ffmpeg on the path (so it isn't in CI). Each case also runs three times with the clubs
// marked carelessly, the way a player's finger would.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'

const dir = new URL('../tests/fixtures/club-rack/', import.meta.url)
const { cases } = JSON.parse(readFileSync(new URL('cases.json', dir), 'utf8'))
const W = 480, H = 854, K = W / 1280

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true } })
let failed = 0, pulls = 0
try {
  const { RackWatcher, DETECTOR_VERSION } = await server.ssrLoadModule('/src/clubRack/rackDetector.ts')
  console.log(`Detector ${DETECTOR_VERSION}`)
  let seed = 5
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
  for (const c of cases) {
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', new URL(c.video, dir).pathname, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 2 ** 31 - 1 })
    const frames = []
    for (let i = 0; i + W * H * 4 <= raw.length; i += W * H * 4) frames.push({ width: W, height: H, data: new Uint8ClampedArray(raw.buffer, raw.byteOffset + i, W * H * 4) })
    pulls += c.calls.length
    for (const sloppy of [0, 3.5, 3.5, 3.5]) {
      const j = () => (random() - 0.5) * 2 * sloppy
      const marks = Object.entries(c.marks).map(([id, [x, y, a, b, deg]]) => ({
        id, cx: x * K + j(), cy: y * K + j(), a: a * K * (1 + (sloppy ? (random() - 0.5) * 0.2 : 0)), b: b * K * (1 + (sloppy ? (random() - 0.5) * 0.4 : 0)),
        angle: (deg + (sloppy ? (random() - 0.5) * 12 : 0)) * Math.PI / 180, hidden: c.tucked.includes(id),
      }))
      const watcher = new RackWatcher(frames[0], marks)
      const calls = []
      frames.forEach((f, i) => { for (const e of watcher.step(f, i * 200).events) calls.push(`${e.id} ${e.kind}`) })
      const ok = calls.join() === c.calls.join()
      if (!ok) failed += 1
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${c.name}${sloppy ? ' (marked carelessly)' : ''}${ok ? '' : `\n     wanted: ${c.calls.join(', ')}\n     got:    ${calls.join(', ') || 'nothing'}`}`)
    }
  }
} finally {
  await server.close()
}
console.log(failed ? `${failed} runs wrong` : `All ${pulls} calls right in every run`)
process.exit(failed ? 1 : 0)
