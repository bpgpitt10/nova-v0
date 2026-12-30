/**
 * Caddie settings (21 Dec 2026): how Looper talks to you and whether it aims for you.
 * Kept on this browser, beside the sim, like the card view.
 */
import { useEffect, useState } from 'react'
import { banterLine, loadSaidBanter, noteSaidBanter, type BanterGroup } from './caddieBanter'

export type CaddieVoice = 'off' | 'american' | 'english' | 'scottish' | 'northern'
/** How much Looper explains: the club; club, number and aim; plus the main reason; the full read. */
export type CaddieVoiceDetail = 'club' | 'full' | 'more' | 'read'
/** Plain facts, or a caddie who gives you a hard time (Brian, 21 Dec). The club and number are said either way. */
export type CaddieVoiceStyle = 'facts' | 'cheeky'
/** When Looper clicks GSPro's or Muni's minimap for you. 'arm' is how it has always worked. */
export type CaddieAutoAim = 'arm' | 'every-shot' | 'never'

/**
 * How fast Looper talks. 'normal' is 15% faster than the voice's own pace (Brian, 22 Dec: the voices are
 * slow); 'slow' is 15% under it (23 Dec: a tester wanted it slower still). The companion takes 0.8 to 1.6.
 */
export type CaddieVoiceSpeed = 'slow' | 'relaxed' | 'normal' | 'quick'
export const VOICE_SPEEDS: readonly { id: CaddieVoiceSpeed; label: string; times: number }[] = [
  { id: 'slow', label: 'Slow', times: 0.85 },
  { id: 'relaxed', label: 'Relaxed', times: 1 },
  { id: 'normal', label: 'Normal', times: 1.15 },
  { id: 'quick', label: 'Quick', times: 1.3 },
]
export const voiceSpeedTimes = (speed: CaddieVoiceSpeed) =>
  VOICE_SPEEDS.find((choice) => choice.id === speed)?.times ?? 1.15

export type CaddieSettings = {
  voice: CaddieVoice
  voiceDetail: CaddieVoiceDetail
  voiceStyle: CaddieVoiceStyle
  voiceSpeed: CaddieVoiceSpeed
  autoAim: CaddieAutoAim
}

export const DEFAULT_CADDIE_SETTINGS: CaddieSettings = { voice: 'off', voiceDetail: 'full', voiceStyle: 'facts', voiceSpeed: 'normal', autoAim: 'arm' }

export const VOICE_CHOICES: readonly { id: Exclude<CaddieVoice, 'off'>; label: string; note: string }[] = [
  { id: 'american', label: 'American', note: 'Calm and clear' },
  { id: 'english', label: 'English commentator', note: 'Southern England' },
  { id: 'scottish', label: 'Scottish', note: 'Home of golf' },
  { id: 'northern', label: 'Northern English', note: 'Plain-spoken' },
]

/**
 * Live Caddie's card: Simple (to the pin, plays like, the club, the odds) or Detailed (everything).
 * The same saved choice as the Simple / Detailed switch on the card itself.
 */
export type CardView = 'simple' | 'full'
export const CARD_VIEW_KEY = 'looper-live-caddie-view'
export const loadCardView = (): CardView => {
  try { return window.localStorage.getItem(CARD_VIEW_KEY) === 'simple' ? 'simple' : 'full' } catch { return 'full' }
}
export const saveCardView = (view: CardView) => {
  try { window.localStorage.setItem(CARD_VIEW_KEY, view) } catch { /* this page only */ }
}

const KEY = 'looper.caddie-settings.v1'
const EVENT = 'looper:caddie-settings'

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  (typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : fallback)

export const parseCaddieSettings = (raw: string | null): CaddieSettings => {
  let data: Record<string, unknown> = {}
  try { data = raw ? JSON.parse(raw) ?? {} : {} } catch { data = {} }
  if (typeof data !== 'object' || Array.isArray(data)) data = {}
  return {
    voice: pick(data.voice, ['off', 'american', 'english', 'scottish', 'northern'], DEFAULT_CADDIE_SETTINGS.voice),
    voiceDetail: pick(data.voiceDetail, ['club', 'full', 'more', 'read'], DEFAULT_CADDIE_SETTINGS.voiceDetail),
    voiceStyle: pick(data.voiceStyle, ['facts', 'cheeky'], DEFAULT_CADDIE_SETTINGS.voiceStyle),
    voiceSpeed: pick(data.voiceSpeed, ['slow', 'relaxed', 'normal', 'quick'], DEFAULT_CADDIE_SETTINGS.voiceSpeed),
    autoAim: pick(data.autoAim, ['arm', 'every-shot', 'never'], DEFAULT_CADDIE_SETTINGS.autoAim),
  }
}

export const loadCaddieSettings = (): CaddieSettings => {
  try { return parseCaddieSettings(window.localStorage.getItem(KEY)) } catch { return DEFAULT_CADDIE_SETTINGS }
}

export const saveCaddieSettings = (next: CaddieSettings) => {
  try { window.localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private window: this tab only */ }
  try { window.dispatchEvent(new CustomEvent(EVENT, { detail: next })) } catch { /* no window */ }
}

