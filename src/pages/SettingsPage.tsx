import { useEffect, useRef, useState } from 'react'
import looperLogoWhite from '../assets/LooperLogo.webp'
import { readLooperCompanionStatus } from '../adapters/looperCompanion'
import {
  SAMPLE_PICK, VOICE_CHOICES, VOICE_DETAIL_STEPS, VOICE_SPEEDS, askCompanionToSpeak, loadCardView, saveCardView, pickSpeechLine, sayLine, useCaddieSettings,
  type CaddieAutoAim, type CaddieVoice, type CaddieVoiceStyle, type CardView,
} from '../lib/caddieSettings'
// The one Looper address (the same one the FAQ and the Muni notice give).
import { MUNI_TEST_EMAIL as SUPPORT_EMAIL } from '../muni/muniTestNotice'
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

const STYLE_CHOICES: readonly { id: CaddieVoiceStyle; label: string; note: string }[] = [
  { id: 'facts', label: 'Just the facts', note: 'The club and the numbers. Nothing else.' },
  { id: 'cheeky', label: 'Cheeky', note: 'The same facts, then a jab. A quick word after a bad one.' },
]

const CARD_VIEWS: readonly { id: CardView; label: string; note: string }[] = [
  { id: 'simple', label: 'Simple', note: 'To the pin, plays like, the club and the odds.' },
  { id: 'full', label: 'Detailed', note: 'Everything: every club, the map, and why.' },
]

const BACK_PLACES: readonly { path: string; label: string }[] = [
  { path: '/rounds', label: 'Rounds' },
  { path: '/bag', label: 'Bag' },
  { path: '/game', label: 'Your game' },
  { path: '/live-caddie', label: 'Live Caddie' },
  { path: '/round-setup', label: 'Live Caddie setup' },
  { path: '/data-management', label: 'Manage Data' },
  { path: '/data', label: 'Your data' },
  { path: '/faq', label: 'the FAQ' },
]

