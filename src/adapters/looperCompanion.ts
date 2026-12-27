/** Read-only browser bridge to the optional per-user Windows Looper Companion. */
export type LooperCompanionGsproState = {
  status: 'connected' | 'waiting' | 'ambiguous'
  reason?: string
  processCount?: number
  pid?: number
  processName?: string
  windowTitle?: string
  window?: {
    foreground: boolean
    minimized: boolean
    dpiAwareness?: 'per-monitor' | 'unverified'
    bounds: { left: number; top: number; width: number; height: number }
  }
}

export type LooperCompanionDataFolder = {
  status: 'ready' | 'partial' | 'not-found'
  source: string | null
  files: {
    'currentRound.dat': boolean
    'output_log.txt': boolean
    'GSPro.db': boolean
  }
  reason?: string | null
}

export type LooperCompanionStatus = {
  service: 'looper-companion'
  status: 'ready'
  version: string
  gspro: LooperCompanionGsproState
  dataFolder: LooperCompanionDataFolder
  /** EXPERIMENTAL: Muni Golf's game window is open (companions that follow Muni only). */
  muniRunning?: boolean
  capabilities: {
    windowDiscovery: boolean
    folderDiscovery: boolean
    captureDiagnostic: boolean
    liveObservations?: boolean
    courseLayouts?: boolean
    aimPreview?: boolean
    courseLibrary?: boolean
    gsproFiles?: boolean
    /** Serves GSPro 4's Player.log (settings, altitude and lie penalty per shot). */
    playerLog?: boolean
    roundRecorder?: boolean
    nativeCapture: boolean
    autoAim: boolean
    /** One minimap click per explicit Arm (companion aim-click.1+). */
    aimClick?: boolean
    /** EXPERIMENTAL: the same click on Muni Golf's minimap. */
    muniAimClick?: boolean
    /** EXPERIMENTAL: this build can listen for voice commands. */
    voice?: boolean
    /** EXPERIMENTAL (21 Dec): this build can say the pick in a Piper voice. */
    speak?: boolean
  }
}

export type LooperCompanionCaptureDiagnostic = {
  service: 'looper-companion'
  version: string
  windowCapture: {
    status: 'captured' | 'unsupported' | 'not-connected' | 'unavailable' | 'busy' | 'error'
    method: string
    reason?: string | null
    windowWidth?: number
    windowHeight?: number
    foreground?: boolean
    quality?: {
      nonblank: boolean
      darkFraction: number
      colorBuckets: number
      brightnessRange: number
      sampleCount: number
    }
  }
}

const LOCAL_BASE = 'http://127.0.0.1:8787/companion/v1'
export const LOOPER_COMPANION_STATUS_URL = `${LOCAL_BASE}/status`

const getCompanionReadOnly = async <T>(
  path: 'status' | 'capture-check' | 'observations' | `observations?${string}` | 'course-library' | 'round-pars' | 'muni-rounds' | `pureplay?${string}` | 'muni-live' | 'muni-screen' | 'muni-screen?wind=1' | `course-layouts?${string}` | `aim-preview?${string}`,
  timeoutMs: number,
): Promise<T> => {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 200) {
    throw new Error('Invalid companion connection timeout.')
  }
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const request = new Request(`${LOCAL_BASE}/${path}`, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
      // Chromium Local Network Access uses a per-site permission for loopback.
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' })
    const response = await fetch(request)
    if (!response.ok) {
      throw new Error(`Looper Companion responded with HTTP ${response.status}.`)
    }
    const data: unknown = await response.json()
    if (!data || typeof data !== 'object') {
      throw new Error('Looper Companion returned an invalid response.')
    }
    const status = data as Record<string, unknown>
    if (status.service !== 'looper-companion' || typeof status.version !== 'string') {
      throw new Error('Another service is answering the companion port.')
    }
    return data as T
  } finally {
    window.clearTimeout(timeoutId)
  }
}

