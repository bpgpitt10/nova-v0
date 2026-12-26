import { multiplayerOn } from '../lib/experiments'
import { MUNI_TEST_EMAIL } from '../muni/muniTestNotice'
import { LooperNoticeModal } from './LooperNoticeModal'

/** What's new, once per browser (lib/whatsNew.ts), a line or two each. */
export default function WhatsNewNotice({ onClose }: Readonly<{ onClose: () => void }>) {
  return (
    <LooperNoticeModal title="New in Looper" onClose={onClose}>
      {/* Not in a browser that turned multiplayer off (lib/experiments). */}
      {multiplayerOn() ? <p>
        <strong>Play with others on one sim</strong> <span className="looper-tag-experimental">Experimental</span><br />
        Add everyone on Start a Round. Looper follows whose turn it is, and a linked player gets picks from their own bag. Online play is not supported.
      </p> : null}
      <p>
        <strong>GSPro&apos;s own yards</strong><br />
        On a few courses Looper read a few yards long. It now matches GSPro on every course.
      </p>
      <p>
        <strong>Aim for me: Every shot</strong><br />
        Looper can lock in its pick and aim it in GSPro, with no tap. It stays off unless you turn it on in <a href="/settings?from=live-caddie" rel="noopener" target="_blank">Settings</a>.
      </p>
      <p>
        <strong>Better putt reads</strong><br />
        Lengths are in feet and inches, and the rise or fall now matches GSPro&apos;s green.
      </p>
      <p className="looper-notice__aside">
        {multiplayerOn() ? 'Multiplayer is still being tested. ' : ''}If something looks wrong, email <a href={`mailto:${MUNI_TEST_EMAIL}`}>{MUNI_TEST_EMAIL}</a>. A screenshot helps.
      </p>
    </LooperNoticeModal>
  )
}