/** The settings, kept current when they change on the Settings page or in another tab. */
export const useCaddieSettings = (): [CaddieSettings, (change: Partial<CaddieSettings>) => void] => {
  const [settings, setSettings] = useState<CaddieSettings>(() => loadCaddieSettings())
  useEffect(() => {
    const refresh = () => setSettings(loadCaddieSettings())
    const onStorage = (event: StorageEvent) => { if (event.key === KEY) refresh() }
    window.addEventListener(EVENT, refresh)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener(EVENT, refresh); window.removeEventListener('storage', onStorage) }
  }, [])
  const update = (change: Partial<CaddieSettings>) => {
    const next = { ...loadCaddieSettings(), ...change }
    saveCaddieSettings(next)
    setSettings(next)
  }
  return [settings, update]
}

// ---- What Looper says ----

const NUMBER_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

/** "7i" → "seven iron", "3W" → "three wood", "PW" → "pitching wedge", "56" → "56 degree wedge". */
export const spokenClub = (club: string): string => {
  const name = club.trim()
  const lower = name.toLowerCase()
  if (lower === 'dr' || lower === 'driver' || lower === '1w') return 'driver'
  if (lower === 'pw') return 'pitching wedge'
  if (lower === 'gw') return 'gap wedge'
  if (lower === 'aw') return 'approach wedge'
  if (lower === 'mini driver') return 'mini driver'
  if (lower === 'sw') return 'sand wedge'
  if (lower === 'lw') return 'lob wedge'
  if (lower === 'putter' || lower === 'pt') return 'putter'
  const numbered = /^(\d{1,2})\s*(i|w|h)$/i.exec(name)
  if (numbered) {
    const n = Number(numbered[1])
    const word = NUMBER_WORDS[n] ?? String(n)
    const kind = numbered[2].toLowerCase() === 'i' ? 'iron' : numbered[2].toLowerCase() === 'w' ? 'wood' : 'hybrid'
    return `${word} ${kind}`
  }
  if (/^\d{2}$/.test(name)) return `${name} degree wedge`
  return name
}

/** Yards that count as worth saying out loud. */
const SAY_YDS = 3

export type PickSpeech = {
  club: string
  /** Yards to the pin, for the full read. */
  toPinYds?: number | null
  /** What the pin plays like on a shot meant to reach; null on a tee shot or layup. */
  playsLikeYds: number | null
  /** What a shot not meant to reach leaves to the pin. */
  leavesYds: number | null
  /** Less than a full swing: the carry to hit, and how much less than this club's full carry here that is. */
  smooth?: { carryYds: number; lessYds: number } | null
  /** Aim off the line in yards, + right; null when straight at it. */
  aimSideYds: number | null
  /** Looper's aim in landmark words ("Aim 9 yd left of the right bunker"); null when it has none it trusts. */
  aimText?: string | null
  inTrees: boolean
  /** What changes the carry today, in yards of carry: + flies farther. */
  carry?: { wind: number; elevation: number; altitude: number; lie: number } | null
  /** What moves the ball sideways, in yards: + right. Shape is the player's own average finish with this club. */
  side?: { wind: number; lie: number; shape: number } | null
  /** Where the ball sits when it isn't a clean lie: 'rough', 'deep rough', 'sand'. */
  lie?: string | null
  /** Share of this shot's outcomes that finish in water (0 to 1). */
  waterShare?: number | null
  /** Cheeky only: how the shot before this one went, when Looper can tell. */
  lastShot?: LastShotResult | null
  /** Cheeky only, on the tee: how the hole just played went. */
  lastHole?: LastHoleResult | null
  /** Cheeky only: the first tee shot Looper has seen this visit. */
  firstTee?: boolean
  /** This is the tee shot, and the hole's par when the map has it. */
  teeShot?: boolean
  par?: number | null
}

export type LastShotTrouble = 'penalty' | 'sand' | 'deep-rough' | 'duff'
/** The shot before this one: the four kinds of trouble, and (22 Dec) the good ones and the near misses. */
export type LastShotResult = LastShotTrouble
  | 'rough' | 'fairway' | 'bomb' | 'green' | 'close' | 'missed-green' | 'putt-missed' | 'lag-good' | 'lag-poor' | 'chip-close'
export type LastHoleResult = 'eagle' | 'birdie' | 'par' | 'bogey' | 'double' | 'blowup'
/** What kind of shot Looper is talking about: a full swing, a chip or part wedge, or a putt. */
export type SpokenShotKind = 'full' | 'short' | 'putt'

const seedOf = (key: string) => {
  let hash = 0
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  return hash
}

const cap = (text: string) => (text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text)
const yds = (value: number) => Math.max(1, Math.round(Math.abs(value)))

const lieWords = (lie: string | null | undefined) =>
  (lie === 'sand' ? 'the sand' : lie === 'deep rough' ? 'the deep rough' : lie === 'rough' ? 'the rough' : 'the lie')

type Reason = { size: number; short: string; long: string }

