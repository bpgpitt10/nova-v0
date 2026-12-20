// A course's known GSPro files are asked for by name when the companion's course list misses them
// (14 Dec 2026: courses on D:, the list showed only GSPro's two practice ranges). Run: node tools/test-known-gspro-keys.mjs
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { knownGsproKeys } = await server.ssrLoadModule('/src/courseGeometry/nativeCourseRuntime.ts')
  assert.deepEqual(knownGsproKeys(['Woodbridge Golf Club', 'Woodbridge Golf Club', 'Woodbridge_GSP']), ['Woodbridge_GSP'])
  assert.deepEqual(knownGsproKeys(['Valhalla', 'valhalla_v3_gsp', 'VALHALLA_V3_GSP', 'valhalla_gsp']), ['valhalla_v3_gsp', 'valhalla_gsp'], 'each file once')
  assert.deepEqual(knownGsproKeys(['Pebble Beach', 'DPC Pebble', 'my course gsp']), [], 'display names are not files')
  assert.equal(knownGsproKeys(Array.from({ length: 9 }, (_, i) => `c${i}_gsp`)).length, 4, 'a few at most')
  console.log('known GSPro keys ok')
} finally { await server.close() }
