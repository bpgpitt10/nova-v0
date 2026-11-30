// Which GSPro version a shot was hit on (30 Nov): read from GSPro's log, kept as stretches of time.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const v = await server.ssrLoadModule('/src/lib/gsproVersion.ts')
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR

  // The line as GSPro writes it (Brian's logs, 4.1.9 and 4.1.13), among Unity's own version lines.
  const log = 'Initialize engine version: 6000.3.10f1 (e35f0c77bd8e)\n[Physics::Module] SDK Version: 4.1.2\nFinal PATH: C:/x/GSPro.db\nGSPro Version: 4.1.13\nSetting Course API Prod\n'
  assert.equal(v.parseGsproVersion(log), '4.1.13')
  assert.equal(v.parseGsproVersion('GSPro Version: 4.1.9\r\n'), '4.1.9')
  assert.equal(v.parseGsproVersion('Initialize engine version: 6000.3.10f1'), null)

  // Stretches: seen again = the same stretch; a new version starts a new one.
  const t0 = Date.UTC(2026, 10, 30, 20)
  let spans = v.withSighting([], '4.1.9', t0)
  spans = v.withSighting(spans, '4.1.9', t0 + 2 * HOUR)
  assert.deepEqual(spans, [{ version: '4.1.9', fromMs: t0, toMs: t0 + 2 * HOUR }])
  assert.equal(v.versionAt(spans, t0 + HOUR), '4.1.9')
  assert.equal(v.versionAt(spans, t0 + 2 * HOUR + 5 * MIN), '4.1.9', 'a shot saved a moment after the last sighting')
  assert.equal(v.versionAt(spans, t0 - MIN), null, 'before Looper ever saw GSPro: not guessed')
  assert.equal(v.versionAt(spans, t0 + 2 * HOUR + 30 * MIN), null, 'well after the last sighting: not guessed (GSPro may have updated)')
  // Seen on the same version three days later: everything in between was that version.
  spans = v.withSighting(spans, '4.1.9', t0 + 3 * DAY)
  assert.equal(v.versionAt(spans, t0 + DAY), '4.1.9')
  // GSPro updates.
  spans = v.withSighting(spans, '4.1.13', t0 + 5 * DAY)
  assert.equal(spans.length, 2)
  assert.equal(v.versionAt(spans, t0 + 5 * DAY + HOUR - 55 * MIN), '4.1.13')
  assert.equal(v.versionAt(spans, t0 + 4 * DAY), null, 'between the last 4.1.9 and the first 4.1.13: either one')
  assert.equal(v.versionAt(spans, t0 + 3 * DAY + 2 * MIN), '4.1.9')
  assert.equal(v.versionAt(spans, t0 + 2 * DAY), '4.1.9', 'older shots keep the older version')
  assert.equal(v.versionAt(spans, NaN), null)

  // Reading the log: the top once, then only kept alive; a shorter log is GSPro reopened.
  v.__resetGsproVersionForTests()
  let reads = 0
  const file = (text) => ({ size: text.length, slice: (a, b) => ({ text: async () => { reads += 1; return text.slice(a, b) } }) })
  assert.equal(await v.readGsproVersionFromLog(file('boot\n')), null, 'a log too young for the line')
  assert.equal(await v.readGsproVersionFromLog(file(log)), '4.1.13')
  assert.equal(await v.readGsproVersionFromLog(file(log + 'a shot\n'.repeat(50))), '4.1.13')
  assert.equal(reads, 2, 'a growing log is not read again')
  assert.equal(v.gsproVersionAt(Date.now()), '4.1.13')
  assert.equal(v.gsproVersionAt(new Date().toISOString()), '4.1.13')
  assert.equal(await v.readGsproVersionFromLog(file('GSPro Version: 4.2.0\n')), '4.2.0', 'reopened after an update')
  assert.equal(v.gsproVersionAt(Date.now() + 1000), '4.2.0')
  assert.equal(await v.readGsproVersionFromLog(null), null)
  assert.equal(v.gsproVersionAt(null), null)

  // A round shot carries it into the row that is saved, and keeps it once known.
  v.__resetGsproVersionForTests()
  v.noteGsproVersion('4.1.13')
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, x) => void store.set(k, x), removeItem: (k) => void store.delete(k) }
  globalThis.window = globalThis.window ?? { dispatchEvent() {}, addEventListener() {}, removeEventListener() {}, location: { hostname: 'localhost', search: '', href: 'http://localhost/' }, localStorage: globalThis.localStorage }
  const archive = await server.ssrLoadModule('/src/lib/liveGsproRoundArchive.ts')
  const shot = { key: '7:1:1', roundId: 7, holeNumber: 1, holeShot: 1, globalShotNumber: 1, shotId: 1, player: { key: 'p', name: 'P' }, playerKey: 'p', courseKey: 'c', rawMetrics: { gsproPlayer: 'P' }, carryYards: 150 }
  v.noteGsproVersion('4.1.13')
  const first = archive.upsertLiveGsproRoundArchive({ roundId: 7, courseKey: 'c', shots: [shot], observedAt: new Date().toISOString() })
  assert.equal(first.round.shots[0].gsproVersion, '4.1.13')
  v.noteGsproVersion('4.2.0', Date.now() + DAY)
  const again = archive.upsertLiveGsproRoundArchive({ roundId: 7, courseKey: 'c', shots: [{ ...shot, carryYards: 151 }], observedAt: new Date(Date.now() + DAY).toISOString() })
  assert.equal(again.round.shots[0].gsproVersion, '4.1.13', 'a shot re-read after an update keeps the version it was hit on')
  const old = archive.upsertLiveGsproRoundArchive({ roundId: 8, courseKey: 'c', shots: [{ ...shot, key: '8:1:1', roundId: 8 }], observedAt: new Date(Date.now() - 30 * DAY).toISOString() })
  assert.equal(old.round.shots[0].gsproVersion, null, 'a shot from before Looper knew the version has none')
  console.log('gspro version ok')
} finally {
  await server.close()
}
