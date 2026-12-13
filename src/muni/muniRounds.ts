/**
 * EXPERIMENTAL (28 Nov 2026): Muni Golf rounds as Looper rounds, for Rounds, Your game and Putting.
 *
 * The companion reads Muni's local round store (helpers/muni_files.py) and hands it over as is. This
 * turns it into the same rows GSPro rounds are saved as (`live_course_rounds` / `live_course_shots`),
 * tagged `sim = 'muni'`, so the round pages need almost nothing new:
 *  - Positions: Muni is Unreal (centimetres, X forward, Y right, Z up); GSPro's rows are Unity-style
 *    metres (x right, y up, z forward). Both are left-handed, so x = Y / 100, y = Z / 100, z = X / 100
 *    keeps left and right the right way round on the shot maps.
 *  - Lies: Muni's surface names to GSPro's codes, the ones `lieFromSurface` reads.
 *  - Distance to the pin is GSPro's "after the shot"; Muni writes both, so its `distance_to_pin_after`.
 *  - Putts Muni awarded (auto-putt) are conceded: a stroke, not a made putt, and no ball data. The
 *    round is not flagged auto-putt (GSPro's flag drops every putt): Muni only awards putts inside its
 *    radius, so the putts the player did hit still reach the Putting page; awarded ones are skipped
 *    there like gimmes, and strokes gained scores them as the one or two putts Muni gave.
 *  - Muni round ids are UUIDs; `gspro_round_id` needs a number, so one is derived from the UUID above
 *    every GSPro id (positive, as negative ids mean the range).
 * Muni's shots never feed the GSPro bag: the club's numbers there may differ (claude/multi-sim-plan).
 */

export const MUNI_SIM = 'muni'
export const MUNI_COURSE_KEY_PREFIX = 'muni:'
/** Above any GSPro round id, below 2^53 with room for 48 bits of the UUID. */
export const MUNI_ROUND_ID_BASE = 8_000_000_000_000_000

export type MuniRoundRow = {
  id: string
  profile_id?: string | null
  course_id?: string | null
  tee_id?: string | null
  is_practice?: number | null
  altitude_feet?: number | null
  wind_direction?: string | null
  wind_speed?: string | null
  green_stimp?: number | null
  green_firmness?: string | null
  fairway_firmness?: string | null
  pin_selection_mode?: string | null
  selected_pin_day?: string | null
  gimme_radius?: string | null
  enable_lie_angles?: number | null
  enable_mulligans?: number | null
  auto_putt_one_putt_distance_feet?: number | null
  auto_putt_two_putt_distance_feet?: number | null
  started_at: string
  completed_at?: string | null
}

export type MuniHoleRow = { id: string; round_id: string; hole_number: number; pin_x: number | null; pin_y: number | null; pin_z: number | null }

export type MuniShotRow = {
  id: string
  round_id: string
  round_hole_id: string
  shot_number: number
  is_putt?: number | null
  is_auto?: number | null
  is_mulligan?: number | null
  is_conceded?: number | null
  club_used?: string | null
  ball_speed?: number | null
  spin_axis?: number | null
  total_spin?: number | null
  hla?: number | null
  vla?: number | null
  back_spin?: number | null
  side_spin?: number | null
  club_speed?: number | null
  angle_of_attack?: number | null
  carry_yards?: number | null
  total_yards?: number | null
  offline_yards?: number | null
  apex_feet?: number | null
  /** Muni's flight on flat ground from a clean lie, no wind ("RAW CARRY" on its stats box). */
  raw_carry_yards?: number | null
  raw_offline_yards?: number | null
  raw_apex_feet?: number | null
  start_x: number | null
  start_y: number | null
  start_z: number | null
  end_x: number | null
  end_y: number | null
  end_z: number | null
  start_surface?: string | null
  end_surface?: string | null
  distance_to_pin?: number | null
  distance_to_pin_after?: number | null
  penalty_type?: string | null
  taken_at: string
  ignored?: number | null
}

