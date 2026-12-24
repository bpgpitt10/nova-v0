import { multiplayerOn } from '../lib/experiments'
import { MUNI_TEST_EMAIL } from '../muni/muniTestNotice'
import { LooperNoticeModal } from './LooperNoticeModal'

/** What's new, once per browser (lib/whatsNew.ts), a line or two each. */
export default function WhatsNewNotice({ onClose }: Readonly<{ onClose: () => void }>) {
  return (
    <LooperNoticeModal title="New in Looper" onClose={onClose}>
      {/* Only where multiplayer is switched on (lib/experiments). */}
      {multiplayerOn() ? <p>
        <strong>Play with others on one sim</strong> <span className="looper-tag-experimental">Experimental</span><br />
        Add everyone on Start a Round. Looper follows whose turn it is, and a linked player gets picks from their own bag.
      </p> : null}
      <p>
        <strong>Looper can talk</strong> <span className="looper-tag-experimental">Experimental</span><br />
        It says its pick out loud when it&apos;s your shot. Choose a voice, and just the facts or cheeky, in <a href="/settings?from=live-caddie" rel="noopener" target="_blank">Settings</a>.
      </p>
      <p>
        <strong>Aim for me: Every shot</strong><br />
        Looper can lock in its pick and aim it with no tap. It stays off unless you turn it on in Settings.
      </p>
      <p>
        <strong>Better putt reads</strong><br />
        Lengths are in feet and inches, and the rise or fall now matches GSPro&apos;s green.
      </p>
      <p>
        <strong>New voice commands</strong><br />
        Say &ldquo;Looper, disarm&rdquo; to let go of the club, or &ldquo;Looper, reset aim&rdquo; to go back to GSPro&apos;s own line. 
      </p>
      <p className="looper-notice__aside">
        The voice and the new commands need Looper Companion 1.4.0.{' '}
        {multiplayerOn() ? 'Multiplayer is still being tested. ' : ''}If something looks wrong, email <a href={`mailto:${MUNI_TEST_EMAIL}`}>{MUNI_TEST_EMAIL}</a>. A screenshot helps.
      </p>
    </LooperNoticeModal>
  )
}
