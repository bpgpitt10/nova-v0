// A club Looper locks in by itself ("Every shot") is saved with the shot, marked as Looper's own, and
// reaches the bag only when the ball looks like that club (Brian, 22 Dec: nobody is asked after the
// round, because nobody remembers). From the lock to the saved row, the Rounds record and the bag.
import assert from 'node:assert/strict'

class MemoryStorage {
  constructor() { this.map = new Map() }
  get length() { return this.map.size }
  key(index) { return [...this.map.keys()][index] ?? null }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null }
  setItem(key, value) { this.map.set(key, String(value)) }
  removeItem(key) { this.map.delete(key) }
  clear() { this.map.clear() }
}

// A tiny DOM: just what the click bridge reads.
class FakeNode { constructor(nodeType, text) { this.nodeType = nodeType; this._text = text } get textContent() { return this._text } }
class FakeElement {
  constructor({ classes = [], children = [], dataset = {}, parentClasses = [] } = {}) {
    this.classList = { contains: (c) => classes.includes(c), toggle: () => undefined }
    this.childNodes = children
    this.dataset = dataset
    this.parentClasses = parentClasses
    this.classes = classes
  }
  get firstChild() { return this.childNodes[0] ?? null }
  get textContent() { return this.childNodes.map((child) => child.textContent ?? '').join('') }
  closest(selector) {
    if (selector === 'button') return this
    const cls = selector.replace(/^\./, '')
    return this.classes.includes(cls) || this.parentClasses.includes(cls) ? this : null
  }
  querySelector() { return null }
  setAttribute() { }
}
class FakeButton extends FakeElement {}
globalThis.Element = FakeElement
globalThis.HTMLElement = FakeElement
globalThis.HTMLButtonElement = FakeButton

const dom = new Map()
let clickListener = null
globalThis.document = {
  readyState: 'complete',
  visibilityState: 'hidden', // keeps the 2 s screen sampler quiet
  querySelector: (selector) => dom.get(selector) ?? null,
  querySelectorAll: () => [],
  addEventListener: (type, fn) => { if (type === 'click') clickListener = fn },
}

const target = new EventTarget()
const storage = new MemoryStorage()
globalThis.window = Object.assign(target, {
  localStorage: storage,
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t },
  clearTimeout,
  setInterval: (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return t },
  clearInterval,
  location: { href: 'http://localhost/', origin: 'http://localhost', pathname: '/' },
})
globalThis.localStorage = storage
const warn = console.warn
console.warn = () => undefined

let server = null
const load = globalThis.__looperTestLoad ?? (async (path) => {
  if (!server) {
    const { createServer } = await import('vite')
    server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  }
  return server.ssrLoadModule(path)
})
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

const card = ({ recommended, heroNodes, blockClub, stock, modeled, safeChosen }) => {
  dom.clear()
  dom.set('.live-club-strip button.recommended strong', { textContent: recommended })
  dom.set('.live-club-strip', new FakeElement())
  dom.set('.live-club-hero', new FakeElement({ children: heroNodes }))
  dom.set('.live-expected-shot-block', new FakeElement({
    dataset: {
      ...(blockClub ? { club: blockClub } : {}),
      shotVariant: 'Stock', stockCarryYds: String(stock), plannedCarryYds: String(stock), modeledCarryYds: String(modeled),
    },
  }))
  dom.set('.live-aim-hero', { textContent: 'Aim 6 yd left' })
  if (safeChosen) dom.set('.live-safe-pick.is-chosen', new FakeElement())
}
const tap = async (classes, club) => {
  const button = new FakeButton({ classes, parentClasses: classes })
  button.querySelector = () => (club ? { textContent: club } : null)
  clickListener({ target: button })
  await settle()
}

const ROUND = 700
// PW, 139 yd stock: its own ball, and three that aren't it.
const PW = { ballSpeedMph: 101, verticalLaunchAngleDegrees: 26, totalSpinRpm: 8000 }
const DRIVER = { ballSpeedMph: 143, verticalLaunchAngleDegrees: 14, totalSpinRpm: 2300 }
const LW = { ballSpeedMph: 62, verticalLaunchAngleDegrees: 30, totalSpinRpm: 7500 }
let count = 0
const gsproShot = (ball, extra = {}) => {
  count += 1
  return {
    key: `${ROUND}:4:s${count}`, roundId: ROUND, courseKey: 'Test_gsp', shotId: `s${count}`, holeNumber: 4, holeShot: 2, globalShotNumber: count,
    observedAt: new Date(Date.now() + 3000).toISOString(), startingSurfaceRaw: 2, endingSurfaceRaw: 5, distanceToPinYds: 4,
    carryYards: 140, totalYards: 142, horizontalLaunchAngleDegrees: 0, spinAxisDegrees: 0, backSpinRpm: null, sideSpinRpm: 0, gsproClubIndex: 9,
    isHoled: false, isGimme: false, actualClub: null, recommendedClub: null, clubSource: null, includeInAnalysis: false, attributedAt: null, clubInference: null,
    ...ball,
    rawMetrics: { ballSpeedRaw: ball.ballSpeedMph, lmfSP: ball.ballSpeedMph, lmfEL: ball.verticalLaunchAngleDegrees, lmfBS: ball.totalSpinRpm },
    ...extra,
  }
}