export const readLooperCompanionStatus = async (
  timeoutMs = 3500,
): Promise<LooperCompanionStatus> => {
  const data = await getCompanionReadOnly<LooperCompanionStatus>('status', timeoutMs)
  if (
    data.status !== 'ready' ||
    !data.gspro ||
    !['connected', 'waiting', 'ambiguous'].includes(data.gspro.status) ||
    !data.dataFolder ||
    !['ready', 'partial', 'not-found'].includes(data.dataFolder.status) ||
    data.capabilities?.autoAim !== false
  ) {
    throw new Error('Looper Companion is not running the expected read-only Stage B protocol.')
  }
  return data
}

export const readLooperCompanionCaptureDiagnostic = async (
  timeoutMs = 8500,
): Promise<LooperCompanionCaptureDiagnostic> => {
  const data = await getCompanionReadOnly<LooperCompanionCaptureDiagnostic>('capture-check', timeoutMs)
  if (!data.windowCapture || typeof data.windowCapture.status !== 'string') {
    throw new Error('Looper Companion returned no capture diagnostic result.')
  }
  return data
}

export type LooperCompanionLayoutFile = {
  fileName: string
  kind: 'main' | 'alt'
  size: number
  lastModified: number
  text: string
}

export type LooperCompanionCourseLayouts = {
  service: 'looper-companion'
  version: string
  schemaVersion: 'looper-companion-course-layouts-v1'
  courseKey: string | null
  status: 'ready' | 'not-found' | 'invalid-request' | 'unavailable'
  source?: string
  layouts: LooperCompanionLayoutFile[]
}

/**
 * The course's GKD/GKDalt text from the GSPro library, read by the companion
 * on this PC (no browser folder grant needed). Throws if no companion, or an
 * older companion without the route, is answering.
 */
export const readLooperCompanionCourseLayouts = async (
  courseKey: string,
  timeoutMs = 6000,
): Promise<LooperCompanionCourseLayouts> => {
  const data = await getCompanionReadOnly<LooperCompanionCourseLayouts>(
    `course-layouts?courseKey=${encodeURIComponent(courseKey)}`, timeoutMs)
  if (data.schemaVersion !== 'looper-companion-course-layouts-v1' || !Array.isArray(data.layouts)) {
    throw new Error('Looper Companion does not serve course layouts (update the companion).')
  }
  const valid = data.layouts.every((file) =>
    file && typeof file.fileName === 'string' && (file.kind === 'main' || file.kind === 'alt')
    && typeof file.text === 'string' && Number.isFinite(file.size) && Number.isFinite(file.lastModified))
  if (!valid) throw new Error('Looper Companion returned malformed course layouts.')
  return data
}

export type LooperCompanionAimPreview = {
  service: 'looper-companion'
  version: string
  schemaVersion: 'looper-companion-aim-preview-v1'
  /** Always "none": the preview never moves the mouse or presses keys. */
  input: 'none'
  status: 'ready' | 'target-off-map' | 'gspro-not-connected' | 'invalid-request' | 'unavailable'
  reason?: string
  click?: { windowX: number; windowY: number } | null
  minimap?: { ball: [number, number]; pin: [number, number]; target: [number, number]; width: number; height: number }
  checks?: { ballPinPixels: number; ballPinVerticalAlignment: number; alignedLikeGspro: boolean; yardsPerPixel: number }
  /** Small annotated PNG of GSPro's minimap (base64). */
  previewPng?: string
}

type WorldXZ = Readonly<{ x: number; z: number }>

/**
 * Auto Aim step 1 (read-only): ask the companion where it WOULD click on
 * GSPro's minimap for a target, from the minimap's ball and pin dots. All
 * points are GSPro world metres.
 */
