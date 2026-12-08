// A GSPro course found by GSPro's own name (src/courseGeometry/gsproCourseNames.ts and
// resolveCourseIdFromGsproName in courseCatalog.ts). Run: node tools/test-gspro-course-names.mjs
import assert from 'node:assert/strict'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})

const course = (slug, name, location, aliases) => ({
  id: slug, slug, name, location, gsproAliases: [name, ...aliases],
  status: 'validated', packageStatus: 'ready', packageVersion: 'test',
  packageCacheStatus: 'unknown', osmCacheStatus: 'unknown', lidarCacheStatus: 'unknown',
})

try {
  const catalog = await load('/src/courseGeometry/courseCatalog.ts')
  const names = await load('/src/courseGeometry/gsproCourseNames.ts')
  const { registerRuntimeCourses, resolveCourseIdFromGsproName: resolve } = catalog
  const { addGsproCourseNames, clearGsproCourseNames, samePlace } = names

  registerRuntimeCourses([
    // 6 Dec: loaded by name search; no GSPro key on it.
    course('test-bond-head-north', 'The Club at Bond Head - North', 'New Tecumseth, Ontario', []),
    // The Edgewood mix-up (5 Dec): Berry Hills' name is on two loaded courses.
    course('test-berry-hills', 'Berry Hills Country Club', 'Charleston, West Virginia, USA', ['berryhills_gsp']),
    course('test-edgewood', 'Edgewood Country Club', 'Charelston, West Virginia, USA', ['Berry Hills Country Club', 'Edgewood_GSP']),
    course('test-pinehurst-2', 'Pinehurst No. 2', 'Pinehurst, NC', ['pinehurst2_0_2_gsp']),
    course('test-castle-pines', 'Castle Pines Golf Club', 'Castle Rock, Colorado', ['Castle_Pines_v1_gsp']),
    course('test-quail-lake', 'Quail Lake Golf Club', 'Waverly, Iowa, USA', []),
  ])

  clearGsproCourseNames()
  // Before the player's course list arrives: the folder key alone matches nothing (the 6 Dec round).
  assert.equal(resolve('BondHeadNorth'), null)

  addGsproCourseNames([
    { courseKey: 'BondHeadNorth', courseName: 'The Club at Bond Head - North', location: 'Bond Head, Ontario, Canada' },
    { courseKey: 'berryhills_v2_gsp', courseName: 'Berry Hills Country Club', location: 'Charleston, WV' },
    { courseKey: 'kfg_ph8', courseName: 'Pinehurst 8', location: 'Pinehurst, North Carolina, USA' },
    { courseKey: 'cc_of_castle_pines_gsp', courseName: 'Country Club at Castle Pines', location: 'Castle Rock, CO' },
    { courseKey: 'quail_lake_gsp', courseName: 'Quail Lake Golf Club', location: 'Clovis, California, USA' },
    { courseKey: 'no_name_gsp', courseName: '', location: '' },
  ])

  // GSPro's name is exactly the loaded course's name, in the same place: linked.
  assert.equal(resolve('BondHeadNorth'), 'test-bond-head-north')
  assert.equal(resolve('bondheadnorth'), 'test-bond-head-north', 'folder keys compare without case')
  // The name is on two loaded courses: neither.
  assert.equal(resolve('berryhills_v2_gsp'), null)
  // Near names are different courses: never linked by name.
  assert.equal(resolve('kfg_ph8'), null, 'Pinehurst 8 is not Pinehurst No. 2')
  assert.equal(resolve('cc_of_castle_pines_gsp'), null, 'two courses in Castle Rock')
  // Same name, another state: a different course.
  assert.equal(resolve('quail_lake_gsp'), null)
  assert.equal(resolve('no_name_gsp'), null)
  // Keys and names that already matched still do.
  assert.equal(resolve('pinehurst2_0_2_gsp'), 'test-pinehurst-2')
  assert.equal(resolve('Edgewood_GSP'), 'test-edgewood')

  // Places: shared words, state and province abbreviations, unknown places.
  assert.equal(samePlace('Bond Head, Ontario, Canada', 'New Tecumseth, Ontario'), true)
  assert.equal(samePlace('Harrison, ID', 'Coeur d\'Alene, Idaho, USA'), true)
  assert.equal(samePlace('Clovis, California, USA', 'Waverly, Iowa, USA'), false)
  assert.equal(samePlace('', 'Waverly, Iowa, USA'), true)
  assert.equal(samePlace('United States', 'USA'), true, 'country only says nothing')

  console.log('gspro course names: ok')
} finally {
  await server?.close()
}
