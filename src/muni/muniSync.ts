/**
 * EXPERIMENTAL (28 Nov 2026): save the player's Muni Golf rounds to their Looper account, tagged
 * sim = 'muni', so Rounds, Your game and Putting show them. Runs when the round pages load, at most
 * once a minute; does nothing without the experimental companion or without Muni on the sim PC.
 * A round the player deleted in Looper stays deleted. GSPro rounds are never touched.
 */
import { muniArmsForShots, muniLooperLocksForShots, muniPicksForShots } from './muniPickLog'
import { readLooperCompanionMuniRounds } from '../adapters/looperCompanion'
import {
  getAllowedUserRecord,
  getCurrentLooperUser,
  getSupabaseClient,
  isSupabaseConfigured,
} from '../cloud/supabaseClient'
import { MUNI_SIM, muniProfileChoice, muniRoundImports, type MuniPayload, type MuniProfileAsk } from './muniRounds'

const MIN_INTERVAL_MS = 60_000
const SHOTS_PER_BATCH = 200
let lastRunAt = 0
let running: Promise<number> | null = null

// Which Muni profiles are this account's, kept in this browser (13 Dec: asked once per profile).
export const MUNI_PROFILE_EVENT = 'looper-muni-profiles'
const PROFILES_KEY = 'looper-muni-profiles-v1'
type KnownProfiles = { mine: string[]; notMe: string[] }
const readKnown = (userId: string): KnownProfiles => {
  try {
    const saved = JSON.parse(window.localStorage.getItem(`${PROFILES_KEY}:${userId}`) ?? '{}') as Partial<KnownProfiles>
    return { mine: Array.isArray(saved.mine) ? saved.mine : [], notMe: Array.isArray(saved.notMe) ? saved.notMe : [] }
  } catch {
    return { mine: [], notMe: [] }
  }
}
const writeKnown = (userId: string, known: KnownProfiles) => {
  try { window.localStorage.setItem(`${PROFILES_KEY}:${userId}`, JSON.stringify(known)) } catch { /* asked again next visit */ }
}
let profileAsk: MuniProfileAsk[] = []
/** Muni profiles with rounds on this PC that aren't known to be this account's or someone else's. */
export const muniProfilesToAsk = () => profileAsk
const setProfileAsk = (ask: MuniProfileAsk[]) => {
  if (ask.length === 0 && profileAsk.length === 0) return
  profileAsk = ask
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(MUNI_PROFILE_EVENT))
}

type ExistingRound = { gspro_round_id: number; count_state: string | null; shot_count: number | null }

// Does Muni save its practice range to the same store (Brian, 12 Dec: the Practice Range should take
// Muni's shots)? Practice rounds are skipped as rounds; this only counts what Muni kept for them, so
// range capture can be built on what is really there. Counts and field names only.
let practiceNoted: string | null = null
const notePracticeRounds = (payload: MuniPayload) => {
  const practice = (payload.rounds ?? []).filter((round) => round.is_practice === 1)
  const ids = new Set(practice.map((round) => round.id))
  const shots = (payload.shots ?? []).filter((shot) => ids.has(shot.round_id))
  const mark = `${practice.length}|${shots.length}`
  if (practice.length === 0 || mark === practiceNoted) return
  practiceNoted = mark
  const last = shots[shots.length - 1] as Record<string, unknown> | undefined
  void import('../cloud/cloudPersistence')
    .then((cloud) => cloud.writeDiagnosticEventToCloud({
      component: 'muni-practice-probe',
      modelVersion: 'muni-practice-probe-v1',
      result: shots.length > 0 ? 'shots-kept' : 'no-shots',
      reason: mark,
      metadata: {
        practiceRounds: practice.length, shots: shots.length,
        shotFieldsFilled: last ? Object.keys(last).filter((key) => last[key] != null) : [],
        roundFields: Object.keys(practice[practice.length - 1] ?? {}),
      },
    }))
    .catch(() => undefined)
}