export const readLooperCompanionAimPreview = async (
  points: Readonly<{ ball: WorldXZ; pin: WorldXZ; target: WorldXZ }>,
  timeoutMs = 12000,
): Promise<LooperCompanionAimPreview> => {
  const q = new URLSearchParams({
    ballX: points.ball.x.toFixed(3), ballZ: points.ball.z.toFixed(3),
    pinX: points.pin.x.toFixed(3), pinZ: points.pin.z.toFixed(3),
    targetX: points.target.x.toFixed(3), targetZ: points.target.z.toFixed(3),
  })
  const data = await getCompanionReadOnly<LooperCompanionAimPreview>(`aim-preview?${q.toString()}`, timeoutMs)
  if (data.schemaVersion !== 'looper-companion-aim-preview-v1' || data.input !== 'none') {
    throw new Error('Looper Companion does not support the aim preview yet (update the companion).')
  }
  return data
}

export type LooperCompanionAimClick = {
  service: 'looper-companion'
  version: string
  schemaVersion: 'looper-companion-aim-click-v1'
  status: 'clicked' | 'blocked'
  reason?: string
  detail?: string
  verified?: 'match' | 'mismatch' | 'marker-not-seen' | 'not-checked'
  markerOffsetPx?: number
  /** Minimap pixels: the ball and pin found, and where the aim was clicked. */
  minimap?: { ball: number[]; pin: number[]; target: number[]; width: number; height: number; side?: string }
  /** Where GSPro's aim marker was seen afterwards. */
  markerPixel?: number[]
  /** How the ball and pin were paired: "vertical" (the usual layout) or "free". */
  pairing?: string
}

/**
 * Auto Aim: ask the companion to click Looper's aim into GSPro's minimap.
 * The ONLY input the companion performs, and only for an explicit Arm. POST
 * with a JSON body and an intent header, so the browser preflights it and no
 * other site can trigger it.
 */
/** The longest shot key every companion takes (helpers/gspro_aim_click.py, helpers/muni_aim.py). */
export const AIM_SHOT_KEY_MAX = 160

export const sendLooperCompanionAimClick = async (
  points: Readonly<{
    ball: Readonly<{ x: number; z: number }>
    pin: Readonly<{ x: number; z: number }>
    target: Readonly<{ x: number; z: number }>
  }>,
  shotKey: string,
  timeoutMs = 15000,
  sim: 'gspro' | 'muni' = 'gspro',
): Promise<LooperCompanionAimClick> => {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(new Request(`${LOCAL_BASE}/aim-click`, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'X-Looper-Intent': 'aim-click' },
      body: JSON.stringify({
        ballX: points.ball.x, ballZ: points.ball.z,
        pinX: points.pin.x, pinZ: points.pin.z,
        targetX: points.target.x, targetZ: points.target.z,
        // The companion turns down a key over 160 characters ("missing-shot"): a linked player's turn on a
        // long-named course was 162 (Calusa Pines, 23 Dec). The end is what tells shots apart.
        shotKey: shotKey.slice(-AIM_SHOT_KEY_MAX),
        ...(sim === 'muni' ? { sim } : {}),
      }),
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' }))
    if (!response.ok) throw new Error(`Looper Companion responded with HTTP ${response.status}.`)
    const data = await response.json() as LooperCompanionAimClick
    if (data?.service !== 'looper-companion' || data.schemaVersion !== 'looper-companion-aim-click-v1') {
      throw new Error('Looper Companion does not support aiming yet (update the companion).')
    }
    return data
  } finally {
    window.clearTimeout(timeoutId)
  }
}

export type LooperCompanionInstalledCourse = {
  courseKey: string
  courseName: string
  location: string
  designer: string
  holes: number
  /** Par per hole number ("1" → 4), from the main GKD. Companion courses.7+. */
  pars?: Record<string, number>
  /** Designer style tags from the GKD (links, parkland, mountain…). courses.8+. */
  keywords?: string[]
  altitude?: number | null
  alternateLayouts: string[]
}