/** Why the shot plays longer or shorter than its yardage, biggest first. */
const carryReasons = (pick: PickSpeech): Reason[] => {
  const c = pick.carry
  if (!c) return []
  const reasons: Reason[] = []
  // Yards of carry lost cost you; yards gained are given. The same words work on a tee shot with no plays-like number.
  if (Math.abs(c.wind) >= SAY_YDS) reasons.push({
    size: Math.abs(c.wind),
    short: c.wind < 0 ? 'into the wind' : 'downwind',
    long: c.wind < 0 ? `the wind costs you ${yds(c.wind)}` : `the wind gives you ${yds(c.wind)}`,
  })
  if (Math.abs(c.elevation) >= SAY_YDS) reasons.push({
    size: Math.abs(c.elevation),
    short: c.elevation < 0 ? 'uphill' : 'downhill',
    long: c.elevation < 0 ? `uphill costs you ${yds(c.elevation)}` : `downhill gives you ${yds(c.elevation)}`,
  })
  if (Math.abs(c.lie) >= SAY_YDS) reasons.push({
    size: Math.abs(c.lie),
    short: `out of ${lieWords(pick.lie)}`,
    long: c.lie < 0 ? `${lieWords(pick.lie)} costs you ${yds(c.lie)}` : `${lieWords(pick.lie)} gives you ${yds(c.lie)}`,
  })
  if (Math.abs(c.altitude) >= SAY_YDS) reasons.push({
    size: Math.abs(c.altitude),
    short: c.altitude > 0 ? 'in thin air' : 'in heavy air',
    long: c.altitude > 0 ? `the thin air gives you ${yds(c.altitude)}` : `the heavy air costs you ${yds(c.altitude)}`,
  })
  return reasons.sort((a, b) => b.size - a.size)
}

/** What moves the ball left or right, already allowed for in the aim, biggest first. */
const sideReasons = (pick: PickSpeech): Reason[] => {
  const s = pick.side
  if (!s) return []
  const club = spokenClub(pick.club)
  const way = (value: number) => (value > 0 ? 'right' : 'left')
  const reasons: Reason[] = []
  if (Math.abs(s.wind) >= SAY_YDS) {
    // A ball pushed right has the wind off the left.
    const from = s.wind > 0 ? 'left' : 'right'
    reasons.push({ size: Math.abs(s.wind), short: `the wind off the ${from}`, long: `${yds(s.wind)} ${way(s.wind)} for the wind off the ${from}` })
  }
  if (Math.abs(s.shape) >= SAY_YDS) reasons.push({
    size: Math.abs(s.shape),
    short: `your usual ${club}, which finishes ${way(s.shape)}`,
    long: `${yds(s.shape)} ${way(s.shape)} for your usual ${club}`,
  })
  if (Math.abs(s.lie) >= SAY_YDS) reasons.push({
    size: Math.abs(s.lie),
    short: 'the slope under the ball',
    long: `${yds(s.lie)} ${way(s.lie)} for the slope under the ball`,
  })
  return reasons.sort((a, b) => b.size - a.size)
}

/** "Aim 9 yd left of the right bunker" → said out loud. */
const spokenAim = (text: string) => text.trim()
  .replace(/\byd\b/g, 'yards')
  .replace(/\b1 yards\b/g, '1 yard')
  .replace(/\bcenter line\b/i, 'the center line')
  .replace(/^Aim (left|right) side (fairway|green)$/i, 'Aim down the $1 side of the $2')
  .replace(/^Aim ([a-z]+(?:-[a-z]+)?) (fairway|green)$/i, 'Aim at the $1 of the $2')
  .replace(/[.]$/, '')

const aimBySide = (pick: PickSpeech) => (pick.aimSideYds != null && Math.abs(pick.aimSideYds) >= 2
  ? `aim ${Math.round(Math.abs(pick.aimSideYds))} yards ${pick.aimSideYds > 0 ? 'right' : 'left'}` : null)

const numberPart = (pick: PickSpeech) => (pick.smooth
  ? `Carry it ${Math.round(pick.smooth.carryYds)}, ${yds(pick.smooth.lessYds)} less than full`
  : pick.playsLikeYds != null
  ? `Plays like ${Math.round(pick.playsLikeYds)}`
  : pick.leavesYds != null && pick.leavesYds >= 15 ? `Leaves about ${Math.round(pick.leavesYds)}` : null)

