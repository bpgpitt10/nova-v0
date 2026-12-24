// A tester's first two-player round (23 Dec): on hole 1 Live Caddie switched back and forth between the two
// players. GSPro's log hadn't settled the turn, so the player box did; following the other player's ball
// changed the key the box read was kept under, which threw the read away and started over.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const players = await server.ssrLoadModule('/src/liveCaddie/roundPlayers.ts')
  const core = await server.ssrLoadModule('/src/adapters/browserGsproCourseStateCore.ts')
  const turnLog = await server.ssrLoadModule('/src/adapters/gsproTurnLog.ts')
  const { saveLineup } = await server.ssrLoadModule('/src/liveCaddie/roundLineup.ts')
  const HOST = 'host-guid', GUEST = 'guest-guid'
  const store = new Map([['looper-active-local-user-v1', 'u1'],
    ['looper.gspro-players.v1:u1', JSON.stringify([{ player_guid: HOST, player_name: 'Me', verdict: 'mine' }])]])
  globalThis.window = {
    location: { hostname: 'localhost', search: '' }, setTimeout, clearTimeout,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  }
  const links = await server.ssrLoadModule('/src/cloud/playerLinks.ts')
  links.__setPlayerLinksForTests('u1', [{ id: 'l', hostUserId: 'u1', playerUserId: 'u2', gsproPlayerId: GUEST, name: 'Guest', role: 'host' }])

  // His round as GSPro wrote it: who, hole, stroke, that player's own count, metres to the pin, gimme mark.
  // (Four third shots on hole 1 are mulligans. GSPro adds a gimme's stroke as its own record.)
  const H = 'h', G = 'g'
  const played = [
    [H, 1, 1, 1, 164.56], [G, 1, 1, 1, 146.25], [H, 1, 2, 2, 16.5], [G, 1, 2, 2, 85.79], [G, 1, 3, 3, 3.14],
    [H, 1, 3, 3, 9.45], [H, 1, 3, 3, 3.52], [H, 1, 3, 3, 14.35], [H, 1, 3, 3, 3.3], [H, 1, 4, 4, 0.656], [H, 1, 5, 5, 0.656, 'gimme'],
    [G, 1, 4, 4, 4.6, 'gimme'], [G, 1, 5, 5, 0.37, 'gimme'], [G, 1, 6, 6, 0.37, 'gimme'],
    [H, 2, 1, 6, 74.52], [G, 2, 1, 7, 172.55], [G, 2, 2, 8, 132.41], [G, 2, 3, 9, 32.27], [H, 2, 2, 7, 9.79],
    [G, 2, 4, 10, 1.54], [G, 2, 5, 11, 1.54, 'gimme'], [H, 2, 3, 8, 2.13], [H, 2, 4, 9, 0.7], [H, 2, 5, 10, 0.7, 'gimme'],
    [H, 3, 1, 11, 19.76], [G, 3, 1, 12, 18.61], [H, 3, 2, 12, 2.11], [G, 3, 2, 13, 4.96], [G, 3, 3, 14, 0.62], [G, 3, 4, 15, 0.62, 'gimme'],
  ]
  const records = played.map(([who, hole, stroke, count, metres, gimme], i) => ({
    RoundID: 9, ShotID: `shot-${i}`, CourseKey: 'c', UserGuid: who === H ? HOST : GUEST, PlayerName: who === H ? 'Me' : 'Guest',
    Hole: hole - 1, HoleShot: stroke, GlobalShotNumber: count, DistanceToPin: metres, BallSpeed: 90, TotalDistance: 100,
    StartingPOS: { x: 0, y: 0, z: i }, EndingPOS: { x: 0, y: 0, z: i + 1 }, StartingSurface: stroke === 1 ? 18 : 2, EndingSurface: 2,
    activeShot: { sd: { isGimme: gimme != null, isHoled: gimme != null } },
  }))
  const text = (n) => JSON.stringify({ CurrentShot: null, Shots: records.slice(0, n) })

  // 1. Without a word from the log, golf's order names who really hit next.
  turnLog.__resetTurnLogForTests()
  saveLineup([{ kind: 'you', name: 'You' }, { kind: 'linked', name: 'Guest', gsproPlayerId: GUEST }])
  let asked = 0
  const wrong = []
  for (let n = 1; n < played.length; n += 1) {
    if (played[n][5] === 'gimme' && played[n][4] === played[n - 1][4]) continue // GSPro's own added stroke
    const [who, hole, stroke] = played[n]
    const again = played[n - 1][0] === who && played[n - 1][1] === hole && played[n - 1][2] === stroke
    if (again) continue // a mulligan: nobody's turn moved
    const view = core.multiplayerForRound(text(n))
    asked += 1
    if (view.upKey !== (who === H ? HOST : GUEST)) wrong.push([n, played[n], view.upKey, view.turnSource])
  }
  assert.ok(asked >= 18)
  assert.deepEqual(wrong, [], 'who is up, all three holes')

  // 2. The box alone (no log, no order): what the page does with it, look after look. One switch, no more.
  const three = records.slice(0, 3)
  const claims = new Map([[HOST, { verdict: 'mine', name: 'Me' }]])
  const base = { ...players.multiplayerView(three, null, claims), newestShotId: 'shot-2' }
  assert.equal(base.turn, 'unknown')
  const linked = new Map([[GUEST, { userId: 'u2', name: 'Guest' }]])
  const run = (keyOf) => {
    let hint = null, kept = null, seen = null, seenAt = 0, box = null
    const followed = []
    for (let tick = 0; tick < 200; tick += 1) { // a look a second; the box is read every 5 s and shows the guest's ball
      const view = players.withLinkedPlayers(base, linked, hint)
      const mine = view.followKey == null
      const latestShotKey = mine ? '9:1:shot-2' : '9:1:shot-1'
      const key = keyOf(view, latestShotKey)
      if (seen !== key) { seen = key; seenAt = tick }
      if (tick % 5 === 0) box = tick
      const read = box != null && box > seenAt + 4 ? players.turnFromPlayerBox(view, 146.25 * 1.0936133, 1, mine ? 18 : 160) : null
      if (read?.kind === 'player') kept = { key, who: read.key }
      const up = kept?.key === key ? kept.who : HOST
      hint = up !== view.upKey ? up : null
      followed.push(view.followKey ?? 'host')
    }
    return followed.filter((who, i) => i > 0 && who !== followed[i - 1]).length
  }
  const before = run((view, latestShotKey) => `1|${view.upKey ?? '-'}|${latestShotKey}|3`)
  assert.ok(before > 10, `the old key went back and forth (${before} times)`)
  assert.equal(run((view, latestShotKey) => players.turnKeyOf(view, 1, latestShotKey)), 1, 'now it switches once')

  // 3. The key: the same whoever is followed, new when anyone hits.
  const key = (view, hole, shot) => players.turnKeyOf(view, hole, shot)
  assert.equal(key(base, 1, 'a'), key(base, 2, 'b'))
  assert.notEqual(key(base, 1, 'a'), key({ ...base, newestShotId: 'shot-3' }, 1, 'a'))
  assert.notEqual(key(null, 1, 'a'), key(null, 1, 'b'), 'solo: as before')

  // 4. Nobody guessed at too early: two have teed off, no lineup, others may still be to come.
  saveLineup([])
  assert.equal(core.multiplayerForRound(text(2)).turn, 'unknown')
  // The log's "ball placed" line after a second shot isn't a tee.
  const shot = (player, previousScore, extra = {}) => ({ player, hole: 1, previousScore, distanceM: 50, holed: false, next: null, ...extra })
  assert.equal(turnLog.teeUp([shot(0, 0), shot(1, 0), shot(0, 1, { nextTee: true })]), null)
  assert.ok(turnLog.teeUp([shot(0, 0, { nextTee: true })]))

  const page = readFileSync(new URL('../src/pages/LiveCaddiePage.tsx', import.meta.url), 'utf8')
  assert.match(page, /const turnKey = turnKeyOf\(roundPlayers, holeNumber, liveSnapshot\?\.latestShotKey \?\? null\)/)
  console.log(`turn loop: ok (${asked} turns named; the old key switched ${before} times in 200 s)`)
} finally {
  await server.close()
}
