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

  console.log('shot landing and card ok')
} finally {
  await server.close()
}