export default function SettingsPage() {
  const [settings, update] = useCaddieSettings()
  const [from] = useState(() => {
    try { return new URLSearchParams(window.location.search).get('from') ?? '' } catch { return '' }
  })
  const fromLiveCaddie = from === 'live-caddie'
  // Back to the page Settings was opened from, named (Brian, 22 Dec). Only pages of this site.
  const backTo = BACK_PLACES.find((place) => from === place.path || from.startsWith(`${place.path}/`))
    ?? { path: '/looper', label: 'Looper' }
  const backHref = backTo.path === '/looper' || from === backTo.path ? backTo.path : (/^\/[a-z0-9\-/]*$/i.test(from) ? from : backTo.path)
  const [cantClose, setCantClose] = useState(false)
  const closeTab = () => {
    window.close()
    // A browser that won't let the page close its own tab: say what to do, and don't open a second Live Caddie.
    window.setTimeout(() => setCantClose(true), 400)
  }
  const [cardView, setCardView] = useState<CardView>(() => loadCardView())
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

  const detailIndex = Math.max(0, VOICE_DETAIL_STEPS.findIndex((step) => step.id === settings.voiceDetail))
  // The same made-up shot at every step, so the only thing that changes is how much is said.
  const exampleLine = pickSpeechLine(SAMPLE_PICK, settings.voiceDetail, settings.voiceStyle, 'example', [], settings.voice)

  // "Hear it" plays the real voice or says why not. It never stands in with the browser's robot
  // voice when the companion can speak: that made every voice sound the same (Brian, 22 Dec).
  const tryRun = useRef(0)
  const [trying, setTrying] = useState<CaddieVoice | null>(null)
  const tryVoice = async (voice: Exclude<CaddieVoice, 'off'>) => {
    const run = tryRun.current + 1
    tryRun.current = run
    const label = VOICE_CHOICES.find((choice) => choice.id === voice)?.label ?? 'This'
    const line = pickSpeechLine(SAMPLE_PICK, settings.voiceDetail, settings.voiceStyle, String(Date.now()), [], settings.voice)
    if (companionSpeaks !== true) {
      await sayLine(line, voice, false, settings.voiceSpeed)
      setTried('That was your browser\u2019s stand-in voice, so every choice sounds the same. The real voices play through the Looper companion on your sim PC: update it, then reload this page.')
      return
    }
    setTrying(voice)
    // The first use of a voice downloads it (about 60 MB): keep asking until it plays, up to 4 minutes.
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const status = await askCompanionToSpeak(line, voice, settings.voiceSpeed)
      if (tryRun.current !== run) return
      if (status === 'speaking') { setTried(null); setTrying(null); return }
      if (status !== 'downloading') {
        setTried(status === 'unavailable'
          ? 'The companion on this PC can\u2019t play voices. Reinstall the newest companion.'
          : 'The companion didn\u2019t answer. Check it\u2019s running on this PC, then try again.')
        setTrying(null)
        return
      }
      setTried(`Downloading the ${label} voice to this PC. It takes about a minute, once. It will play by itself when it\u2019s ready.`)
      await new Promise((resolve) => window.setTimeout(resolve, 3000))
      if (tryRun.current !== run) return
    }
    setTried(`The ${label} voice is still downloading. Check this PC is online, then press Hear it again.`)
    setTrying(null)
  }

  return (
    <main className="faq-page settings-page">
      <div className="faq-shell settings-shell">
        <header className="faq-header settings-header">
          <a aria-label="Go to Looper home" href="/looper"><img alt="The Looper" src={looperLogoWhite} /></a>
          <div>
            <h1 className="settings-title">Settings</h1>
            <p className="settings-lead">For Live Caddie. Saved on this browser as you pick.</p>
          </div>
          {/* The way back is at the top, not under everything (Brian, 22 Dec). Opened from Live Caddie,
              this is a second tab and Live Caddie is still open in the first: a link back would open it
              twice (a tester, 22 Dec: two tabs, every line said twice), so there it closes this tab. */}
          <div className="settings-back">
            {fromLiveCaddie ? (
              <>
                <button className="settings-done" onClick={closeTab} type="button">Done: back to Live Caddie</button>
                {cantClose ? <span className="settings-hint">Live Caddie is still open in your other tab. You can close this one.</span> : null}
              </>
            ) : (
              <a className="settings-done" href={backHref}>← Back to {backTo.label}</a>
            )}
          </div>
        </header>

        <div className="settings-grid">

        <section className="settings-section" aria-labelledby="settings-view">
          <h2 id="settings-view">Card view</h2>
          <p className="settings-note">How Live Caddie&rsquo;s card opens. You can still switch on the card during a round.</p>
          <div className="settings-choices settings-choices-across" role="radiogroup" aria-labelledby="settings-view">
            {CARD_VIEWS.map((choice) => (
              <button type="button" role="radio" key={choice.id} aria-checked={cardView === choice.id}
                className="settings-choice" onClick={() => { saveCardView(choice.id); setCardView(choice.id) }}>
                <strong>{choice.label}</strong><small>{choice.note}</small>
              </button>
            ))}
          </div>
        </section>

        {/* Voice shows only where the companion on this PC can speak (the test build, for now). Everyone
            else would get the browser's stand-in voice, which Brian called "pure robot" (22 Dec), and the
            voice build isn't out to all players yet. */}
        {companionSpeaks === true ? (
        <section className="settings-section settings-section-wide" aria-labelledby="settings-voice">
          {/* Brian, 22 Dec: a big Experimental tag on everything voice. */}
          <h2 id="settings-voice">Voice <span className="settings-experimental">Experimental</span></h2>
          <p className="settings-beta">These features are limited to beta testers for now.</p>
          <p className="settings-note">
            Looper says its pick once, when it&rsquo;s your shot. Still being tested: the voices, what they say and how
            they sound may change.
          </p>
          <div className="settings-voice-grid">
          <div>
          <h3>Voice</h3>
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
                  {trying === choice.id ? 'Getting it…' : '▶ Hear it'}
                </button>
              </div>
            ))}
          </div>
          {tried ? <p className="settings-hint" role="status">{tried}</p> : null}
          </div>
          {settings.voice !== 'off' ? (
            <>
              <div>
              <h3>Style</h3>
              <div className="settings-choices" role="radiogroup" aria-label="Voice style">
                {STYLE_CHOICES.map((choice) => (
                  <button type="button" role="radio" key={choice.id} aria-checked={settings.voiceStyle === choice.id}
                    className="settings-choice" onClick={() => update({ voiceStyle: choice.id })}>
                    <strong>{choice.label}</strong><small>{choice.note}</small>
                  </button>
                ))}
              </div>
              <h3>Speed</h3>
              <div className="settings-choices settings-choices-row" role="radiogroup" aria-label="How fast it talks">
                {VOICE_SPEEDS.map((choice) => (
                  <button type="button" role="radio" key={choice.id} aria-checked={settings.voiceSpeed === choice.id}
                    className="settings-choice" onClick={() => update({ voiceSpeed: choice.id })}>
                    <strong>{choice.label}</strong>
                  </button>
                ))}
              </div>
              </div>
              <div>
              <h3 id="settings-detail">How much it explains</h3>
              <div className="settings-slider">
                <input type="range" min={0} max={VOICE_DETAIL_STEPS.length - 1} step={1} value={detailIndex}
                  aria-labelledby="settings-detail" aria-valuetext={VOICE_DETAIL_STEPS[detailIndex].label}
                  onChange={(event) => update({ voiceDetail: VOICE_DETAIL_STEPS[Number(event.target.value)].id })} />
                <div className="settings-slider-ends" aria-hidden="true"><span>Less</span><span>More</span></div>
                <strong>{VOICE_DETAIL_STEPS[detailIndex].label}</strong>
                <p className="settings-example">&ldquo;{exampleLine}&rdquo;</p>
              </div>
              </div>
            </>
          ) : null}
          </div>
          <p className="settings-hint">
            {companionSpeaks == null
              ? 'Checking the companion…'
              : companionSpeaks
                ? 'The companion on this PC speaks. Each voice downloads once (about 60 MB) the first time you use it.'
                : 'Your browser’s voice for now. The companion’s voices come in a coming update.'}
          </p>
        </section>
        ) : companionSpeaks === false ? (
        // Brian, 22 Dec: say it plainly, so nobody thinks they have the voice and can't find it.
        <section className="settings-section settings-section-wide" aria-labelledby="settings-voice">
          <h2 id="settings-voice">Voice <span className="settings-experimental">Experimental</span></h2>
          <p className="settings-beta">
            These features are limited to beta testers for now. Email{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> if you&rsquo;d like to try it.
          </p>
          <p className="settings-note">Looper says its pick out loud, once, when it&rsquo;s your shot.</p>
        </section>
        ) : null}

        <section className="settings-section" aria-labelledby="settings-aim">
          <h2 id="settings-aim">Aim for me</h2>
          <p className="settings-note">Looper clicks the GSPro or Muni minimap to line up its aim.</p>
          <div className="settings-choices settings-choices-across" role="radiogroup" aria-labelledby="settings-aim">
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

        </div>

        <p className="settings-note">
          Looper listens too: <a href="/faq#voice" rel="noopener" target="_blank">everything you can say to it</a>.
        </p>
      </div>
    </main>
  )
}
