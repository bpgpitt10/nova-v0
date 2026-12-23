// Multiplayer phase 2: linked players (claude/multiplayer-plan-2026-12-02.md). Their turn follows their
// ball and their bag; guests still pause; the host's own ball is unchanged.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const rp = await server.ssrLoadModule('/src/liveCaddie/roundPlayers.ts')
  const B = 'a1b2c3d4-0000-4000-8000-000000000001'
  const M = 'a1b2c3d4-0000-4000-8000-000000000003'
  const G = 'a1b2c3d4-0000-4000-8000-000000000005'
  const rec = (guid, name, hole, holeShot, metres) => ({ UserGuid: guid, PlayerName: name, Hole: hole, HoleShot: holeShot, GlobalShotNumber: hole * 100 + holeShot, DistanceToPin: metres, RoundID: 360 })
  const records = [rec(B, 'Brian', 0, 1, 94.2), rec(M, 'Miranda', 0, 1, 104.1), rec(G, 'Guest', 0, 1, 120.3)]
  const claims = new Map([[B, { verdict: 'mine', name: 'Brian' }], [M, { verdict: 'not-mine', name: 'Miranda' }]])
  const view = rp.multiplayerView(records, null, claims)
  const linked = new Map([[M, { userId: 'user-miranda', name: 'Miranda' }]])

  // Miranda (linked) is up: Looper caddies her ball, from her bag.
  const mUp = rp.withLinkedPlayers({ ...view, upKey: M, turn: 'other' }, linked)
  assert.equal(mUp.followKey, M)
  assert.equal(mUp.players.find((p) => p.key === M).linkedUserId, 'user-miranda')
  assert.equal(mUp.players.find((p) => p.key === G).linkedUserId, undefined, 'a guest stays a guest')
  const followed = rp.followedView(mUp)
  assert.equal(followed.turn, 'host')
  assert.deepEqual([...followed.hostKeys], [M])
  assert.deepEqual(rp.hostRecords(records, followed).map((r) => r.PlayerName), ['Miranda'], "her ball, not Brian's")

  // A guest is up: nothing followed; the host's ball as before.
  const gUp = rp.withLinkedPlayers({ ...view, upKey: G, turn: 'other' }, linked)
  assert.equal(gUp.followKey, null)
  assert.deepEqual(rp.hostRecords(records, rp.followedView(gUp)).map((r) => r.PlayerName), ['Brian'])
  // The host is up: same.
  const bUp = rp.withLinkedPlayers({ ...view, upKey: B, turn: 'host' }, linked)
  assert.equal(bUp.followKey, null)
  assert.deepEqual(rp.hostRecords(records, rp.followedView(bUp)).map((r) => r.PlayerName), ['Brian'])
  // No links: the view is untouched.
  assert.equal(rp.withLinkedPlayers(view, new Map()), view)
  // A link made from a name alone (GSPro gave no id).
  const byName = rp.withLinkedPlayers({ ...view, upKey: M }, new Map([['name:miranda', { userId: 'user-miranda', name: 'Miranda' }]]))
  assert.equal(byName.followKey, M)

  // The log says Brian, but Miranda's pill was tapped (or the first tee is unknown): her ball until the next shot.
  rp.setUpPlayerHint({ key: M, shots: 3 })
  assert.equal(rp.upPlayerHintFor(bUp), M)
  assert.equal(rp.withLinkedPlayers({ ...view, upKey: B, turn: 'host' }, linked, rp.upPlayerHintFor(bUp)).followKey, M)
  // "It's me" while the log says Miranda: back to the host's ball.
  assert.equal(rp.withLinkedPlayers({ ...view, upKey: M, turn: 'other' }, linked, B).followKey, null)
  // Any new shot ends the tap.
  const after = rp.multiplayerView([...records, rec(M, 'Miranda', 0, 2, 20)], null, claims)
  assert.equal(rp.upPlayerHintFor(after), null)
  rp.setUpPlayerHint(null)
  // A link made by name finds her in the round for saving too.
  const links = await server.ssrLoadModule('/src/cloud/playerLinks.ts')
  const byNameMap = new Map([['name:miranda', { userId: 'user-miranda', name: 'Miranda', linkId: 'l1' }]])
  assert.equal(links.linkedPlayerFor(byNameMap, { key: M, name: 'Miranda ' }).userId, 'user-miranda')
  assert.equal(links.linkedPlayerFor(byNameMap, { key: G, name: 'Guest' }), null)
  // Linked by name: lock it to her GSPro profile once GSPro names it; not again once locked.
  assert.deepEqual(links.profileToBind(byNameMap, { key: M, name: 'Miranda' }), { link: byNameMap.get('name:miranda'), gsproPlayerId: M })
  assert.equal(links.profileToBind(new Map([[M, { userId: 'user-miranda', name: 'Miranda', linkId: 'l1' }]]), { key: M, name: 'Miranda' }), null)
  assert.equal(links.profileToBind(byNameMap, { key: 'name:miranda', name: 'Miranda' }), null, 'GSPro gave no id: nothing to lock to')

  // The lineup from Start a Round settles the first tee (GSPro names nobody until they have hit).
  const lineup = [
    { kind: 'linked', name: 'Miranda', gsproPlayerId: M },
    { kind: 'you', name: 'You' },
    { kind: 'guest', name: 'Guest' },
  ]
  const t0 = rp.withLineup(null, [], lineup, claims)
  assert.deepEqual(t0.players.map((p) => p.name ?? 'you'), ['Miranda', 'you', 'Guest'])
  assert.equal(t0.upKey, M, 'nobody has hit: the first in the lineup')
  assert.equal(rp.withLinkedPlayers(t0, linked).followKey, M, "her pick, before she's hit a shot")
  const r1 = [rec(M, 'Miranda', 0, 1, 104.1)]
  const t1 = rp.withLineup(rp.multiplayerView(r1, null, claims), r1, lineup, claims)
  assert.equal(t1.turn, 'host', 'Miranda teed off: you are next')
  assert.equal(t1.upKey, B)
  const r2 = [...r1, rec(B, 'Brian', 0, 1, 94.2)]
  const t2 = rp.withLineup(rp.multiplayerView(r2, null, claims), r2, lineup, claims)
  assert.equal(t2.upKey, 'name:guest')
  assert.equal(t2.turn, 'other')
  // Everyone has teed off: GSPro's own view (the log) from here.
  const v3 = rp.multiplayerView(records, null, claims)
  assert.equal(rp.withLineup(v3, records, lineup, claims), v3)
  // Someone in GSPro the lineup doesn't know: the lineup is left out.
  const stray = [rec('a1b2c3d4-0000-4000-8000-0000000000ff', 'Nada', 0, 1, 99)]
  assert.equal(rp.withLineup(null, stray, lineup, claims), null)
  const strayRound = [...records, ...stray]
  assert.deepEqual(rp.withLineup(rp.multiplayerView(strayRound, null, claims), strayRound, lineup, claims).lineupStrays, ['Nada'], 'and Live Caddie says who')
  // A solo lineup changes nothing.
  assert.equal(rp.withLineup(null, [], [{ kind: 'you', name: 'You' }], claims), null)
  const lu = await server.ssrLoadModule('/src/liveCaddie/roundLineup.ts')
  lu.saveLineup(lineup, 1000)
  assert.equal(lu.currentLineup(2000).length, 3)
  assert.equal(lu.currentLineup(1000 + 9 * 3600 * 1000).length, 0, 'not for tomorrow')
  lu.endLineup()
  assert.equal(lu.currentLineup(2000).length, 0, 'the round ended')
  assert.equal(lu.lastLineup().length, 3, 'offered again next time')

  // Her shots are written to her account.
  const archive = await server.ssrLoadModule('/src/lib/liveGsproRoundArchive.ts')
  const shot = { key: 'k1', player: { key: M, name: 'Miranda' }, roundId: 360, holeNumber: 1, holeShot: 1, globalShotNumber: 1, shotId: 's1', courseKey: 'c', startingSurfaceRaw: 0, endingSurfaceRaw: 1, distanceToPinYds: 113.8, isHoled: false, isGimme: false, ballSpeedMph: 140, carryYards: 210, totalYards: 225, verticalLaunchAngleDegrees: 12, horizontalLaunchAngleDegrees: 1, totalSpinRpm: 3000, spinAxisDegrees: 2, backSpinRpm: 3000, sideSpinRpm: 100, gsproClubIndex: 1, rawMetrics: {} }
  const archived = archive.archivedFromIncoming(shot, '2026-12-09T21:00:00Z', undefined)
  const round = { id: 'r', roundId: 360, courseKey: 'c', firstObservedAt: 'x', lastObservedAt: 'x', shots: [{ ...archived, actualClub: '3H', clubSource: 'user', includeInAnalysis: true, attributedAt: 'x' }], schemaVersion: 1 }
  const batches = archive.shotUploadBatches(round, 'user-miranda')
  assert.equal(batches.flat()[0].user_id, 'user-miranda')
  assert.equal(batches.flat()[0].actual_club, '3H', 'the club locked in for her')
  // Her account's number for a round on Brian's sim is never the sim's own number (12 Dec): her
  // own round 360 at home must stay a separate round.
  const { linkedRoundId, isLinkedRoundId, LINKED_ROUND_ID_BASE } = await server.ssrLoadModule('/src/lib/linkedRoundId.ts')
  const hers = linkedRoundId('host-brian', 360)
  assert.ok(hers >= LINKED_ROUND_ID_BASE && hers < 8_000_000_000_000_000 && Number.isSafeInteger(hers), `in its own range: ${hers}`)
  assert.equal(linkedRoundId('host-brian', 360), hers, 'the same every time, so nothing is saved twice')
  assert.notEqual(linkedRoundId('host-brian', 361), hers)
  assert.notEqual(linkedRoundId('host-danny', 360), hers, 'another host\'s round 360 is another round')
  assert.equal((hers - LINKED_ROUND_ID_BASE) % 2 ** 31, 360, 'the host\'s number can be read back')
  assert.ok(isLinkedRoundId(hers) && !isLinkedRoundId(360) && !isLinkedRoundId(8_100_000_000_000_000))
  assert.equal(linkedRoundId('host-brian', -1), -1, 'the range is left alone')
  assert.equal(linkedRoundId('host-brian', hers), hers, 'never moved twice')
  // The biggest possible number still fits below Muni's range.
  assert.ok(LINKED_ROUND_ID_BASE + (2 ** 20 - 1) * 2 ** 31 + (2 ** 31 - 1) < 8_000_000_000_000_000)
  assert.equal(archive.shotUploadBatches({ ...round, roundId: hers }, 'user-miranda').flat()[0].gspro_round_id, hers)
  // "Every shot" on the host's screen locks in Looper's pick for her too: marked as Looper's, with the
  // same check on the ball, so a swing that isn't that club never reaches her bag.
  const lockedFor = (lockedBy, stock) => archive.looperLockOf(
    { ...archived, ballSpeedMph: 150, verticalLaunchAngleDegrees: 12, backSpinRpm: 3000 },
    { club: '3W', ...(lockedBy ? { lockedBy } : {}), intent: { stockCarryYds: stock, plannedCarryYds: stock } })
  assert.equal(lockedFor(null, 230), null, 'her own tap: no check')
  assert.equal(lockedFor('looper', 120).fits, false, 'nothing like a 120 yd club')
  const { flatCarryFromLaunch } = await server.ssrLoadModule('/src/lib/looperLock.ts')
  assert.equal(lockedFor('looper', flatCarryFromLaunch(150, 12, 3000)).fits, true)
  const { readFileSync } = await import('node:fs')
  const saver = readFileSync(new URL('../src/lib/linkedPlayerRounds.ts', import.meta.url), 'utf8')
  assert.ok(saver.includes("clubSource: looperLock ? 'looper' : 'user'") && saver.includes('includeInAnalysis: !looperLock || looperLock.fits === true'))
  // "Played with" on Rounds: the others by name, never yourself; nothing for a round played alone.
  const { playedWithNames, settingsForLinkedRound } = await server.ssrLoadModule('/src/lib/roundSettings.ts')
  const group = [{ key: B, name: 'Brian' }, { key: M, name: 'Miranda' }, { key: G, name: ' Guest ' }, { key: 'unknown', name: null }]
  assert.deepEqual(playedWithNames(group, new Set([B])), ['Miranda', 'Guest'])
  assert.deepEqual(playedWithNames(group, new Set([M])), ['Brian', 'Guest'], "from the linked player's side")
  assert.deepEqual(playedWithNames([group[0]], new Set([B])), [])
  assert.equal(settingsForLinkedRound(360, null, null, ['Brian']), null, 'nothing known about the round: nothing saved')
  // Start a Round's boxes: four, and eight once asked for or needed.
  const { lineupBoxCount } = await server.ssrLoadModule('/src/liveCaddie/lineupBoxes.ts')
  assert.deepEqual([lineupBoxCount(1, false), lineupBoxCount(4, false), lineupBoxCount(5, false), lineupBoxCount(2, true)], [4, 4, 8, 8])
  console.log('linked players: ok')
} finally {
  await server.close()
}
