import { useCallback, useEffect, useRef, useState } from 'react'
import RackMarker from '../clubRack/RackMarker'
import { RACK_CLUBS, clubName } from '../clubRack/rackClubs'
import { RackWatcher, workingSize, type RackMark, type RackStep, type RgbaFrame } from '../clubRack/rackDetector'
import './ClubRackPage.css'

/**
 * /dev/club-rack: a phone on a tripod over the club rack, calling out which club was pulled.
 *
 * A test page. No account, nothing is uploaded, and it isn't connected to Live Caddie: the pictures
 * stay on the phone unless the player shares the test log. The matching is in clubRack/rackDetector.ts.
 */

type Setup = { photo: string; width: number; height: number; marks: RackMark[]; facing: Facing }
type Facing = 'user' | 'environment'
type LogEntry = { n: number; at: string; club: string; what: 'out' | 'back' | 'missed'; guess?: boolean; score?: number; wrong?: boolean; picture: string }

const SETUP_KEY = 'looper.club-rack.setup'
const FRAME_MS = 200

const savedSetup = (): Setup | null => {
  try {
    const s = JSON.parse(window.localStorage.getItem(SETUP_KEY) || 'null') as Setup | null
    return s?.photo && s.marks?.length ? s : null
  } catch { return null }
}

const say = (text: string) => {
  try {
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text))
  } catch { /* no voice on this phone: the screen still says it */ }
}

const loadFrame = (photo: string, width: number, height: number) => new Promise<RgbaFrame>((resolve, reject) => {
  const img = new Image()
  img.onload = () => {
    const c = document.createElement('canvas')
    c.width = width; c.height = height
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.drawImage(img, 0, 0, width, height)
    resolve(g.getImageData(0, 0, width, height))
  }
  img.onerror = () => reject(new Error('The setup photo could not be opened.'))
  img.src = photo
})

const cameraProblem = (error: unknown): string => {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError') return 'The browser blocked the camera. Allow it for this site in your browser settings, then try again.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device.'
  if (name === 'NotReadableError') return 'Another app is using the camera. Close it, then try again.'
  return 'The camera did not start. Reload the page and try again.'
}

