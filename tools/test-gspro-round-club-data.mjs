// Club data for course shots (18 Dec). currentRound.dat has ball data only; GSPro.db's
// DrivingRangeShot rows carry the monitor's club numbers. A course shot takes the one row
// whose ball speed and start direction match it, and keeps that row's club data.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { attachClubData, clubDataFromShotData } = await server.ssrLoadModule('/src/adapters/gsproRoundClubData.ts')

  const shot = (id, ballSpeed, hla, extra = {}) => ({
    key: `1:1:${id}`, player: { key: 'p', name: 'p', guid: null }, roundId: 1, holeNumber: 1, holeShot: 1,
    globalShotNumber: id, shotId: String(id), courseKey: 'test', startingSurfaceRaw: 18, endingSurfaceRaw: 2,
    distanceToPinYds: 150, isHoled: false, isGimme: false, ballSpeedMph: ballSpeed, carryYards: 240, totalYards: 255,
    verticalLaunchAngleDegrees: 11, horizontalLaunchAngleDegrees: hla, totalSpinRpm: 2500, spinAxisDegrees: -4,
    backSpinRpm: 2490, sideSpinRpm: -170, gsproClubIndex: 0,
    rawMetrics: { ballSpeedRaw: ballSpeed, lmfSP: ballSpeed },
    ...extra,
  })
  const row = (rowId, ballSpeed, hla, club = {}) => ({
    rowId, dateCreated: '2026-12-18 20:00:00',
    shotData: { BallSpeed: ballSpeed, HLA: hla, ClubSpeed: 105.2, Path: 1.3, FaceToTarget: -2.1, FaceToPath: 1.3, AoA: 1.8, SmashFactor: 1.43, HI: 0, VI: 0, ...club },
  })

  // A drive finds its row; face-to-path is worked out as face minus path, not the stored copy of path.
  {
    const { shots, summary } = attachClubData([shot(1, 150.1657, -4.497)], [row(10, 150.1657, -4.497), row(11, 132.4, 1.2)])
    const club = shots[0].rawMetrics.club
    assert.equal(summary.matched, 1)
    assert.equal(club.rowId, 10)
    assert.equal(club.clubSpeedMph, 105.2)
    assert.equal(club.faceToPathReportedDeg, 1.3)
    assert.ok(Math.abs(club.faceToPathDeg - -3.4) < 1e-9)
    assert.equal(shots[0].rawMetrics.ballSpeedRaw, 150.1657, 'ball data kept')
  }

  // From the rough GSPro lowers lmfSP; the raw speed still matches the monitor's row.
  {
    const rough = shot(2, 120, 0.8, { rawMetrics: { ballSpeedRaw: 131.25, lmfSP: 120 } })
    const { summary } = attachClubData([rough], [row(12, 131.25, 0.8)])
    assert.equal(summary.matched, 1)
  }

  // No match, or two rows that both fit: the shot stays ball-data only.
  {
    const none = attachClubData([shot(3, 140, 2)], [row(13, 141, 2)])
    assert.equal(none.summary.matched, 0)
    assert.equal(none.shots[0].rawMetrics.club, undefined)
    const two = attachClubData([shot(4, 140, 2)], [row(14, 140.02, 2.01), row(15, 140.05, 2.02)])
    assert.equal(two.summary.ambiguous, 1)
    assert.equal(two.shots[0].rawMetrics.club, undefined)
  }

  // A row is used once; putts and shots that already have club data are left alone.
  {
    const putt = shot(5, 8, 0.1, { rawMetrics: { ballSpeedRaw: 8, putt: { isPutt: true } } })
    const had = shot(6, 150, 1, { rawMetrics: { ballSpeedRaw: 150, club: { rowId: 1 } } })
    const twins = [shot(7, 99.5, 1.111), shot(8, 99.5, 1.111)]
    const { shots, summary } = attachClubData([putt, had, ...twins], [row(16, 8, 0.1), row(17, 150, 1), row(18, 99.5, 1.111)])
    assert.equal(shots[0].rawMetrics.club, undefined, 'putt untouched')
    assert.equal(shots[1].rawMetrics.club.rowId, 1, 'existing club data kept')
    assert.equal(summary.alreadyHad, 1)
    assert.equal(summary.matched, 1, 'one row, one shot')
  }

  // Rows from a monitor that sends no club data don't count as club data.
  assert.equal(clubDataFromShotData({ rowId: 1, dateCreated: null, shotData: { BallSpeed: 100, HLA: 0, ClubSpeed: 0 } }), null)

  console.log('gspro round club data: ok')
} finally {
  await server.close()
}
