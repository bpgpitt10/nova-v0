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
        <strong>Aim for me: Every shot</strong><br />
        Looper locks in its pick and aims it in GSPro, with no tap. Turn it on in <a href="/settings">Settings</a>.
      </p>
      <p>
        <strong>Better putt reads</strong><br />
        Lengths are in feet and inches, and the rise or fall now matches GSPro&apos;s green.
      </p>
      <p>
        <strong>New voice commands</strong><br />
        Say &ldquo;Looper, disarm&rdquo; to let go of the club, or &ldquo;Looper, reset aim&rdquo; to go back to GSPro&apos;s own line. They need the newest Looper Companion.
      </p>
      <p className="looper-notice__aside">
        {multiplayerOn() ? 'Multiplayer is still being tested. ' : ''}If something looks wrong, email <a href={`mailto:${MUNI_TEST_EMAIL}`}>{MUNI_TEST_EMAIL}</a>. A screenshot helps.
      </p>
    </LooperNoticeModal>
  )
}
