import { useEffect, useState } from 'react'
import looperLogoWhite from '../assets/LooperLogo.webp'
import { readLooperCompanionStatus } from '../adapters/looperCompanion'
import {
  VOICE_CHOICES, pickSpeechLine, sayLine, useCaddieSettings,
  type CaddieAutoAim, type CaddieVoice, type CaddieVoiceDetail, type CaddieVoiceStyle,
} from '../lib/caddieSettings'
import './FaqPage.css'
import './SettingsPage.css'

/**
 * Settings (21 Dec 2026): Looper's voice and whether it aims for you. Saved on this browser,
 * the one beside the sim. Voices are Piper's, made on the sim PC by the companion: free, offline.
 */
const AIM_CHOICES: readonly { id: CaddieAutoAim; label: string; note: string }[] = [
  { id: 'arm', label: 'When I lock in a club', note: 'How Looper has always worked: press Arm, Looper aims.' },
  { id: 'every-shot', label: 'Every shot', note: 'Looper aims its pick as soon as it has one. Lock in a club to change it.' },
  { id: 'never', label: 'Never', note: 'Arm still locks in the club. You aim yourself.' },
]

const DETAIL_CHOICES: readonly { id: CaddieVoiceDetail; label: string; example: string }[] = [
  { id: 'club', label: 'Just the club', example: pickSpeechLine({ club: '7i', playsLikeYds: 158, leavesYds: null, aimSideYds: 4, inTrees: false }, 'club') },
  { id: 'full', label: 'Club, number and aim', example: pickSpeechLine({ club: '7i', playsLikeYds: 158, leavesYds: null, aimSideYds: 4, inTrees: false }, 'full') },
]

const SAMPLE = { club: '7i', playsLikeYds: 158, leavesYds: null, aimSideYds: 4, inTrees: false }
const STYLE_CHOICES: readonly { id: CaddieVoiceStyle; label: string; example: string }[] = [
  { id: 'facts', label: 'Just the facts', example: pickSpeechLine(SAMPLE, 'full', 'facts') },
  { id: 'cheeky', label: 'Cheeky', example: pickSpeechLine(SAMPLE, 'full', 'cheeky', 'sample') },
]

export default function SettingsPage() {
  const [settings, update] = useCaddieSettings()
  // Can the companion on this PC speak? null while checking.
  const [companionSpeaks, setCompanionSpeaks] = useState<boolean | null>(null)
  const [tried, setTried] = useState<string | null>(null)

  useEffect(() => {
    let stopped = false
    readLooperCompanionStatus(2500)
      .then((status) => { if (!stopped) setCompanionSpeaks(status.capabilities?.speak === true) })
      .catch(() => { if (!stopped) setCompanionSpeaks(false) })
    return () => { stopped = true }
  }, [])

  const tryVoice = async (voice: CaddieVoice) => {
    const line = pickSpeechLine(SAMPLE, settings.voiceDetail, settings.voiceStyle, String(Date.now()))
    const result = await sayLine(line, voice, companionSpeaks === true)
    setTried(result.by === 'companion'
      ? null
      : result.by === 'browser'
        ? companionSpeaks
          ? 'First time with this voice: the companion is downloading it (about a minute). Your browser said it for now.'
          : 'Your browser said that. The companion on your sim PC has the better voices.'
        : 'This browser can’t speak.')
  }

  return (
    <main className="faq-page settings-page">
      <div className="faq-shell settings-shell">
        <header className="faq-header">
          <a aria-label="Go to Looper home" href="/looper"><img alt="The Looper" src={looperLogoWhite} /></a>
        </header>
        <h1 className="settings-title">Settings</h1>
        <p className="settings-lead">For Live Caddie. Saved on this browser.</p>

        <section className="settings-section" aria-labelledby="settings-voice">
          <h2 id="settings-voice">Voice</h2>
          <p className="settings-note">Looper says its pick once, when it&rsquo;s your shot.</p>
          <div className="settings-choices" role="radiogroup" aria-labelledby="settings-voice">
            <button type="button" role="radio" aria-checked={settings.voice === 'off'}
              className="settings-choice" onClick={() => update({ voice: 'off' })}>
              <strong>Off</strong>
            </button>
            {VOICE_CHOICES.map((choice) => (
              <div className="settings-choice-row" key={choice.id}>
                <button type="button" role="radio" aria-checked={settings.voice === choice.id}
                  className="settings-choice" onClick={() => update({ voice: choice.id })}>
                  <strong>{choice.label}</strong><small>{choice.note}</small>
                </button>
                <button type="button" className="settings-try" onClick={() => void tryVoice(choice.id)}
                  aria-label={`Hear the ${choice.label} voice`}>
                  ▶ Hear it
                </button>
              </div>
            ))}
          </div>
          {tried ? <p className="settings-hint" role="status">{tried}</p> : null}
          {settings.voice !== 'off' ? (
            <>
              <h3>Style</h3>
              <div className="settings-choices" role="radiogroup" aria-label="Voice style">
                {STYLE_CHOICES.map((choice) => (
                  <button type="button" role="radio" key={choice.id} aria-checked={settings.voiceStyle === choice.id}
                    className="settings-choice" onClick={() => update({ voiceStyle: choice.id })}>
                    <strong>{choice.label}</strong><small>&ldquo;{choice.example}&rdquo;</small>
                  </button>
                ))}
              </div>
              <h3>What it says</h3>
              <div className="settings-choices" role="radiogroup" aria-label="What Looper says">
                {DETAIL_CHOICES.map((choice) => (
                  <button type="button" role="radio" key={choice.id} aria-checked={settings.voiceDetail === choice.id}
                    className="settings-choice" onClick={() => update({ voiceDetail: choice.id })}>
                    <strong>{choice.label}</strong><small>&ldquo;{choice.example}&rdquo;</small>
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <p className="settings-hint">
            {companionSpeaks == null
              ? 'Checking the companion…'
              : companionSpeaks
                ? 'The companion on this PC speaks. Each voice downloads once (about 60 MB) the first time you use it.'
                : 'Your browser’s voice for now. The companion’s voices come in a coming update.'}
          </p>
        </section>

        <section className="settings-section" aria-labelledby="settings-aim">
          <h2 id="settings-aim">Aim for me</h2>
          <p className="settings-note">Looper clicks the GSPro or Muni minimap to line up its aim.</p>
          <div className="settings-choices" role="radiogroup" aria-labelledby="settings-aim">
            {AIM_CHOICES.map((choice) => (
              <button type="button" role="radio" key={choice.id} aria-checked={settings.autoAim === choice.id}
                className="settings-choice" onClick={() => update({ autoAim: choice.id })}>
                <strong>{choice.label}</strong><small>{choice.note}</small>
              </button>
            ))}
          </div>
          {settings.autoAim === 'every-shot' ? (
            <p className="settings-hint">
              Only once GSPro has reported the pin (after your first shot on a hole), and never in the trees or the chipping labs.
            </p>
          ) : null}
        </section>

        <p className="settings-back"><a href="/live-caddie">← Back to Live Caddie</a></p>
      </div>
    </main>
  )
}
