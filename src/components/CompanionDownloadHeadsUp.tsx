import { useEffect, useState } from 'react'
import { COMPANION_DOWNLOAD_URL } from '../lib/companionRelease'
import { LooperNoticeModal } from './LooperNoticeModal'

/**
 * The moment the installer download starts, say plainly what Windows will do and why (Brian, 28 Nov:
 * "I think we lost some people in that process"). Any link to the installer, anywhere on the site,
 * opens it; the download itself goes ahead untouched.
 */
export function CompanionDownloadHeadsUp() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a')
      if (link && link.href === COMPANION_DOWNLOAD_URL) setOpen(true)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])
  if (!open) return null
  return (
    <LooperNoticeModal title="Your download is starting" onClose={() => setOpen(false)}>
      <p>Windows will warn you about it. That's expected, and here's how to get past it:</p>
      <ol>
        <li>If your browser says the file <strong>isn't commonly downloaded</strong>, choose <strong>Keep</strong>.</li>
        <li>Run <strong>LooperCompanionSetup.exe</strong>. When Windows says <strong>“Windows protected your PC”</strong>, click <strong>More info</strong>, then <strong>Run anyway</strong>.</li>
        <li>Come back to this page. If the browser asks to connect to devices on your local network, choose <strong>Allow</strong>.</li>
      </ol>
      <p className="looper-notice__why">
        <strong>Why the warning?</strong> Windows trusts apps whose makers buy a code-signing certificate, which costs
        a few hundred dollars a year. The Looper is a free beta I build on my own, and I haven't bought one yet.
        The installer is the same either way: a small app that runs next to GSPro on this PC to read your shots.
      </p>
    </LooperNoticeModal>
  )
}