export type MuniCourse = {
  name?: string | null
  city?: string | null
  state?: string | null
  lat?: number | null
  lon?: number | null
  osm?: { type: string; id: string } | null
  pars?: Record<string, number>
}

export type MuniSession = {
  id: string
  status?: string | null
  courseId?: string | null
  courseName?: string | null
  roundIds?: string[]
  pins?: Record<string, [number, number, number]>
}

export type MuniPayload = {
  status: string
  rounds?: MuniRoundRow[]
  holes?: MuniHoleRow[]
  shots?: MuniShotRow[]
  players?: { id: string; display_name?: string | null; is_active?: number | null }[]
  sessions?: MuniSession[]
  courses?: Record<string, MuniCourse>
}

type WorldPoint = { x: number; y: number; z: number }

/** A shot row as `live_course_shots` stores it (user_id added when saved). */
export type MuniShotInsert = {
  gspro_round_id: number
  shot_id: string
  course_key: string
  hole_number: number
  hole_shot: number
  global_shot_number: number
  observed_at: string
  starting_surface_raw: number | null
  ending_surface_raw: number | null
  distance_to_pin_yards: number | null
  ball_speed_mph: number | null
  carry_yards: number | null
  total_yards: number | null
  vertical_launch_angle_degrees: number | null
  horizontal_launch_angle_degrees: number | null
  total_spin_rpm: number | null
  spin_axis_degrees: number | null
  back_spin_rpm: number | null
  side_spin_rpm: number | null
  gspro_club_index: null
  raw_metrics: Record<string, unknown>
  actual_club: string | null
  club_source: 'sim' | null
  include_in_analysis: false
}

