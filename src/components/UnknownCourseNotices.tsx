import { useState } from 'react'
import { LooperNoticeModal } from './LooperNoticeModal'

/** The two unknown-course pop-ups (see UnknownCoursePrompt), on their own so the preview page stays light. */
export function AskNotice({ gsproName, courseName, saveFailed, onYes, onNo }: Readonly<{
  gsproName: string; courseName: string; saveFailed: boolean; onYes: () => void; onNo: () => void
}>) {
  return (
    <LooperNoticeModal title={`Is this ${courseName}?`} action="Yes, same course" cancel="No, different course" onAction={onYes} onClose={onNo}>
      <p>GSPro is on <strong>{gsproName}</strong>.</p>
      <p><small>
        This appears to be a version of {courseName} that The Looper has not yet registered. Please help other
        players by confirming it&rsquo;s the same course.
      </small></p>
      {saveFailed ? <p><small>That didn&rsquo;t save. Check your connection and tap Yes again.</small></p> : null}
    </LooperNoticeModal>
  )
}

export function MissingNotice({ gsproName, selectedName, onClose }: Readonly<{ gsproName: string; selectedName: string | null; onClose: () => void }>) {
  return (
    <LooperNoticeModal
      title="The Looper doesn&rsquo;t have this course yet"
      action="Load this course"
      cancel="Not now"
      onAction={() => { onClose(); window.location.assign('/courses') }}
      onClose={onClose}
    >
      <p>GSPro is on <strong>{gsproName}</strong>.</p>
      <p>
        {selectedName
          ? `Live Caddie is set to ${selectedName}, so its picks won't fit the course you're playing.`
          : 'Live Caddie needs the course loaded before it can give you picks.'}
      </p>
      <p><small>Loading a course takes about 10 minutes. You only do it once, and it&rsquo;s there for every player after you.</small></p>
    </LooperNoticeModal>
  )
}

/**
 * /dev/unknown-course: both pop-ups with made-up names, to look at from any computer or phone
 * (no account, nothing saved). `?case=missing` shows the one for a course The Looper doesn't have.
 */
export function UnknownCoursePreview() {
  const missing = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('case') === 'missing'
  const [answer, setAnswer] = useState<string | null>(null)
  return (
    <main style={{ minHeight: '100vh', padding: 24, background: '#0f1a14', color: '#ffffff', fontFamily: 'system-ui, sans-serif' }}>
      <h1 style={{ fontSize: 20 }}>Unknown course pop-up (preview, made-up course)</h1>
      <p><a style={{ color: '#e8c547' }} href={missing ? '/dev/unknown-course' : '/dev/unknown-course?case=missing'}>
        Show the {missing ? '"Is this FarmLinks?" question' : 'one for a course The Looper doesn\'t have'}
      </a></p>
      {answer ? <p>You tapped: <strong>{answer}</strong>. <button type="button" onClick={() => setAnswer(null)}>Show it again</button></p> : null}
      {answer ? null : missing
        ? <MissingNotice gsproName="Vallda Golf and Country Club" selectedName="FarmLinks Golf Course at Pursell Farms" onClose={() => setAnswer('closed')} />
        : <AskNotice gsproName="Farmlinks Golf Club HD" courseName="FarmLinks Golf Course at Pursell Farms" saveFailed={false}
            onYes={() => setAnswer('Yes, same course')} onNo={() => setAnswer('No, different course')} />}
    </main>
  )
}
