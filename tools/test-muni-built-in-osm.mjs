// Muni names the OpenStreetMap course it built; each course built into the site is found by it.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { BUILT_IN_OSM, looperCourseByLooseName } = await server.ssrLoadModule('/src/muni/muniLiveState.ts')
  const { courseRegistry } = await server.ssrLoadModule('/src/courseGeometry/courseCatalog.ts')
  const registrySlugs = new Set(courseRegistry.map((c) => c.slug))
  const expected = {}
  for (const file of readdirSync('config/course-geometry')) {
    const config = JSON.parse(readFileSync(`config/course-geometry/${file}`, 'utf8'))
    const osm = config.osmCourseElement
    if (osm && registrySlugs.has(config.slug)) expected[`${osm.type}:${osm.id}`] = config.slug
  }
  assert.deepEqual({ ...BUILT_IN_OSM }, expected, 'BUILT_IN_OSM matches the built-in courses configs')
  // Name fallback for Muni's own names.
  const slugOf = (id) => courseRegistry.find((c) => c.id === id)?.slug ?? null
  assert.equal(slugOf(looperCourseByLooseName('Pebble Beach Golf Links')), 'pebble-beach')
  assert.equal(slugOf(looperCourseByLooseName('Farmlinks Golf Club')), 'farmlinks')
  console.log('PASS: every built-in course is found by its OpenStreetMap id; Pebble and FarmLinks also by name.')
} finally {
  await server.close()
}