const factsLine = (pick: PickSpeech, detail: CaddieVoiceDetail): string => {
  if (pick.inTrees) return 'In the trees. Punch it back out.'
  // Said first and at every level: this one isn't a full swing.
  const head = pick.smooth ? `Smooth ${spokenClub(pick.club)}.` : `${cap(spokenClub(pick.club))}.`
  if (detail === 'club') return head
  const number = numberPart(pick)

  // Basic: the club, the number that matters, the aim off the line.
  if (detail === 'full') {
    const parts = [number, aimBySide(pick)].filter((part): part is string => part != null)
    return parts.length ? `${head} ${parts.join(', ')}.` : head
  }

  const why = carryReasons(pick)
  const moves = sideReasons(pick)
  const aim = pick.aimText ? spokenAim(pick.aimText) : aimBySide(pick) ? cap(aimBySide(pick) as string) : null
  const sentences: string[] = [head]

  // More: one reason for the number and one for the aim, no extra yardages.
  if (detail === 'more') {
    if (number) sentences.push(`${number}${why[0] && !pick.smooth ? `, ${why[0].short}` : ''}.`)
    if (aim) sentences.push(`${aim}${moves[0] ? `, allowing for ${moves[0].short}` : ''}.`)
    return sentences.join(' ')
  }

  // The full read: the yardage, what changes it and by how much, the aim, and what the aim allows for.
  const toPin = pick.toPinYds != null ? Math.round(pick.toPinYds) : null
  if (pick.smooth && number) sentences.push(`${number}.`)
  if (number && toPin != null && pick.playsLikeYds != null && Math.round(pick.playsLikeYds) !== toPin) {
    sentences.push(`${toPin} to the pin, plays like ${Math.round(pick.playsLikeYds)}.`)
  } else if (number && toPin != null && pick.playsLikeYds != null) {
    sentences.push(`${toPin} to the pin, and it plays its number.`)
  } else if (number && !pick.smooth) {
    sentences.push(`${toPin != null ? `${toPin} to the pin. ` : ''}${number}.`)
  }
  if (why.length) sentences.push(`${cap(why.slice(0, 2).map((reason) => reason.long).join(' and '))}.`)
  if (aim) sentences.push(`${aim}.`)
  if (moves.length) sentences.push(`That allows ${moves.slice(0, 2).map((reason) => reason.long).join(' and ')}.`)
  if ((pick.waterShare ?? 0) >= 0.1) sentences.push('Water is in play.')
  return sentences.join(' ')
}

/**
 * Did the shot before this one go badly? Only what Looper can tell for sure: it finished in water
 * on Looper's map, the ball is now in sand or deep rough, or a full shot went under a third of the
 * way it was meant to. Null on a tee shot and whenever it can't tell.
 */
export const lastShotTrouble = (input: {
  /** The last shot on this hole came to rest in water or a penalty area on Looper's map. */
  finishedInWater: boolean
  lie: string | null
  shotNumber: number
  /** What Looper expected of the shot before: yards to the pin then, and how far its pick was meant to go. */
  before: { toPinYds: number; expectedYds: number } | null
  toPinYds: number | null
}): LastShotTrouble | null => {
  if (input.shotNumber <= 1) return null
  if (input.finishedInWater) return 'penalty'
  if (input.lie === 'sand') return 'sand'
  if (input.lie === 'deep rough') return 'deep-rough'
  if (input.before && input.toPinYds != null) {
    const meant = Math.min(input.before.expectedYds, input.before.toPinYds)
    const gained = input.before.toPinYds - input.toPinYds
    if (meant >= 80 && gained < meant * 0.33) return 'duff'
  }
  return null
}

/** The companion says up to 300 characters; a line is kept inside that. */
const MAX_LINE = 290

// ---- The cheeky caddie (22 Dec: a big book of lines in caddieBanter.ts) ----

const AFTER_SHOT: Record<LastShotResult, BanterGroup> = {
  penalty: 'afterWater', sand: 'afterSand', 'deep-rough': 'afterDeepRough', duff: 'afterDuff', rough: 'afterRough',
  fairway: 'afterFairway', bomb: 'afterBomb', green: 'afterGreen', close: 'afterClose', 'missed-green': 'afterMissedGreen',
  'putt-missed': 'afterPuttMissed', 'lag-good': 'afterLagGood', 'lag-poor': 'afterLagPoor', 'chip-close': 'afterChipClose',
}
const AFTER_HOLE: Record<LastHoleResult, BanterGroup> = {
  eagle: 'lastHoleEagle', birdie: 'lastHoleBirdie', par: 'lastHolePar', bogey: 'lastHoleBogey', double: 'lastHoleDouble', blowup: 'lastHoleBlowup',
}
/** A bad one always gets a word. A good one gets one two times in three, so praise stays rare enough to mean something. */
const BAD_SHOTS: readonly LastShotResult[] = ['penalty', 'sand', 'deep-rough', 'duff', 'rough', 'missed-green', 'putt-missed', 'lag-poor']

/** The word before the facts: on the last shot, or on the tee the last hole. Null when there's nothing to say. */
const openerGroup = (
  context: { lastShot?: LastShotResult | null; lastHole?: LastHoleResult | null; firstTee?: boolean }, seed: number,
): BanterGroup | null => {
  if (context.lastShot && BAD_SHOTS.includes(context.lastShot)) return AFTER_SHOT[context.lastShot]
  if (context.lastHole) return AFTER_HOLE[context.lastHole]
  if (context.firstTee) return 'firstTee'
  if (context.lastShot && seed % 3 !== 0) return AFTER_SHOT[context.lastShot]
  return null
}

