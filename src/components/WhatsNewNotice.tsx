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
        <strong>On-course practice</strong> <span className="looper-tag-experimental">Experimental</span><br />
        Practice any shot on the course beside GSPro, with the caddie. It&apos;s under Practice on the front page, and nothing goes to Rounds.
      </p>
      <p>
        <strong>Looper can talk</strong> <span className="looper-tag-experimental">Experimental</span><br />
        It says its pick out loud when it&apos;s your shot. Choose a voice, and just the facts or cheeky, in <a href="/settings?from=live-caddie" rel="noopener" target="_blank">Settings</a>.
      </p>
      <p>
        <strong>New voice commands</strong><br />
        &ldquo;Looper, disarm&rdquo; lets go of the club. &ldquo;Looper, reset aim&rdquo; goes back to GSPro&apos;s own line. In practice, &ldquo;Looper, refresh&rdquo; reads the yardage again. On the range, say a club to switch, or &ldquo;delete&rdquo;, &ldquo;perfect&rdquo; or &ldquo;mishit&rdquo;.
      </p>
      <p className="looper-notice__aside">
        All but multiplayer need Looper Companion 1.4.0.{' '}
        {multiplayerOn() ? 'Multiplayer is still being tested. ' : ''}If something looks wrong, email <a href={`mailto:${MUNI_TEST_EMAIL}`}>{MUNI_TEST_EMAIL}</a>. A screenshot helps.
      </p>
    </LooperNoticeModal>
  )
}
