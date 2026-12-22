/**
 * Caddie settings (21 Dec 2026): how Looper talks to you and whether it aims for you.
 * Kept on this browser, beside the sim, like the card view.
 */
import { useEffect, useState } from 'react'

export type CaddieVoice = 'off' | 'american' | 'english' | 'scottish' | 'northern'
export type CaddieVoiceDetail = 'club' | 'full'
/** When Looper clicks GSPro's or Muni's minimap for you. 'arm' is how it has always worked. */
export type CaddieAutoAim = 'arm' | 'every-shot' | 'never'

export type CaddieSettings = {
  voice: CaddieVoice
  voiceDetail: CaddieVoiceDetail
  autoAim: CaddieAutoAim
}

export const DEFAULT_CADDIE_SETTINGS: CaddieSettings = { voice: 'off', voiceDetail: 'full', autoAim: 'arm' }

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

/** One short line, said once per shot: the club, then the number that matters. */
export const pickSpeechLine = (pick: PickSpeech, detail: CaddieVoiceDetail): string => {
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