/** The word after the facts on a full swing: now and then what's in the way, mostly the club, sometimes just golf. */
const fullShotGroup = (pick: PickSpeech, seed: number): BanterGroup => {
  const lower = pick.club.toLowerCase()
  const inTheWay: BanterGroup[] = []
  if ((pick.waterShare ?? 0) >= 0.1) inTheWay.push('water')
  const windCarry = pick.carry?.wind ?? 0
  if (windCarry <= -6) inTheWay.push('windInto')
  else if (windCarry >= 6) inTheWay.push('downwind')
  else if (Math.abs(pick.side?.wind ?? 0) >= 6) inTheWay.push('crosswind')
  const height = pick.carry?.elevation ?? 0
  if (height <= -5) inTheWay.push('uphill')
  else if (height >= 5) inTheWay.push('downhill')
  if (pick.lie === 'sand') inTheWay.push('fromSandFull')
  else if (pick.lie === 'deep rough') inTheWay.push('fromDeepRough')
  else if (pick.lie === 'rough') inTheWay.push('fromRough')
  if (inTheWay.length > 0 && seed % 5 < 2) return inTheWay[(seed >>> 3) % inTheWay.length]
  if (seed % 5 === 4) return 'any'

  const driver = lower === 'driver' || lower === 'mini driver'
  if (driver) return 'driver'
  const goingAtIt = pick.playsLikeYds != null
  if (pick.teeShot) return pick.par === 3 || (pick.par == null && goingAtIt) ? 'par3Tee' : 'teeLessThanDriver'
  if (!goingAtIt && pick.leavesYds != null && pick.leavesYds >= 15) return 'layup'
  if (/^(pw|aw|gw|sw|lw|\d{2})$/.test(lower)) return 'wedge'
  if (/^\d+[wh]$/.test(lower) || /^[1-4]i$/.test(lower)) return 'longClub'
  if (/^[5-7]i$/.test(lower)) return 'midIron'
  if (/^[89]i$/.test(lower)) return 'shortIron'
  return 'any'
}

export type BuiltSpeech = { line: string; banter: string[] }

/** Put a line together: a word before, the facts, a word after. The facts are always said. */
const withBanter = (
  facts: string, opener: BanterGroup | null, closer: BanterGroup, seed: number, said: readonly string[], voice: string | null,
): BuiltSpeech => {
  const before = opener ? banterLine(opener, seed, said, voice) : null
  // With a word before, a word after only one time in three: a caddie who never stops isn't funny.
  const after = !before || seed % 3 === 0 ? banterLine(closer, seed >>> 2, said, voice) : null
  const full = [before, facts, after].filter((part): part is string => Boolean(part)).join(' ')
  if (full.length <= MAX_LINE) return { line: full, banter: [before, after].filter((part): part is string => Boolean(part)) }
  const shorter = [before, facts].filter((part): part is string => Boolean(part)).join(' ')
  if (before && shorter.length <= MAX_LINE) return { line: shorter, banter: [before] }
  return { line: facts, banter: [] }
}

/**
 * What Looper says on a full swing, once per shot, and which of the cheeky lines it used (so they
 * can be kept out of rotation for a while). `said` is the lines said lately, oldest first.
 */
export const buildPickSpeech = (
  pick: PickSpeech, detail: CaddieVoiceDetail, style: CaddieVoiceStyle = 'facts', shotKey = '', said: readonly string[] = [],
  voice: string | null = null,
): BuiltSpeech => {
  const facts = factsLine(pick, detail)
  if (style !== 'cheeky') return { line: facts, banter: [] }
  const seed = seedOf(`${shotKey}|${pick.club}`)
  // In the trees the line already says what to do.
  if (pick.inTrees) {
    const word = banterLine('inTrees', seed, said, voice)
    const out = banterLine('punchOut', seed >>> 2, said, voice)
    return { line: `${word} ${out}`, banter: [word, out] }
  }
  return withBanter(facts, openerGroup(pick, seed), fullShotGroup(pick, seed), seed, said, voice)
}

/** What Looper says on a full swing. `detail` is how much it explains; `style` is whether it gives you a hard time. */
export const pickSpeechLine = (
  pick: PickSpeech, detail: CaddieVoiceDetail, style: CaddieVoiceStyle = 'facts', shotKey = '', said: readonly string[] = [],
  voice: string | null = null,
): string => buildPickSpeech(pick, detail, style, shotKey, said, voice).line

// ---- Around the green and on it (22 Dec: the voice went quiet inside 50 yards) ----

export type ShortGameSpeech = {
  /**
   * The shot on the card: a chip ('bump', 'chip', 'pitch', 'flop'), a part wedge ('runner', 'flighted',
   * 'standard', 'high'), or 'feel' for the card that gives a distance to play and no named shot
   * (sand and deep rough past the chips).
   */
  type: string
  toPinYds: number
  carryYds: number
  /** A part wedge: the level carry to swing for, when wind, height, air or the lie make it differ from the flight. */
  swingYds?: number | null
  runYds: number
  fromSand: boolean
  /** 'feel' only: what the distance plays like, and the lie when it isn't clean. */
  playsLikeYds?: number | null
  lie?: string | null
  lastShot?: LastShotResult | null
}

