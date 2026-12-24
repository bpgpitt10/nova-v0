// Locking in the safe play saves the safe play's club, not Looper's pick.
// Overnight fix, 2 Dec 2026: 4 of 4 safe-play arms in 30 days were saved under
// Looper's pick with the safe club's numbers (True Blue hole 5, 1 Dec: 6i safe
// play from 175 yd in the rough, saved and tagged as LW; the 162-yd shot went
// into the bag as a LW). The club now comes from the same card element as the
// numbers, and a tag after the big club ("Close call · ...") no longer hides it.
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
// The arm button finishing its fill: Live Caddie calls armClubOnCard() (a tap or a voice arm).
let attribution = null
const pressArm = async () => {
  attribution.armClubOnCard()
  await settle()
}

try {
  attribution = await load('/src/lib/liveClubAttribution.ts')
  const { loadArmedLiveClub } = attribution
  // One arm state (15 Dec): nothing is saved by watching clicks on the page any more.
  assert.equal(clickListener, null, 'no click listener saves arms')
  const text = (value) => new FakeNode(3, value)
  const tag = (value) => new FakeElement({ children: [text(value)] })

  // True Blue hole 5, 175 yd in the rough: Looper's pick LW (a lay-up), safe play 6i.
  // The card shows the 6i with a tag after the club name.
  card({
    recommended: 'LW', heroNodes: [text('6i'), tag('Close call · LW or 6i')], blockClub: '6i',
    stock: 165, modeled: 155.66, safeChosen: true,
  })
  await pressArm()
  let armed = loadArmedLiveClub()
  assert.equal(armed?.club, '6i', 'the safe play is the club locked in')
  assert.equal(armed?.recommendedClub, 'LW', "Looper's pick is kept as the pick")
  assert.equal(armed?.intent?.source, 'live-caddie-safe-pick')
  assert.equal(armed?.intent?.stockCarryYds, 165, "the 6i's numbers, with the 6i")

  // The card's data says which club its numbers are for, even if the big text can't be read.
  card({
    recommended: '3W', heroNodes: [text('')], blockClub: 'Driver', stock: 240, modeled: 242.7, safeChosen: true,
  })
  await pressArm()
  armed = loadArmedLiveClub()
  assert.equal(armed?.club, 'Driver', 'safe Driver off hole 9 tee')
  assert.equal(armed?.recommendedClub, '3W')

  // Older card with no club on the numbers: the big club text still counts, tag or not.
  card({ recommended: '9i', heroNodes: [text('8i'), tag('Close call · 9i or 8i')], blockClub: null, stock: 145, modeled: 144, safeChosen: false })
  await pressArm()
  armed = loadArmedLiveClub()
  assert.equal(armed?.club, '8i', 'the close-call club the card shows')
  assert.equal(armed?.intent?.source, 'live-caddie-recommendation')

  // Clear (button or voice), or picking another club, drops the saved club too.
  const { armPickedClub, dropArmedClub } = attribution
  dropArmedClub()
  assert.equal(loadArmedLiveClub(), null, 'dropped: nothing rides onto the next shot')
  // Short of the shortest club there is no arm button: the tapped club is the armed one.
  card({ recommended: null, heroNodes: [text('SW')], blockClub: null, stock: 90, modeled: 60, safeChosen: false })
  armPickedClub('SW')
  await settle()
  armed = loadArmedLiveClub()
  assert.equal(armed?.club, 'SW')
  assert.equal(armed?.intent?.source, 'manual-club-selection')
  dropArmedClub()

  // The page arms and clears through these calls and nothing else (the holes found on 15 Dec).
  const { readFileSync } = await import('node:fs')
  const page = readFileSync(new URL('../src/pages/LiveCaddiePage.tsx', import.meta.url), 'utf8')
  assert.match(page, /setArmedClub\(snap\.club\)\s*\n\s*\/\/[^\n]*\n\s*armClubOnCard\(\)/, 'the arm is saved when the button finishes filling')
  assert.match(page, /command\.action === 'clear'\) \{\s*setArmedClub\(null\)\s*resetArm\(\)\s*dropArmedClub\(\)/, 'voice "clear" drops the saved club')
  assert.match(page, /eligibleArmedClub !== club\) \{\s*dropArmedClub\(\)/, 'picking another club drops the saved club')
  assert.match(page, /setArmedClub\(null\); resetArm\(\); dropArmedClub\(\)/, 'the Clear button drops the saved club')
  assert.match(page, /isShotStrategy\) \{ setArmedClub\(club\); armPickedClub\(club\); return \}/)
  const lib = readFileSync(new URL('../src/lib/liveClubAttribution.ts', import.meta.url), 'utf8')
  assert.ok(!/addEventListener\('click'/.test(lib), 'no click listener in the arm code')

  // Plain arm of Looper's pick is unchanged.
  card({ recommended: '7i', heroNodes: [text('7i')], blockClub: '7i', stock: 155, modeled: 154.1, safeChosen: false })
  await pressArm()
  armed = loadArmedLiveClub()
  assert.equal(armed?.club, '7i')
  assert.equal(armed?.recommendedClub, '7i')

  // Nothing readable on the card: Looper's pick, as before.
  card({ recommended: 'PW', heroNodes: [text('PLAY 63 YDS')], blockClub: null, stock: 120, modeled: 120, safeChosen: false })
  await pressArm()
  armed = loadArmedLiveClub()
  assert.equal(armed?.club, 'PW')

  console.warn = warn
  console.log('safe play arm saves the safe club: ok')
} finally {
  console.warn = warn
  await server?.close()
}
process.exit(0)
