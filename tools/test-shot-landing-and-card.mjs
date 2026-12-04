// Real chips check themselves (28 Nov): every non-putt keeps GSPro's landing facts, and a shot hit
// with the chip or wedge card up keeps what the card showed.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { archiveRoundsFromRecords } = await server.ssrLoadModule('/src/adapters/browserGsproCourseArchive.ts')
  const { shownShortGameCardBefore } = await server.ssrLoadModule('/src/lib/liveClubAttribution.ts')

  const pos = (x) => ({ x, y: 0, z: 0 })
  const chip = {
    ShotID: 's1', RoundID: 3, Hole: 0, HoleShot: 3, GlobalShotNumber: 3, CourseKey: 'Test GC', StartingSurface: 2,
    BallSpeed: 20, TotalDistance: 15, StartingPOS: pos(0), EndingPOS: pos(14),
    activeShot: { sd: { TDmaterial: 'Fringe', descentAngle: 31.2, finalSpeed: 18.4, finalSpin: 2400, timetd: 1.3, TargetDirection: 12 } },
    GhostData: { ballDirection: 12.5, lmfSP: 20.1 },
  }
  const putt = { ...chip, ShotID: 's2', HoleShot: 4, GlobalShotNumber: 4, StartingSurface: 5, activeShot: { sd: { isPutt: true, path: [], TDmaterial: 'Green' } } }
  const bare = { ...chip, ShotID: 's3', HoleShot: 5, GlobalShotNumber: 5, activeShot: { sd: {} }, GhostData: {} }
  const [round] = archiveRoundsFromRecords([chip, putt, bare])
  const byId = Object.fromEntries(round.shots.map((s) => [s.shotId, s]))
  assert.deepEqual(byId.s1.rawMetrics.landing, {
    TDmaterial: 'Fringe', descentAngle: 31.2, finalSpeed: 18.4, finalSpin: 2400, timetd: 1.3,
    reflectedAngle: null, TargetDirection: 12, ballDirection: 12.5,
  })
  // Putts keep their own detail; nothing GSPro didn't write.
  assert.equal(byId.s2.rawMetrics.landing, undefined)
  assert.equal(byId.s3.rawMetrics.landing, undefined)
  // A numeric material is kept as a number.
  const [numeric] = archiveRoundsFromRecords([{ ...chip, RoundID: 4, activeShot: { sd: { TDmaterial: 7 } } }])
  assert.equal(numeric.shots[0].rawMetrics.landing.TDmaterial, 7)

  // The card on screen just before the shot, not one from long before or after.
  const card = (seenAt, shown) => ({ seenAt, family: 'chip', distanceYds: 12, shown, picked: false, options: [] })
  const samples = [card('2026-11-28T20:00:00.000Z', 'chip'), card('2026-11-28T20:00:02.000Z', 'pitch'), card('2026-11-28T20:00:09.000Z', 'flop')]
  assert.equal(shownShortGameCardBefore('2026-11-28T20:00:03.000Z', null, samples).shown, 'pitch')
  assert.equal(shownShortGameCardBefore('2026-11-28T20:00:40.000Z', null, samples), null)
  assert.equal(shownShortGameCardBefore('2026-11-28T19:59:00.000Z', null, samples), null)
  // Not the previous spot's card: only after the ball came to rest here.
  assert.equal(shownShortGameCardBefore('2026-11-28T20:00:05.000Z', '2026-11-28T20:00:04.000Z', samples), null)

  // 4 Dec: GSPro's record arrives after Live Caddie already shows the card for where the ball stopped.
  // That card belongs to the next shot, not this one.
  const at = (s) => `2026-12-04T05:00:${String(s).padStart(2, '0')}.000Z`
  const spotCard = (s, distanceYds, shown) => ({ seenAt: at(s), family: 'chip', distanceYds, shown, picked: false, options: [] })
  // Grey Wolf hole 12: PW from the tee finished 17.6 yd out; the 17.6 yd bump card came up 0.5 s before the record.
  const teeOnly = [spotCard(48, 17.6, 'bump')]
  assert.equal(shownShortGameCardBefore(at(49), null, teeOnly, { landedDistanceYds: 17.6, startDistanceYds: null }), null)
  // Without the shot's distances the old answer stands (callers that don't know them).
  assert.equal(shownShortGameCardBefore(at(49), null, teeOnly).shown, 'bump')
  // Seaside hole 2: sand shot from 136.7 finished 17.2 out. The wedge card from the bunker is the one it was hit with.
  const fromSand = [
    { ...spotCard(40, 136.7, 'standard'), family: 'wedge' },
    { ...spotCard(44, 136.7, 'standard'), family: 'wedge' },
    spotCard(46, 17.2, 'pitch'),
  ]
  const sandCard = shownShortGameCardBefore(at(47), null, fromSand, { landedDistanceYds: 17.2, startDistanceYds: 136.7 })
  assert.equal(sandCard.distanceYds, 136.7)
  assert.equal(sandCard.seenAt, at(44))
  // The next chip from 17.2 keeps its own card (its start matches, its finish doesn't).
  const chipFrom17 = [spotCard(50, 17.2, 'pitch'), spotCard(54, 8.8, 'chip')]
  assert.equal(shownShortGameCardBefore(at(55), null, chipFrom17, { landedDistanceYds: 8.8, startDistanceYds: 17.2 }).distanceYds, 17.2)
  // A chip that hardly moved (31.8 to 31.8) keeps the card: start and finish are the same spot.
  const stubbed = [spotCard(50, 31.7, 'chip')]
  assert.equal(shownShortGameCardBefore(at(52), null, stubbed, { landedDistanceYds: 31.8, startDistanceYds: 31.8 }).shown, 'chip')
  // A start-spot card too old to count still isn't replaced by the finish-spot card.
  const stale = [spotCard(10, 136.7, 'standard'), spotCard(46, 17.2, 'pitch')]
  assert.equal(shownShortGameCardBefore(at(47), null, stale, { landedDistanceYds: 17.2, startDistanceYds: 136.7 }), null)

  // Where the shot was hit from: the previous stroke's finish, same hole and same player.
  const { startDistanceYds } = await server.ssrLoadModule('/src/lib/liveGsproRoundArchive.ts')
  const me = { key: 'me', name: 'Me', guid: null }
  const other = { key: 'other', name: 'Other', guid: null }
  const s = (holeNumber, holeShot, distanceToPinYds, player = me) => ({ holeNumber, holeShot, distanceToPinYds, player })
  const shots = [s(2, 1, 136.7), s(2, 1, 150, other), s(2, 2, 17.2), s(3, 1, 23.3)]
  assert.equal(startDistanceYds(shots, shots[2]), 136.7)
  assert.equal(startDistanceYds(shots, shots[0]), null)
  assert.equal(startDistanceYds(shots, s(3, 2, 8)), 23.3)
  assert.equal(startDistanceYds(shots, s(4, 2, 8)), null)

  console.log('shot landing and card ok')
} finally {
  await server.close()
}
