// classifyPoint's grid (30 Nov) must give the answer the outline-by-outline check gives, at every
// point: random points across the hole, and points crowded onto the outlines, where a grid would err.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'

const vite = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
globalThis.fetch = async (url) => {
  const path = new URL(String(url), 'http://local').pathname
  try { return new Response(await readFile(`public${path}`), { status: 200, headers: { 'content-type': 'application/json' } }) }
  catch { return new Response('missing', { status: 404 }) }
}
try {
  const { courseRegistry } = await vite.ssrLoadModule('/src/courseGeometry/courseCatalog.ts')
  const { loadCourseHoleGeometry } = await vite.ssrLoadModule('/src/courseGeometry/courseProvider.ts')
  const { classifyPoint, classifyPointExact } = await vite.ssrLoadModule('/src/courseGeometry/geometry.ts')
  let seed = 12345
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
  const only = process.argv[2] ?? null
  let points = 0, holes = 0, quick = 0
  for (const course of courseRegistry) {
    if (only ? course.id !== only : !/farmlinks|pebble|royal-new-kent|arcadia/.test(course.id)) continue
    for (const holeNumber of only ? Array.from({ length: 18 }, (_, i) => i + 1) : [1, 7, 12, 18]) {
      const hole = await loadCourseHoleGeometry(course.id, holeNumber).catch(() => null)
      if (!hole?.surfaces?.length) continue
      holes += 1
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      const outline = []
      for (const surface of hole.surfaces) for (const polygon of surface.polygons) for (const p of polygon) {
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1])
        outline.push(p)
      }
      const check = (point) => {
        const fast = classifyPoint(hole, point), exact = classifyPointExact(hole, point)
        if (fast.kind !== exact.kind || fast.surfaceId !== exact.surfaceId) {
          assert.fail(`${course.id} ${holeNumber} at ${point}: grid says ${fast.kind}/${fast.surfaceId}, outlines say ${exact.kind}/${exact.surfaceId}`)
        }
        points += 1
      }
      for (let i = 0; i < 60000; i += 1) check([minX - 30 + random() * (maxX - minX + 60), minY - 30 + random() * (maxY - minY + 60)])
      // On and beside the outlines: the corners themselves, and points up to 3 yd off them.
      for (let i = 0; i < 40000; i += 1) {
        const p = outline[Math.floor(random() * outline.length)]
        const reach = i % 4 === 0 ? 0 : i % 4 === 1 ? 1e-6 : 3
        check([p[0] + (random() - 0.5) * 2 * reach, p[1] + (random() - 0.5) * 2 * reach])
      }
      // The grid has to be doing the work, or this test proves nothing about it.
      const t0 = performance.now(); for (let i = 0; i < 20000; i += 1) classifyPointExact(hole, [minX + random() * (maxX - minX), minY + random() * (maxY - minY)])
      const t1 = performance.now(); for (let i = 0; i < 20000; i += 1) classifyPoint(hole, [minX + random() * (maxX - minX), minY + random() * (maxY - minY)])
      if (performance.now() - t1 < t1 - t0) quick += 1
    }
  }
  assert.ok(holes >= 8, `holes checked: ${holes}`)
  assert.ok(quick >= holes * 0.75, `the grid was quicker on ${quick} of ${holes} holes`)
  console.log(`surface grid ok: ${points} points on ${holes} holes, quicker on ${quick}`)
} finally {
  await vite.close()
}
