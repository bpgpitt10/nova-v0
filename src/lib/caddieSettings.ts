/**
 * Caddie settings (21 Dec 2026): how Looper talks to you and whether it aims for you.
 * Kept on this browser, beside the sim, like the card view.
 */
import { useEffect, useState } from 'react'

export type CaddieVoice = 'off' | 'american' | 'english' | 'scottish' | 'northern'
/** How much Looper explains: the club; club, number and aim; plus the main reason; the full read. */
export type CaddieVoiceDetail = 'club' | 'full' | 'more' | 'read'
/** Plain facts, or a caddie who gives you a hard time (Brian, 21 Dec). The club and number are said either way. */
export type CaddieVoiceStyle = 'facts' | 'cheeky'
/** When Looper clicks GSPro's or Muni's minimap for you. 'arm' is how it has always worked. */
export type CaddieAutoAim = 'arm' | 'every-shot' | 'never'

/** How fast Looper talks. 'normal' is 15% faster than the voice's own pace (Brian, 22 Dec: the voices are slow). */
export type CaddieVoiceSpeed = 'relaxed' | 'normal' | 'quick'
export const VOICE_SPEEDS: readonly { id: CaddieVoiceSpeed; label: string; times: number }[] = [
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
    voiceSpeed: pick(data.voiceSpeed, ['relaxed', 'normal', 'quick'], DEFAULT_CADDIE_SETTINGS.voiceSpeed),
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
  /** Cheeky only: the shot before this one went badly, and how. */
  lastShot?: LastShotTrouble | null
}

export type LastShotTrouble = 'penalty' | 'sand' | 'deep-rough' | 'duff'

// Cheeky: a jab after the facts, never instead of them. Picked from the shot's key, so the same
// shot always gets the same line and the next shot usually a different one.
const ROAST = {
  trees: [
    'In the trees. Again. Punch it out and we never speak of this.',
    'Lovely spot for a picnic. Punch it back to the short grass.',
    'The trees called. They want you to leave. Punch it out.',
  ],
  driver: [
    'Grip it and rip it. Or grip it and find the trees, your call.',
    'Big stick. Try to keep it on the property.',
    'Swing easy. Your ego isn\u2019t on the scorecard.',
  ],
  wood: [
    'Bold. Let\u2019s see it.',
    'Sweep it. Don\u2019t dig to China.',
  ],
  layup: [
    'Lay it up. Heroes go home early.',
    'The smart play. I know, it\u2019s not your style.',
  ],
  wedge: [
    'Just a wedge. Don\u2019t overthink it. You will, but don\u2019t.',
    'Smooth tempo. This isn\u2019t a long drive contest.',
    'Get it close. Your putting needs all the help it can get.',
  ],
  water: [
    'There\u2019s water out there. Don\u2019t think about it. You\u2019re thinking about it.',
    'Water\u2019s in play. Maybe use an old ball.',
  ],
  windInto: [
    'Swinging harder won\u2019t beat the wind. You\u2019ll try anyway.',
    'Into the wind. Smooth, not angry.',
  ],
  any: [
    'Try to hit it this time.',
    'Commit to it. Unlike your last swing thought.',
    'Trust the number. Trust yourself a bit less.',
    'Nice and smooth. No hero stuff.',
    'Middle of the green is fine. Nobody\u2019s watching. Probably.',
    'Same swing as the range. You know, the good one.',
  ],
} as const

// Cheeky, after a bad one (Brian, 21 Dec): a very quick word on the last shot, then the facts. No jab after.
const LAST_SHOT: Record<LastShotTrouble, readonly string[]> = {
  penalty: ['Well, that one\u2019s gone.', 'Expensive swing, that.', 'We don\u2019t talk about that one.'],
  sand: ['Found the beach.', 'Bunker. Naturally.', 'Sandcastle time.'],
  'deep-rough': ['Deep stuff. Bring a machete.', 'Lovely lie. Said nobody.'],
  duff: ['Well, it went forward.', 'Call that one a practice swing.', 'That counted, sadly.'],
}

