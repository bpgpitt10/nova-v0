/**
 * Caddie settings (21 Dec 2026): how Looper talks to you and whether it aims for you.
 * Kept on this browser, beside the sim, like the card view.
 */
import { useEffect, useState } from 'react'

export type CaddieVoice = 'off' | 'american' | 'english' | 'scottish' | 'northern'
export type CaddieVoiceDetail = 'club' | 'full'
/** Plain facts, or a caddie who gives you a hard time (Brian, 21 Dec). The club and number are said either way. */
export type CaddieVoiceStyle = 'facts' | 'cheeky'
/** When Looper clicks GSPro's or Muni's minimap for you. 'arm' is how it has always worked. */
export type CaddieAutoAim = 'arm' | 'every-shot' | 'never'

export type CaddieSettings = {
  voice: CaddieVoice
  voiceDetail: CaddieVoiceDetail
  voiceStyle: CaddieVoiceStyle
  autoAim: CaddieAutoAim
}

export const DEFAULT_CADDIE_SETTINGS: CaddieSettings = { voice: 'off', voiceDetail: 'full', voiceStyle: 'facts', autoAim: 'arm' }

export const VOICE_CHOICES: readonly { id: Exclude<CaddieVoice, 'off'>; label: string; note: string }[] = [
  { id: 'american', label: 'American', note: 'Calm and clear' },
  { id: 'english', label: 'English commentator', note: 'Southern England' },
  { id: 'scottish', label: 'Scottish', note: 'Home of golf' },
  { id: 'northern', label: 'Northern English', note: 'Plain-spoken' },
]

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
    voiceDetail: pick(data.voiceDetail, ['club', 'full'], DEFAULT_CADDIE_SETTINGS.voiceDetail),
    voiceStyle: pick(data.voiceStyle, ['facts', 'cheeky'], DEFAULT_CADDIE_SETTINGS.voiceStyle),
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

export type PickSpeech = {
  club: string
  /** What the pin plays like on a shot meant to reach; null on a tee shot or layup. */
  playsLikeYds: number | null
  /** What a shot not meant to reach leaves to the pin. */
  leavesYds: number | null
  /** Aim off the line in yards, + right; null when straight at it. */
  aimSideYds: number | null
  inTrees: boolean
}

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
  any: [
    'Try to hit it this time.',
    'Commit to it. Unlike your last swing thought.',
    'Trust the number. Trust yourself a bit less.',
    'Nice and smooth. No hero stuff.',
    'Middle of the green is fine. Nobody\u2019s watching. Probably.',
    'Same swing as the range. You know, the good one.',
  ],
} as const

const seedOf = (key: string) => {
  let hash = 0
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  return hash
}
const choose = (lines: readonly string[], seed: number) => lines[seed % lines.length]

const roastFor = (pick: PickSpeech, seed: number): string => {
  const lower = pick.club.toLowerCase()
  if (pick.inTrees) return choose(ROAST.trees, seed)
  if (lower === 'driver' || lower === 'mini driver') return choose(ROAST.driver, seed)
  if (pick.playsLikeYds == null && pick.leavesYds != null && pick.leavesYds >= 15) return choose(ROAST.layup, seed)
  if (/^\d+[wh]$/.test(lower)) return choose(ROAST.wood, seed)
  if (/^(pw|aw|gw|sw|lw|\d{2})$/.test(lower)) return choose(ROAST.wedge, seed)
  return choose(ROAST.any, seed)
}

/** One short line, said once per shot: the club, then the number that matters. */
export const pickSpeechLine = (
  pick: PickSpeech, detail: CaddieVoiceDetail, style: CaddieVoiceStyle = 'facts', shotKey = '',
): string => {
  const facts = factsLine(pick, detail)
  if (style !== 'cheeky') return facts
  const seed = seedOf(`${shotKey}|${pick.club}`)
  // In the trees the jab already says what to do.
  return pick.inTrees ? roastFor(pick, seed) : `${facts} ${roastFor(pick, seed)}`
}

const factsLine = (pick: PickSpeech, detail: CaddieVoiceDetail): string => {
  if (pick.inTrees) return 'In the trees. Punch it back out.'
  const club = spokenClub(pick.club)
  const head = `${club.charAt(0).toUpperCase()}${club.slice(1)}.`
  if (detail === 'club') return head
  const parts: string[] = []
  if (pick.playsLikeYds != null) parts.push(`Plays like ${Math.round(pick.playsLikeYds)}`)
  else if (pick.leavesYds != null && pick.leavesYds >= 15) parts.push(`Leaves about ${Math.round(pick.leavesYds)}`)
  if (pick.aimSideYds != null && Math.abs(pick.aimSideYds) >= 2) {
    const yds = Math.round(Math.abs(pick.aimSideYds))
    parts.push(`aim ${yds} yards ${pick.aimSideYds > 0 ? 'right' : 'left'}`)
  }
  return parts.length ? `${head} ${parts.join(', ')}.` : head
}

// ---- Saying it ----

const SPEAK_URL = 'http://127.0.0.1:8787/companion/v1/speak'

export type SpeakResult = { by: 'companion' | 'browser' | 'none'; status: string }

const browserSay = (text: string): SpeakResult => {
  try {
    const synth = window.speechSynthesis
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return { by: 'none', status: 'no-speech' }
    synth.cancel()
    synth.speak(new SpeechSynthesisUtterance(text))
    return { by: 'browser', status: 'speaking' }
  } catch {
    return { by: 'none', status: 'no-speech' }
  }
}

/**
 * Say a line in the chosen voice on the sim PC (the companion, with Piper). When the companion
 * can't (too old, or the voice is still downloading the first time), the browser's own voice says it.
 */
export const sayLine = async (text: string, voice: CaddieVoice, companionCanSpeak: boolean): Promise<SpeakResult> => {
  if (voice === 'off' || !text) return { by: 'none', status: 'off' }
  if (companionCanSpeak) {
    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => controller.abort(), 4000)
    try {
      const response = await fetch(new Request(SPEAK_URL, {
        method: 'POST',
        mode: 'cors',
        cache: 'no-store',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-Looper-Intent': 'speak' },
        body: JSON.stringify({ text, voice }),
        targetAddressSpace: 'loopback',
      } as RequestInit & { targetAddressSpace: 'loopback' }))
      if (response.ok) {
        const data = await response.json() as { status?: unknown }
        if (data.status === 'speaking') return { by: 'companion', status: 'speaking' }
      }
    } catch { /* fall through to the browser */ } finally {
      window.clearTimeout(timeoutId)
    }
  }
  return browserSay(text)
}