const SHORT_NAMES: Record<string, string> = {
  bump: 'Bump and run', chip: 'Chip', pitch: 'Pitch', flop: 'Flop',
  runner: 'Runner', flighted: 'Flighted wedge', standard: 'Standard wedge', high: 'High wedge',
}
const SHORT_GROUPS: Record<string, BanterGroup> = {
  bump: 'bump', chip: 'chip', pitch: 'pitch', flop: 'flop',
  runner: 'partWedge', flighted: 'partWedge', standard: 'partWedge', high: 'partWedge',
}

const shortFacts = (shot: ShortGameSpeech, detail: CaddieVoiceDetail): string => {
  if (shot.type === 'feel') {
    const toPin = Math.max(1, Math.round(shot.toPinYds))
    const from = shot.fromSand ? ' from the sand' : shot.lie === 'deep rough' ? ' from the deep rough' : shot.lie === 'rough' ? ' from the rough' : ''
    const plays = shot.playsLikeYds != null && Math.abs(Math.round(shot.playsLikeYds) - toPin) >= 2 ? Math.round(shot.playsLikeYds) : null
    return detail === 'club' || plays == null ? `${toPin} yards${from}.` : `${toPin} yards${from}, plays like ${plays}.`
  }
  const name = `${SHORT_NAMES[shot.type] ?? cap(shot.type)}${shot.fromSand ? ' from the sand' : ''}.`
  if (detail === 'club') return name
  const carry = Math.max(1, Math.round(shot.carryYds))
  const run = Math.round(shot.runYds)
  // The swing first: it is the card's big number. The voice used to give the flight (99) beside a card that said 84.
  const swing = shot.swingYds != null && Math.abs(Math.round(shot.swingYds) - carry) >= 2 ? Math.round(shot.swingYds) : null
  const flight = swing != null
    ? run >= 1 ? `Swing it like ${swing}. It flies ${carry} and runs ${run}.` : `Swing it like ${swing}. It flies ${carry} and stops.`
    : run >= 1 ? `Carry ${carry}, runs ${run}.` : `Carry ${carry}, and it stops.`
  if (detail === 'full' || detail === 'more') return `${name} ${flight}`
  return `${name} ${Math.max(1, Math.round(shot.toPinYds))} yards to the pin. ${flight}`
}

/** What Looper says around the green: the shot on the card, how far to fly it and how far it runs. */
export const buildShortGameSpeech = (
  shot: ShortGameSpeech, detail: CaddieVoiceDetail, style: CaddieVoiceStyle = 'facts', shotKey = '', said: readonly string[] = [],
  voice: string | null = null,
): BuiltSpeech => {
  const facts = shortFacts(shot, detail)
  if (style !== 'cheeky') return { line: facts, banter: [] }
  const seed = seedOf(`${shotKey}|${shot.type}`)
  const closer: BanterGroup = shot.fromSand ? (shot.toPinYds <= 45 ? 'bunker' : 'fromSandFull')
    : shot.type === 'feel' ? (shot.lie === 'deep rough' ? 'fromDeepRough' : shot.lie === 'rough' ? 'fromRough' : 'partWedge')
      : SHORT_GROUPS[shot.type] ?? 'chip'
  return withBanter(facts, openerGroup({ lastShot: shot.lastShot }, seed), closer, seed, said, voice)
}

export type PuttSpeech = {
  distanceFt: number
  /** What it plays like on a flat green at this speed; null until the slope is read. */
  playsLikeFt: number | null
  /** Rise (+) or fall (-) to the hole in inches; null when nothing has read it. */
  riseIn: number | null
  /** Too steep downhill to stop on its own. */
  runaway: boolean
  /** Cheeky only: what holing it would be, when Looper is sure of the count. */
  forScore?: 'eagle' | 'birdie' | 'par' | 'bogey' | 'worse' | null
  lastShot?: LastShotResult | null
}

const feet = (value: number) => {
  const whole = Math.max(1, Math.round(value))
  return whole === 1 ? '1 foot' : `${whole} feet`
}
const inches = (value: number) => {
  const whole = Math.max(1, Math.round(Math.abs(value)))
  return whole === 1 ? '1 inch' : `${whole} inches`
}

/**
 * A beat, where two numbers would run together (Brian, 26 Dec: "it's so fast from 38 ft to hole putts like 45").
 * The voices hardly stop for punctuation (the English one 0.1 s, for a comma or a full stop), so what follows
 * is sent as a line of its own (sayLine).
 */
const BEAT = ' … '

/**
 * Pace only, like the card: the length, what it plays like, and the slope. Never a line to start it on.
 * Every number says what it is, on a flat putt too (Brian, 26 Dec: a bare "14 feet" could be either one).
 */
