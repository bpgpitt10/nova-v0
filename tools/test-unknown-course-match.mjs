// GSPro on a course Looper doesn't know by name: which loaded course it could be, and what to do (2 Dec).
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { courseWordsOf, loadedCourseCandidates, unknownCourseVerdict } = await server.ssrLoadModule('/src/courseLoading/unknownCourseMatch.ts')
  assert.equal(courseWordsOf('farmlinks_hd'), 'farmlinks')
  assert.equal(courseWordsOf('farmlinks_al_2_7_gsp'), 'farmlinks')
  assert.equal(courseWordsOf('FoxMeadows_HD'), 'fox meadows')
  assert.equal(courseWordsOf('pinehurst2_0_2_gsp'), 'pinehurst2')
  assert.equal(courseWordsOf('Kenai_Prototype_Unity6'), 'kenai')

  const loaded = [
    { id: 'farm', name: 'FarmLinks Golf Course at Pursell Farms', aliases: ['farmlinks_al_2_7_gsp'] },
    { id: 'fox', name: 'Fox Meadows Golf Course', aliases: [] },
    { id: 'p2', name: 'Pinehurst No. 2', aliases: ['pinehurst2_0_2_gsp'] },
    { id: 'p4', name: 'Pinehurst No. 4', aliases: [] },
    { id: 'pebble', name: 'Pebble Beach Golf Links', aliases: [] },
    { id: 'blue', name: 'True Blue Golf Club', aliases: ['trueblue_gsp'] },
  ]
  const ids = (list) => list.map((c) => c.id)
  // The HD re-release finds its course by the words the two keys share.
  assert.deepEqual(ids(loadedCourseCandidates('farmlinks_hd', null, loaded, null)), ['farm'])
  assert.deepEqual(ids(loadedCourseCandidates('FoxMeadows_HD', null, loaded, null)), ['fox'])
  // GSPro's own name for the course counts too.
  assert.deepEqual(ids(loadedCourseCandidates('fmgc_v2', 'Fox Meadows HD', loaded, null)), ['fox'])
  // A course Looper has nothing like: no candidates, unless the player has one selected.
  assert.deepEqual(ids(loadedCourseCandidates('vallda_gsp', 'Vallda Golf', loaded, null)), [])
  assert.deepEqual(ids(loadedCourseCandidates('dpc_pebble_gsp', 'DPC Pebble', loaded, 'blue')).includes('blue'), true)
  // "Blue" alone doesn't make Blue Monster into True Blue.
  assert.deepEqual(ids(loadedCourseCandidates('bluemonster_gsp', 'Blue Monster', loaded, null)), [])

  const farm = loadedCourseCandidates('farmlinks_hd', null, loaded, null)
  // The course file fits the map: linked for everyone, nobody asked.
  assert.deepEqual(unknownCourseVerdict(farm, { farm: 'yes' }), { kind: 'link', courseId: 'farm', courseName: 'FarmLinks Golf Course at Pursell Farms' })
  // Couldn't be checked (no companion, no LiDAR): the player is asked.
  assert.equal(unknownCourseVerdict(farm, {}).kind, 'ask')
  assert.equal(unknownCourseVerdict(farm, { farm: 'unknown' }).kind, 'ask')
  // The file doesn't fit: it isn't that course, close name or not.
  assert.deepEqual(unknownCourseVerdict(farm, { farm: 'no' }), { kind: 'none' })
  // A selected course with an unrelated name: linked on a fit.
  const picked = loadedCourseCandidates('dpc_pebble_xyz', null, [loaded[5]], 'blue')
  assert.equal(unknownCourseVerdict(picked, { blue: 'yes' }).kind, 'link')
  // Couldn't be checked: the player picked it, so ask rather than say the course is missing.
  assert.equal(unknownCourseVerdict(picked, { blue: 'unknown' }).kind, 'ask')
  assert.deepEqual(unknownCourseVerdict(picked, { blue: 'no' }), { kind: 'none' })
  // Two Pinehursts: the one whose file fits wins, whichever the name liked best.
  const pines = loadedCourseCandidates('pinehurst4_gsp', 'Pinehurst No 4', loaded, null)
  assert.equal(ids(pines).includes('p4'), true)
  assert.equal(unknownCourseVerdict(pines, { p2: 'no', p4: 'yes' }).courseId, 'p4')
  assert.deepEqual(unknownCourseVerdict([], {}), { kind: 'none' })
  console.log('PASS: an unknown GSPro course finds the loaded courses it could be; a fitting course file links, a close name asks, a miss does neither.')
} finally {
  await server.close()
}