export type MuniRoundImport = {
  gsproRoundId: number
  sourceRoundId: string
  courseKey: string
  courseName: string | null
  /** Par per hole: Muni's scorecard where its log had it, else from the hole's length. */
  pars: Record<number, number>
  parSource: 'scorecard' | null
  firstObservedAt: string
  lastObservedAt: string
  autoPutt: boolean
  roundSettings: Record<string, unknown>
  shots: MuniShotInsert[]
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const numOrNull = (value: unknown): number | null => (finite(value) ? value : null)

/** A number for `gspro_round_id` from Muni's round UUID: the same every time, above every GSPro id. */
export const muniRoundNumber = (uuid: string): number => {
  const hex = uuid.replace(/[^0-9a-f]/gi, '').slice(0, 12)
  const value = Number.parseInt(hex.padEnd(12, '0'), 16)
  return MUNI_ROUND_ID_BASE + (Number.isFinite(value) ? value : 0)
}

export const isMuniRoundId = (roundId: number) => roundId >= MUNI_ROUND_ID_BASE
export const isMuniCourseKey = (courseKey: string | null | undefined) => Boolean(courseKey?.startsWith(MUNI_COURSE_KEY_PREFIX))

/** Muni's world (cm, Unreal axes) to GSPro-style metres (x right, y up, z forward). */
export const muniWorld = (x: number | null, y: number | null, z: number | null): WorldPoint | null =>
  finite(x) && finite(y) && finite(z) ? { x: y / 100, y: z / 100, z: x / 100 } : null

/**
 * Muni's lie names to the GSPro surface codes the round pages read (roundHistory SURFACE_LIES):
 * 18 tee, 2 fairway, 12 fringe/first cut, 1 rough, 3 deep rough, 11 sand, 5 green. Anything else
 * (water, out of bounds, paths) stays unknown and the round page marks the shot provisional.
 */
const SURFACE_CODES: Readonly<Record<string, number>> = {
  tee: 18,
  fairway: 2,
  fringe: 12,
  collar: 12,
  semi_rough: 12,
  semirough: 12,
  first_cut: 12,
  rough: 1,
  deep_rough: 3,
  deeprough: 3,
  pine_straw: 3,
  pinestraw: 3,
  sand: 11,
  bunker: 11,
  green: 5,
}

export const muniSurfaceCode = (surface: string | null | undefined): number | null => {
  if (!surface) return null
  return SURFACE_CODES[surface.trim().toLowerCase().replace(/[\s-]+/g, '_')] ?? null
}

/** Muni's club codes (DR, W3, H4, I7, PW, LW, PT...) to Looper's club names. */
export const muniClub = (code: string | null | undefined): string | null => {
  if (!code) return null
  const c = code.trim().toUpperCase()
  if (c === 'DR') return 'Driver'
  if (c === 'PT') return 'Putter'
  if (['PW', 'AW', 'GW', 'SW', 'LW'].includes(c)) return c
  const m = /^([WHI])(\d)$/.exec(c)
  if (m) return `${m[2]}${m[1] === 'W' ? 'W' : m[1] === 'H' ? 'H' : 'i'}`
  return null
}

/** A hole's par from its length when Muni's scorecard isn't in the log (USGA men's guide lengths). */
export const parFromLength = (yards: number | null): number | null =>
  yards == null ? null : yards <= 250 ? 3 : yards <= 470 ? 4 : 5

const horizontalYds = (a: WorldPoint, b: WorldPoint) => Math.hypot(a.x - b.x, a.z - b.z) * 1.0936132983377078
/** Muni puts a holed ball exactly on the pin. */
const HOLED_WITHIN_YDS = 0.15

const isoFromEpoch = (value: string | number | null | undefined): string | null => {
  const seconds = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  return new Date(seconds * 1000).toISOString()
}

/** The Muni player(s) whose rounds are this Looper user's: the active Muni profile, else everyone. */
const ownProfiles = (payload: MuniPayload) => {
  const active = (payload.players ?? []).filter((p) => p.is_active === 1).map((p) => p.id)
  return active.length ? new Set(active) : null
}

export type MuniProfileAsk = { id: string; name: string; rounds: number }

/**
 * Which Muni profiles are this Looper account's (13 Dec). Before: whichever profile was active in Muni
 * when Looper looked, so someone else's rounds could land in the account. Now the account's own
 * profile ids are remembered, and a round under any other profile is asked about once.
 *   - Nothing remembered yet: the profile active in Muni is taken as the account's (as before), or the
 *     only profile with a round.
 *   - `ask`: profiles with rounds that are neither the account's nor already said to be someone else's.
 */
export const muniProfileChoice = (payload: MuniPayload, known: { mine: readonly string[]; notMe: readonly string[] }): { mine: string[]; ask: MuniProfileAsk[] } => {
  if (payload.status !== 'ok') return { mine: [...known.mine], ask: [] }
  const withShots = new Set((payload.shots ?? []).filter((shot) => shot.is_mulligan !== 1 && shot.ignored !== 1).map((shot) => shot.round_id))
  const rounds = new Map<string, number>()
  for (const round of payload.rounds ?? []) {
    if (round.is_practice === 1 || !round.profile_id || !withShots.has(round.id)) continue
    rounds.set(round.profile_id, (rounds.get(round.profile_id) ?? 0) + 1)
  }
  let mine = [...known.mine]
  if (mine.length === 0) {
    const active = (payload.players ?? []).filter((player) => player.is_active === 1).map((player) => player.id)
    mine = active.length > 0 ? active : rounds.size === 1 ? [...rounds.keys()] : []
  }
  const nameOf = (id: string) => (payload.players ?? []).find((player) => player.id === id)?.display_name?.trim() || 'another Muni player'
  const ask = [...rounds.entries()]
    .filter(([id]) => !mine.includes(id) && !known.notMe.includes(id))
    .map(([id, count]) => ({ id, name: nameOf(id), rounds: count }))
  return { mine, ask }
}

/** `mine`: the account's own Muni profile ids (muniProfileChoice). Left out: the active profile, as before. */
export const muniRoundImports = (payload: MuniPayload, mine?: ReadonlySet<string>): MuniRoundImport[] => {
  if (payload.status !== 'ok') return []
  const profiles = mine ?? ownProfiles(payload)
  const holesById = new Map((payload.holes ?? []).map((hole) => [hole.id, hole]))
  const sessionFor = (roundId: string) => (payload.sessions ?? []).find((s) => s.roundIds?.includes(roundId)) ?? null
  const shotsByRound = new Map<string, MuniShotRow[]>()
  for (const shot of payload.shots ?? []) {
    if (shot.is_mulligan === 1 || shot.ignored === 1) continue
    const list = shotsByRound.get(shot.round_id) ?? []
    list.push(shot)
    shotsByRound.set(shot.round_id, list)
  }

  return (payload.rounds ?? []).flatMap((round): MuniRoundImport[] => {
    if (round.is_practice === 1) return []
    if (profiles && round.profile_id && !profiles.has(round.profile_id)) return []
    const raw = shotsByRound.get(round.id) ?? []
    if (raw.length === 0) return []
    const session = sessionFor(round.id)
    const course = round.course_id ? payload.courses?.[round.course_id] : undefined
    const gsproRoundId = muniRoundNumber(round.id)
    const courseKey = `${MUNI_COURSE_KEY_PREFIX}${round.course_id ?? 'unknown'}`
    const holeOf = (shot: MuniShotRow) => holesById.get(shot.round_hole_id)?.hole_number ?? null
    const ordered = raw
      .filter((shot) => {
        const hole = holeOf(shot)
        return hole != null && hole >= 1 && hole <= 18
      })
      .sort((a, b) => (holeOf(a) as number) - (holeOf(b) as number) || a.shot_number - b.shot_number)
    const pinFor = (holeNumber: number, shot: MuniShotRow): WorldPoint | null => {
      const hole = holesById.get(shot.round_hole_id)
      const fromHole = hole ? muniWorld(hole.pin_x, hole.pin_y, hole.pin_z) : null
      const fromSession = session?.pins?.[String(holeNumber)]
      return fromHole ?? (fromSession ? muniWorld(fromSession[0], fromSession[1], fromSession[2]) : null)
    }
    const lastShotOfHole = new Map<number, string>()
    ordered.forEach((shot) => lastShotOfHole.set(holeOf(shot) as number, shot.id))
    const autoPutt = (round.gimme_radius ?? '').toLowerCase() === 'autoputt'

    const pars: Record<number, number> = {}
    let parSource: 'scorecard' | null = null
    Object.entries(course?.pars ?? {}).forEach(([hole, par]) => {
      if (finite(par)) { pars[Number(hole)] = par; parSource = 'scorecard' }
    })

    const shots = ordered.map((shot, index): MuniShotInsert => {
      const holeNumber = holeOf(shot) as number
      const start = muniWorld(shot.start_x, shot.start_y, shot.start_z)
      const end = muniWorld(shot.end_x, shot.end_y, shot.end_z)
      const pin = pinFor(holeNumber, shot)
      const startCode = muniSurfaceCode(shot.start_surface)
      const isPutt = shot.is_putt === 1 || startCode === 5
      const awarded = shot.is_auto === 1
      const holed = lastShotOfHole.get(holeNumber) === shot.id && end != null && pin != null
        && horizontalYds(end, pin) <= HOLED_WITHIN_YDS
      const afterYds = holed ? 0
        : finite(shot.distance_to_pin_after) ? shot.distance_to_pin_after
          : end && pin ? horizontalYds(end, pin) : null
      if (shot.shot_number === 1 && pars[holeNumber] == null) {
        const par = parFromLength(numOrNull(shot.distance_to_pin))
        if (par != null) pars[holeNumber] = par
      }
      const club = isPutt ? 'Putter' : muniClub(shot.club_used)
      const hla = numOrNull(shot.hla)
      return {
        gspro_round_id: gsproRoundId,
        shot_id: shot.id,
        course_key: courseKey,
        hole_number: holeNumber,
        hole_shot: shot.shot_number,
        global_shot_number: index + 1,
        observed_at: isoFromEpoch(shot.taken_at) ?? isoFromEpoch(round.started_at) ?? new Date(0).toISOString(),
        starting_surface_raw: startCode,
        ending_surface_raw: holed ? 5 : muniSurfaceCode(shot.end_surface),
        distance_to_pin_yards: afterYds,
        ball_speed_mph: awarded ? null : numOrNull(shot.ball_speed),
        carry_yards: numOrNull(shot.carry_yards),
        total_yards: numOrNull(shot.total_yards),
        vertical_launch_angle_degrees: numOrNull(shot.vla),
        horizontal_launch_angle_degrees: hla,
        total_spin_rpm: numOrNull(shot.total_spin),
        spin_axis_degrees: numOrNull(shot.spin_axis),
        back_spin_rpm: numOrNull(shot.back_spin),
        side_spin_rpm: numOrNull(shot.side_spin),
        gspro_club_index: null,
        raw_metrics: {
          sim: MUNI_SIM,
          muniRoundId: round.id,
          muniShotId: shot.id,
          isHoled: holed,
          // Muni's awarded putts and conceded putts: a stroke, not a made putt.
          isGimme: (isPutt && awarded) || shot.is_conceded === 1,
          muniAutoPutt: autoPutt,
          startingPositionMeters: start,
          endingPositionMeters: end,
          // GSPro's putt records carry the cup here; the putting page reads it from this field.
          touchdownPositionMeters: isPutt ? pin : null,
          lmfSP: awarded ? null : numOrNull(shot.ball_speed),
          lmfEL: numOrNull(shot.vla),
          lmfAZ: hla,
          lmfTS: numOrNull(shot.total_spin),
          lmfBS: numOrNull(shot.back_spin),
          lmfSS: numOrNull(shot.side_spin),
          lmfSA: numOrNull(shot.spin_axis),
          offlineYards: numOrNull(shot.offline_yards),
          apexFeet: numOrNull(shot.apex_feet),
          rawCarryYards: numOrNull(shot.raw_carry_yards),
          rawOfflineYards: numOrNull(shot.raw_offline_yards),
          rawApexFeet: numOrNull(shot.raw_apex_feet),
          clubSpeedMph: numOrNull(shot.club_speed),
          attackAngleDeg: numOrNull(shot.angle_of_attack),
          penaltyType: shot.penalty_type ?? null,
          muniClub: shot.club_used ?? null,
          ...(isPutt && !awarded ? { putt: { isPutt: true, startOffsetDeg: hla } } : {}),
        },
        actual_club: club,
        club_source: club ? 'sim' : null,
        include_in_analysis: false,
      }
    })

    const times = shots.map((shot) => shot.observed_at).sort()
    return [{
      gsproRoundId,
      sourceRoundId: round.id,
      courseKey,
      courseName: course?.name ?? session?.courseName ?? null,
      pars,
      parSource,
      firstObservedAt: isoFromEpoch(round.started_at) ?? times[0],
      lastObservedAt: times[times.length - 1] ?? isoFromEpoch(round.started_at) ?? new Date(0).toISOString(),
      autoPutt,
      roundSettings: {
        schema: 'looper-round-settings-v1',
        source: 'muni',
        sim: MUNI_SIM,
        teeSet: round.tee_id ?? null,
        stimp: numOrNull(round.green_stimp),
        altitudeFt: numOrNull(round.altitude_feet),
        muni: {
          greenFirmness: round.green_firmness ?? null,
          fairwayFirmness: round.fairway_firmness ?? null,
          windDirection: round.wind_direction ?? null,
          windSpeed: round.wind_speed ?? null,
          pinSelectionMode: round.pin_selection_mode ?? null,
          selectedPinDay: round.selected_pin_day ?? null,
          gimmeRadius: round.gimme_radius ?? null,
          autoPuttOnePuttFt: numOrNull(round.auto_putt_one_putt_distance_feet),
          autoPuttTwoPuttFt: numOrNull(round.auto_putt_two_putt_distance_feet),
          lieAngles: round.enable_lie_angles == null ? null : round.enable_lie_angles === 1,
          mulligans: round.enable_mulligans == null ? null : round.enable_mulligans === 1,
          osm: course?.osm ?? null,
        },
      },
      shots,
    }]
  })
}