/** Installed GSPro courses (names, locations, keys; no paths), for loading. */
export const readLooperCompanionCourseLibrary = async (timeoutMs = 20000) => {
  const data = await getCompanionReadOnly<{ schemaVersion: string; status: string; courses: LooperCompanionInstalledCourse[] }>(
    'course-library', timeoutMs)
  if (data.schemaVersion !== 'looper-companion-course-library-v1' || !Array.isArray(data.courses)) {
    throw new Error('Looper Companion does not list courses yet (update the companion).')
  }
  return data
}

export type LooperCompanionRoundPars = Readonly<{
  roundId: number | string
  courseKey: string | null
  /** GSPro's own par per hole number ("7" → 5), as its scorecard scores the round. */
  pars: Record<string, number>
  checkedHoles: number[]
  observedAt: string
}>

/** GSPro's par per hole for each recorded round (companion courses.10+). */
export const readLooperCompanionRoundPars = async (timeoutMs = 8000) => {
  const data = await getCompanionReadOnly<{ schemaVersion: string; status: string; rounds: LooperCompanionRoundPars[] }>(
    'round-pars', timeoutMs)
  if (data.schemaVersion !== 'looper-companion-round-pars-v1' || !Array.isArray(data.rounds)) {
    throw new Error('Looper Companion does not record round pars yet (update the companion).')
  }
  return data.rounds
}

/**
 * EXPERIMENTAL (28 Nov): Muni Golf's rounds from its local store on the sim PC (helpers/muni_files.py).
 * Status "absent" when Muni isn't installed, "busy" when Muni was saving (try again shortly).
 */
export const readLooperCompanionMuniRounds = async (timeoutMs = 8000) => {
  const data = await getCompanionReadOnly<{ schemaVersion?: string; status: string } & Record<string, unknown>>(
    'muni-rounds', timeoutMs)
  if (data.schemaVersion !== 'looper-companion-muni-rounds-v1') {
    throw new Error('This Looper Companion does not read Muni Golf rounds (experimental build needed).')
  }
  return data
}

export type LooperCompanionPureplay = {
  schemaVersion?: string
  /** off, looking, pairing, waiting-approval, listening, refused, unsupported, unavailable, error */
  status: string
  enabled: boolean
  /** Changes when the companion's events file is new: start reading from the top again. */
  storeId: string | null
  lastSeq: number
  events: { n: number; at: string; frame: unknown }[]
}

/**
 * EXPERIMENTAL (13 Dec): Pureplay rounds the companion listened to (helpers/pureplay_listener.py).
 * `listen` passes the player's choice from the Rounds page on to the companion; null leaves it alone.
 */
export const readLooperCompanionPureplay = async (after: number, listen: boolean | null, timeoutMs = 6000) => {
  const data = await getCompanionReadOnly<LooperCompanionPureplay>(
    `pureplay?after=${Math.max(0, Math.floor(after))}${listen == null ? '' : `&listen=${listen ? 1 : 0}`}`, timeoutMs)
  if (data.schemaVersion !== 'looper-companion-pureplay-v1') {
    throw new Error('This Looper Companion does not listen to Pureplay (experimental build needed).')
  }
  return data
}

/** EXPERIMENTAL (29 Nov): the Muni round in progress and whether Muni is running (helpers/muni_files.py). */
export const readLooperCompanionMuniLive = async (timeoutMs = 4000) => {
  const data = await getCompanionReadOnly<{ schemaVersion?: string; status: string; muniRunning?: boolean } & Record<string, unknown>>(
    'muni-live', timeoutMs)
  if (data.schemaVersion !== 'looper-companion-muni-live-v1') {
    throw new Error('This Looper Companion does not follow Muni Golf (experimental build needed).')
  }
  return data
}

