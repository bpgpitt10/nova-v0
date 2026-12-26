import { useEffect, useRef, type ReactNode } from 'react'
import { COMPANION_DOWNLOAD_URL, COMPANION_RELEASES_PAGE, VOICE_MIN_RELEASE, compareReleases, isWindowsBrowser } from '../lib/companionRelease'
import { useCompanionPresence } from '../lib/useCompanionPresence'
import { MUNI_TEST_EMAIL } from '../muni/muniTestNotice'
import talkScene from '../assets/Backgrounds/launch-talk.webp'
import turnScene from '../assets/Backgrounds/launch-turn.webp'
import practiceScene from '../assets/Backgrounds/launch-practice.webp'
import muniScene from '../assets/Backgrounds/launch-muni.webp'
import './LaunchNotice.css'

/** One feature: a piece of Looper as it really looks, then what it is and where to find it. */
function Feature({ scene, show, title, children, href, link }: Readonly<{
  scene: string; show: ReactNode; title: string; children: ReactNode; href: string; link: string
}>) {
  return (
    <article className="launch__feature">
      <div className="launch__show" aria-hidden="true" style={{ backgroundImage: `url(${scene})` }}>{show}</div>
      <div className="launch__words">
        <h3>{title}</h3>
        <p>{children}</p>
        <a href={href}>{link}</a>
      </div>
    </article>
  )
}

const MuniShow = () => (
  <div className="launch-sims">
    <span>GSPro</span>
    <span className="is-on">Muni Golf</span>
  </div>
)

/** A ball dropped short of the green, its flight, and GSPro's tag over the pin. */
const PracticeShow = () => (
  <svg className="launch-hole" viewBox="0 0 490 148" preserveAspectRatio="xMidYMid slice">
    <path d="M232 124 Q222 22 180 64" fill="none" stroke="#ffffff" strokeWidth="2.5" strokeDasharray="1 8" strokeLinecap="round" />
    <circle cx="232" cy="130" r="6" fill="#ffffff" />
    <path d="M165 50 l6 10 l6 -10z" fill="#ffffff" />
    <rect x="141" y="13" width="60" height="38" rx="4" fill="#0e1710" stroke="#ffffff" strokeWidth="3" />
    <text x="171" y="40" textAnchor="middle" fill="#ffffff" fontSize="22" fontWeight="700">65</text>
  </svg>
)

/** What the caddie says, and where to turn it on: Settings sits under the account name (Brian, 26 Dec). */
const TalkShow = () => (
  <div className="launch-talk">
    <div className="launch-talk__caddie">
      <p>&ldquo;Seven iron. One fifty-two to the pin. Do try to hit the green this time.&rdquo;</p>
      <span className="launch-talk__club"><b>7i</b> locked in and aimed</span>
    </div>
    <div className="launch-talk__menu">
      <span>Your name <i>▾</i></span>
      <b>Settings</b>
      <span>Log out</span>
    </div>
  </div>
)

const TurnShow = () => (
  <div className="launch-turn">
    <span className="is-up">You</span>
    <span className="is-linked">Sam</span>
    <span>Mike</span>
  </div>
)

/**
 * The launch pop-up: four big things, all in view at once (lib/launchNotice). Each shows the real thing a
 * player will meet, not an icon for it.
 */
export default function LaunchNotice({ onClose }: Readonly<{ onClose: () => void }>) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    panel.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { onClose(); return }
      if (event.key !== 'Tab' || !panel.current) return
      // Tab stays in the pop-up while it's open.
      const stops = [...panel.current.querySelectorAll<HTMLElement>('a[href], button')]
      const first = stops[0]
      const last = stops[stops.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); before?.focus?.({ preventScroll: true }) }
  }, [onClose])

  const companion = useCompanionPresence()
  const upToDate = companion.release != null && compareReleases(companion.release, VOICE_MIN_RELEASE) >= 0

  return (
    <div className="launch-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section ref={panel} tabIndex={-1} className="launch" role="dialog" aria-modal="true" aria-labelledby="launch-title">
        <header className="launch__head">
          <h2 id="launch-title">Four big things are new</h2>
          <p>All four are experimental, so tell us when something looks off: <a href={`mailto:${MUNI_TEST_EMAIL}`}>{MUNI_TEST_EMAIL}</a></p>
          <button type="button" className="launch__close" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3 13 13 M13 3 3 13" /></svg>
          </button>
        </header>

        {/* A link counts as having seen it: the pop-up doesn't come back over the page it leads to. */}
        <div className="launch__features" onClick={(event) => { if ((event.target as HTMLElement).closest('a')) onClose() }}>
          <Feature scene={talkScene} show={<TalkShow />} title="A caddie that talks, and locks in the club"
            href="/settings?from=%2Flooper" link="Open Settings">
            Hear every pick out loud, plain or cheeky. Looper can also lock in its club and aim every shot for you. Turn them on in <strong>Settings, under your account name</strong> at the top right.
          </Feature>
          <Feature scene={turnScene} show={<TurnShow />} title="Play with friends on one sim" href="/round-setup" link="Start a round together">
            Add everyone on Start a Round and Looper follows whose turn it is. Friends with their own Looper get picks from their own bag. Online play isn&apos;t supported.
          </Feature>
          <Feature scene={practiceScene} show={<PracticeShow />} title="Practice on the course" href="/round-setup?practice=1" link="Practice on the course">
            Drop a ball anywhere in GSPro&apos;s On Course Practice and get a real pick for that shot. Nothing goes to Rounds.
          </Feature>
          <Feature scene={muniScene} show={<MuniShow />} title="Looper works beside Muni Golf" href="/faq#muni" link="Set up Muni Golf">
            Live Caddie, the Practice Range and your rounds, the same way they work beside GSPro.
          </Feature>
        </div>

        <footer className="launch__foot">
          <p>
            {upToDate ? 'Your Looper Companion is up to date, so everything here is ready.' : (
              <>The voice and on-course practice need Looper Companion {VOICE_MIN_RELEASE}.{' '}
                <a href={isWindowsBrowser() ? COMPANION_DOWNLOAD_URL : COMPANION_RELEASES_PAGE}>{isWindowsBrowser() ? 'Download it' : 'Get it on your sim PC'}</a></>
            )}
          </p>
          <button type="button" className="launch__done" onClick={onClose}>Got it</button>
        </footer>
      </section>
    </div>
  )
}
