// A LiDAR package with a flattened or capped height map is not used (Dec 2026: Wynn, Trosper,
// Payne's Valley and 14 loaded courses were capped at 1,075 ft). Synthetic packages, so the test
// keeps working after those courses are rebuilt.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { deflateSync, inflateSync } from 'node:zlib'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { packageTerrainLooksFlat, CAPPED_HEIGHT_FT } = await server.ssrLoadModule('/src/courseGeometry/terrainSanity.ts')
  const read = (slug, file) => JSON.parse(readFileSync(`public/course-geometry/${slug}/${file}`, 'utf8'))
  const decode = (t) => {
    const raw = inflateSync(Buffer.from(t.valuesBase64, 'base64'))
    return Array.from({ length: raw.length / 2 }, (_, i) => raw.readUInt16LE(i * 2))
  }
  const encode = (values) => {
    const raw = Buffer.alloc(values.length * 2)
    values.forEach((v, i) => raw.writeUInt16LE(v, i * 2))
    return deflateSync(raw).toString('base64')
  }
  // Real ground (Pebble Beach), then the same hole as the old loader would have saved it.
  const good = read('pebble-beach', 'course-v1-lidar.json')
  const withHole = (make) => {
    const pkg = JSON.parse(JSON.stringify(good))
    const terrain = pkg.holes['1'].terrain
    Object.assign(terrain, make(terrain, decode(terrain)))
    return pkg
  }
  const flat = withHole((t, values) => ({ elevationOffsetFt: 1075, valuesBase64: encode(values.map((v) => (v === t.nodata ? v : 0))) }))
  // Lift the hole so its upper part sits above the cap, then cap it there (Payne's Valley).
  const capped = withHole((t, values) => {
    const lift = CAPPED_HEIGHT_FT - (t.elevationOffsetFt + Math.max(...values.filter((v) => v !== t.nodata)) / 10) + 20
    const offset = Math.round((t.elevationOffsetFt + lift) * 10) / 10
    const cap = Math.round((CAPPED_HEIGHT_FT - offset) * 10)
    return { elevationOffsetFt: offset, valuesBase64: encode(values.map((v) => (v === t.nodata ? v : Math.min(v, cap)))) }
  })
  assert.equal(await packageTerrainLooksFlat(flat), true, 'a hole flat at 1,075 ft is set aside')
  assert.equal(await packageTerrainLooksFlat(capped), true, 'a hole capped at 1,075 ft in places is set aside')
  for (const slug of ['pebble-beach', 'farmlinks', 'arcadia-bluffs', 'muirfield-village', 'valhalla', 'cabot-cliffs', 'wynn', 'trosper']) {
    assert.equal(await packageTerrainLooksFlat(read(slug, 'course-v1-lidar.json')), false, `${slug} is fine`)
  }
  assert.equal(await packageTerrainLooksFlat(null), false)
  console.log('PASS: flattened or capped LiDAR packages are set aside; real ones (incl. rebuilt Wynn, Trosper) are kept.')
} finally {
  await server.close()
}