const sync = async (): Promise<number> => {
  if (!isSupabaseConfigured()) return 0
  const user = await getCurrentLooperUser()
  if (!user) return 0
  if (!(await getAllowedUserRecord(user))) return 0
  let payload: MuniPayload
  try {
    payload = await readLooperCompanionMuniRounds(6000) as unknown as MuniPayload
  } catch {
    return 0 // No companion, or one without the Muni reader: nothing to do.
  }
  notePracticeRounds(payload)
  const known = readKnown(user.id)
  const choice = muniProfileChoice(payload, known)
  if (choice.mine.length !== known.mine.length) writeKnown(user.id, { ...known, mine: choice.mine })
  setProfileAsk(choice.ask)
  // No profile known at all (an older Muni store with none marked): the active one, as before.
  const imports = choice.mine.length > 0 ? muniRoundImports(payload, new Set(choice.mine)) : choice.ask.length > 0 ? [] : muniRoundImports(payload)
  if (imports.length === 0) return 0

  const client = await getSupabaseClient()
  const existing = await client.from<ExistingRound[]>('live_course_rounds')
    .select('gspro_round_id, count_state, shot_count')
    .eq('user_id', user.id)
    .in('gspro_round_id', imports.map((round) => round.gsproRoundId))
  if (existing.error) throw new Error(existing.error.message)
  const savedBefore = new Map((existing.data ?? []).map((row) => [row.gspro_round_id, row]))

  let saved = 0
  const courses = new Map<string, { name: string | null; pars: Record<number, number>; parSource: string | null }>()
  for (const round of imports) {
    courses.set(round.courseKey, { name: round.courseName, pars: round.pars, parSource: round.parSource })
    const prior = savedBefore.get(round.gsproRoundId)
    if (prior?.count_state === 'deleted') continue
    if (prior && prior.shot_count === round.shots.length) continue
    const now = new Date().toISOString()
    const roundResult = await client.from<unknown>('live_course_rounds').upsert({
      user_id: user.id,
      gspro_round_id: round.gsproRoundId,
      course_key: round.courseKey,
      first_observed_at: round.firstObservedAt,
      last_observed_at: round.lastObservedAt,
      shot_count: round.shots.length,
      schema_version: 1,
      sim: MUNI_SIM,
      source_round_id: round.sourceRoundId,
      round_settings: round.roundSettings,
      updated_at: now,
    }, { onConflict: 'user_id,gspro_round_id' })
    if (roundResult.error) throw new Error(roundResult.error.message)
    // The pick that was on the card for each shot, where this browser kept one.
    const picks = muniPicksForShots(round.gsproRoundId, round.shots)
    const anyPick = picks.some((pick) => pick != null)
    // The club armed in Looper: that is the club hit (as beside GSPro), Muni's own stays in raw_metrics.
    const arms = muniArmsForShots(round.gsproRoundId, round.shots)
    const byLooper = muniLooperLocksForShots(round.gsproRoundId, round.shots)
    for (let start = 0; start < round.shots.length; start += SHOTS_PER_BATCH) {
      const rows = round.shots.slice(start, start + SHOTS_PER_BATCH).map((shot, offset) => ({
        ...shot, user_id: user.id, updated_at: now,
        ...(anyPick ? { recommended_club: picks[start + offset] } : {}),
        ...(arms[start + offset] ? { actual_club: arms[start + offset], club_source: byLooper[start + offset] ? 'looper' : 'user' } : {}),
      }))
      const shotResult = await client.from<unknown>('live_course_shots').upsert(rows, { onConflict: 'user_id,gspro_round_id,shot_id' })
      if (shotResult.error) throw new Error(shotResult.error.message)
    }
    saved += 1
  }

  // Course name and pars for the Rounds pages (only these columns: a backdrop the player chose stays).
  const infoRows = [...courses.entries()].filter(([, info]) => info.name || Object.keys(info.pars).length > 0)
    .map(([courseKey, info]) => ({
      user_id: user.id,
      course_key: courseKey,
      course_name: info.name,
      pars: info.pars,
      par_source: info.parSource,
      updated_at: new Date().toISOString(),
    }))
  if (infoRows.length > 0) {
    const infoResult = await client.from<unknown>('live_course_info').upsert(infoRows, { onConflict: 'user_id,course_key' })
    if (infoResult.error) throw new Error(infoResult.error.message)
  }
  return saved
}

/** Bring the player's Muni rounds into their account. Resolves to how many rounds were saved or updated. */
export const syncMuniRounds = async (force = false): Promise<number> => {
  if (running) return running
  if (!force && Date.now() - lastRunAt < MIN_INTERVAL_MS) return 0
  lastRunAt = Date.now()
  running = sync().catch((error) => {
    console.warn('[Muni] rounds not saved yet; will retry.', error)
    return 0
  }).finally(() => { running = null })
  return running
}

/** The player's answer to "Is that you?" for a Muni profile. Yes saves that profile's rounds now. */
export const answerMuniProfile = async (profileId: string, isMe: boolean): Promise<void> => {
  const user = await getCurrentLooperUser()
  if (!user) return
  const known = readKnown(user.id)
  writeKnown(user.id, isMe
    ? { mine: [...known.mine.filter((id) => id !== profileId), profileId], notMe: known.notMe.filter((id) => id !== profileId) }
    : { mine: known.mine.filter((id) => id !== profileId), notMe: [...known.notMe.filter((id) => id !== profileId), profileId] })
  setProfileAsk(profileAsk.filter((profile) => profile.id !== profileId))
  if (isMe) await syncMuniRounds(true)
}
