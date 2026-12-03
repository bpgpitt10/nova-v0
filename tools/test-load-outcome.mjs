// Plain-language outcomes for course loads (Kenai, We-Ko-Pa, 24 Nov). Run: node tools/test-load-outcome.mjs
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { loadOutcome, myLoadLine } = await server.ssrLoadModule('/src/courseLoading/courseLoads.ts')
  const kenaiOld = loadOutcome({ status: 'failed', error: 'validate failed: FAIL /home/runner/.../course-area-v1.json (0.4 MB) | hard: area has 16 greens (min 18)' })
  assert.equal(kenaiOld.label, 'Not fully on OpenStreetMap')
  assert.ok(kenaiOld.basicCaddie && /16 of this course's 18 greens/.test(kenaiOld.detail) && !/validate|FAIL/.test(kenaiOld.detail))
  const kenaiNew = loadOutcome({ status: 'failed', error_code: 'holes_not_mapped', error: "OpenStreetMap only has 16 of this course's 18 greens and none of its holes, so the map can't be built yet." })
  assert.equal(kenaiNew.label, 'Not fully on OpenStreetMap')
  assert.match(kenaiNew.detail, /basic caddie/)
  const club = loadOutcome({ status: 'failed', error_code: 'multiple_courses', error: 'This outline holds more than one course (Cholla, Saguaro): each hole number is mapped twice. Search for the one course you play and load that.' })
  assert.equal(club.label, 'More than one course here')
  assert.match(club.detail, /Cholla, Saguaro/)
  assert.equal(loadOutcome({ status: 'ready', mode: 'area' }).label, 'Ready to play')
  assert.equal(loadOutcome({ status: 'ready', mode: null }).label, 'Ready to play')
  assert.equal(loadOutcome({ status: 'running' }).tone, 'progress')
  // Brian, 28 Nov: no worker text reaches the player. Every real error from the queue, by reason.
  const real = {
    osmBusy: ['find failed: RuntimeError: overpass failed on every server: overpass-api.de: HTTP Error 502: Bad Gateway; maps.mail.ru: HTTP Error 504: Gateway Timeout',
      'find failed: RuntimeError: overpass failed: The read operation timed out'],
    lidarBusy: ['dem failed: urllib.error.HTTPError: HTTP Error 504: Gateway Time-out',
      'import failed: fetch_course_dem.py failed: USGS 3DEP DEM fetch failed after 4 tries: HTTP Error 500: Internal Server Error'],
    twice: ["import failed: fetch_osm_course_snapshot_core.py failed: OpenStreetMap doesn't have exactly one route per hole 1-18 inside the course boundary; holes mapped twice in different places: [1, 2, 3]. (missing=[]; duplicates={1: [('way', 1)]})"],
    part: ["import failed: fetch_osm_course_snapshot_core.py failed: OpenStreetMap doesn't have exactly one route per hole 1-18 inside the course boundary; holes missing: [10, 11, 12]. (missing=[10, 11, 12]; duplicates={})"],
    height: ['import failed: fetch_course_dem.py failed: NRCan HRDEM covers only 0% of this course (hrdem-mosaic-1m)'],
    greens: ["area failed: No greens mapped in this area: nothing to match GSPro's greens against.", 'validate failed: FAIL /home/runner/x.json (3.1 MB) | hard: area has 1 greens (min 18)'],
    find: ['find failed: no leisure=golf_course matching /Sand.*Hills/ near 41.993,-101.09 | []', 'find failed: grew bbox with 9423 vertices from nearby golf features | {"bboxLonLat": [1, 2]}',
      'import failed: fetch_osm_course_snapshot_core.py failed: Course source relation outer members did not close into a polygon'],
    other: ['import failed:   File "/opt/hostedtoolcache/Python/3.12.15/x64/lib/python3.12/subprocess.py", line 571, in run | subprocess.CalledProcessError',
      'import failed: build_osm_course_package_canonical.py failed: Static geometry failed runtime contract; ready holes: []'],
  }
  const labels = { osmBusy: ['OpenStreetMap busy', 'osm'], lidarBusy: ['LiDAR height service busy', 'lidar'], twice: ['Holes drawn twice on OpenStreetMap', 'osm'], part: ['Only part of it is on OpenStreetMap', 'osm'], height: ['No LiDAR height data here', 'lidar'], greens: ['Not fully on OpenStreetMap', 'osm'], find: ['Not found on OpenStreetMap', 'osm'], other: ["Didn't load", 'looper'] }
  for (const [kind, errors] of Object.entries(real)) for (const error of errors) {
    const out = loadOutcome({ status: 'failed', error })
    assert.equal(out.label, labels[kind][0], error)
    assert.equal(out.source, labels[kind][1], error)
    assert.ok(out.detail.length < 300 && !/failed:|\.py|\/home|\/opt|HTTP|Traceback|bbox|overpass|leisure|FAIL/i.test(out.detail), `${kind}: ${out.detail}`)
    const line = myLoadLine({ status: 'failed', error, course_name: 'Pine Valley', error_code: null, course_choices: null })
    assert.ok(line.text.length < 140 && !/failed:|\.py|HTTP|overpass/.test(line.text), line.text)
    // Whose problem it was is in the line: OpenStreetMap, LiDAR, or The Looper's side.
    assert.match(line.text, { osm: /OpenStreetMap/, lidar: /LiDAR/, looper: /The Looper's side/ }[labels[kind][1]], line.text)
  }
  assert.equal(myLoadLine({ status: 'ready', mode: 'area', course_name: 'Kenai' }).text, 'Kenai is ready. Start a round in GSPro and the caddie picks it up.')
  console.log('load outcome ok')
} finally { await server.close() }