const seedOf = (key: string) => {
  let hash = 0
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  return hash
}
const choose = (lines: readonly string[], seed: number) => lines[seed % lines.length]

const roastFor = (pick: PickSpeech, seed: number): string => {
  const lower = pick.club.toLowerCase()
  if (pick.inTrees) return choose(ROAST.trees, seed)
  // The shot's own trouble first, one time in two, so it isn't the same joke on every windy hole.
  if ((pick.waterShare ?? 0) >= 0.1 && seed % 2 === 0) return choose(ROAST.water, seed >>> 1)
  if ((pick.carry?.wind ?? 0) <= -8 && seed % 2 === 1) return choose(ROAST.windInto, seed >>> 1)
  if (lower === 'driver' || lower === 'mini driver') return choose(ROAST.driver, seed)
  if (pick.playsLikeYds == null && pick.leavesYds != null && pick.leavesYds >= 15) return choose(ROAST.layup, seed)
  if (/^\d+[wh]$/.test(lower)) return choose(ROAST.wood, seed)
  if (/^(pw|aw|gw|sw|lw|\d{2})$/.test(lower)) return choose(ROAST.wedge, seed)
  return choose(ROAST.any, seed)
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

const numberPart = (pick: PickSpeech) => (pick.playsLikeYds != null
  ? `Plays like ${Math.round(pick.playsLikeYds)}`
  : pick.leavesYds != null && pick.leavesYds >= 15 ? `Leaves about ${Math.round(pick.leavesYds)}` : null)

const factsLine = (pick: PickSpeech, detail: CaddieVoiceDetail): string => {
  if (pick.inTrees) return 'In the trees. Punch it back out.'
  const head = `${cap(spokenClub(pick.club))}.`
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
    if (number) sentences.push(`${number}${why[0] ? `, ${why[0].short}` : ''}.`)
    if (aim) sentences.push(`${aim}${moves[0] ? `, allowing for ${moves[0].short}` : ''}.`)
    return sentences.join(' ')
  }

  // The full read: the yardage, what changes it and by how much, the aim, and what the aim allows for.
  const toPin = pick.toPinYds != null ? Math.round(pick.toPinYds) : null
  if (number && toPin != null && pick.playsLikeYds != null && Math.round(pick.playsLikeYds) !== toPin) {
    sentences.push(`${toPin} to the pin, plays like ${Math.round(pick.playsLikeYds)}.`)
  } else if (number && toPin != null && pick.playsLikeYds != null) {
    sentences.push(`${toPin} to the pin, and it plays its number.`)
  } else if (number) {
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

/** What Looper says, once per shot. `detail` is how much it explains; `style` is whether it gives you a hard time. */
export const pickSpeechLine = (
  pick: PickSpeech, detail: CaddieVoiceDetail, style: CaddieVoiceStyle = 'facts', shotKey = '',
): string => {
  const facts = factsLine(pick, detail)
  if (style !== 'cheeky') return facts
  const seed = seedOf(`${shotKey}|${pick.club}`)
  // In the trees the jab already says what to do.
  if (pick.inTrees) return roastFor(pick, seed)
  // After a bad one: a quick word on it, the facts, and nothing more.
  if (pick.lastShot) return `${choose(LAST_SHOT[pick.lastShot], seed)} ${facts}`
  const withJab = `${facts} ${roastFor(pick, seed)}`
  return withJab.length <= MAX_LINE ? withJab : facts
}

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

/**
 * Say a line in the chosen voice on the sim PC (the companion, with Piper). When the companion
 * can't (too old, or the voice is still downloading the first time), the browser's own voice says it.
 */
export const sayLine = async (
  text: string, voice: CaddieVoice, companionCanSpeak: boolean, speed: CaddieVoiceSpeed = 'normal',
): Promise<SpeakResult> => {
  if (voice === 'off' || !text) return { by: 'none', status: 'off' }
  if (companionCanSpeak && await askCompanionToSpeak(text, voice, speed) === 'speaking') return { by: 'companion', status: 'speaking' }
  return browserSay(text, speed)
}