const puttFacts = (putt: PuttSpeech, detail: CaddieVoiceDetail): string => {
  const length = `${feet(putt.distanceFt)} to the hole`
  const plays = putt.playsLikeFt != null ? Math.max(1, Math.round(putt.playsLikeFt)) : null
  // The one number to hit, when that's all that's wanted.
  if (detail === 'club') return plays != null && !putt.runaway ? `Putts like ${feet(plays)}.` : `${cap(length)}.`
  const slope = putt.riseIn == null || Math.abs(putt.riseIn) < 0.5 ? null : putt.riseIn > 0 ? 'uphill' : 'downhill'
  if (putt.runaway) {
    return detail === 'read'
      ? `${cap(length)}, steep downhill. This one won't stop on its own. Just get it rolling and die it at the hole.`
      : `${cap(length)}, steep downhill. Just get it rolling.`
  }
  const line = plays != null ? `${cap(length)}${BEAT}putts like ${plays}` : cap(length)
  if (detail === 'full') return `${line}.`
  if (detail === 'more') return `${line}${slope ? `, ${slope}` : putt.riseIn != null ? ', flat' : ''}.`
  const sentences = [plays != null ? `${cap(length)}${BEAT}putts like ${feet(plays)} on a flat green.` : `${cap(length)}.`]
  if (slope && putt.riseIn != null) sentences.push(slope === 'uphill' ? `It climbs ${inches(putt.riseIn)}.` : `It drops ${inches(putt.riseIn)}.`)
  else if (putt.riseIn != null) sentences.push('It is flat.')
  return sentences.join(' ')
}

const FOR_SCORE: Record<NonNullable<PuttSpeech['forScore']>, BanterGroup> = {
  eagle: 'puttForEagle', birdie: 'puttForBirdie', par: 'puttForPar', bogey: 'puttForBogey', worse: 'puttForWorse',
}

const puttGroup = (putt: PuttSpeech, seed: number): BanterGroup => {
  if (putt.distanceFt < 3) return 'puttTapIn'
  const grade = putt.riseIn != null && putt.distanceFt > 0 ? putt.riseIn / 12 / putt.distanceFt : 0
  if (putt.runaway || grade <= -0.03) return 'puttSlick'
  if (putt.forScore && seed % 2 === 0) return FOR_SCORE[putt.forScore]
  if (grade >= 0.025 && seed % 3 === 1) return 'puttUphill'
  return putt.distanceFt >= 25 ? 'puttLag' : putt.distanceFt >= 8 ? 'puttMid' : 'puttShort'
}

/** What Looper says on the green: pace only. */
export const buildPuttSpeech = (
  putt: PuttSpeech, detail: CaddieVoiceDetail, style: CaddieVoiceStyle = 'facts', shotKey = '', said: readonly string[] = [],
  voice: string | null = null,
): BuiltSpeech => {
  const facts = puttFacts(putt, detail)
  if (style !== 'cheeky') return { line: facts, banter: [] }
  const seed = seedOf(`${shotKey}|putt`)
  return withBanter(facts, openerGroup({ lastShot: putt.lastShot }, seed), puttGroup(putt, seed), seed, said, voice)
}

/**
 * How the shot before this one went, for the cheeky voice's word on it. Only what Looper can tell
 * for sure; null when it can't. `before` is what Looper said about that shot, if it spoke.
 */
export const lastShotResult = (input: {
  finishedInWater: boolean
  /** Where the ball sits now when it isn't a clean lie: 'rough', 'deep rough', 'sand'. */
  lie: string | null
  /** The ball is on the fairway now. */
  onFairway: boolean
  shotNumber: number
  /** The shot being talked about now. */
  kind: SpokenShotKind
  /** Yards to the pin now. */
  toPinYds: number | null
  before: {
    kind: SpokenShotKind; toPinYds: number; expectedYds: number | null
    /** It was the tee shot, on a hole with room to drive it (par 4 or 5, or over 250 yd with no par known). */
    drive: boolean
    /** The pick was meant to reach the green. */
    aimedAtPin: boolean
  } | null
}): LastShotResult | null => {
  if (input.shotNumber <= 1) return null
  if (input.finishedInWater) return 'penalty'
  const before = input.before
  const nowFt = input.toPinYds != null ? input.toPinYds * 3 : null
  if (input.kind === 'putt') {
    if (!before || nowFt == null) return null
    if (before.kind === 'putt') {
      // From 20 ft and out it was a lag: close is good, a long one back is poor, in between is just a putt.
      // Inside 20 ft it was one to make, and it didn't go in.
      if (before.toPinYds * 3 < 20) return 'putt-missed'
      return nowFt <= 4 ? 'lag-good' : nowFt >= 7 ? 'lag-poor' : null
    }
    if (before.toPinYds >= 50) return nowFt <= 10 ? 'close' : 'green'
    return nowFt <= 5 ? 'chip-close' : null
  }
  if (input.lie === 'sand') return 'sand'
  if (input.lie === 'deep rough') return 'deep-rough'
  if (before && before.kind === 'full' && before.expectedYds != null && input.toPinYds != null) {
    const meant = Math.min(before.expectedYds, before.toPinYds)
    const gained = before.toPinYds - input.toPinYds
    if (meant >= 80 && gained < meant * 0.33) return 'duff'
    if (before.drive && input.kind === 'full') {
      if (input.onFairway) return gained >= before.expectedYds + 12 ? 'bomb' : 'fairway'
      if (input.lie === 'rough') return 'rough'
    }
  }
  if (input.kind === 'short' && before?.kind === 'full' && before.aimedAtPin && before.toPinYds >= 60) return 'missed-green'
  return null
}

