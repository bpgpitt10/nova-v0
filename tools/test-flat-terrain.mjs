// A LiDAR package with a flattened (capped) height map is not used (Dec 2026: Wynn, Trosper and 14 loaded courses).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { packageTerrainLooksFlat } = await server.ssrLoadModule('/src/courseGeometry/terrainSanity.ts')
  const read = (slug, file) => JSON.parse(readFileSync(`public/course-geometry/${slug}/${file}`, 'utf8'))
  for (const slug of ['wynn', 'trosper', 'paynes-valley']) {
    assert.equal(await packageTerrainLooksFlat(read(slug, 'course-v1-lidar.json')), true, `${slug} LiDAR package is flat or capped`)
    assert.equal(await packageTerrainLooksFlat(read(slug, 'course-v1.json')), false, `${slug} base package is not`)
  }
  for (const slug of ['pebble-beach', 'farmlinks', 'arcadia-bluffs', 'muirfield-village', 'valhalla', 'cabot-cliffs']) {
    assert.equal(await packageTerrainLooksFlat(read(slug, 'course-v1-lidar.json')), false, `${slug} is fine`)
  }
  assert.equal(await packageTerrainLooksFlat(null), false)
  console.log("PASS: flattened or capped LiDAR packages (Wynn, Trosper, Payne's Valley) are set aside; good ones are kept.")
} finally {
  await server.close()
}
