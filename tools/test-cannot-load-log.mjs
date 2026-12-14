// The "can't load" log (Brian, 12 Dec: Kenai was tried 3 times by 3 players). Run: node tools/test-cannot-load-log.mjs
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { buildCannotLoadLog, cannotLoadFor, courseSlugFromName, cannotLoadMessage, isLastingLoadFailure, CANNOT_LOAD_RECHECK_DAYS } =
    await server.ssrLoadModule('/src/courseLoading/courseLoads.ts')
  const now = Date.parse('2026-12-12T12:00:00Z')
  const kenaiMsg = "OpenStreetMap only has 16 of this course's 18 greens and none of its holes, so the map can't be built yet."
  const kenai = (created_at, extra = {}) => ({ created_at, course_name: 'Kenai Golf Course', slug: 'kenai', osm_id: 14600059, status: 'failed', error: kenaiMsg, error_code: 'holes_not_mapped', ...extra })

  // Kenai's real history: an old validator failure, then two coded ones.
  const rows = [
    kenai('2026-11-24T17:00:00Z', { error: 'validate failed: FAIL /x/course-area-v1.json | hard: area has 16 greens (min 18)', error_code: null }),
    kenai('2026-11-25T17:00:00Z'),
    kenai('2026-12-11T22:19:00Z'),
  ]
  const log = buildCannotLoadLog(rows, now)
  const entry = cannotLoadFor(log, { osmId: 14600059 })
  assert.ok(entry, 'Kenai is in the log by its map id')
  assert.equal(entry.tries, 3)
  assert.equal(entry.label, 'Not fully on OpenStreetMap')
  assert.ok(cannotLoadFor(log, { slug: 'kenai' }), 'and by slug')
  const msg = cannotLoadMessage(entry)
  assert.match(msg, /^Kenai Golf Course can't be loaded\. OpenStreetMap only has 16 of this course's 18 greens/)
  assert.match(msg, /basic caddie/)
  // Brian, 12 Dec: a state, not a history: no count of tries, no dates.
  assert.doesNotMatch(msg, /tried|times|twice|once|Dec|Feb|validate|FAIL|holes_not_mapped/)

  // Busy servers and Looper-side failures are worth a retry: not in the log.
  const busy = { created_at: '2026-12-10T11:14:00Z', course_name: 'Lost Farm', slug: 'lost-farm', osm_id: 194005454, status: 'failed', error: 'find failed: RuntimeError: overpass failed on every server: overpass-api.de: HTTP Error 502: Bad Gateway', error_code: null }
  const ours = { created_at: '2026-12-10T11:14:00Z', course_name: 'Dunes West', slug: 'dunes-west', osm_id: 15701177, status: 'failed', error: 'import failed: build_osm_course_package_canonical.py failed: Static geometry failed runtime', error_code: null }
  assert.equal(isLastingLoadFailure(busy), false)
  assert.equal(isLastingLoadFailure(ours), false)
  const log2 = buildCannotLoadLog([busy, ours], now)
  assert.equal(log2.size, 0)

  // Several courses in one outline (Mountain Valley, 4 tries in one evening): in the log.
  const mv = (t) => ({ created_at: t, course_name: 'Mountain Valley Golf Course', slug: 'mountain-valley', osm_id: 37551644, status: 'failed', error: 'This outline holds more than one course: each hole number is mapped twice. Search for the one course you play and load that.', error_code: 'multiple_courses' })
  const mvEntry = cannotLoadFor(buildCannotLoadLog([mv('2026-12-01T01:00:00Z'), mv('2026-12-01T01:05:00Z')], now), { osmId: 37551644 })
  assert.equal(mvEntry.tries, 2)
  assert.equal(mvEntry.label, 'More than one course here')
  // ...but one of its two courses, asked for by name, can still be loaded (Antelope Hills, 14 Dec).
  const mvLog = buildCannotLoadLog([mv('2026-12-01T01:00:00Z')], now)
  assert.equal(cannotLoadFor(mvLog, { osmId: 37551644, slug: 'mountain-valley-golf-course-north' }), null)
  assert.ok(cannotLoadFor(mvLog, { osmId: 37551644, slug: 'mountain-valley-golf-club' }))

  // A later ready load clears it (We-Ko-Pa failed, then loaded as an area map).
  const wekopa = [
    { created_at: '2026-12-03T10:00:00Z', course_name: 'We-Ko-Pa', slug: 'we-ko-pa', osm_id: 262825784, status: 'failed', error: 'This outline holds more than one course', error_code: 'multiple_courses' },
    { created_at: '2026-12-03T11:00:00Z', course_name: 'We-Ko-Pa', slug: 'we-ko-pa', osm_id: 262825784, status: 'ready', error: null, error_code: null },
  ]
  assert.equal(cannotLoadFor(buildCannotLoadLog(wekopa, now), { osmId: 262825784 }), null)

  // A busy-server failure after a lasting one: the latest wasn't lasting, so a retry is allowed.
  assert.equal(cannotLoadFor(buildCannotLoadLog([kenai('2026-12-01T00:00:00Z'), { ...busy, osm_id: 14600059, slug: 'kenai', created_at: '2026-12-02T00:00:00Z' }], now), { osmId: 14600059 }), null)

  // After the recheck window, one new try is allowed.
  const later = now + (CANNOT_LOAD_RECHECK_DAYS + 1) * 86_400_000
  assert.equal(cannotLoadFor(buildCannotLoadLog(rows, later), { osmId: 14600059 }), null)

  // A different course isn't caught by another's entry.
  assert.equal(cannotLoadFor(log, { osmId: 1, slug: 'silver-bay' }), null)
  // A course that no longer exists (Sable Oaks, closed 2019): the reason, with no load in the log.
  const gone = cannotLoadFor(new Map(), { slug: courseSlugFromName('Sable Oaks Golf Club') })
  assert.ok(gone, 'Sable Oaks is known to be gone')
  assert.match(cannotLoadMessage(gone), /^Sable Oaks Golf Club can't be loaded\. .*closed in 2019.*OpenStreetMap.*won't become available.*basic caddie/)
  // Its own failed "not found" load doesn't change that, and other courses are untouched.
  const notFound = { created_at: '2026-12-14T20:40:00Z', course_name: 'Sable Oaks Golf Club', slug: 'sable-oaks', osm_id: null, status: 'failed', error: 'find failed: no leisure=golf_course matching /Sable.*Oaks/', error_code: null }
  assert.match(cannotLoadFor(buildCannotLoadLog([notFound], now), { slug: 'sable-oaks' }).label, /closed/)
  assert.equal(cannotLoadFor(new Map(), { slug: 'sable-ridge' }), null)
  console.log('cannot-load log: ok')
} finally {
  await server.close()
}
