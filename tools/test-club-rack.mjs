// The club rack camera (24 Dec): which club left the rack, on a made-up rack.
// Run: node tools/test-club-rack.mjs
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true } })
try {
  const { RackWatcher, workingSize } = await server.ssrLoadModule('/src/clubRack/rackDetector.ts')
  const { markFromDrag, clubName } = await server.ssrLoadModule('/src/clubRack/rackClubs.ts')

  assert.equal(clubName('7i'), '7 iron')
  assert.equal(clubName('3H'), '3 hybrid')
  assert.equal(clubName('GW'), 'gap wedge')
  const size = workingSize(1080, 1920)
  assert.ok(size.height > size.width && Math.abs(size.width * size.height - 410_000) < 2000)

  const W = 480, H = 854
  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s) }
  // Heads in two rows, each with its own markings; the 5i sits behind the 3H.
  const heads = {
    Driver: { x: 90, y: 300, a: 62, b: 50, r: 0.2, c: [38, 38, 46] },
    '3H': { x: 215, y: 330, a: 42, b: 26, r: 0.3, c: [60, 58, 66] },
    '6i': { x: 330, y: 320, a: 34, b: 13, r: 0.9, c: [182, 180, 188] },
    '7i': { x: 400, y: 330, a: 34, b: 13, r: 0.9, c: [186, 184, 190] },
    PW: { x: 140, y: 520, a: 36, b: 13, r: 0.8, c: [184, 182, 186] },
    SW: { x: 240, y: 515, a: 34, b: 13, r: 0.8, c: [196, 120, 70] },
    LW: { x: 345, y: 510, a: 34, b: 13, r: 0.8, c: [190, 188, 192] },
  }
  /** One picture. `out`: clubs gone; `lean`: clubs sitting elsewhere; `arm`: something crossing the rack. */
  const drawn = new Map()
  const picture = (options = {}) => {
    const key = JSON.stringify(options)
    if (!drawn.has(key)) drawn.set(key, draw(options))
    return drawn.get(key)
  }
  const draw = ({ out = [], lean = {}, arm = null, light = 1, move = [0, 0, 0], seed = 0, shine = {} } = {}) => {
    const data = new Uint8ClampedArray(W * H * 4)
    const cos = Math.cos(move[2]), sin = Math.sin(move[2])
    for (let py = 0; py < H; py += 1) {
      for (let px = 0; px < W; px += 1) {
        const ux = px - W / 2 - move[0], uy = py - H / 2 - move[1]
        const x = ux * cos + uy * sin + W / 2, y = -ux * sin + uy * cos + H / 2
        const grain = hash(Math.floor(x / 2), Math.floor(y / 2)) * 22
        let c = [70 + grain, 96 + grain, 44 + grain * 0.6]
        if (y > 600 && y < 620 && x > 60 && x < 420) c = [196, 194, 200]
        if (y > 660 && (Math.abs(x - 80) < 9 || Math.abs(x - 410) < 9)) c = [26, 24, 28]
        if (x < 250 && y < 180) c = [c[0] + 40, c[1] + 38, c[2] + 44]
        for (const [id, h] of Object.entries(heads)) {
          if (out.includes(id)) continue
          const [lx, ly] = lean[id] ?? [0, 0]
          const dx = x - h.x - lx, dy = y - h.y - ly
          const u = dx * Math.cos(h.r) + dy * Math.sin(h.r), v = dy * Math.cos(h.r) - dx * Math.sin(h.r)
          if ((u / h.a) ** 2 + (v / h.b) ** 2 < 1) {
            const mark = Math.abs(u - h.a * 0.3) < 4 ? -50 : 60 * Math.exp(-(((u + h.a * 0.35) / 9) ** 2))
            c = h.c.map((k) => k + mark + (shine[id] ?? 0))
          }
        }
        if (arm && Math.hypot(x - arm[0], y - arm[1]) < 70) c = [205, 150, 130]
        if (arm && x > arm[0] && Math.abs(y - arm[1]) < 38) c = [60, 80, 160]
        const o = (py * W + px) * 4
        for (let k = 0; k < 3; k += 1) data[o + k] = c[k] * light + (hash(px + seed * 7, py + k * 13 + seed) - 0.5) * 6
        data[o + 3] = 255
      }
    }
    return { width: W, height: H, data }
  }
  const drag = (id, hidden) => {
    const h = heads[id]
    const dx = Math.cos(h.r) * h.a * 0.95, dy = Math.sin(h.r) * h.a * 0.95
    return { ...markFromDrag(id, h.x - dx, h.y - dy, h.x + dx, h.y + dy), hidden }
  }
  const visible = Object.keys(heads).map((id) => drag(id))
  /** Play scenes of [frames, picture options] and return the calls. */
  const play = (marks, scenes) => {
    const w = new RackWatcher(picture(), marks)
    const calls = []
    let t = 0
    for (const [n, options] of scenes) {
      const two = [picture({ ...options, seed: 1 }), picture({ ...options, seed: 2 })]
      for (let i = 0; i < n; i += 1, t += 200) for (const e of w.step(two[i % 2], t).events) calls.push(`${e.id} ${e.kind}${e.guess ? ' guess' : ''}`)
    }
    return { calls, w }
  }

  assert.deepEqual(play(visible, [[12, {}]]).calls, [], 'nothing touched, nothing called')
  assert.deepEqual(play(visible, [[6, {}], [3, { arm: [240, 420] }], [8, {}]]).calls, [], 'an arm over the rack is not a pulled club')
  assert.deepEqual(play(visible, [[6, {}], [6, { light: 0.6 }], [6, { light: 1.15 }]]).calls, [], 'the light changing is not a pulled club')
  for (const id of ['Driver', '6i', 'PW', 'SW']) {
    assert.deepEqual(play(visible, [[6, {}], [2, { arm: [heads[id].x, heads[id].y] }], [10, { out: [id] }], [2, { out: [id], arm: [heads[id].x, heads[id].y] }], [10, {}]]).calls,
      [`${id} out`, `${id} back`], `${id} out and back`)
  }
  assert.deepEqual(play(visible, [[6, {}], [10, { out: ['LW'] }], [12, { lean: { LW: [10, 14] } }]]).calls, ['LW out', 'LW back'], 'back, but leaning')
  // Put back so differently that it no longer looks like itself: still back, a little later.
  assert.deepEqual(play(visible, [[6, {}], [10, { out: ['Driver'] }], [16, { lean: { Driver: [44, -30] } }], [10, { lean: { Driver: [44, -30] } }]]).calls, ['Driver out', 'Driver back'], 'back, a long way from where it was')
  assert.deepEqual(play(visible, [[6, {}], [10, { out: ['SW'] }], [14, { out: ['SW', 'PW'] }]]).calls, ['SW out', 'PW out'], 'the club beside an empty spot leaving is not the first one coming back')
  const bump = [9, -7, 0.03]
  assert.deepEqual(play(visible, [[6, {}], [6, { move: bump }], [10, { move: bump, out: ['7i'] }]]).calls, ['7i out'], 'a bumped tripod')

  // The club nobody can see: an arm reached in, and every other club is where it was.
  const tucked = [...visible, { id: '5i', cx: 215, cy: 345, a: 34, b: 14, angle: 0.3, hidden: true }]
  assert.deepEqual(play(tucked, [[6, {}], [3, { arm: [215, 345] }], [14, {}], [3, { arm: [215, 345] }], [14, {}]]).calls, ['5i out guess', '5i back guess'])
  assert.deepEqual(play(tucked, [[6, {}], [3, { arm: [215, 345] }], [16, { out: ['3H'] }]]).calls, ['3H out'], 'taking the club in front explains the arm')

  // The phone went back on the tripod turned round, and later pointed at nothing.
  const again = new RackWatcher(picture(), visible)
  const turned = again.locate(picture({ move: [24, 18, 0.2] }))
  assert.ok(turned.found && turned.missing.length === 0, `turned: ${JSON.stringify(turned)}`)
  const blank = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(90) }
  assert.equal(new RackWatcher(picture(), visible).locate(blank).found, false)

  // ---- Clubs taught at setup: tapped (a small circle, not an outline), then pulled once each. ----
  // The page sizes the tap by the kind of club: a driver is the biggest head, then hybrids, then irons.
  const tapSize = (id) => (id === 'Driver' ? 24 : id === '3H' ? 18 : 14)
  const tapped = Object.keys(heads).map((id) => ({ id, cx: heads[id].x + 3, cy: heads[id].y - 2, a: tapSize(id), b: tapSize(id), angle: 0 }))
  const feed = (w, id, n, options) => {
    let last
    for (let i = 0; i < n && last?.phase !== 'done'; i += 1) last = w.teach(picture({ ...options, seed: 1 + (i % 2) }), id)
    return last
  }
  const teachAll = (marks = tapped, leanBack = {}) => {
    const w = new RackWatcher(picture(), marks)
    for (const m of marks) {
      const h = heads[m.id]
      assert.equal(feed(w, m.id, 6, {}).phase, 'pull', `${m.id}: ready to be pulled`)
      feed(w, m.id, 3, { arm: [h.x, h.y] })
      assert.equal(feed(w, m.id, 9, { out: [m.id] }).phase, 'putBack', `${m.id}: seen to leave`)
      feed(w, m.id, 3, { out: [m.id], arm: [h.x, h.y] })
      const end = feed(w, m.id, 10, { lean: leanBack })
      assert.equal(end.phase, 'done', `${m.id}: seen to come back`)
      assert.equal(end.weak, false, `${m.id}: easy to see`)
    }
    return w
  }
  // Teaching is slow to act out, so it's done once; every test below starts from the spots it learned.
  const lesson = JSON.stringify(teachAll().saveSpots())
  const taught = () => { const w = new RackWatcher(picture(), tapped); w.loadSpots(JSON.parse(lesson)); return w }
  const run = (w, scenes) => {
    const calls = []
    let t = 0
    for (const [n, options] of scenes) for (let i = 0; i < n; i += 1, t += 200) for (const e of w.step(picture({ ...options, seed: 1 + (i % 2) }), t).events) calls.push(`${e.id} ${e.kind}`)
    return calls
  }
  assert.equal(taught().learned().length, 7, 'every club learned')
  assert.deepEqual(run(taught(), [[12, {}], [3, { arm: [240, 420] }], [8, {}]]), [], 'taught: nothing touched, an arm over the rack')
  // A shiny head changing with the light is what fooled the untaught detector on Brian's phone (24 Dec).
  assert.deepEqual(run(taught(), [[6, {}], [12, { shine: { SW: 70, Driver: 60 } }], [12, { shine: { SW: -70, '6i': -60 } }], [6, { light: 0.6 }]]), [], 'taught: heads changing with the light are still there')
  for (const id of ['Driver', '6i', 'SW']) {
    const h = heads[id]
    assert.deepEqual(run(taught(), [[6, {}], [2, { arm: [h.x, h.y] }], [10, { out: [id] }], [2, { out: [id], arm: [h.x, h.y] }], [10, {}]]), [`${id} out`, `${id} back`], `taught: ${id} out and back`)
  }
  assert.deepEqual(run(taught(), [[6, {}], [10, { out: ['3H'] }], [16, { lean: { '3H': [30, -24] } }], [8, { lean: { '3H': [30, -24] } }], [10, { out: ['3H'] }]]),
    ['3H out', '3H back', '3H out'], 'taught: back leaning a long way, then out again from there')
  assert.deepEqual(run(taught(), [[6, {}], [10, { out: ['SW'] }], [14, { out: ['SW', 'PW'] }]]), ['SW out', 'PW out'], 'taught: two out')
  // A club the camera can't see leave is skipped as tucked, and still worked out from the others.
  const more = new RackWatcher(picture(), [...tapped, { id: '5i', cx: 215, cy: 345, a: 14, b: 14, angle: 0 }])
  more.loadSpots(JSON.parse(lesson))
  feed(more, '5i', 6, {})
  const stuck = feed(more, '5i', 12, {})
  assert.equal(stuck.phase, 'pull')
  more.skipTeaching('5i', true)
  assert.deepEqual(run(more, [[6, {}], [10, { out: ['7i'] }], [10, {}], [3, { arm: [215, 345] }], [14, {}]]), ['7i out', '7i back', '5i out'], 'spots kept from last time; the tucked club by elimination')

  // What a player may send: only the clubs and a hand's width around them.
  const { cropAround, keepMask, cutOut } = await server.ssrLoadModule('/src/clubRack/rackCapture.ts')
  const crop = cropAround(visible, W, H)
  const mask = keepMask(visible, crop)
  const kept = mask.reduce((n, v) => n + v, 0) / mask.length
  assert.ok(kept > 0.2 && kept < 0.8, `kept ${kept}`)
  const at = (x, y) => mask[(Math.round(y) - crop.y) * crop.w + Math.round(x) - crop.x]
  assert.equal(at(heads.PW.x, heads.PW.y), 1, 'a club is kept')
  assert.equal(at(crop.x + crop.w - 2, crop.y + crop.h / 2 + 20), 0, 'the room beside the rack is not')
  const cut = cutOut(picture(), crop.x - 30, crop.y, 60, 4)
  assert.deepEqual([...cut.subarray(0, 4)], [0, 0, 0, 0], 'outside the picture is empty')

  console.log('club rack: ok')
} finally {
  await server.close()
}
