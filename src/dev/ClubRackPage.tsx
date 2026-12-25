import { useCallback, useEffect, useRef, useState } from 'react'
import RackMarker from '../clubRack/RackMarker'
import { RackCapture, croppedPhoto, type Burst } from '../clubRack/rackCapture'
import { ALL_RACK_CLUBS, aClub, clubName, markFromTap, rackClubsFor } from '../clubRack/rackClubs'
import { DETECTOR_VERSION, RackWatcher, workingSize, type RackMark, type RackStep, type RgbaFrame, type SavedSpot, type TeachStep } from '../clubRack/rackDetector'
import type { ShotVerdict } from '../clubRack/shotCheck'
import { openRackLink, type RackCommand, type RackLink, type RackState } from '../clubRack/rackLink'
import { RackUpload, SESSIONS_ASKED, readSharing, setSharing, type Sharing } from '../clubRack/rackShare'
import { BAG_CONFIG_UPDATED_EVENT, getActiveBagClubIds, hasSavedBagConfig } from '../lib/bagConfig'
import './ClubRackPage.css'

/**
 * /rack: a phone on a tripod over the club rack, calling out which club was pulled.
 *
 * A test page for a handful of players. It needs a Looper account and bag (the club buttons are the
 * bag's clubs). It isn't connected to Live Caddie yet. Pictures stay on the phone unless the player
 * says yes to sending snapshots (clubRack/rackShare.ts) or shares the test log themselves.
 * The matching is in clubRack/rackDetector.ts.
 */

type Setup = {
  photo: string; width: number; height: number; marks: RackMark[]; facing: Facing
  /** What Looper learned when each club was pulled once, and which detector learned it. */
  spots?: SavedSpot[]; detector?: string; taught?: boolean
}
type Teaching = NonNullable<RackState['teach']>
/** One run through "pull each club once". */
type Lesson = { use: Setup; again: boolean; queue: string[]; at: number; phase: TeachStep['phase']; asked: number; reachedAt: number | null; nagged: number; tucked: string[] }
type Facing = 'user' | 'environment'
type LogEntry = {
  n: number; at: string; club: string; what: 'out' | 'back' | 'missed'; guess?: boolean; score?: number; wrong?: boolean; picture: string
  outBefore: string[]
  /** The snapshots for this call, kept in memory in case the player sends it. */
  burst?: Burst | null
  sent?: 'sending' | 'yes' | 'failed'
  sentId?: number
  /** What the shot hit with this club said about the call. */
  shot?: ShotVerdict
}

