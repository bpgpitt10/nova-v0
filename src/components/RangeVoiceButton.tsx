import { useEffect, useRef, useState } from 'react'
import { readLooperCompanionStatus } from '../adapters/looperCompanion'
import {
  loadVoiceEnabled, saveVoiceEnabled, startVoiceCommands, voiceReasonText, VOICE_MIN_CONFIDENCE,
  type VoiceCommand, type VoiceStatus,
} from '../liveCaddie/voiceCommands'
import './RangeVoiceButton.css'

type Props = Readonly<{
  /** The player's clubs: only these can be heard. */
  clubs: readonly string[]
  /** Does it, and says what happened. `ok: false` flashes the button red. */
  onCommand: (command: VoiceCommand) => Readonly<{ ok: boolean; say: string }>
}>

/**
 * Voice on the Practice Range, the same switch as Live Caddie's (on there is on here). Shows only when the
 * companion on this PC can listen.
 */
export default function RangeVoiceButton({ clubs, onCommand }: Props) {
  const [supported, setSupported] = useState(false)
  const [enabled, setEnabled] = useState(loadVoiceEnabled)
  const [status, setStatus] = useState<VoiceStatus>({ state: 'off' })
  const [note, setNote] = useState<{ text: string; miss: boolean } | null>(null)

  useEffect(() => {
    let live = true
    const look = () => void readLooperCompanionStatus()
      .then((companion) => { if (live) setSupported(companion.capabilities.voice === true) })
      .catch(() => { if (live) setSupported(false) })
    look()
    const timer = window.setInterval(look, 15_000)
    return () => { live = false; window.clearInterval(timer) }
  }, [])

  const commandRef = useRef(onCommand)
  const clubsRef = useRef(clubs)
  useEffect(() => { commandRef.current = onCommand; clubsRef.current = clubs })

  const lastHeardAt = useRef(0)
  useEffect(() => {
    if (!supported || !enabled) return
    const startedAt = Date.now()
    return startVoiceCommands((command) => {
      if (command.conf != null && command.conf < VOICE_MIN_CONFIDENCE) { setNote({ text: "Didn't catch that", miss: true }); return }
      const done = commandRef.current(command)
      setNote({ text: done.say, miss: !done.ok })
    }, (next) => {
      setStatus((before) => {
        if (before.state !== next.state) return next
        if (before.state === 'listening' && next.state === 'listening') return before.awake === next.awake ? before : next
        return before.state === 'unavailable' && next.state === 'unavailable' && before.reason !== next.reason ? next : before
      })
      // The wake word with nothing usable after it: say so, or silence looks like deafness.
      const heard = next.state === 'listening' ? next.lastHeard : null
      if (!heard || heard.command || heard.at < startedAt || heard.at === lastHeardAt.current) return
      lastHeardAt.current = heard.at
      setNote(heard.waiting ? { text: 'Go ahead…', miss: false } : { text: "Didn't catch that", miss: true })
    }, () => [...clubsRef.current])
  }, [supported, enabled])

  useEffect(() => {
    if (!note) return
    const timer = window.setTimeout(() => setNote(null), note.miss ? 2500 : 5000)
    return () => window.clearTimeout(timer)
  }, [note])

  if (!supported) return null
  const awake = enabled && status.state === 'listening' && (status.awake || note?.text === 'Go ahead…') && !note?.miss
  const label = !enabled ? 'Voice off'
    : awake ? 'I’m listening'
      : note?.text ?? (status.state === 'listening' ? 'Voice on' : status.state === 'unavailable' ? 'Voice unavailable' : 'Voice starting')
  return (
    <button
      type="button"
      className="range-voice"
      aria-pressed={enabled}
      data-awake={awake ? 'true' : undefined}
      data-miss={enabled && note?.miss ? 'true' : undefined}
      title={enabled && status.state === 'unavailable' ? voiceReasonText(status.reason)
        : 'Say "Looper", then: "lob wedge", "seven iron", "club up", "delete", "perfect" or "mishit"'}
      onClick={() => { saveVoiceEnabled(!enabled); setEnabled(!enabled); setNote(null) }}
    >
      {label}
    </button>
  )
}