try {
  const { armClubOnCard, armLiveClub, loadArmedLiveClub, releaseLooperLock } = await load('/src/lib/liveClubAttribution.ts')
  const { annotateNewShots, shotUploadBatches, isArmedAttribution } = await load('/src/lib/liveGsproRoundArchive.ts')
  const { recordFromCloudRow, recordFromArchivedShot } = await load('/src/lib/roundHistory.ts')
  const { isFullCourseSwing } = await load('/src/lib/courseClubNumbers.ts')
  const { looperLockFits, LOOPER_LOCK_FIT } = await load('/src/lib/looperLock.ts')

  const hit = (ball) => {
    const shot = gsproShot(ball)
    const round = { id: `r${ROUND}`, roundId: ROUND, courseKey: 'Test_gsp', firstObservedAt: shot.observedAt, lastObservedAt: shot.observedAt, shots: [shot], schemaVersion: 1 }
    const { round: after } = annotateNewShots({ round, newShots: [shot], observedAt: shot.observedAt })
    const saved = after.shots[0]
    const row = shotUploadBatches(after, 'u1').flat()[0]
    return { saved, row, record: recordFromCloudRow({ ...row }), local: recordFromArchivedShot(saved) }
  }
  const pwCard = () => card({ recommended: 'PW', heroNodes: [new FakeNode(3, 'PW')], blockClub: 'PW', stock: 139, modeled: 143 })
  const before = { distanceToPinYds: 147 }

  // ---- Looper's lock is saved with the shot, marked as its own
  pwCard()
  assert.equal(armClubOnCard('looper'), true)
  await settle()
  assert.equal(loadArmedLiveClub().club, 'PW')
  assert.equal(loadArmedLiveClub().lockedBy, 'looper')
  const good = hit(PW)
  assert.equal(good.saved.actualClub, 'PW', 'the club reaches the shot (it did not on 22 Dec)')
  assert.equal(good.row.actual_club, 'PW')
  assert.equal(good.row.club_source, 'looper')
  assert.equal(good.row.include_in_analysis, true)
  assert.deepEqual(good.row.raw_metrics.looperLock, { stockCarryYds: 139, fits: true })
  assert.equal(isArmedAttribution(good.saved), true)
  for (const record of [good.record, good.local]) {
    assert.equal(record.clubSource, 'armed')
    assert.equal(record.lockedByLooper, true)
    assert.equal(record.lockFits, true)
    assert.equal(isFullCourseSwing(record, before, 139), true, 'a ball that looks like the club counts')
    assert.equal(isFullCourseSwing(record, before, null), false, 'no bag number to check it against: not counted')
  }
  assert.equal(loadArmedLiveClub(), null, 'used once')

  // ---- the wrong ball: kept in the round, never in the bag
  for (const [ball, why] of [[DRIVER, 'a drive'], [LW, 'a short wedge']]) {
    pwCard(); armClubOnCard('looper'); await settle()
    const wrong = hit(ball)
    assert.equal(wrong.row.actual_club, 'PW')
    assert.equal(wrong.row.raw_metrics.looperLock.fits, false, why)
    assert.equal(wrong.row.include_in_analysis, false)
    assert.equal(wrong.record.lockFits, false)
    assert.equal(isFullCourseSwing(wrong.record, before, 139), false, why)
  }

  // ---- the player's own tap is trusted as before
  pwCard(); armClubOnCard('looper'); await settle()
  await tap(['live-arm-recommendation'])
  assert.equal(loadArmedLiveClub().lockedBy, undefined, 'a tap on Arm makes the club theirs')
  const own = hit(LW)
  assert.equal(own.row.club_source, 'user')
  assert.equal(own.row.include_in_analysis, true)
  assert.equal(own.row.raw_metrics.looperLock, undefined)
  assert.equal(own.record.lockedByLooper, undefined)
  assert.equal(isFullCourseSwing(own.record, before, 139), true, 'a tapped club keeps the old bar only')
  // ...and so is a tap on another club in the strip, over Looper's lock.
  pwCard(); armClubOnCard('looper'); await settle()
  await tap(['live-club-strip'], '9i')
  assert.equal(loadArmedLiveClub().club, '9i')
  assert.equal(loadArmedLiveClub().lockedBy, undefined)

  // ---- letting go: Looper's own lock only
  releaseLooperLock()
  assert.equal(loadArmedLiveClub().club, '9i', "a club the player tapped is never let go")
  armLiveClub('PW', 'PW', null, 'looper')
  releaseLooperLock()
  assert.equal(loadArmedLiveClub(), null)

  // ---- the check itself
  assert.equal(looperLockFits(139 * LOOPER_LOCK_FIT.high + 1, 139), false)
  assert.equal(looperLockFits(139 * LOOPER_LOCK_FIT.low - 1, 139), false)
  assert.equal(looperLockFits(139, 139), true)
  assert.equal(looperLockFits(105, 139, 110), true, 'a smooth one Looper asked for')
  assert.equal(looperLockFits(null, 139), null)
  assert.equal(looperLockFits(139, null), null)

  // ---- Muni: who locked it in is kept until the round is synced
  const { muniArmsForShots, muniLooperLocksForShots, noteMuniArm } = await load('/src/muni/muniPickLog.ts')
  noteMuniArm({ roundId: 9, holeNumber: 1, toPinYds: 300, tee: true }, 'Driver', true)
  noteMuniArm({ roundId: 9, holeNumber: 2, toPinYds: 200, tee: true }, '5i')
  const starts = [1, 2, 3].map((hole) => ({ hole_number: hole, hole_shot: 1, starting_surface_raw: 18, distance_to_pin_yards: 0 }))
  assert.deepEqual(muniArmsForShots(9, starts), ['Driver', '5i', null])
  assert.deepEqual(muniLooperLocksForShots(9, starts), [true, false, false])
  noteMuniArm({ roundId: 9, holeNumber: 1, toPinYds: 300, tee: true }, 'Driver')
  assert.deepEqual(muniLooperLocksForShots(9, starts), [false, false, false], 'tapped after: theirs')

  console.warn = warn
  console.log("looper's own lock: saved, marked and checked: ok")
} finally {
  console.warn = warn
  await server?.close()
}
process.exit(0)