const SETUP_KEY = 'looper.club-rack.setup'
const FRAME_MS = 200
/** A hand went in this long ago and Looper still can't see the club gone: it's hidden behind another. */
const CANT_SEE_MS = 10000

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
  const [stage, setStage] = useState<'start' | 'aim' | 'mark' | 'learn' | 'watch'>('start')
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
  const readBag = () => (hasSavedBagConfig() ? rackClubsFor(getActiveBagClubIds()) : null)
  const [bag, setBag] = useState(readBag)
  // On a phone that has never opened Looper, the bag arrives from the account a moment after sign-in.
  useEffect(() => {
    const again = () => setBag(readBag())
    window.addEventListener(BAG_CONFIG_UPDATED_EVENT, again)
    const soon = window.setTimeout(again, 2500)
    return () => { window.removeEventListener(BAG_CONFIG_UPDATED_EVENT, again); window.clearTimeout(soon) }
  }, [])
  const [allClubs, setAllClubs] = useState(false)
  const [asHidden, setAsHidden] = useState(false)
  const [notHere, setNotHere] = useState<string[]>([])
  const [teach, setTeach] = useState<Teaching | null>(null)
  const [weak, setWeak] = useState<string[]>([])
  const lesson = useRef<Lesson | null>(null)
  // undefined: still asking Looper; null: this player has never been asked.
  const [sharing, setSharingState] = useState<Sharing | null | undefined>(undefined)
  const [shareProblem, setShareProblem] = useState<string | null>(null)

  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const watcher = useRef<RackWatcher | null>(null)
  const wake = useRef<WakeLockSentinel | null>(null)
  const pulls = useRef<string[]>([])
  const voiceOn = useRef(true)
  const fromFile = useRef(false)
  const capture = useRef<RackCapture | null>(null)
  const upload = useRef<RackUpload | null>(null)
  const handUpload = useRef<RackUpload | null>(null)
  const makeUpload = useRef<(byHand: boolean) => RackUpload>(null)
  const counter = useRef(0)
  const lastOut = useRef<string[]>([])
  /** Which of the five sessions this one is, fixed when watching starts. */
  const [sessionNo, setSessionNo] = useState(0)

  useEffect(() => {
    readSharing().then(setSharingState).catch(() => setSharingState(null))
  }, [])

  const answerSharing = async (yes: boolean) => {
    setShareProblem(null)
    try { setSharingState(await setSharing(yes)) } catch (e) { setShareProblem(`Looper could not save that: ${e instanceof Error ? e.message : String(e)}`) }
  }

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
      setSelected(bag?.[0] ?? 'Driver')
      setNotHere([])
      setAsHidden(false)
      setStage('mark')
    }
    if (fromFile.current) run()
    else after(3, run)
  }

  const clubList = allClubs || !bag ? ALL_RACK_CLUBS : bag
  /** The next club without a dot, going down the bag from `from`. */
  const nextClub = (from: string | null, marks: RackMark[], skipped: string[]) => {
    const at = from ? clubList.indexOf(from) : -1
    const order = [...clubList.slice(at + 1), ...clubList.slice(0, at + 1)]
    return order.find((id) => id !== from && !skipped.includes(id) && !marks.some((m) => m.id === id)) ?? null
  }
  const tapClub = (x: number, y: number) => {
    if (!setup || !selected) return
    const marks = [...setup.marks.filter((m) => m.id !== selected), { ...markFromTap(selected, x, y, setup.width), hidden: asHidden || undefined }]
    setSetup({ ...setup, marks, spots: undefined, taught: false })
    setAsHidden(false)
    setSelected(nextClub(selected, marks, notHere))
  }
  const skipMark = () => {
    if (!setup || !selected) return
    const skipped = [...notHere, selected]
    const marks = setup.marks.filter((m) => m.id !== selected)
    setNotHere(skipped)
    setSetup({ ...setup, marks, spots: undefined, taught: false })
    setAsHidden(false)
    setSelected(nextClub(selected, marks, skipped))
  }

  const keep = (use: Setup) => {
    try { window.localStorage.setItem(SETUP_KEY, JSON.stringify(use)) } catch {
      // Too big for this phone: keep the dots, and teach again next time.
      try { window.localStorage.setItem(SETUP_KEY, JSON.stringify({ ...use, spots: undefined, taught: false })) } catch { /* private mode: it just won't be remembered */ }
    }
  }

  /** Watching proper: calls, snapshots, the log. */
  const beginWatching = (w: RackWatcher, use: Setup, hello: string) => {
    if (voiceOn.current) say(hello)
    const cut = use.marks
    pulls.current = []
    lastOut.current = []
    counter.current = 0
    shots.current.clear()
    capture.current = new RackCapture(cut, use.width, use.height)
    const shared = { width: use.width, height: use.height, facing: use.facing, marks: cut, crop: capture.current.crop }
    makeUpload.current = (byHand) => new RackUpload(shared, () => croppedPhoto(use.photo, use.width, use.height, cut), byHand)
    upload.current = sharing?.enabled ? makeUpload.current(false) : null
    setSessionNo(sharing?.enabled ? Math.min(SESSIONS_ASKED, sharing.sessionsSent + 1) : 0)
    handUpload.current = null
    lesson.current = null
    setTeach(null)
    setWeak(w.learned().filter((c) => c.weak).map((c) => c.id))
    setLog([])
    setStep(null)
    setStage('watch')
  }

  /** "Pull each club once": Looper learns what each spot looks like with the club in it and without. */
  const beginLearning = (use: Setup, ids: string[], again = false) => {
    const queue = ALL_RACK_CLUBS.filter((id) => ids.includes(id))
    lesson.current = { use, again, queue, at: 0, phase: 'steady', asked: 0, reachedAt: null, nagged: 0, tucked: [] }
    setTeach({ club: queue[0], phase: 'steady', n: 1, of: queue.length, blocked: false })
    setStage('learn')
  }

  const finishLearning = () => {
    const w = watcher.current, L = lesson.current
    if (!w || !L) return
    const marks = L.use.marks.map((m) => (L.tucked.includes(m.id) ? { ...m, hidden: true } : m))
    const done: Setup = { ...L.use, marks, spots: w.saveSpots(), detector: DETECTOR_VERSION, taught: true }
    setSetup(done)
    keep(done)
    const hard = w.learned().filter((c) => c.weak).map((c) => clubName(c.id))
    const names = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0])
    const hello = [
      `All set. Watching ${marks.length} clubs.`,
      hard.length ? `The ${names(hard)} ${hard.length > 1 ? 'were' : 'was'} hard to see. Bright tape behind ${hard.length > 1 ? 'them' : 'it'} would help.` : '',
      L.tucked.length ? `I couldn’t see the ${names(L.tucked.map(clubName))} leave, so I’ll work ${L.tucked.length > 1 ? 'those' : 'that one'} out from the others.` : '',
    ].filter(Boolean).join(' ')
    if (!L.again) { beginWatching(w, done, hello); return }
    // Teaching again in the middle of a session keeps its log and its snapshots going.
    if (voiceOn.current) say(hello)
    lesson.current = null
    setTeach(null)
    setWeak(w.learned().filter((c) => c.weak).map((c) => c.id))
    setStage('watch')
  }

  /** Move on from the club being taught. `tucked`: it can't be seen, so Looper works it out from the others. */
  const leaveClub = (how: 'learned' | 'skip' | 'tucked' | 'skip-rest') => {
    const w = watcher.current, L = lesson.current
    if (!w || !L) return
    if (how !== 'learned') w.skipTeaching(L.queue[L.at], how === 'tucked')
    if (how === 'tucked') L.tucked.push(L.queue[L.at])
    L.at = how === 'skip-rest' ? L.queue.length : L.at + 1
    L.phase = 'steady'
    L.reachedAt = null
    if (L.at >= L.queue.length) finishLearning()
    else setTeach({ club: L.queue[L.at], phase: 'steady', n: L.at + 1, of: L.queue.length, blocked: false })
  }

  const teachAgain = (which: 'weak' | 'all') => {
    if (!setup || !watcher.current) return
    const ids = which === 'weak' ? weak : setup.marks.filter((m) => !m.hidden).map((m) => m.id)
    if (ids.length) beginLearning(setup, ids, true)
  }

  const startWatching = (use: Setup) => {
    // Phones only let a page talk after a tap, so this is the moment to ask for the voice.
    if (voice) say('Looper is getting ready')
    setProblem(null)
    keep(use)
    after(fromFile.current ? 1 : 4, () => {
      void loadFrame(use.photo, use.width, use.height).then((ref) => {
        const w = new RackWatcher(ref, use.marks)
        // Spots learned by an older detector don't fit this one: teach again.
        const taught = Boolean(use.taught && use.detector === DETECTOR_VERSION)
        if (taught && use.spots?.length) w.loadSpots(use.spots)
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
        watcher.current = w
        const toTeach = taught ? [] : use.marks.filter((m) => !m.hidden).map((m) => m.id)
        if (toTeach.length) beginLearning(use, toTeach)
        else beginWatching(w, use, r.missing.length ? `Watching. I can’t see the ${r.missing.map(clubName).join(', ')}` : `Watching ${use.marks.length} clubs`)
        if (fromFile.current) void video.current?.play()
      }).catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
    })
  }

  const change = (n: number, with_: Partial<LogEntry>) => setLog((l) => l.map((e) => (e.n === n ? { ...e, ...with_ } : e)))

  /** Send one call's snapshots. `byHand`: the player tapped Send with sharing off. */
  const send = useCallback(async (entry: LogEntry, burst: Burst | null, byHand: boolean) => {
    const to = byHand ? (handUpload.current ??= makeUpload.current!(true)) : upload.current
    if (!to) return
    change(entry.n, { sent: 'sending' })
    try {
      const id = await to.send({ n: entry.n, club: entry.club, kind: entry.what, guess: entry.guess, score: entry.score, outBefore: entry.outBefore }, burst)
      if (entry.wrong) await to.markWrong(id, true)
      change(entry.n, { sent: 'yes', sentId: id })
      // A shot can be checked before the pictures have finished sending.
      const shot = shots.current.get(entry.n)
      if (shot) void to.markShot(id, shot).catch(() => undefined)
      // The third call is when a session counts toward the five.
      if (!byHand && entry.n >= 3) void readSharing().then((s) => { if (s) setSharingState(s) }).catch(() => undefined)
    } catch {
      change(entry.n, { sent: 'failed' })
    }
  }, [])

  /** Shot checks by call number, so one that arrives mid-send still gets saved. */
  const shots = useRef(new Map<number, ShotVerdict>())
  const noteShot = (shot: ShotVerdict) => {
    // The call it belongs to: the newest time that club came out.
    const entry = log.find((e) => e.club === shot.club && e.what === 'out')
    if (!entry) return
    shots.current.set(entry.n, shot)
    change(entry.n, { shot })
    if (entry.sentId) void (entry.sent === 'yes' && upload.current ? upload.current : handUpload.current)?.markShot(entry.sentId, shot).catch(() => undefined)
  }

  const addLog = useCallback((entry: Pick<LogEntry, 'club' | 'what' | 'guess' | 'score'>) => {
    const at = fromFile.current ? `${(video.current?.currentTime ?? 0).toFixed(1)}s` : new Date().toLocaleTimeString()
    counter.current += 1
    const full: LogEntry = { ...entry, n: counter.current, at, picture: picture(360, 0.6), outBefore: [...lastOut.current] }
    setLog((l) => [full, ...l])
    void (capture.current?.burst(entry.what === 'missed') ?? Promise.resolve(null)).catch(() => null).then((burst) => {
      change(full.n, { burst })
      if (upload.current) void send(full, burst, false)
    })
  }, [send])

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
        capture.current?.push(frame, (x, y) => w.place(x, y), s.quiet, s.events.length > 0)
        for (const e of s.events) {
          pulls.current = pulls.current.filter((id) => id !== e.id)
          if (e.kind === 'out') pulls.current.push(e.id)
          addLog({ club: e.id, what: e.kind, guess: e.guess, score: e.score })
          if (voiceOn.current) say(e.kind === 'out' ? `${clubName(e.id)}${e.guess ? ', I think' : ''}` : `${clubName(e.id)} back`)
        }
        if (s.status === 'lost' && !wasLost && voiceOn.current) say('I can’t see the rack')
        wasLost = s.status === 'lost'
        lastOut.current = s.out
        setStep(s)
        setShapes(w.outlines())
        setSize({ width: frame.width, height: frame.height })
      }
      timer = window.setTimeout(run, Math.max(20, FRAME_MS - (performance.now() - began)))
    }
    run()
    return () => window.clearTimeout(timer)
  }, [stage, grab, addLog])

  useEffect(() => {
    if (stage !== 'learn') return
    let timer = 0
    const speak = (text: string) => { if (voiceOn.current) say(text) }
    const run = () => {
      const began = performance.now()
      const w = watcher.current, L = lesson.current, v = video.current
      const frame = w && L && !(v?.ended || v?.paused) ? grab() : null
      if (w && L && frame) {
        const id = L.queue[L.at]
        const t = w.teach(frame, id)
        if (t.phase !== L.phase) {
          if (t.phase === 'pull') { speak(L.at ? `Good. Pull the ${clubName(id)}` : `Pull the ${clubName(id)}, then step back`); L.asked = began; L.reachedAt = null }
          if (t.phase === 'putBack') speak('Got it. Put it back')
          L.phase = t.phase
        }
        setShapes(w.outlines())
        setSize({ width: frame.width, height: frame.height })
        if (t.phase === 'done') leaveClub('learned')
        else {
          setTeach((was) => (was && was.club === id && was.phase === t.phase && was.blocked === t.blocked ? was : { club: id, phase: t.phase as Teaching['phase'], n: L.at + 1, of: L.queue.length, blocked: t.blocked }))
          if (t.phase === 'pull') {
            if (t.blocked) {
              // Somebody is in the way: that isn't the club failing to show.
              if (L.reachedAt !== null) L.reachedAt = began
              if (began - L.nagged > 8000) { speak('Step aside. I can’t see the rack'); L.nagged = began }
            } else if (t.reached && L.reachedAt === null) L.reachedAt = began
            else if (L.reachedAt !== null && began - L.reachedAt > CANT_SEE_MS) {
              speak(`I can’t see the ${clubName(id)} leave. Put it back`)
              leaveClub('tucked')
            } else if (L.reachedAt === null && began - L.asked > 20000) { speak(`Pull the ${clubName(id)}`); L.asked = began }
          }
        }
      }
      timer = window.setTimeout(run, Math.max(20, FRAME_MS - (performance.now() - began)))
    }
    run()
    return () => window.clearTimeout(timer)
    // leaveClub reads everything it needs from refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, grab])

  const markWrong = (entry: LogEntry) => {
    // Only the newest call about a club says where that club is now; an older one is just marked.
    const newest = log.find((e) => e.club === entry.club && e.what !== 'missed')?.n === entry.n
    if (!entry.wrong && entry.what !== 'missed' && newest) {
      watcher.current?.correct(entry.club)
      pulls.current = pulls.current.filter((id) => id !== entry.club)
      if (entry.what === 'back') pulls.current.push(entry.club)
    }
    change(entry.n, { wrong: !entry.wrong })
    if (entry.sentId) void (entry.sent === 'yes' && upload.current ? upload.current : handUpload.current)?.markWrong(entry.sentId, !entry.wrong).catch(() => undefined)
  }
  /** With snapshots off, the player can still send the calls Looper got wrong. */
  const toSend = log.filter((e) => !e.sent && (e.wrong || e.what === 'missed'))
  const sendThese = () => { for (const e of toSend) void send(e, e.burst ?? null, true) }

  // The screen at the sim shows these calls and sends back "wrong" and "missed".
  const link = useRef<RackLink | null>(null)
  const told = useRef<RackState | null>(null)
  const heard = useRef<(c: RackCommand) => void>(() => undefined)
  useEffect(() => {
    heard.current = (c) => {
      if (c.do === 'missed') addLog({ club: '?', what: 'missed' })
      else if (c.do === 'skip') { if (stage === 'learn') leaveClub(c.tucked ? 'tucked' : 'skip') }
      else if (c.do === 'teach') { if (stage === 'watch') teachAgain(c.clubs) }
      else if (c.do === 'shot') { if (stage === 'watch') noteShot(c.shot) }
      else { const entry = log.find((e) => e.n === c.n); if (entry) markWrong(entry) }
    }
  })
  const linked = stage === 'watch' || stage === 'learn'
  useEffect(() => {
    if (!linked) return
    let closed = false
    void openRackLink({ command: (c) => heard.current(c) }).then((l) => { if (closed) l.close(); else link.current = l }).catch(() => undefined)
    const hello = window.setInterval(() => { if (told.current) link.current?.send('state', told.current) }, 2000)
    return () => {
      closed = true
      window.clearInterval(hello)
      if (told.current) link.current?.send('state', { ...told.current, status: 'stopped' })
      link.current?.close()
      link.current = null
    }
  }, [linked])

  const shareLog = async () => {
    const body = JSON.stringify({ page: 'club-rack', made: new Date().toISOString(), device: navigator.userAgent, camera: size, setup, log: log.map(({ burst, ...rest }) => ({ ...rest, snapshots: burst?.frames.tiles ?? 0 })) }, null, 1)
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
  const names = (list: string[]) => list.join(', ')
  const hidden = setup?.marks.filter((m) => m.hidden) ?? []
  const inHand = step ? pulls.current.filter((id) => step.out.includes(id)).at(-1) ?? null : null
  const guessed = inHand ? log.find((e) => e.club === inHand && e.what === 'out')?.guess : false

  useEffect(() => {
    if (stage !== 'watch' || !step) return
    told.current = {
      status: step.status, inHand, guessed: Boolean(guessed), alsoOut: step.out.filter((id) => id !== inHand), clubs: setup?.marks.length ?? 0,
      log: log.slice(0, 40).map((e) => ({ n: e.n, at: e.at, club: e.club, what: e.what, guess: e.guess, wrong: e.wrong, sent: e.sent, shot: e.shot })),
      weak,
    }
    link.current?.send('state', told.current)
  }, [stage, step?.status, inHand, guessed, log, step, setup, weak])
  useEffect(() => {
    if (stage !== 'learn' || !teach) return
    told.current = { status: 'learning', inHand: null, guessed: false, alsoOut: [], clubs: setup?.marks.length ?? 0, log: [], teach }
    link.current?.send('state', told.current)
  }, [stage, teach, setup])

  return (
    <main className={`club-rack club-rack--${stage}`}>
      <header>
        <h1>Club rack test</h1>
        {stage === 'start' ? <p>Put your phone where it can see every club head. Looper calls out the club you pull.</p> : null}
      </header>

      {problem ? <p className="club-rack__problem" role="alert">{problem}</p> : null}

      <div className="club-rack__camera" hidden={stage === 'start' || stage === 'mark'} style={{ aspectRatio: stage === 'watch' || stage === 'learn' ? `${size.width} / ${size.height}` : undefined }}>
        <video ref={video} playsInline muted autoPlay />
        {stage === 'watch' || stage === 'learn' ? (
          <svg viewBox={`0 0 ${size.width} ${size.height}`} aria-hidden="true">
            {shapes.map((m) => (
              <ellipse key={m.id} className={m.out || (stage === 'learn' && m.id === teach?.club) ? 'is-out' : ''} cx={m.cx} cy={m.cy} rx={m.a} ry={m.b}
                transform={`rotate(${m.angle * 180 / Math.PI} ${m.cx} ${m.cy})`} strokeDasharray={m.hidden ? '6 5' : undefined} />
            ))}
          </svg>
        ) : null}
        {countdown ? <strong className="club-rack__count">{countdown}</strong> : null}
      </div>

      {stage === 'start' && !bag ? (
        <section className="club-rack__body">
          <p>This test uses the clubs in your Looper bag. Set up your bag, then come back to this page.</p>
          <a className="club-rack__link is-main" href="/bag-setup">Set up my bag</a>
        </section>
      ) : null}

      {stage === 'start' && bag ? (
        <section className="club-rack__body">
          <button type="button" className="is-main" onClick={() => void begin('user')}>Open the front camera</button>
          <button type="button" onClick={() => void begin('environment')}>Use the back camera</button>
          {last ? (
            <button type="button" onClick={() => { setSetup(last); void begin(last.facing) }}>Use my last setup ({last.marks.length} clubs)</button>
          ) : null}

          <details className="club-rack__guide" open={!last}>
            <summary>Where to put the phone</summary>
            <div className="club-rack__sketches" aria-hidden="true">
              <figure>
                <svg viewBox="0 0 120 70"><g className="is-good">{[14, 36, 58, 80, 102].map((x) => <ellipse key={x} cx={x} cy="28" rx="8" ry="15" transform={`rotate(20 ${x} 28)`} />)}</g><path d="M6 60h108" /></svg>
                <figcaption>Good: every head on its own</figcaption>
              </figure>
              <figure>
                <svg viewBox="0 0 120 70"><g className="is-bad">{[40, 50, 60, 70, 80].map((x) => <ellipse key={x} cx={x} cy="28" rx="8" ry="15" transform={`rotate(20 ${x} 28)`} />)}</g><path d="M6 60h108" /></svg>
                <figcaption>Hard: heads stacked behind each other</figcaption>
              </figure>
            </div>
            <ul>
              <li>High and off to one side usually works best. Try a corner of the rack.</li>
              <li>Use the front camera so you can see the screen while you line it up.</li>
              <li>On your sim’s computer, open this site’s <b>/rack/screen</b> page to see the calls and mark them right or wrong from there.</li>
              <li>Somewhere you won’t stand between the phone and the rack, or hit it with a swing.</li>
              <li>Play in your normal light. Keep the phone plugged in with this page open.</li>
              <li>A club that stays hidden is fine if it’s only one: you can mark it “tucked”.</li>
              <li>Clubs standing in a golf bag won’t work yet.</li>
            </ul>
          </details>

          {sharing === null || (sharing && !sharing.enabled && sharing.endedBy === 'five-sessions') ? (
            <div className="club-rack__ask" data-testid="rack-ask">
              <h2>{sharing ? `Thanks for your ${SESSIONS_ASKED} sessions` : 'Help Looper learn (optional)'}</h2>
              {sharing ? <p>Changed your rack, your phone spot or your lighting? Another {SESSIONS_ASKED} sessions would help.</p> : null}
              <ul>
                <li><b>Sent:</b> your setup photo and a short burst of small snapshots each time Looper calls a club. Everything but the clubs and a hand’s width around them is blacked out first. They may show your hand or arm.</li>
                <li><b>Not sent:</b> video, sound, or anything away from the clubs.</li>
                <li>It stops by itself after {SESSIONS_ASKED} sessions. You can turn it off, or delete what you sent, in Settings at any time.</li>
                <li>It lets us fix what Looper gets wrong on setups like yours, and helps every Looper player.</li>
              </ul>
              <div className="club-rack__row">
                <button type="button" className="is-main" onClick={() => void answerSharing(true)}>Yes, send them</button>
                <button type="button" onClick={() => void answerSharing(false)}>Not now</button>
              </div>
            </div>
          ) : sharing ? (
            <p className={`club-rack__sharing${sharing.enabled ? ' is-on' : ''}`} role="status" data-testid="rack-sharing-start">
              {sharing.enabled ? `Snapshots are on: session ${Math.min(SESSIONS_ASKED, sharing.sessionsSent + 1)} of ${SESSIONS_ASKED}. Thank you.` : 'Snapshots are off. Pictures stay on this phone.'}{' '}
              <a href="/settings#club-rack">Change in Settings</a>
            </p>
          ) : null}
          {shareProblem ? <p className="club-rack__problem" role="alert">{shareProblem}</p> : null}

          <p className="club-rack__small">This is a test. It doesn’t change anything in Live Caddie yet.</p>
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
              {setup.taught && setup.detector === DETECTOR_VERSION ? null : <p className="club-rack__note">Looper will ask you to pull each club once first. It takes a minute or two.</p>}
              <button type="button" className="is-main" disabled={countdown !== null} onClick={() => startWatching(setup)}>{setup.taught && setup.detector === DETECTOR_VERSION ? 'Start watching' : 'Start'}</button>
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
          <p className="club-rack__prompt" aria-live="polite" data-testid="rack-prompt">
            {selected
              ? <>{asHidden ? 'Tap about where your ' : chosen ? 'Tap again to move the dot on your ' : 'Tap the head of your '}<b>{clubName(selected)}</b>{asHidden ? ' sits' : ''}</>
              : `Done: ${setup.marks.length} clubs have a dot.`}
          </p>
          <RackMarker photo={setup.photo} width={setup.width} height={setup.height} marks={setup.marks} selected={selected} onTap={tapClub} />
          {selected ? (
            <div className="club-rack__row">
              {chosen
                ? <button type="button" onClick={skipMark}>Remove its dot</button>
                : <button type="button" onClick={skipMark}>Not in the rack</button>}
              <button type="button" aria-pressed={asHidden} onClick={() => setAsHidden(!asHidden)}>Its head is hidden</button>
            </div>
          ) : null}
          <p className="club-rack__small">A rough tap is fine. Pinch to zoom. Tap a club below to redo it.</p>
          <div className="club-rack__chips" role="listbox" aria-label="Clubs">
            {clubList.map((id) => (
              <button key={id} type="button" role="option" aria-selected={selected === id}
                className={setup.marks.some((m) => m.id === id) ? 'is-marked' : notHere.includes(id) ? 'is-skipped' : ''}
                onClick={() => { setSelected(id); setAsHidden(false); setNotHere(notHere.filter((x) => x !== id)) }}>{id}</button>
            ))}
            {bag && !allClubs ? <button type="button" onClick={() => setAllClubs(true)}>More clubs</button> : null}
          </div>
          {hidden.length ? (
            <p className="club-rack__note">
              {hidden.length === 1
                ? `Looper will work out the ${clubName(hidden[0].id)}: if you reach in and every other club is still there, that’s the one.`
                : 'Looper can only guess between hidden clubs. Moving one to another slot works better.'}
            </p>
          ) : null}
          <p className="club-rack__note">Next, Looper asks you to pull each club once so it learns what each spot looks like empty. Put the phone back first; it starts 4 seconds after you tap.</p>
          <button type="button" className="is-main" disabled={setup.marks.length < 2 || countdown !== null} onClick={() => { setStage('aim'); startWatching(setup) }}>
            {setup.marks.length < 2 ? 'Tap your clubs to start' : `Next: pull each of the ${setup.marks.filter((m) => !m.hidden).length} clubs once`}
          </button>
          <button type="button" onClick={() => { setSetup(null); setStage('aim') }}>Take a new photo</button>
        </section>
      ) : null}

      {stage === 'learn' && teach ? (
        <section className="club-rack__body">
          <div className={`club-rack__call${teach.phase === 'steady' ? '' : ' is-out'}`} aria-live="polite" data-testid="rack-teach">
            <strong>{teach.phase === 'putBack' ? 'Put it back' : teach.phase === 'pull' ? `Pull the ${teach.club}` : `Next: ${teach.club}`}</strong>
            <span>
              {teach.blocked ? 'Step aside so the phone can see the rack.'
                : teach.phase === 'steady' ? 'Hands off the rack for a moment.'
                  : teach.phase === 'pull' ? `Club ${teach.n} of ${teach.of}. Take it right out and step back.` : `Club ${teach.n} of ${teach.of}. Same slot it came from.`}
            </span>
          </div>
          <div className="club-rack__row">
            <button type="button" onClick={() => leaveClub('skip')}>Skip this club</button>
            <button type="button" onClick={() => leaveClub('tucked')}>Its head is hidden</button>
          </div>
          <div className="club-rack__row">
            <button type="button" onClick={() => leaveClub('skip-rest')}>Skip the rest</button>
            <button type="button" aria-pressed={voice} onClick={() => setVoice(!voice)}>Voice {voice ? 'on' : 'off'}</button>
          </div>
          <p className="club-rack__small">You can do this from your sim’s computer too: open this site’s /rack/screen page there.</p>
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
          {weak.length ? (
            <div className="club-rack__ask" data-testid="rack-tape">
              <p><b>Hard to see: {names(weak)}.</b> Stick a strip of bright tape (painter’s tape is fine) in the slot where {weak.length > 1 ? 'each club' : 'the club'} covers it, so the tape shows only when the club is out. Then teach {weak.length > 1 ? 'them' : 'it'} again.</p>
              <button type="button" onClick={() => teachAgain('weak')}>Teach {weak.length > 1 ? 'those clubs' : `the ${weak[0]}`} again</button>
            </div>
          ) : null}
          <div className="club-rack__row">
            <button type="button" onClick={() => { addLog({ club: '?', what: 'missed' }) }}>It missed a club</button>
            <button type="button" aria-pressed={voice} onClick={() => setVoice(!voice)}>Voice {voice ? 'on' : 'off'}</button>
          </div>
          {toSend.length ? (
            <div className="club-rack__ask">
              <p>Snapshots are off. Send the {toSend.length === 1 ? 'call' : `${toSend.length} calls`} Looper got wrong, so we can see why? Only {toSend.length === 1 ? 'that one is' : 'those are'} sent.</p>
              <button type="button" className="is-main" onClick={sendThese}>Send {toSend.length === 1 ? 'it' : 'them'} to Looper</button>
            </div>
          ) : null}
          <p className="club-rack__sharing" data-testid="rack-sharing">
            {sessionNo ? `Sending snapshots of your clubs · session ${sessionNo} of ${SESSIONS_ASKED}${sessionNo === SESSIONS_ASKED ? ', the last one' : ''}` : 'Snapshots off: pictures stay on this phone'}
          </p>
          <div className="club-rack__row">
            <button type="button" onClick={() => void shareLog()} disabled={!log.length}>Share the test log</button>
            <button type="button" onClick={() => { watcher.current = null; setStage(fromFile.current ? 'mark' : 'aim') }}>Stop</button>
          </div>
          <button type="button" onClick={() => teachAgain('all')}>Teach every club again (all clubs in the rack first)</button>
          <ol className="club-rack__log" data-testid="rack-log">
            {log.map((e) => (
              <li key={e.n} className={e.wrong ? 'is-wrong' : ''}>
                <img src={e.picture} alt="" />
                <span><b>{e.what === 'missed' ? 'Missed a club' : `${e.club} ${e.what}`}</b><small>{e.at}{e.guess ? ' · best guess' : ''}{e.sent === 'yes' ? ' · sent' : e.sent === 'sending' ? ' · sending' : e.sent === 'failed' ? ' · not sent' : ''}{e.shot?.verdict === 'agrees' ? ' · shot agrees' : e.shot?.verdict === 'differs' ? ` · shot flew like ${aClub(e.shot.likely ?? '')}` : ''}</small></span>
                {e.what === 'missed' ? null : <button type="button" onClick={() => markWrong(e)}>{e.wrong ? 'Marked wrong' : 'Wrong?'}</button>}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </main>
  )
}
