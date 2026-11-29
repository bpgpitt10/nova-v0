import { useEffect, useRef, type ReactNode } from 'react'
import './LooperNoticeModal.css'

/**
 * One calm pop-up for the heads-ups that matter once: the unsigned installer, the beta labs, a course
 * with less than a full map (Brian, 28 Nov). Escape, the button or the backdrop closes it.
 */
export function LooperNoticeModal({ title, children, onClose, action = 'Got it', tone = 'default' }: Readonly<{
  title: string
  children: ReactNode
  onClose: () => void
  action?: string
  tone?: 'default' | 'beta' | 'basic'
}>) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    button.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="looper-notice-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className={`looper-notice is-${tone}`} role="dialog" aria-modal="true" aria-labelledby="looper-notice-title">
        <h2 id="looper-notice-title">{title}</h2>
        <div className="looper-notice__body">{children}</div>
        <button ref={button} type="button" className="looper-notice__ok" onClick={onClose}>{action}</button>
      </section>
    </div>
  )
}
