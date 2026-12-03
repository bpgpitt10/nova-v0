// FarmLinks in GSPro comes as farmlinks_al_2_7_gsp and, in the HD version,
// farmlinks_hd (same scene frame: tees within 0.7 m on holes 1-4). Both resolve
// to the built-in FarmLinks; the HD scene is fitted under its own key instead
// of being sent to the published registration's scene. Key matching ignores case.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
try {
  const catalog = await load('/src/courseGeometry/courseCatalog.ts')
  const { parseNativeRegistration } = await load('/src/courseGeometry/nativeRegistration.ts')
  const { isOtherSceneOfCourse } = await load('/src/courseGeometry/nativeCourseRuntime.ts')
  const farmlinks = catalog.courseRegistry.find((e) => e.slug === 'farmlinks')
  assert.ok(farmlinks, 'FarmLinks is built in')

  // Both GSPro versions resolve to the built-in course, whatever the case.
  for (const key of ['farmlinks_al_2_7_gsp', 'farmlinks_hd', 'FarmLinks_HD', 'FARMLINKS_AL_2_7_GSP']) {
    assert.equal(catalog.resolveCourseIdFromGsproName(key), farmlinks.id, key)
  }
  assert.equal(catalog.resolveCourseIdFromGsproName('farmlinks_hd_2'), null, 'only the reviewed key')

  // The published registration belongs to farmlinks_al_2_7_gsp.
  const published = parseNativeRegistration(JSON.parse(readFileSync('public/course-geometry/farmlinks/native-registration-v1.json', 'utf8')))
  assert.equal(published.gsproCourseKey, 'farmlinks_al_2_7_gsp')
  assert.equal(isOtherSceneOfCourse(farmlinks.id, 'farmlinks_hd', published), true, 'HD is its own scene: fitted under its own key')
  assert.equal(isOtherSceneOfCourse(farmlinks.id, 'FarmLinks_HD', published), true)
  assert.equal(isOtherSceneOfCourse(farmlinks.id, 'farmlinks_al_2_7_gsp', published), false, 'the published scene keeps its registration')
  assert.equal(isOtherSceneOfCourse(farmlinks.id, 'FARMLINKS_AL_2_7_GSP', published), false)
  assert.equal(isOtherSceneOfCourse(farmlinks.id, 'Farmlinks Kids', published), false, 'a GKDalt layout of the published scene is not another scene')

  // A loaded course's alias matches GSPro's key in any case (BayHill_GSP vs bayhill_gsp).
  const runtime = await load('/src/courseGeometry/runtimeCourses.ts')
  runtime.applyLoadedCourseRows([{
    slug: 'bay-hill-test', course_id: 'bay-hill-test-orlando-florida', name: 'Bay Hill Test', location: 'Orlando, Florida',
    gspro_aliases: ['bayhill_gsp'], package_url: 'https://example.com/bay-hill-test/course-v1.json', lidar: false,
  }])
  assert.equal(catalog.resolveCourseIdFromGsproName('BayHill_GSP'), 'bay-hill-test-orlando-florida')

  console.log('farmlinks hd: ok')
} finally {
  if (server) await server.close()
}