/** EXPERIMENTAL (30 Nov): the slope under the ball (and, when asked, the wind) off Muni's own screen (helpers/muni_screen.py). */
export const readLooperCompanionMuniScreen = async (wind: boolean, timeoutMs = 30000) => {
  const data = await getCompanionReadOnly<{ schemaVersion?: string; status: string } & Record<string, unknown>>(
    wind ? 'muni-screen?wind=1' : 'muni-screen', timeoutMs)
  if (data.schemaVersion !== 'looper-companion-muni-screen-v1') {
    throw new Error("This Looper Companion does not read Muni Golf's screen (experimental build needed).")
  }
  return data
}

/** Native companion live observations are separate from course/OSM registration.
 * Only wind and lie are currently dispatched to the recommender. Raw GSPro-world
 * ball and minimap pixels remain diagnostics until actual-PC alignment is proven.
 */
export type LooperCompanionLiveObservations = {
  service: 'looper-companion'
  version: string
  /** Raw/native observations are diagnostic only. Live Caddie is authoritative. */
  stateAuthority: 'diagnostic-only'
  schemaVersion: 'native-observations-v1'
  status: 'ready' | 'unavailable'
  observedAt?: string
  gspro?: LooperCompanionGsproState
  structured?: {
    status: string
    fileAgeMs?: number | null
    shot?: {
      status: string
      kind?: string
      holeNumber?: number | null
      shotNumber?: number | null
      courseKey?: string | null
      roundId?: number | null
      shotId?: string | null
      startingWorld?: { x: number; y: number; z: number } | null
      endingWorld?: { x: number; y: number; z: number } | null
      distanceToPinYds?: number | null
    }
    layout?: {
      status: string
      par?: number | null
      teeWorld?: { x: number; y: number; z: number } | null
      pinWorld?: { x: number; y: number; z: number } | null
    }
  }
  minimap?: {
    status: string
    reason?: string | null
    minimapSide?: string | null
    ballPixel?: { x: number; y: number } | null
    pinPixel?: { x: number; y: number } | null
    scale?: { status: string; yardsPerPixel?: number; reason?: string; source?: string; waypointCount?: number; waypointSpreadPct?: number }
    waypointRuler?: {
      status: string
      reason?: string
      waypointCount?: number
      spreadPercent?: number | null
      candidates?: { pixel: { x: number; y: number }; yards: number; confidence: number; ocrVotes: number }[]
    }
    registration?: {
      status: string
      source?: string
      reason?: string
      teeScaleYardsPerPixel?: number
      currentScaleYardsPerPixel?: number
      zoomRatioCurrentToTee?: number
      rotationDegrees?: number
      pinErrorPixels?: number
      canonicalTeePixel?: { x: number; y: number }
      canonicalPinPixel?: { x: number; y: number }
      /** Maps CURRENT minimap pixels into the original tee minimap frame. */
      currentToCanonicalMatrix?: [[number, number, number], [number, number, number]]
      inliers?: number
      confidence?: number
    }
    freshness?: string
    minimapRoiWindowPixels?: number[]
    timingMs?: { markerDetection?: number; waypointCalibrationAndRegistration?: number; waypointOcr?: number | null; scaleMath?: number | null; zoomRegistration?: number | null }
  }
  timingMs?: {
    structuredDiscovery?: number
    nativeCapture?: number
    minimapTotal?: number
    markerDetection?: number | null
    waypointCalibrationAndRegistration?: number | null
    waypointOcr?: number | null
    scaleMath?: number | null
    zoomRegistration?: number | null
    windOcr?: number
    lieOcr?: number
    hudOcr?: number
    total?: number
  }
  ocr?: {
    wind?: import('./gsproWindObservation').GsproWindOcrPayload
    lie?: import('./gsproLieObservation').GsproLieOcrPayload
    /** GSPro player box: 'Shot 1  492.6 YDS' (companion aim-click.5+). */
    hud?: {
      status: 'READY' | 'UNKNOWN' | 'UNAVAILABLE'
      shotNumber: number | null
      distanceToPinYds: number | null
      /** Pin height against the ball from the ▲/▼ beside the distance: + above, − below (GSPro 4 box, companion 1.0.3+; older box, 1.0.6+). */
      elevationFt?: number | null
      elevationArrow?: 'up' | 'down' | null
      hudLayout?: string | null
      rawText?: string | null
      note?: string | null
    }
    /**
     * GSPro's practice screen, which has no player box: the yards on the pin's flag tag (feet on the
     * green, sent here as yards) and the hole from the box at the top right. Sent only when the
     * player box wasn't read. READY means a yardage; the hole can be there without one.
     */
    practice?: {
      status: 'READY' | 'UNKNOWN' | 'UNAVAILABLE'
      distanceToPinYds: number | null
      distanceUnit?: 'yards' | 'feet' | null
      /** 'pin-tag', or 'aim-tag-on-pin' when the aim tag covers the pin's and sits level with it. */
      distanceFrom?: 'pin-tag' | 'aim-tag-on-pin' | null
      elevationFt?: number | null
      holeNumber: number | null
      par?: number | null
      holeYds?: number | null
      note?: string | null
    }
  }
  capabilities?: { autoAim: false }
}

