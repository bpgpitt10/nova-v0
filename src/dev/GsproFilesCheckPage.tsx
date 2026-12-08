import { useState } from 'react'
import { describeGsproDatabase } from '../adapters/browserGsproAccess'
import { loadCompanionGsproDirectoryHandle } from '../adapters/companionGsproFiles'

/** Lines in GSPro's logs that might say how a hole was scored. */

/**
 * /dev/gspro-files: run on the sim PC to see what GSPro's own files hold (7 Dec: where GSPro
 * keeps the concede score and each hole's score). Everything is read through the companion on
 * this PC and shown on screen; nothing is sent anywhere. Copy the text and paste it into chat.
 */
export default function GsproFilesCheckPage() {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const run = async () => {
    setBusy(true)
    setCopied(false)
    const out: string[] = []
    try {
      const folder = await loadCompanionGsproDirectoryHandle()
      if (!folder) {
        setText("The Looper Companion isn't answering on this PC. Open this page on the GSPro PC with the companion running.")
        return
      }
      try {
        // Second pass (7 Dec): only the tables that could hold a score or a setting, with the settings in full.
        out.push(await describeGsproDatabase(folder, { only: ['Settings', 'StateSettings', 'GhostRoundDBWrapper', 'PlayerGSPHCv1', 'Round'], fullColumns: ['Game', 'Graphics', 'Players'] }))
      } catch (error) {
        out.push(`GSPro.db could not be read: ${error instanceof Error ? error.message : String(error)}`)
      }
      for (const name of ['Player.log', 'output_log.txt']) {
        try {
          const file = await (await folder.getFileHandle(name)).getFile()
          const lines = (await file.text()).split(/\r?\n/)
          // The newest scoring lines with the two lines either side, so a concede shows what came with it.
          const keep = new Set<number>()
          lines.forEach((line, index) => {
            if (/concede|previous score|holedout|hole ?out|strokes:|max ?score|gimme (?!white|blue|red)/i.test(line) && !/missing!/.test(line)) {
              for (let at = Math.max(0, index - 2); at <= Math.min(lines.length - 1, index + 2); at += 1) keep.add(at)
            }
          })
          const shown = [...keep].sort((a, b) => a - b).slice(-160)
          out.push('', `${name}: ${file.size} bytes, ${lines.length} lines, ${shown.length} shown`)
          let last = -1
          for (const at of shown) {
            if (last >= 0 && at !== last + 1) out.push('  …')
            out.push(`  ${at + 1}: ${lines[at].slice(0, 260)}`)
            last = at
          }
        } catch (error) {
          out.push('', `${name} could not be read: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      setText(out.join('\n'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main style={{ maxWidth: 1100, margin: '0 auto', padding: 24, color: '#e8efe6', fontFamily: 'Inter, system-ui, sans-serif' }}>
      <h1 style={{ fontSize: 22 }}>GSPro files check</h1>
      <p style={{ color: '#a9b8a6' }}>
        Run this on the GSPro PC. It lists what GSPro&apos;s database and logs hold, on this screen only. Then copy the text and paste it into chat.
      </p>
      <p style={{ display: 'flex', gap: 12 }}>
        <button disabled={busy} onClick={() => void run()} style={{ padding: '10px 18px', fontSize: 16 }} type="button">
          {busy ? 'Reading…' : 'Check the files'}
        </button>
        {text ? (
          <button
            onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
            style={{ padding: '10px 18px', fontSize: 16 }}
            type="button"
          >
            {copied ? 'Copied' : 'Copy the text'}
          </button>
        ) : null}
      </p>
      {text ? (
        <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 12, lineHeight: 1.45, background: 'rgba(0,0,0,0.35)', padding: 16, borderRadius: 8 }}>{text}</pre>
      ) : null}
    </main>
  )
}