export default function ClubRackPage() {
  const [stage, setStage] = useState<'start' | 'aim' | 'mark' | 'watch'>('start')
  const [facing, setFacing] = useState<Facing>('user')
  const [setup, setSetup] = useState<Setup | null>(null)
  const [last] = useState(savedSetup)
  const [selected, setSelected] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [found, setFound] = useState<{ seen: string[]; missing: string[] } | null>(null)
  const [step, setStep] = useState<RackStep | null>(null)
  const [shapes, setShapes] = useState<ReturnType<RackWatcher['outlines']>>([])
  const [size, setSize] = useState({ width: 9, height: 16 })
  const [log, setLog] = useState<LogEntry[]>([])
  const [voice, setVoice] = useState(true)

  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const watcher = useRef<RackWatcher | null>(null)
  const wake = useRef<WakeLockSentinel | null>(null)
  const pulls = useRef<string[]>([])
  const voiceOn = useRef(true)
  const fromFile = useRef(false)

  const stopCamera = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
  }, [])

  const openCamera = useCallback(async (which: Facing) => {
    stopCamera()
    setProblem(null)
    fromFile.current = false
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera api')
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: which, width: { ideal: 1920 }, height: { ideal: 1080 } },
      })
      stream.current = s
      const v = video.current!
      v.src = ''
      v.srcObject = s
      await v.play()
      return true
    } catch (error) {
      setProblem(cameraProblem(error))
      return false
    }
  }, [stopCamera])

  const openFile = async (file: File) => {
    stopCamera()
    setProblem(null)
    fromFile.current = true
    const v = video.current!
    v.srcObject = null
    v.src = URL.createObjectURL(file)
    v.loop = false
    v.onloadeddata = () => { v.currentTime = 0.01; setStage('aim') }
    v.onerror = () => setProblem('This browser cannot play that video. Try an MP4.')
    v.load()
  }

  const holdScreen = useCallback(async () => {
    try { wake.current = await navigator.wakeLock?.request('screen') } catch { /* the phone may sleep; the page says to keep it plugged in */ }
  }, [])

  /** The camera's current picture at working size, or null while it has none. */
  const grab = useCallback((): ImageData | null => {
    const v = video.current
    if (!v || !v.videoWidth || v.readyState < 2) return null
    const want = workingSize(v.videoWidth, v.videoHeight)
    const c = canvas.current ?? (canvas.current = document.createElement('canvas'))
    if (c.width !== want.width || c.height !== want.height) { c.width = want.width; c.height = want.height }
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.imageSmoothingQuality = 'high'
    g.drawImage(v, 0, 0, want.width, want.height)
    return g.getImageData(0, 0, want.width, want.height)
  }, [])

  const picture = (width: number, quality: number) => {
    const c = canvas.current!
    const small = document.createElement('canvas')
    small.width = Math.min(width, c.width)
    small.height = Math.round(small.width * c.height / c.width)
    small.getContext('2d')!.drawImage(c, 0, 0, small.width, small.height)
    return small.toDataURL('image/jpeg', quality)
  }

  // Leaving the page closes the camera.
  useEffect(() => () => { stopCamera(); void wake.current?.release() }, [stopCamera])
  useEffect(() => { voiceOn.current = voice }, [voice])

  // iPhones drop the camera and the screen lock when the page is put away.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== 'visible' || fromFile.current || stage === 'start') return
      void holdScreen()
      if (stream.current?.getVideoTracks()[0]?.readyState !== 'live') void openCamera(facing)
      else void video.current?.play()
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [stage, facing, holdScreen, openCamera])

  const begin = async (which: Facing) => {
    setFacing(which)
    if (await openCamera(which)) { setStage('aim'); void holdScreen() }
  }

  /** Count down so the hand is off the phone, then run. */
  const after = (seconds: number, run: () => void) => {
    setCountdown(seconds)
    let left = seconds
    const tick = window.setInterval(() => {
      left -= 1
      setCountdown(left > 0 ? left : null)
      if (left <= 0) { window.clearInterval(tick); run() }
    }, 1000)
  }

  const takePhoto = () => {
    const run = () => {
      const frame = grab()
      if (!frame) { setProblem('The camera has no picture yet. Try again in a second.'); return }
      setSetup({ photo: picture(4000, 0.92), width: frame.width, height: frame.height, marks: [], facing })
      setSelected('Driver')
      setStage('mark')
    }
    if (fromFile.current) run()
    else after(3, run)
  }

  const setMark = (mark: RackMark) => setSetup((s) => {
    if (!s) return s
    const old = s.marks.find((m) => m.id === mark.id)
    return { ...s, marks: [...s.marks.filter((m) => m.id !== mark.id), { ...mark, hidden: old?.hidden }] }
  })
  const changeMark = (id: string, change: (m: RackMark) => RackMark) =>
    setSetup((s) => s && { ...s, marks: s.marks.map((m) => (m.id === id ? change(m) : m)) })

  const startWatching = (use: Setup) => {
    // Phones only let a page talk after a tap, so this is the moment to ask for the voice.
    if (voice) say('Looper is getting ready')
    setProblem(null)
    try { window.localStorage.setItem(SETUP_KEY, JSON.stringify(use)) } catch { /* full or private: it just won't be remembered */ }
    after(fromFile.current ? 1 : 4, () => {
      void loadFrame(use.photo, use.width, use.height).then((ref) => {
        const w = new RackWatcher(ref, use.marks)
        const now = grab()
        if (!now) { setProblem('The camera has no picture. Open it again.'); return }
        const r = w.locate(now)
        setSize({ width: now.width, height: now.height })
        setFound(r)
        if (!r.found) {
          setProblem('Looper can’t match this view to the setup photo. Point the phone the way it was, or take a new photo.')
          if (voiceOn.current) say('I can’t see the rack the way it was')
          return
        }
        if (voiceOn.current) say(r.missing.length ? `Watching. I can’t see the ${r.missing.map(clubName).join(', ')}` : `Watching ${use.marks.length} clubs`)
        pulls.current = []
        watcher.current = w
        setLog([])
        setStep(null)
        setStage('watch')
        if (fromFile.current) void video.current?.play()
      }).catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
    })
  }

  const addLog = useCallback((entry: Omit<LogEntry, 'n' | 'at' | 'picture'>) => {
    const at = fromFile.current ? `${(video.current?.currentTime ?? 0).toFixed(1)}s` : new Date().toLocaleTimeString()
    const shot = picture(360, 0.6)
    setLog((l) => [{ ...entry, n: l.length + 1, at, picture: shot }, ...l])
  }, [])

  useEffect(() => {
    if (stage !== 'watch') return
    let timer = 0
    let wasLost = false
    const run = () => {
      const began = performance.now()
      const w = watcher.current
      const v = video.current
      const frame = w && !(v?.ended || v?.paused) ? grab() : null
      if (w && frame) {
        const s = w.step(frame, began)
        for (const e of s.events) {
          pulls.current = pulls.current.filter((id) => id !== e.id)
          if (e.kind === 'out') pulls.current.push(e.id)
          addLog({ club: e.id, what: e.kind, guess: e.guess, score: e.score })
          if (voiceOn.current) say(e.kind === 'out' ? `${clubName(e.id)}${e.guess ? ', I think' : ''}` : `${clubName(e.id)} back`)
        }
        if (s.status === 'lost' && !wasLost && voiceOn.current) say('I can’t see the rack')
        wasLost = s.status === 'lost'
        setStep(s)
        setShapes(w.outlines())
        setSize({ width: frame.width, height: frame.height })
      }
      timer = window.setTimeout(run, Math.max(20, FRAME_MS - (performance.now() - began)))
    }
    run()
    return () => window.clearTimeout(timer)
  }, [stage, grab, addLog])

  const markWrong = (entry: LogEntry) => {
    if (!entry.wrong && entry.what !== 'missed') {
      watcher.current?.correct(entry.club)
      pulls.current = pulls.current.filter((id) => id !== entry.club)
      if (entry.what === 'back') pulls.current.push(entry.club)
    }
    setLog((l) => l.map((e) => (e.n === entry.n ? { ...e, wrong: !e.wrong } : e)))
  }

  const shareLog = async () => {
    const body = JSON.stringify({ page: 'club-rack', made: new Date().toISOString(), device: navigator.userAgent, camera: size, setup, log }, null, 1)
    const file = new File([body], 'looper-club-rack-test.json', { type: 'application/json' })
    try {
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file)
    a.download = file.name
    a.click()
  }

  const chosen = setup?.marks.find((m) => m.id === selected) ?? null
  const hidden = setup?.marks.filter((m) => m.hidden) ?? []
  const inHand = step ? pulls.current.filter((id) => step.out.includes(id)).at(-1) ?? null : null
  const guessed = inHand ? log.find((e) => e.club === inHand && e.what === 'out')?.guess : false

  return (
    <main className={`club-rack club-rack--${stage}`}>
      <header>
        <h1>Club rack test</h1>
        {stage === 'start' ? <p>Put your phone where it can see every club head. Looper calls out the club you pull.</p> : null}
      </header>

      {problem ? <p className="club-rack__problem" role="alert">{problem}</p> : null}

      <div className="club-rack__camera" hidden={stage === 'start' || stage === 'mark'} style={{ aspectRatio: stage === 'watch' ? `${size.width} / ${size.height}` : undefined }}>
        <video ref={video} playsInline muted autoPlay />
        {stage === 'watch' ? (
          <svg viewBox={`0 0 ${size.width} ${size.height}`} aria-hidden="true">
            {shapes.map((m) => (
              <ellipse key={m.id} className={m.out ? 'is-out' : ''} cx={m.cx} cy={m.cy} rx={m.a} ry={m.b}
                transform={`rotate(${m.angle * 180 / Math.PI} ${m.cx} ${m.cy})`} strokeDasharray={m.hidden ? '6 5' : undefined} />
            ))}
          </svg>
        ) : null}
        {countdown ? <strong className="club-rack__count">{countdown}</strong> : null}
      </div>

      {stage === 'start' ? (
        <section className="club-rack__body">
          <button type="button" className="is-main" onClick={() => void begin('user')}>Open the front camera</button>
          <button type="button" onClick={() => void begin('environment')}>Use the back camera</button>
          {last ? (
            <button type="button" onClick={() => { setSetup(last); void begin(last.facing) }}>Use my last setup ({last.marks.length} clubs)</button>
          ) : null}
          <ul>
            <li>Pick a spot from the side and above, where no head hides behind another.</li>
            <li>Keep the phone plugged in with this page open.</li>
            <li>Pictures stay on this phone unless you share the test log.</li>
            <li>This is a test. It doesn’t change anything in Live Caddie.</li>
          </ul>
          <label className="club-rack__file">
            Or try it on a video
            <input type="file" accept="video/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) void openFile(f) }} />
          </label>
        </section>
      ) : null}

      {stage === 'aim' ? (
        <section className="club-rack__body">
          {setup ? (
            <>
              <p>Point the phone the way it was for your setup photo, with every club in the rack.</p>
              <button type="button" className="is-main" disabled={countdown !== null} onClick={() => startWatching(setup)}>Start watching</button>
              <button type="button" disabled={countdown !== null} onClick={() => setSetup(null)}>Set up again</button>
            </>
          ) : (
            <>
              <p>Put every club in the rack and get all the heads in view. Looper takes the photo 3 seconds after you tap.</p>
              <button type="button" className="is-main" disabled={countdown !== null} onClick={takePhoto}>Take the setup photo</button>
            </>
          )}
        </section>
      ) : null}

      {stage === 'mark' && setup ? (
        <section className="club-rack__body">
          <p>Pick a club, then drag along its head from end to end. Pinch to zoom.</p>
          <div className="club-rack__chips" role="listbox" aria-label="Clubs">
            {RACK_CLUBS.map((id) => (
              <button key={id} type="button" role="option" aria-selected={selected === id}
                className={setup.marks.some((m) => m.id === id) ? 'is-marked' : ''} onClick={() => setSelected(id)}>{id}</button>
            ))}
          </div>
          <RackMarker photo={setup.photo} width={setup.width} height={setup.height} marks={setup.marks} selected={selected} onMark={setMark} />
          {chosen ? (
            <div className="club-rack__adjust">
              <strong>{chosen.id}</strong>
              <button type="button" onClick={() => changeMark(chosen.id, (m) => ({ ...m, b: Math.max(4, m.b / 1.2) }))}>Thinner</button>
              <button type="button" onClick={() => changeMark(chosen.id, (m) => ({ ...m, b: m.b * 1.2 }))}>Wider</button>
              <button type="button" onClick={() => setSetup({ ...setup, marks: setup.marks.filter((m) => m.id !== chosen.id) })}>Remove</button>
              <label>
                <input type="checkbox" checked={Boolean(chosen.hidden)} onChange={(e) => changeMark(chosen.id, (m) => ({ ...m, hidden: e.target.checked }))} />
                Tucked behind another club
              </label>
            </div>
          ) : null}
          {hidden.length ? (
            <p className="club-rack__note">
              {hidden.length === 1
                ? `Looper will work out the ${clubName(hidden[0].id)}: if you reach in and every other club is still there, that’s the one.`
                : 'Looper can only guess between tucked clubs. Moving one to another slot works better.'}
            </p>
          ) : null}
          <button type="button" className="is-main" disabled={setup.marks.length < 2 || countdown !== null} onClick={() => { setStage('aim'); startWatching(setup) }}>
            {setup.marks.length < 2 ? 'Mark your clubs to start' : `Start watching ${setup.marks.length} clubs`}
          </button>
          <button type="button" onClick={() => { setSetup(null); setStage('aim') }}>Take a new photo</button>
        </section>
      ) : null}

      {stage === 'watch' ? (
        <section className="club-rack__body">
          <div className={`club-rack__call${inHand ? ' is-out' : ''}`} aria-live="polite" data-testid="rack-call">
            <strong>{step?.status === 'lost' ? 'Can’t see the rack' : inHand ?? 'All in'}</strong>
            <span>
              {step?.status === 'lost' ? 'Check where the phone is pointing.'
                : inHand ? `${guessed ? 'Best guess. ' : ''}${step && step.out.length > 1 ? `Also out: ${step.out.filter((id) => id !== inHand).join(', ')}` : 'Out of the rack'}`
                  : step?.status === 'busy' ? 'Waiting for a clear view' : 'Watching'}
            </span>
          </div>
          {found?.missing.length ? <p className="club-rack__note">Not found when it started: {found.missing.join(', ')}. Mark {found.missing.length === 1 ? 'it' : 'them'} again if {found.missing.length === 1 ? 'it’s' : 'they’re'} in the rack.</p> : null}
          <div className="club-rack__row">
            <button type="button" onClick={() => { addLog({ club: '?', what: 'missed' }) }}>It missed a club</button>
            <button type="button" aria-pressed={voice} onClick={() => setVoice(!voice)}>Voice {voice ? 'on' : 'off'}</button>
          </div>
          <div className="club-rack__row">
            <button type="button" onClick={() => void shareLog()} disabled={!log.length}>Share the test log</button>
            <button type="button" onClick={() => { watcher.current = null; setStage(fromFile.current ? 'mark' : 'aim') }}>Stop</button>
          </div>
          <ol className="club-rack__log" data-testid="rack-log">
            {log.map((e) => (
              <li key={e.n} className={e.wrong ? 'is-wrong' : ''}>
                <img src={e.picture} alt="" />
                <span><b>{e.what === 'missed' ? 'Missed a club' : `${e.club} ${e.what}`}</b><small>{e.at}{e.guess ? ' · best guess' : ''}</small></span>
                {e.what === 'missed' ? null : <button type="button" onClick={() => markWrong(e)}>{e.wrong ? 'Marked wrong' : 'Wrong?'}</button>}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </main>
  )
}
