// A linked player's locked-in club and Live Caddie records stay theirs (two players on one sim, 23 Dec):
// the guest's 6i never reached their shot, the host's 9i was saved on the guest's spot, and the cloud
// refused every one of the guest's records.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
class MemoryStorage {
  constructor() { this.map = new Map() }
  get length() { return this.map.size }
  key(i) { return [...this.map.keys()][i] ?? null }
  getItem(k) { return this.map.get(k) ?? null }
  setItem(k, v) { this.map.set(k, String(v)) }
  removeItem(k) { this.map.delete(k) }
  clear() { this.map.clear() }
}
const storage = new MemoryStorage()
globalThis.window = Object.assign(new EventTarget(), {
  localStorage: storage,
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t }, clearTimeout,
  setInterval: (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return t }, clearInterval,
  location: { href: 'http://localhost/', origin: 'http://localhost', pathname: '/' },
})
globalThis.localStorage = storage
const warn = console.warn
console.warn = () => undefined
const settle = () => new Promise((resolve) => setTimeout(resolve, 25))
const { createServer } = await import('vite')
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true } })
try {
  const clubs = await server.ssrLoadModule('/src/lib/liveClubAttribution.ts')
  const lineage = await server.ssrLoadModule('/src/liveCaddie/shotLineageStore.ts')
  const runtime = await server.ssrLoadModule('/src/liveCaddie/roundRuntime.ts')
  const stop = lineage.startLiveCaddieShotLineage()
  const guest = { userId: 'user-guest', playerKey: 'guest-key' }
  const spot = (key, shot, yds, player) => runtime.dispatchLiveCaddieShotStateChanged({
    key, courseKey: 'c', roundId: 366, holeNumber: 1, nextShotNumber: shot, surface: 'rough',
    distanceToPinYds: yds, latestShotKey: `366:1:${key}`, source: 'gspro', player,
  })
  const records = (type) => lineage.loadLiveCaddieLineageStore().records.filter((r) => r.recordType === type)

  // The host's ball, the guest's ball (their turn), the guest locks in a 6i.
  spot('host-2', 2, 138, null)
  spot('guest-2', 2, 176, guest)
  clubs.setCaddiedPlayerKey(guest.playerKey)
  clubs.armLiveClub('6i', '6i')
  await settle()
  assert.equal(clubs.loadArmedLiveClub().playerKey, 'guest-key', 'the lock says whose it is when read back')
  assert.equal(clubs.loadArmedLiveClub().spot.nextShotNumber, 2)
  const states = records('state')
  assert.deepEqual(states.map((r) => r.ownerUserId ?? null), [null, 'user-guest'], "the spot carries its player, before the page's next render")
  const guestSpec = records('shot_spec')[0]
  assert.deepEqual([guestSpec.ownerUserId, guestSpec.stateId], ['user-guest', states[1].id])

  // Back to the host's ball, which was recorded before the guest's: the 9i goes on the host's spot.
  spot('host-2', 2, 138, null)
  clubs.setCaddiedPlayerKey(null)
  clubs.armLiveClub('9i', '9i')
  await settle()
  const hostSpec = records('shot_spec')[1]
  assert.equal(hostSpec.stateId, states[0].id, "never the guest's spot")
  assert.equal(hostSpec.ownerUserId ?? null, null)
  assert.equal(clubs.loadArmedLiveClub().playerKey ?? null, null)

  // First tee, wrong order: the host was up, then the guest's name is tapped. The guest's club is on
  // the guest's own spot.
  const teeSpot = (key, player) => runtime.dispatchLiveCaddieShotStateChanged({
    key, courseKey: 'c', roundId: null, holeNumber: 1, nextShotNumber: 1, surface: 'tee',
    distanceToPinYds: 400, latestShotKey: null, source: 'manual-start', player,
  })
  teeSpot('manual-start:1:1', null)
  teeSpot('manual-start:1:1:guest-key', guest)
  clubs.setCaddiedPlayerKey(guest.playerKey)
  clubs.armLiveClub('Driver', 'Driver')
  await settle()
  const guestTee = records('state').at(-1)
  assert.deepEqual([guestTee.payload.shotStateKey, guestTee.ownerUserId], ['manual-start:1:1:guest-key', 'user-guest'])
  assert.deepEqual([records('shot_spec').at(-1).stateId, records('shot_spec').at(-1).ownerUserId], [guestTee.id, 'user-guest'])
  stop()

  // After a reload the guest's records are still the guest's.
  const saved = [...storage.map.values()].find((v) => v.includes('"recordType":"shot_spec"') && v.includes('user-guest'))
  assert.ok(saved)
  const source = readFileSync(new URL('../src/liveCaddie/shotLineageStore.ts', import.meta.url), 'utf8')
  assert.match(source, /ownerUserId: candidate\.ownerUserId/)
  // This account can add a linked player's records but not read them: "on conflict" is refused by the
  // database, a plain insert isn't. A record sent twice is only that.
  const linkedSave = source.slice(source.indexOf('if (linked.length) {'), source.indexOf('export const isAlreadySavedError'))
  assert.ok(linkedSave.includes('.insert(') && !linkedSave.includes('.upsert('))
  assert.ok(lineage.isAlreadySavedError('duplicate key value violates unique constraint "live_caddie_lineage_records_pkey"'))
  assert.ok(!lineage.isAlreadySavedError('new row violates row-level security policy for table "live_caddie_lineage_records"'))
  // Aiming for a linked player: the companion takes a shot key of 160 characters at most, and theirs on
  // Calusa Pines was 162. What is sent fits, and still tells two shots apart.
  const companion = await server.ssrLoadModule('/src/adapters/looperCompanion.ts')
  const sent = []
  globalThis.fetch = async (request) => {
    sent.push(JSON.parse(await request.text()).shotKey)
    return new Response(JSON.stringify({ service: 'looper-companion', schemaVersion: 'looper-companion-aim-click-v1', status: 'clicked' }))
  }
  const uuid = '947f0046-23d0-46f9-bba1-926ed8a897b1'
  const at = { x: 1, z: 1 }
  for (const player of [uuid, 'cc6be925-c4e2-4404-9667-3d2e030fead2']) {
    await companion.sendLooperCompanionAimClick({ ball: at, pin: at, target: at }, `${uuid}|calusa-pines-golf-club-naples-florida-usa|2|2|366:2:${uuid}|${player}`)
  }
  assert.ok(sent.every((key) => key.length === 160) && sent[0] !== sent[1])
  for (const helper of ['gspro_aim_click', 'muni_aim']) {
    assert.match(readFileSync(new URL(`../helpers/${helper}.py`, import.meta.url), 'utf8'), new RegExp(`len\\(shot_key\\) > ${companion.AIM_SHOT_KEY_MAX}`))
  }
  console.log('linked locks: ok')
} finally {
  console.warn = warn
  await server.close()
}