/** The hole just played, against its par. */
export const lastHoleResult = (strokes: number | null, par: number | null): LastHoleResult | null => {
  if (strokes == null || par == null || !(strokes >= 1) || par < 3 || par > 6) return null
  const over = strokes - par
  return over <= -2 ? 'eagle' : over === -1 ? 'birdie' : over === 0 ? 'par' : over === 1 ? 'bogey' : over === 2 ? 'double' : 'blowup'
}

/** What holing this putt would be. `shotNumber` is the stroke about to be played. */
export const puttForScore = (shotNumber: number | null, par: number | null): PuttSpeech['forScore'] => {
  if (shotNumber == null || par == null || shotNumber < 1 || par < 3 || par > 6) return null
  const over = shotNumber - par
  return over <= -2 ? 'eagle' : over === -1 ? 'birdie' : over === 0 ? 'par' : over === 1 ? 'bogey' : 'worse'
}

export { loadSaidBanter, noteSaidBanter }

/** The steps of the "How much it explains" slider, least to most. */
export const VOICE_DETAIL_STEPS: readonly { id: CaddieVoiceDetail; label: string }[] = [
  { id: 'club', label: 'Just the club' },
  { id: 'full', label: 'Club, number and aim' },
  { id: 'more', label: 'Plus the main reason' },
  { id: 'read', label: 'The full read' },
]

/** A made-up shot for the Settings page's examples and "Hear it". */
export const SAMPLE_PICK: PickSpeech = {
  club: 'PW', toPinYds: 132, playsLikeYds: 140, leavesYds: null, aimSideYds: -4,
  aimText: 'Aim 9 yd left of the right bunker', inTrees: false,
  carry: { wind: -6, elevation: -3, altitude: 0, lie: 0 },
  side: { wind: 6, lie: 0, shape: -3 },
}

// ---- Saying it ----

const SPEAK_URL = 'http://127.0.0.1:8787/companion/v1/speak'

export type SpeakResult = { by: 'companion' | 'browser' | 'none'; status: string }

const browserSay = (text: string, speed: CaddieVoiceSpeed = 'normal'): SpeakResult => {
  try {
    const synth = window.speechSynthesis
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return { by: 'none', status: 'no-speech' }
    synth.cancel()
    const words = new SpeechSynthesisUtterance(text)
    words.rate = voiceSpeedTimes(speed)
    synth.speak(words)
    return { by: 'browser', status: 'speaking' }
  } catch {
    return { by: 'none', status: 'no-speech' }
  }
}

/** What the companion answered: speaking, downloading (first use of a voice), or why it couldn't. */
export type CompanionSpeakStatus = 'speaking' | 'downloading' | 'unavailable' | 'blocked' | 'no-answer'

/** Ask the companion on the sim PC to say a line in one of its voices. Never falls back to anything. */
export const askCompanionToSpeak = async (
  text: string, voice: Exclude<CaddieVoice, 'off'>, speed: CaddieVoiceSpeed = 'normal',
): Promise<CompanionSpeakStatus> => {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), 4000)
  try {
    const response = await fetch(new Request(SPEAK_URL, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'X-Looper-Intent': 'speak' },
      // An older companion ignores the speed and talks at the voice's own pace.
      body: JSON.stringify({ text, voice, speed: voiceSpeedTimes(speed) }),
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' }))
    if (!response.ok) return 'no-answer'
    const data = await response.json() as { status?: unknown }
    return data.status === 'speaking' || data.status === 'downloading' || data.status === 'unavailable' || data.status === 'blocked'
      ? data.status : 'no-answer'
  } catch {
    return 'no-answer'
  } finally {
    window.clearTimeout(timeoutId)
  }
}

/** About how long a line takes to say, on the slow side. */
const SPEAK_MS_PER_CHARACTER = 90
let talkingUntil = 0

/**
 * Say a line in the chosen voice on the sim PC (the companion, with Piper). When the companion
 * can't (too old, or the voice is still downloading the first time), the browser's own voice says it.
 */
export const sayLine = async (
  line: string, voice: CaddieVoice, companionCanSpeak: boolean, speed: CaddieVoiceSpeed = 'normal',
): Promise<SpeakResult> => {
  if (voice === 'off' || !line) return { by: 'none', status: 'off' }
  const text = line.split(BEAT).join(', ')
  // The companion keeps one line waiting behind the one it's saying, so a second part follows after a short
  // gap. While it's still on an earlier line that place is taken: then it's all sent as one.
  const now = Date.now()
  const busy = now < talkingUntil
  talkingUntil = Math.max(now, talkingUntil) + text.length * SPEAK_MS_PER_CHARACTER
  const [first, ...rest] = line.split(BEAT)
  if (companionCanSpeak && !busy && rest.length === 1
    && await askCompanionToSpeak(`${first},`, voice, speed) === 'speaking') {
    await new Promise((resolve) => { globalThis.setTimeout(resolve, 350) })
    await askCompanionToSpeak(cap(rest[0]), voice, speed)
    return { by: 'companion', status: 'speaking' }
  }
  if (companionCanSpeak && await askCompanionToSpeak(text, voice, speed) === 'speaking') return { by: 'companion', status: 'speaking' }
  return browserSay(text, speed)
}
