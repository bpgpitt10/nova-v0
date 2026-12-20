// The course picked for Muni beats a round left open on another course. Run: node tools/test-muni-wanted-course.mjs
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
try {
  const { muniRoundAgainstPick, muniTimeMs } = await server.ssrLoadModule('/src/muni/muniWantedCourse.ts')
  const at = Date.parse('2026-12-14T16:10:00Z')
  const wanted = { courseId: 'antelope-north', name: 'Antelope Hills (North)', atMs: at }
  // No pick: Muni's round plays, as before.
  assert.equal(muniRoundAgainstPick({ wanted: null, roundCourseIds: ['williamsport'], roundUpdatedAt: at / 1000 - 600 }), 'play')
  // The round he left 20 minutes before picking another course: wait for the picked one.
  assert.equal(muniRoundAgainstPick({ wanted, roundCourseIds: ['williamsport'], roundUpdatedAt: at / 1000 - 1200 }), 'wait')
  assert.equal(muniRoundAgainstPick({ wanted, roundCourseIds: [], roundUpdatedAt: '2026-12-14T15:51:00Z' }), 'wait')
  // Muni's round is on the picked course (or it is one of a club's two 18s).
  assert.equal(muniRoundAgainstPick({ wanted, roundCourseIds: ['antelope-north'], roundUpdatedAt: at / 1000 - 1200 }), 'play')
  assert.equal(muniRoundAgainstPick({ wanted, roundCourseIds: ['antelope-south', 'antelope-north'], roundUpdatedAt: null }), 'play')
  // He changed his mind and is hitting shots on the other course: Muni wrote the round after the pick.
  assert.equal(muniRoundAgainstPick({ wanted, roundCourseIds: ['williamsport'], roundUpdatedAt: at + 60_000 }), 'play')
  // A time that can't be read never unlocks the old round.
  assert.equal(muniRoundAgainstPick({ wanted, roundCourseIds: ['williamsport'], roundUpdatedAt: 'soon' }), 'wait')
  assert.equal(muniTimeMs(1797264600), 1797264600000)
  assert.equal(muniTimeMs('1797264600000'), 1797264600000)
  console.log('muni wanted course ok')
} finally {
  await server.close()
}
