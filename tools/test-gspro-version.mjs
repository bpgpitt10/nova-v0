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

  // When this opening of GSPro started: the first dated line after the version line (the sim PC's own clock and style).
  const now = new Date(2026, 10, 19, 22, 0, 0).getTime()
  const launched = 'GSPro Version: 4.1.9\nSetting Course API Prod\n11/19/2026 8:43:57 PMStarting: https://api\n11/19/2026 8:43:58 PMEnding\n'
  assert.equal(v.parseGsproLaunchMs(launched, now), new Date(2026, 10, 19, 20, 43, 57).getTime())
  assert.equal(v.parseGsproLaunchMs('GSPro Version: 4.1.9\n19/11/2026 20:43:57Starting\n', now), new Date(2026, 10, 19, 20, 43, 57).getTime(), 'day first, 24 hour')
  assert.equal(v.parseGsproLaunchMs('GSPro Version: 4.1.9\n2026-11-19 20:43:57 Starting\n', now), new Date(2026, 10, 19, 20, 43, 57).getTime())
  assert.equal(v.parseGsproLaunchMs('GSPro Version: 4.1.9\n19.11.2026 20:43:57\n', now), new Date(2026, 10, 19, 20, 43, 57).getTime())
  // 3/4 or 4/3: the one that isn't in the future.
  assert.equal(v.parseGsproLaunchMs('GSPro Version: 4.2.1\n12/3/2026 9:00:00 AM\n', new Date(2026, 11, 3, 10, 0, 0).getTime()), new Date(2026, 11, 3, 9, 0, 0).getTime())
  assert.equal(v.parseGsproLaunchMs('GSPro Version: 4.2.1\n3/12/2026 09:00:00\n', new Date(2026, 11, 3, 10, 0, 0).getTime()), new Date(2026, 11, 3, 9, 0, 0).getTime(), 'the March reading is 9 months old')
  assert.equal(v.parseGsproLaunchMs('GSPro Version: 4.2.1\n11/12/2026 09:00:00\n', new Date(2026, 11, 12, 10, 0, 0).getTime()), new Date(2026, 11, 11, 9, 0, 0).getTime(), 'both readings possible: the later one (never claims more time than is sure)')
  assert.equal(v.parseGsproLaunchMs('11/19/2026 8:43:57 PM\nno version here\n', now), null)
  assert.equal(v.parseGsproLaunchMs('GSPro Version: 4.1.9\n11/19/2027 8:43:57 PM\n', now), null, 'a date in the future is not a launch')
  assert.equal(v.parseGsproLaunchMs('GSPro Version: 4.1.9\nno dates\n', now), null)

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

  // A shot the companion kept an hour before this page opened, in the same opening of GSPro: this version.
  v.__resetGsproVersionForTests()
  const pad = (n) => String(n).padStart(2, '0')
  const opened = new Date(Date.now() - 2 * HOUR)
  const stamp = `${opened.getMonth() + 1}/${opened.getDate()}/${opened.getFullYear()} ${opened.getHours() % 12 || 12}:${pad(opened.getMinutes())}:${pad(opened.getSeconds())} ${opened.getHours() < 12 ? 'AM' : 'PM'}`
  assert.equal(await v.readGsproVersionFromLog(file(`GSPro Version: 4.2.1\n${stamp}Starting\n`)), '4.2.1')
  assert.equal(v.gsproVersionAt(Date.now() - HOUR), '4.2.1')
  assert.equal(v.gsproVersionAt(Date.now() - 3 * HOUR), null, 'before GSPro opened: a different opening, not known')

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

  // A round the companion kept, uploaded days later: its own stamp, not the version running now (23 Dec).
  v.noteGsproVersion('4.2.4', Date.now() + 2 * DAY)
  const hit = new Date(Date.now() - 9 * DAY).toISOString()
  const kept = [{ ...shot, key: '9:1:1', roundId: 9, shotId: 'a' }, { ...shot, key: '9:1:2', roundId: 9, shotId: 'b', holeShot: 2, globalShotNumber: 2 }]
  const entry = (seq, ShotID, gsproVersion) => ({ seq, observedAt: hit, record: { RoundID: 9, ShotID }, ...(gsproVersion ? { gsproVersion } : {}) })
  const stamped = archive.withCompanionVersions({ shots: kept }, [entry(1, 'a', '4.2.3'), entry(2, 'a'), entry(3, 'b')])
  assert.equal(stamped.shots[0].rawMetrics.gsproPlayer, 'P', 'the rest of the shot is untouched')
  const late = archive.upsertLiveGsproRoundArchive({ roundId: 9, courseKey: 'c', shots: stamped.shots, observedAt: hit })
  assert.deepEqual(late.round.shots.map((s) => s.gsproVersion), ['4.2.3', null], 'stamped by the companion; not stamped: not guessed')
  const older = { shots: kept }
  assert.equal(archive.withCompanionVersions(older, [entry(1, 'a')]), older, 'an older companion: nothing changes')
  console.log('gspro version ok')
} finally {
  await server.close()
}