export const readLooperCompanionObservations = async (
  timeoutMs = 45000,
  /** False skips the minimap waypoint OCR (~3.4 s); only a tee Looper can't place needs it. */
  includeWaypoints = true,
) => {
  const data = await getCompanionReadOnly<LooperCompanionLiveObservations>(
    includeWaypoints ? 'observations' : 'observations?waypoints=0', timeoutMs)
  if (data.schemaVersion !== 'native-observations-v1' ||
      data.stateAuthority !== 'diagnostic-only' ||
      data.capabilities?.autoAim !== false ||
      !['ready', 'unavailable'].includes(data.status) ||
      !data.structured || !data.minimap || !data.ocr) {
    throw new Error('Companion did not provide a complete native observations snapshot.')
  }
  return data
}

export type LooperNativeObservationConnection = {
  disconnect: () => void
  /** Read GSPro now (new shot) instead of waiting for the 16 s cycle. */
  refreshNow: () => void
}

export const connectToLooperNativeObservations = ({
  onObservation, onError, includeWaypoints,
}: {
  onObservation?: (value: LooperCompanionLiveObservations) => void
  onError?: (error: unknown) => void
  includeWaypoints?: () => boolean
}): LooperNativeObservationConnection => {
  let stopped = false
  let pending = false
  let again = false
  let timer: number | null = null
  const refresh = async () => {
    if (stopped || document.hidden) return
    if (pending) {
      // A read already in flight may have captured the previous shot's screen.
      again = true
      return
    }
    pending = true
    try {
      const result = await readLooperCompanionObservations(45000, includeWaypoints?.() ?? true)
      if (stopped) return
      onObservation?.(result)
      // Do not consume unproven ball or pin pixel readings as world/OSM positions.
      // HUD values share the existing tested projection and source normalization.
      if (result.status === 'ready' && result.ocr) {
        const { dispatchGsproWindOcrObservation } = await import('./gsproWindObservation')
        const { dispatchGsproLieOcrObservation } = await import('./gsproLieObservation')
        if (stopped) return
        if (result.ocr.wind) dispatchGsproWindOcrObservation(result.ocr.wind)
        if (result.ocr.lie) dispatchGsproLieOcrObservation(result.ocr.lie)
      }
    } catch (error) {
      if (!stopped) onError?.(error)
    } finally {
      pending = false
      if (again && !stopped) {
        again = false
        void refresh()
      }
    }
  }
  void refresh()
  timer = window.setInterval(() => { void refresh() }, 16000)
  return {
    disconnect: () => {
      stopped = true
      if (timer != null) window.clearInterval(timer)
    },
    refreshNow: () => { void refresh() },
  }
}
