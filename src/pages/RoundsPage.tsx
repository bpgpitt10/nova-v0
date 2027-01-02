import { changedClub, ownCalls } from '../lib/caddieVsYou'
import BagQuestionCard from '../components/BagQuestionCard'
import { GSPRO_PLAYER_EVENT } from '../lib/gsproPlayers'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { BagTopBar } from '../components/BagNav'
import GsproPlayerLine from '../components/GsproPlayerLine'
import type { CourseHoleGeometry, CoursePointYds, CourseSurfaceKind } from '../courseGeometry/types'
import { getClubLabel, type Club } from '../lib/bagConfig'
import {
  buildRounds,
  holeShotMap,
  keyShots,
  median,
  onCourseCarriesByClub,
  scoredShots,
  sgPer18Holes,
  shotLengthYds,
  type RoundHole,
  type RoundShot,
  type RoundStatus,
  type RoundSummary,
  type ShotCategory,
  type ShotLie,
} from '../lib/roundHistory'
import {
  loadCourseInfo,
  loadRangeCarries,
  loadRoundFlags,
  loadRoundRecords,
  saveCourseBackdrop,
  saveRoundFlags,
  saveRoundCountState,
  noteLooperCounts,
  playedWithFor,
  deleteRounds,
  toCourseInfoMap,
  unresolvedCourseKeys,
  type RangeClubNumbers,
  type StoredCourseInfo,
} from '../lib/roundHistoryData'
import { loadHoleMap, type HoleMapGap, type MuniRoundPoints } from '../lib/roundHoleMap'
import { BACKDROP_LABEL, BACKDROPS, isBackdrop, pickBackdrop, type Backdrop } from '../lib/roundBackdrop'
import type { RoundCountChoice, RoundFlags, RoundHoleScores, RoundShotRecord, ScoringMethod } from '../lib/roundHistory'
import './RoundsPage.css'
import { LooperTagline } from '../components/LooperTagline'
import PureplayRoundsCard from '../components/PureplayRoundsCard'
import { isPureplayEnabled } from '../pureplay/pureplayEnabled'
import { isPureplayCourseKey } from '../pureplay/pureplayRound'
import { YourGame } from './YourGame'
import { PuttingPage } from './PuttingPage'
import { defaultRoundWindow, ROUND_WINDOWS, roundsInWindow, type RoundWindow } from '../lib/roundWindow'
import { buildYourGame } from '../lib/yourGame'
import { RoundWindowPills, SimFilterPills } from '../components/RoundWindowPills'
import { playsBothSims, roundSim, roundsForSim, SIM_NAME, type SimFilter } from '../lib/roundSim'
import { shownSimFilters } from '../lib/shownSimFilters'
import { isMuniCourseKey } from '../muni/muniRounds'

const FULL_ROUNDS_FOR_TRENDS = 5
/** A shot that lost at least half a stroke is carnage; anything milder just got away. */
const CARNAGE_SG = -0.5
/** The round's verdict on the player's club choices: this far up worked, this far down cost, between is mixed. */
const CADDIE_VERDICT_SG = 0.3
/** Hero shots: the round's best from each of these, in this order. */
const HERO_AREAS: readonly ShotCategory[] = ['off-the-tee', 'approach', 'around-green', 'putting']
const AREA_TAG: Record<ShotCategory, string> = { 'off-the-tee': 'Tee', approach: 'Approach', 'around-green': 'Around green', putting: 'Putting' }

const navigate = (path: string) => {
  window.history.pushState({}, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

const MINUS = '−'
const signed = (value: number, digits = 2) => {
  const rounded = Number(value.toFixed(digits))
  if (rounded === 0) return (0).toFixed(digits)
  return `${rounded > 0 ? '+' : MINUS}${Math.abs(rounded).toFixed(digits)}`
}
const tone = (value: number | null) =>
  value == null ? 'is-even' : value >= 0.05 ? 'is-gain' : value <= -0.05 ? 'is-loss' : 'is-even'
const vsPar = (strokes: number, par: number) => {
  const diff = strokes - par
  return diff === 0 ? 'E' : diff > 0 ? `+${diff}` : `${MINUS}${Math.abs(diff)}`
}

const LIE_LABEL: Record<ShotLie | 'holed', string> = {
  tee: 'Tee',
  fairway: 'Fairway',
  fringe: 'Semi-rough',
  rough: 'Rough',
  'deep-rough': 'Deep rough',
  sand: 'Sand',
  green: 'Green',
  unknown: 'Unknown lie',
  holed: 'Holed',
}

const CATEGORY_LABEL: Record<ShotCategory, string> = {
  'off-the-tee': 'Off the tee',
  approach: 'Approach',
  'around-green': 'Around the green',
  putting: 'Putting',
}

const distance = (yards: number, lie: ShotLie | 'holed') =>
  lie === 'green' ? `${Math.round(yards * 3)} ft` : `${Math.round(yards)} yd`

/** "same club" when the player took the pick; otherwise the engine's price of the change. */
const paperCostText = (shot: { club: string | null; clubSource?: string | null; lockedByLooper?: boolean; recommendedClub: string | null; paperCostStrokes: number | null; modelBasis: string | null }) => {
  // A pick made on the Quick Bag prior is shown, but labelled: those numbers
  // were Looper's starting guess, not the player's measured game.
  const tag = shot.modelBasis === 'starting-bag' ? ' (starting bag)' : shot.modelBasis === 'learning' ? ' (still learning)' : ''
  // Only an armed club is the club hit: a guessed one can't say the player took the pick. Nor can one
  // Looper locked in by itself.
  if (shot.lockedByLooper) return null
  if (shot.clubSource === 'armed' && shot.club && shot.recommendedClub && shot.club === shot.recommendedClub) return `took the pick${tag}`
  if (shot.paperCostStrokes == null) return null
  const cost = shot.paperCostStrokes
  if (Math.abs(cost) < 0.005) return `a wash on paper${tag}`
  return (cost > 0 ? `${cost.toFixed(2)} worse on paper` : `${Math.abs(cost).toFixed(2)} better on paper`) + tag
}

/**
 * Caddie vs you, in one scale (Brian, 7 Dec): Looper expected its pick to leave so many strokes
 * still to play; the player went on to take so many. Positive is fewer than the pick was expected
 * to need. It includes everything after the shot, the putts too, so one shot is noisy.
 */
const caddieOutcome = (shot: RoundShot) =>
  shot.pickExpectedStrokes != null && shot.strokesAfter != null ? shot.pickExpectedStrokes - shot.strokesAfter : null
/** A shot this many strokes ahead of the pick's expectation worked; this many behind didn't. */
const CADDIE_WORKED = 0.25
/**
 * What the player hit next to Looper's pick. Without an armed club Looper only guesses the club, and a
 * guess isn't the club hit (Brian, 14 Dec), so it says so instead (picks with no club armed, 15 Dec).
 */
const youHit = (shot: RoundShot) => (shot.lockedByLooper
  ? ` · locked in by Looper${shot.lockFits === false ? ', but the ball doesn\u2019t look like it' : ''}`
  : shot.clubSource === 'armed' ? `, you hit ${clubName(shot.club)}` : ' · no club armed')

function CaddieResult({ shot }: { shot: RoundShot }) {
  const outcome = caddieOutcome(shot)
  if (outcome == null) return null
  return (
    <span className="rounds-caddie-result">
      {' → '}pick expected {(shot.pickExpectedStrokes as number).toFixed(1)} more, you took {shot.strokesAfter}
      {' · '}<span className={tone(outcome)}>{signed(outcome)}</span>
      {changedClub(shot) ? <>{' · '}{outcome >= CADDIE_WORKED ? 'it worked' : outcome <= -CADDIE_WORKED ? "it didn't" : 'about even'}</> : null}
    </span>
  )
}

/** Long-term caddie-vs-you only counts decisions made on measured numbers. */
const pricedOnMeasuredModel = (shot: { paperCostStrokes: number | null; modelBasis: string | null }) =>
  shot.paperCostStrokes != null && (shot.modelBasis == null || shot.modelBasis === 'measured')

const clubName = (club: string | null) => {
  if (!club) return '—'
  if (club === 'Putter') return 'Putter'
  try {
    return getClubLabel(club as Club)
  } catch {
    return club
  }
}

const shotFrom = (shot: RoundShot) =>
  shot.startYds == null ? LIE_LABEL[shot.startLie] : `${distance(shot.startYds, shot.startLie)} · ${LIE_LABEL[shot.startLie]}`

const shotTo = (shot: RoundShot) => {
  if (shot.endLie === 'holed') return shot.conceded ? 'Holed (gimme)' : 'Holed'
  // After a penalty the ball is in play from where the next shot was hit.
  const penalty = shot.penalty === 're-hit' ? 'Penalty: hit again from here' : shot.penalty === 'drop' ? 'Penalty: dropped'
    : shot.penalty === 'stroke' ? 'GSPro counted an extra stroke here' : null
  if (penalty) return `${penalty} · ${distance(shot.endYds, shot.endLie)}`
  return `${distance(shot.endYds, shot.endLie)} · ${LIE_LABEL[shot.endLie]}`
}

const keyShotHeadline = (shot: RoundShot) => {
  // The club is named only when it was locked in beside Live Caddie; GSPro's own label is a guess
  // from the bag mapping, which most players never set (Brian, 7 Dec).
  const who = shot.clubSource === 'armed' && shot.club && shot.lockFits !== false ? clubName(shot.club) : `Shot ${shot.number}`
  if (shot.isPutt && shot.startYds != null) {
    const feet = (yards: number) => `${Math.max(1, Math.round(yards * 3))} ft`
    return `Hole ${shot.holeNumber} · ${Math.round(shot.startYds * 3)}-ft putt, ${shot.holed ? 'holed' : `left ${feet(shot.endYds)}`}`
  }
  if (shot.startYds == null) return `Hole ${shot.holeNumber} · ${who}`
  const lie = shot.startLie === 'tee' || shot.startLie === 'fairway' ? '' : ` in ${LIE_LABEL[shot.startLie].toLowerCase()}`
  return `Hole ${shot.holeNumber} · ${who} from ${distance(shot.startYds, shot.startLie)}${lie}`
}

/** Scorecard shape for a finished hole with a known par: circle under par, square over. */
const holeMarkClass = (hole: RoundHole) => {
  if (!hole.complete || hole.par == null) return ''
  const diff = hole.strokes - hole.par
  return diff <= -2 ? 'is-eagle' : diff === -1 ? 'is-birdie' : diff === 1 ? 'is-bogey' : diff >= 2 ? 'is-double' : ''
}

/**
 * ?scoring=old shows rounds as scored before GSPro's own count was used (15 Dec), to compare the two
 * on real rounds. Only on this page and only for whoever opens that link; nothing is saved.
 */
const SCORING_METHOD: ScoringMethod = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('scoring') === 'old' ? 'current' : 'gspro-count'

const isLiveCaddieRound = (round: RoundSummary) =>
  round.holes.some((hole) => hole.shots.some((shot) => shot.recommendedClub || shot.clubSource === 'armed'))

const holesLabel = (round: RoundSummary) => {
  if (round.completeHoles >= 18) return `${round.completeHoles} holes`
  const numbers = round.holes.map((hole) => hole.holeNumber)
  if (numbers.length === 0) return '—'
  const first = Math.min(...numbers)
  const last = Math.max(...numbers)
  if (round.completeHoles === round.holesPlayed && first === 1) return `Thru ${last}`
  return first === last ? `Hole ${first}` : `Holes ${first}–${last}`
}

const STATUS_LABEL: Record<RoundStatus, string> = {
  full: 'Full round',
  partial: 'Partial',
  fragment: 'Fragment',
  range: 'Range',
}

const formatDate = (iso: string | null, withWeekday = true) => {
  if (!iso) return '—'
  const date = new Date(iso)
  return date.toLocaleDateString(undefined, {
    weekday: withWeekday ? 'short' : undefined,
    day: 'numeric',
    month: 'short',
  })
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready'
      records: RoundShotRecord[]
      source: string
      cloudError: string | null
      countStates: ReadonlyMap<number, RoundCountChoice>
      cloudRoundIds: ReadonlySet<number>
      holeScores: ReadonlyMap<number, RoundHoleScores>
      courses: Record<string, StoredCourseInfo>
      coursesLoaded: boolean
    }

function useRoundData() {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  // Changing "your GSPro player" changes whose rounds these are: load again.
  const [playerNonce, setPlayerNonce] = useState(0)
  useEffect(() => {
    const onPlayers = () => setPlayerNonce((value) => value + 1)
    window.addEventListener(GSPRO_PLAYER_EVENT, onPlayers)
    return () => window.removeEventListener(GSPRO_PLAYER_EVENT, onPlayers)
  }, [])
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const result = await loadRoundRecords()
        if (cancelled) return
        const keys = [...new Set(result.records.map((record) => record.courseKey ?? '').filter(Boolean))]
        // Show rounds right away; names and pars fill in when the course files answer.
        setState({ status: 'ready', ...result, courses: {}, coursesLoaded: false })
        const courses = await loadCourseInfo(keys)
        if (!cancelled) setState({ status: 'ready', ...result, courses, coursesLoaded: true })
      } catch (error) {
        if (!cancelled) {
          setState({ status: 'error', message: error instanceof Error ? error.message : 'Could not load rounds.' })
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [playerNonce])
  return state
}

const SIM_FILTER_KEY = 'looper.simFilter'
const storedSimFilter = (): SimFilter => {
  try {
    const value = window.sessionStorage.getItem(SIM_FILTER_KEY)
    return shownSimFilters().some(([id]) => id === value) ? value as SimFilter : 'all'
  } catch {
    return 'all'
  }
}

const ROUND_WINDOW_KEY = 'looper.roundWindow'
/** The window picked earlier this visit, so it carries between Your game and Putting. */
const storedRoundWindow = (): RoundWindow | null => {
  try {
    const value = window.sessionStorage.getItem(ROUND_WINDOW_KEY)
    return ROUND_WINDOWS.some(([id]) => id === value) ? value as RoundWindow : null
  } catch {
    return null
  }
}

export default function RoundsPage({ pathname }: { pathname: string }) {
  const data = useRoundData()
  const [pickedWindow, setPickedWindow] = useState<RoundWindow | null>(() => storedRoundWindow())
  const [flags, setFlags] = useState<Record<number, RoundFlags>>(() => loadRoundFlags())
  // Count choices and deletes live on the account; changes made on this visit apply at once.
  const [countChoices, setCountChoices] = useState<Record<number, RoundCountChoice | null>>({})
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<number>>(() => new Set())
  const [manageError, setManageError] = useState<string | null>(null)
  const allRounds = useMemo(() => {
    if (data.status !== 'ready') return []
    const records = data.records.filter((record) => !deletedIds.has(record.roundId))
    const ids = new Set<number>(records.map((record) => record.roundId))
    const merged: Record<number, RoundFlags> = {}
    ids.forEach((id) => {
      merged[id] = { ...flags[id], countState: id in countChoices ? countChoices[id] : data.countStates.get(id) ?? null, holeScores: data.holeScores.get(id) }
    })
    return buildRounds(records, toCourseInfoMap(data.courses), merged, SCORING_METHOD)
  }, [data, flags, countChoices, deletedIds])
  // GSPro / Muni / both, for players with rounds in both sims (Brian, 8 Dec). One choice for the round
  // list, Your game and Putting; a round opened by its link shows whatever its sim.
  const [pickedSim, setPickedSim] = useState<SimFilter>(() => storedSimFilter())
  const bothSims = useMemo(() => playsBothSims(allRounds), [allRounds])
  const simFilter: SimFilter = bothSims ? pickedSim : 'all'
  const rounds = useMemo(() => roundsForSim(allRounds, simFilter), [allRounds, simFilter])
  const chooseSim = useCallback((next: SimFilter) => {
    setPickedSim(next)
    try { window.sessionStorage.setItem(SIM_FILTER_KEY, next) } catch { /* private window: the choice lasts for this page */ }
  }, [])
  // Looper's own call on each round is saved with it, for the player's data outside Looper (Your data).
  useEffect(() => { if (allRounds.length > 0) void noteLooperCounts(allRounds) }, [allRounds])
  // Your game and Putting share one choice of rounds; it opens on the last six months (or All, with nothing that recent).
  const roundWindow = useMemo(() => pickedWindow ?? defaultRoundWindow(rounds), [pickedWindow, rounds])
  // The shots on Your game's Hero shots and Carnage lists, so a round's own shot list can tag them.
  const momentTags = useMemo(() => {
    const tags = new Map<string, 'Hero' | 'Carnage'>()
    if (!rounds.length) return tags
    const game = buildYourGame(roundsInWindow(rounds, roundWindow, new Date()))
    const note = (label: 'Hero' | 'Carnage', buckets: typeof game.heroes) => buckets.forEach((bucket) => bucket.moments
      .forEach((moment) => tags.set(`${moment.roundId}-${moment.shot.holeNumber}-${moment.shot.number}`, label)))
    note('Hero', game.heroes)
    note('Carnage', game.carnage)
    return tags
  }, [rounds, roundWindow])
  const chooseRoundWindow = useCallback((next: RoundWindow) => {
    setPickedWindow(next)
    try { window.sessionStorage.setItem(ROUND_WINDOW_KEY, next) } catch { /* private window: the choice lasts for this page */ }
  }, [])
  const isPutting = pathname === '/game/putting' || pathname === '/rounds/putting'
  const isGame = pathname === '/game' || pathname.startsWith('/game/') || pathname === '/rounds/game' || isPutting
  const roundIdParam = !isGame && pathname.startsWith('/rounds/') ? Number(pathname.slice('/rounds/'.length)) : null
  const selected = roundIdParam != null ? allRounds.find((round) => round.roundId === roundIdParam) ?? null : null

  // Backdrop choices made on this visit (saved to the account in the background).
  const [backdropChoices, setBackdropChoices] = useState<Record<string, Backdrop | null>>({})
  const selectedCourse = selected?.courseKey && data.status === 'ready'
    ? { ...(data.courses[selected.courseKey] ?? null), ...(selected.courseKey in backdropChoices ? { backdrop: backdropChoices[selected.courseKey] } : {}) }
    : null
  const scene = selected
    ? pickBackdrop({ override: selectedCourse?.backdrop ?? null, keywords: selectedCourse?.keywords, altitudeFt: selectedCourse?.altitudeFt })
    : { backdrop: 'links' as const, reason: 'default' as const }
  const chooseBackdrop = useCallback((courseKey: string, backdrop: Backdrop | null) => {
    setBackdropChoices((current) => ({ ...current, [courseKey]: backdrop }))
    void saveCourseBackdrop(courseKey, backdrop).catch((error) => {
      console.warn('[Rounds] could not save the backdrop choice.', error)
    })
  }, [])

  const setCountState = useCallback((roundIds: readonly number[], state: RoundCountChoice | null) => {
    setManageError(null)
    setCountChoices((current) => ({ ...current, ...Object.fromEntries(roundIds.map((id) => [id, state])) }))
    void saveRoundCountState(roundIds, state).catch((error: unknown) => {
      // Back to what the account has.
      setCountChoices((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !roundIds.includes(Number(id)))))
      setManageError(`Couldn't save that: ${error instanceof Error ? error.message : String(error)}`)
    })
  }, [])

  const removeRounds = useCallback(async (targets: readonly RoundSummary[]) => {
    if (data.status !== 'ready') return
    setManageError(null)
    try {
      await deleteRounds(targets.map((round) => ({ roundId: round.roundId, courseKey: round.courseKey, playedAt: round.playedAt })), data.cloudRoundIds)
      setDeletedIds((current) => new Set([...current, ...targets.map((round) => round.roundId)]))
    } catch (error) {
      setManageError(`Couldn't delete: ${error instanceof Error ? error.message : String(error)}`)
      throw error
    }
  }, [data])

  const setAutoPutt = useCallback((roundId: number, autoPutt: boolean) => {
    setFlags((current) => {
      const next = { ...current, [roundId]: { ...current[roundId], autoPutt } }
      saveRoundFlags(next)
      return next
    })
  }, [])

  return (
    <div className={`rounds-page is-scene-${scene.backdrop}`}>
      <div className="rounds-shell">
        <BagTopBar
          active={isPutting ? 'putting' : isGame ? 'game' : 'rounds'}
          showGamePages={isGame}
          clubSwitcher={data.status !== 'ready' || (!isGame && (!bothSims || selected)) ? undefined : (
            <>
              {bothSims && !selected ? <SimFilterPills onChange={chooseSim} value={simFilter} /> : null}
              {isGame ? <RoundWindowPills onChange={chooseRoundWindow} value={roundWindow} /> : null}
            </>
          )}
          editBagHref={`/bag-setup?returnTo=${encodeURIComponent('/rounds')}`}
          onBag={() => navigate('/bag')}
        />
        {/* The one question about the starting bag: after a round, on the round list or the round itself. */}
        {data.status === 'ready' && !isGame && !isPutting ? <BagQuestionCard where="rounds" /> : null}
        {data.status === 'loading' ? <p className="rounds-empty">Loading your rounds…</p> : null}
        {data.status === 'error' ? <p className="rounds-empty">{data.message}</p> : null}
        {data.status === 'ready' && roundIdParam != null && !selected ? (
          <div className="rounds-empty">
            <p>That round isn’t in your history.</p>
            <a href="/rounds">← All rounds</a>
          </div>
        ) : null}
        {data.status === 'ready' && selected ? (
          <RoundDetail
            momentTags={momentTags}
            course={selected.courseKey ? data.courses[selected.courseKey] ?? null : null}
            onBackdrop={(backdrop) => selected.courseKey && chooseBackdrop(selected.courseKey, backdrop)}
            scene={scene}
            onAutoPutt={(value) => setAutoPutt(selected.roundId, value)}
            onCountState={(state) => setCountState([selected.roundId], state)}
            onDelete={async () => {
              await removeRounds([selected])
              navigate('/rounds')
            }}
            manageError={manageError}
            round={selected}
          />
        ) : null}
        {data.status === 'ready' && isPutting ? <PuttingPage onRoundWindow={chooseRoundWindow} roundWindow={roundWindow} rounds={rounds} /> : null}
        {data.status === 'ready' && isGame && !isPutting ? <YourGame onRoundWindow={chooseRoundWindow} roundWindow={roundWindow} rounds={rounds} /> : null}
        {data.status === 'ready' && roundIdParam == null && !isGame ? (
          <RoundsList
            manageError={manageError}
            onCountState={setCountState}
            onDelete={removeRounds}
            cloudError={data.cloudError}
            coursesLoaded={data.coursesLoaded}
            rounds={rounds}
            unnamedCourses={unresolvedCourseKeys(
              rounds.filter((round) => round.status === 'full' || round.status === 'partial').map((round) => round.courseKey ?? ''),
              data.courses,
            ).length}
          />
        ) : null}
        <LooperTagline />
      </div>
    </div>
  )
}

// ---- list ---------------------------------------------------------------------

type ListFilter = 'full' | 'counts' | 'all' | 'live-caddie'

/** Whether a round is in the stats; in Manage, tap to switch it. */
function CountChip({ round, managing, onToggle }: { round: RoundSummary; managing: boolean; onToggle: () => void }) {
  const label = round.counts ? 'Counts' : 'Doesn’t count'
  const why: string | null = null
  const className = `rounds-count-chip ${round.counts ? 'is-counts' : 'is-excluded'}`
  return (
    <span className="rounds-count-cell">
      {managing ? (
        <button
          aria-label={`${round.courseName}: ${label}. Switch to ${round.counts ? 'doesn’t count' : 'counts'}`}
          className={className}
          onClick={onToggle}
          title={round.counts ? 'Tap so it doesn’t count' : 'Tap so it counts'}
          type="button"
        >
          {label}
        </button>
      ) : (
        <span className={className}>{label}</span>
      )}
      {why ? <span className="rounds-muted rounds-count-why">{why}</span> : null}
    </span>
  )
}

function RoundsList({
  rounds,
  cloudError,
  unnamedCourses,
  coursesLoaded,
  manageError,
  onCountState,
  onDelete,
}: {
  rounds: RoundSummary[]
  cloudError: string | null
  unnamedCourses: number
  coursesLoaded: boolean
  manageError: string | null
  onCountState: (roundIds: readonly number[], state: RoundCountChoice | null) => void
  onDelete: (rounds: readonly RoundSummary[]) => Promise<void>
}) {
  // Counts first, and where End round lands (Brian, 5 Dec).
  const [filter, setFilter] = useState<ListFilter>('counts')
  // Manage: tick rounds, then Counts / Doesn't count / Delete.
  const [managing, setManaging] = useState(false)
  const [ticked, setTicked] = useState<ReadonlySet<number>>(() => new Set())
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const onCourse = rounds.filter((round) => round.status !== 'range')
  // Averages and the Full rounds list use only rounds that count.
  const fullRounds = onCourse.filter((round) => round.status === 'full' && round.counts)
  const visible = onCourse.filter((round) => {
    if (filter === 'live-caddie') return isLiveCaddieRound(round) && round.status !== 'fragment'
    if (filter === 'all') return true
    // Counts: every round that feeds Your game, including a partial one marked as counting
    // (Brian, 21 Nov: 13 legit holes, then had to stop).
    if (filter === 'counts') return round.counts
    return round.status === 'full' && round.counts
  })
  const shown = new Set(visible.map((round) => round.roundId))
  const hiddenNotCounting = onCourse.filter((round) => !shown.has(round.roundId) && !round.counts).length
  const hiddenPartials = onCourse.filter((round) => !shown.has(round.roundId) && round.counts && round.status === 'partial').length
  const tickedRounds = visible.filter((round) => ticked.has(round.roundId))
  const toggleTick = (roundId: number) => setTicked((current) => {
    const next = new Set(current)
    if (next.has(roundId)) next.delete(roundId)
    else next.add(roundId)
    return next
  })
  const finishManaging = () => {
    setManaging(false)
    setTicked(new Set())
    setConfirmDelete(false)
  }
  const rangeSessions = rounds.length - onCourse.length
  // Golf, not counts (Brian, 11/4): best round, scoring average, putts and
  // strokes gained over full rounds.
  const mean = (values: number[]) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null)
  const toPar = (round: RoundSummary) => (round.par != null ? round.strokes - round.par : null)
  const bestRound = [...fullRounds].sort((a, b) =>
    ((toPar(a) ?? a.strokes) - (toPar(b) ?? b.strokes)) || a.strokes - b.strokes)[0] ?? null
  const scoringAverage = mean(fullRounds.map((round) => round.strokes))
  // GSPro's auto putt makes putt counts meaningless.
  const puttsPerRound = mean(fullRounds.filter((round) => !round.autoPutt).map((round) => round.putts))
  // Every finished hole in rounds that count, partial rounds too, scaled to 18 holes.
  const sgPer18 = sgPer18Holes(onCourse)

  return (
    <main className="rounds-main">
      <header className="rounds-header">
        <div>
          <h1 className="rounds-display-title">Rounds</h1>
          <p className="rounds-muted">Every round the companion saw, with each shot, lie and putt.</p>
          <a className="rounds-ai-link" href="/data">Ask Claude or Gemini about your rounds →</a>
          <GsproPlayerLine />
        </div>
        <div className="rounds-segment" role="group" aria-label="Filter rounds">
          {(['counts', 'full', 'all', 'live-caddie'] as const).map((value) => (
            <button
              aria-pressed={filter === value}
              className={filter === value ? 'is-active' : undefined}
              key={value}
              onClick={() => setFilter(value)}
              type="button"
            >
              {value === 'full' ? 'Full rounds' : value === 'counts' ? 'Counts' : value === 'all' ? 'All' : 'Live Caddie rounds'}
            </button>
          ))}
          <button
            aria-pressed={managing}
            className={managing ? 'is-active' : undefined}
            onClick={() => {
              if (managing) finishManaging()
              else {
                setManaging(true)
                setFilter('all')
              }
            }}
            type="button"
          >
            {managing ? 'Done' : 'Manage'}
          </button>
        </div>
      </header>
      {isPureplayEnabled() ? <PureplayRoundsCard /> : null}

      {managing ? (
        <div className="rounds-manage-bar" role="toolbar" aria-label="Manage rounds">
          {confirmDelete ? (
            <>
              <span>
                Delete {tickedRounds.length} round{tickedRounds.length === 1 ? '' : 's'} from Looper? Their shots are removed for good, and your sim PC won't send them back.
              </span>
              <button
                className="is-danger"
                disabled={deleting}
                onClick={() => {
                  setDeleting(true)
                  void onDelete(tickedRounds)
                    .then(() => finishManaging())
                    .catch(() => undefined)
                    .finally(() => setDeleting(false))
                }}
                type="button"
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
              <button disabled={deleting} onClick={() => setConfirmDelete(false)} type="button">Keep them</button>
            </>
          ) : (
            <>
              <span>
                {tickedRounds.length === 0
                  ? 'Tap a round’s In stats to switch it, or tick several to change them together.'
                  : `${tickedRounds.length} selected:`}
              </span>
              <button disabled={tickedRounds.length === 0} onClick={() => { onCountState(tickedRounds.map((round) => round.roundId), 'counts'); setTicked(new Set()) }} type="button">Count them</button>
              <button disabled={tickedRounds.length === 0} onClick={() => { onCountState(tickedRounds.map((round) => round.roundId), 'excluded'); setTicked(new Set()) }} type="button">Don’t count them</button>
              <button className="is-danger" disabled={tickedRounds.length === 0} onClick={() => setConfirmDelete(true)} type="button">Delete them…</button>
            </>
          )}
        </div>
      ) : null}
      {manageError ? <p className="rounds-note">{manageError}</p> : null}

      {cloudError ? (
        <p className="rounds-note">Couldn’t reach your cloud history ({cloudError}); showing rounds saved in this browser.</p>
      ) : null}

      {coursesLoaded && unnamedCourses > 0 ? (
        <p className="rounds-note">
          Course names and pars come from GSPro’s course files, which the companion reads on your sim PC. Open Rounds there once with the companion running and they’ll show on every device.
        </p>
      ) : null}

      <section className="rounds-tiles">
        <div className="rounds-tile">
          <span>Best round</span>
          <strong className="rounds-tile-score">
            {bestRound ? bestRound.strokes : '–'}
            {bestRound && bestRound.par != null ? <span className="rounds-tile-vspar">{vsPar(bestRound.strokes, bestRound.par)}</span> : null}
          </strong>
          {bestRound ? <span className="rounds-tile-sub">{bestRound.courseName} · {formatDate(bestRound.playedAt, false)}</span> : null}
        </div>
        <div className="rounds-tile"><span>Scoring average</span><strong>{scoringAverage != null ? scoringAverage.toFixed(1) : '–'}</strong></div>
        <div className="rounds-tile"><span>Putts per round</span><strong>{puttsPerRound != null ? puttsPerRound.toFixed(1) : '–'}</strong></div>
        <div className="rounds-tile">
          <span>SG vs tour, per 18 holes</span>
          <strong className={tone(sgPer18.perRound)}>{sgPer18.perRound != null ? signed(sgPer18.perRound) : '–'}</strong>
          {sgPer18.holes > 0 ? <span className="rounds-tile-sub">From {sgPer18.holes} hole{sgPer18.holes === 1 ? '' : 's'} in {sgPer18.rounds} round{sgPer18.rounds === 1 ? '' : 's'}</span> : null}
        </div>
        <div className="rounds-tile is-progress">
          <span>{fullRounds.length >= FULL_ROUNDS_FOR_TRENDS ? `${fullRounds.length} full rounds` : `Trends unlock at ${FULL_ROUNDS_FOR_TRENDS} full rounds`}</span>
          <div className="rounds-progress" aria-hidden="true">
            <div style={{ width: `${Math.min(100, (fullRounds.length / FULL_ROUNDS_FOR_TRENDS) * 100)}%` }} />
          </div>
          <span className="rounds-muted">{Math.min(fullRounds.length, FULL_ROUNDS_FOR_TRENDS)} of {FULL_ROUNDS_FOR_TRENDS}</span>
        </div>
      </section>

      {visible.length === 0 ? (
        <div className="rounds-card rounds-empty">
          <p>No {filter === 'full' ? 'full ' : filter === 'counts' ? 'counting ' : filter === 'live-caddie' ? 'Live Caddie ' : ''}rounds yet.</p>
          {filter !== 'all' && onCourse.length > 0 ? (
            <button className="rounds-link-button" onClick={() => setFilter('all')} type="button">Show all {onCourse.length} rounds</button>
          ) : null}
          <p className="rounds-muted">Play a round in GSPro with the companion running; it saves every shot, even with Looper closed.</p>
        </div>
      ) : (
        <div className="rounds-card rounds-table-wrap">
          <table className="rounds-table">
            <thead>
              <tr>
                {managing ? (
                  <th className="rounds-tick" scope="col">
                    <input
                      aria-label="Select all rounds shown"
                      checked={visible.length > 0 && tickedRounds.length === visible.length}
                      onChange={(event) => setTicked(event.target.checked ? new Set(visible.map((round) => round.roundId)) : new Set())}
                      type="checkbox"
                    />
                  </th>
                ) : null}
                <th scope="col">Course</th>
                <th scope="col">Date</th>
                <th scope="col">Sim</th>
                <th scope="col">Holes</th>
                <th className="is-num" colSpan={2} scope="colgroup">Score</th>
                <th className="is-num" scope="col">Fairways</th>
                <th className="is-num" scope="col">Greens</th>
                <th className="is-num" scope="col">Putts</th>
                <th className="is-num" scope="col">SG vs Tour</th>
                <th className="rounds-count-col" scope="col">In stats</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((round) => {
                const scored = round.status === 'full' || round.status === 'partial'
                const best = scored ? keyShots(round, 1, 0).best[0] : undefined
                return (
                  <tr className={round.status === 'full' && round.counts ? undefined : 'is-dim'} key={round.roundId}>
                    {managing ? (
                      <td className="rounds-tick">
                        <input
                          aria-label={`Select ${round.courseName}, ${formatDate(round.playedAt)}`}
                          checked={ticked.has(round.roundId)}
                          onChange={() => toggleTick(round.roundId)}
                          type="checkbox"
                        />
                      </td>
                    ) : null}
                    <td>
                      <a className="rounds-row-link" href={`/rounds/${round.roundId}`}>
                        <strong>{round.courseName}</strong>
                        <span className="rounds-muted">
                          {round.status === 'full'
                            ? best ? `Best shot: ${keyShotHeadline(best).replace(/^Hole \d+ · /, '').toLowerCase()} on ${best.holeNumber}` : STATUS_LABEL.full
                            : `${STATUS_LABEL[round.status]} · ${round.completeHoles} of ${round.holesPlayed} holes finished`}
                          {isLiveCaddieRound(round) ? ' · Live Caddie' : ''}
                          {isMuniCourseKey(round.courseKey) ? ' · Muni Golf' : ''}
                        </span>
                      </a>
                    </td>
                    <td>{formatDate(round.playedAt)}</td>
                    <td className="rounds-muted">{SIM_NAME[roundSim(round)]}</td>
                    <td><span className="rounds-pill">{holesLabel(round)}</span></td>
                    <td className="is-num rounds-list-score">
                      {scored && round.completeHoles > 0 ? <strong>{round.strokes}</strong> : '–'}
                    </td>
                    <td className="rounds-list-vspar">
                      {scored && round.completeHoles > 0 && round.par != null ? vsPar(round.strokes, round.par) : ''}
                    </td>
                    <td className="is-num" title={scored && round.fir.of === 0 ? 'Needs the course par' : undefined}>
                      {round.fir.of > 0 ? `${round.fir.hit}/${round.fir.of}` : '–'}
                    </td>
                    <td className="is-num" title={scored && round.gir.of === 0 ? 'Needs the course par' : undefined}>
                      {round.gir.of > 0 ? `${round.gir.hit}/${round.gir.of}` : '–'}
                    </td>
                    <td className="is-num">{scored && round.completeHoles > 0 ? round.putts : '–'}</td>
                    <td className={`is-num ${tone(round.sg.total)}`}>
                      {round.status === 'full' && round.sg.total != null ? signed(round.sg.total) : scored ? 'Partial' : '–'}
                    </td>
                    <td className="rounds-count-col">
                      <CountChip
                        managing={managing}
                        onToggle={() => onCountState([round.roundId], round.counts ? 'excluded' : 'counts')}
                        round={round}
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {hiddenPartials + hiddenNotCounting + rangeSessions > 0 ? (
            <div className="rounds-table-foot rounds-muted">
              {hiddenPartials > 0 ? <span>{hiddenPartials} partial round{hiddenPartials === 1 ? '' : 's'} hidden</span> : null}
              {hiddenNotCounting > 0 ? <span>{hiddenNotCounting} round{hiddenNotCounting === 1 ? '' : 's'} that don’t count hidden</span> : null}
              {rangeSessions > 0 ? <span>{rangeSessions} range session{rangeSessions === 1 ? '' : 's'} not shown</span> : null}
              {filter !== 'all' && hiddenPartials + hiddenNotCounting > 0 ? (
                <button className="rounds-link-button" onClick={() => setFilter('all')} type="button">Show everything</button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      <p className="rounds-muted rounds-small">
        Every round counts toward your averages, trends and Your game unless you mark it as not counting: use Manage to change any round or delete it. A hole’s score is GSPro’s own count. Partial rounds count toward Your game but not the averages.
      </p>
    </main>
  )
}

// ---- detail -------------------------------------------------------------------

function RoundDetail({
  round,
  course,
  onAutoPutt,
  onCountState,
  onDelete,
  manageError,
  scene,
  onBackdrop,
  momentTags,
}: {
  round: RoundSummary
  momentTags: ReadonlyMap<string, 'Hero' | 'Carnage'>
  course: StoredCourseInfo | null
  onAutoPutt: (value: boolean) => void
  onCountState: (state: RoundCountChoice | null) => void
  onDelete: () => Promise<void>
  manageError: string | null
  scene: ReturnType<typeof pickBackdrop>
  onBackdrop: (backdrop: Backdrop | null) => void
}) {
  const scoredHoles = round.holes.filter((hole) => hole.complete)
  const playedWith = playedWithFor(round.roundId)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // A link to one shot (Your game's hero shots and carnage, Putting's list) names its hole: open on it.
  const linkedHole = useMemo(() => {
    const value = Number(new URLSearchParams(window.location.search).get('hole'))
    return Number.isInteger(value) && round.holes.some((hole) => hole.holeNumber === value) ? value : null
  }, [round])
  const [selectedHole, setSelectedHole] = useState<number | null>(linkedHole)
  // In-app links keep the scroll position of the page they came from, which left the round open at
  // its foot. Land on the linked hole, or at the top of the round.
  useEffect(() => {
    if (linkedHole != null) document.getElementById('rounds-hole-panel')?.scrollIntoView({ block: 'start' })
    else window.scrollTo(0, 0)
  }, [round.roundId, linkedHole])
  const [focus, setFocus] = useState<ShotCategory | null>(null)
  const worstHole = [...scoredHoles].sort((a, b) => (a.sg ?? 0) - (b.sg ?? 0))[0]
  const holeNumber = selectedHole ?? worstHole?.holeNumber ?? round.holes[0]?.holeNumber ?? null
  const hole = round.holes.find((entry) => entry.holeNumber === holeNumber) ?? null
  const { worst: worstTwo } = keyShots(round, 2, 2)
  // Hero shots (Brian, 7 Dec): the round's best shot from each area, the same idea as Your game's
  // lists. One flat bar can't be fair to every shot: a putt can gain a stroke, no drive gains half.
  const heroes = HERO_AREAS
    .map((category) => scoredShots(round)
      .filter((shot) => shot.category === category && !shot.conceded && (shot.sg ?? 0) > 0)
      .sort((a, b) => (b.sg ?? 0) - (a.sg ?? 0))[0])
    .filter((shot): shot is RoundShot => shot != null)
  const best = heroes
  // A second bad shot only earns a place if it really hurt.
  const worst = worstTwo.filter((shot, index) => index === 0 || (shot.sg ?? 0) <= CARNAGE_SG)
  const shots = scoredShots(round)
  const conceded = shots.filter((shot) => shot.conceded).length
  const longMakes = shots
    .filter((shot) => shot.isPutt && shot.holed && !shot.conceded && (shot.startYds ?? 0) * 3 >= 10)
    .map((shot) => `${Math.round((shot.startYds ?? 0) * 3)} ft`)
  const threePutts = scoredHoles.filter((entry) => entry.putts >= 3).length
  const aroundGreen = shots.filter((shot) => shot.category === 'around-green')
  const upAndDowns = aroundGreen.filter((shot) => {
    const holeShots = round.holes.find((entry) => entry.holeNumber === shot.holeNumber)?.shots ?? []
    const after = holeShots.filter((other) => other.number > shot.number).length
    return after <= 1
  }).length
  const cats = round.sg.categories
  const parKnown = round.par != null
  const parNote = course?.parSource === 'course-file'
    ? 'par from GSPro'
    : course?.parSource === 'course-package'
      ? 'par from the loaded course'
      : course?.parSource === 'scorecard'
        ? 'par from the scorecard'
        : 'par unknown until Rounds is opened on your sim PC'
  const front = scoredHoles.filter((entry) => entry.holeNumber <= 9)
  const back = scoredHoles.filter((entry) => entry.holeNumber >= 10)
  const half = (holes: RoundHole[], label: string) => {
    if (holes.length === 0) return null
    const strokes = holes.reduce((sum, entry) => sum + entry.strokes, 0)
    const par = holes.every((entry) => entry.par != null) ? holes.reduce((sum, entry) => sum + (entry.par ?? 0), 0) : null
    return `${label} ${strokes}${par != null ? ` (par ${par})` : ''}`
  }

  const captions: Record<ShotCategory, string> = {
    'off-the-tee': `${cats['off-the-tee'].shots} tee shots${round.fir.of > 0 ? `, ${round.fir.hit}/${round.fir.of} fairways` : ''}.`,
    approach: `${cats.approach.shots} shots${round.gir.of > 0 ? `, ${round.gir.hit}/${round.gir.of} greens in regulation` : ''}.`,
    'around-green': aroundGreen.length > 0
      ? `${aroundGreen.length} shots inside 50 yd; up and down ${upAndDowns} of ${aroundGreen.length}.`
      : 'No shots from just off the green.',
    putting: round.autoPutt
      ? 'Auto putt was on, so putting is left out.'
      : `${round.putts} putts.${longMakes.length > 0 ? ` Holed ${longMakes.join(' and ')}.` : ''}${threePutts > 0 ? ` ${threePutts} three-putt${threePutts === 1 ? '' : 's'}.` : ''}${conceded > 0 ? ` ${conceded} gimmes count as made, which flatters this.` : ''}`,
  }

  const liveCaddieShots = shots.filter((shot) => shot.recommendedClub)
  const myCalls = ownCalls(shots)
  const keyHoles = new Map<number, 'gain' | 'loss'>()
  best.forEach((shot) => keyHoles.set(shot.holeNumber, 'gain'))
  worst.forEach((shot) => { if (!keyHoles.has(shot.holeNumber)) keyHoles.set(shot.holeNumber, 'loss') })
  const holeValue = (entry: RoundHole) => {
    if (!focus) return entry.sg
    if (!entry.complete) return null
    const inCategory = entry.shots.filter((shot) => shot.category === focus && shot.sg != null)
    return inCategory.length > 0 ? inCategory.reduce((sum, shot) => sum + (shot.sg ?? 0), 0) : null
  }
  const facts = [
    `${round.putts} putts`,
    round.fir.of > 0 ? `${round.fir.hit}/${round.fir.of} fairways` : null,
    round.gir.of > 0 ? `${round.gir.hit}/${round.gir.of} greens` : null,
    round.mulligans > 0 ? `${round.mulligans} ${round.mulligans === 1 ? 'mulligan' : 'mulligans'} not counted` : null,
  ].filter(Boolean).join(' · ')

  return (
    <main className="rounds-main">
      <section className="rounds-detail-head">
        <div className="rounds-titlebar">
          <div className="rounds-titlebar-left">
            <a className="rounds-back" href="/rounds">← All rounds</a>
            <span className="rounds-eyebrow">Round · {formatDate(round.playedAt)}{isMuniCourseKey(round.courseKey) ? ' · Muni Golf' : ''}</span>
            <h1 className="rounds-course-title">{round.courseName}</h1>
            {playedWith.length > 0 ? <p className="rounds-played-with">Played with: <strong>{playedWith.join(', ')}</strong></p> : null}
            <p className="rounds-muted rounds-meta">
              {round.completeHoles === round.holesPlayed ? `${round.completeHoles} holes` : `${round.completeHoles} of ${round.holesPlayed} holes finished`} · {STATUS_LABEL[round.status].toLowerCase()} · {isLiveCaddieRound(round) ? 'Live Caddie' : 'no Live Caddie'} · {parNote} ·{' '}
              <button
                aria-pressed={round.autoPutt}
                className="rounds-meta-toggle"
                onClick={() => onAutoPutt(!round.autoPutt)}
                title="Turn on if GSPro putted for you this round; putting then stays out of strokes gained."
                type="button"
              >
                auto putt {round.autoPutt ? 'on' : 'off'}
              </button>
              {' · '}
              <button
                aria-pressed={round.counts}
                className="rounds-meta-toggle"
                onClick={() => onCountState(round.counts ? 'excluded' : 'counts')}
                title="Rounds that don't count stay in your history but out of your averages, trends and Your game."
                type="button"
              >
                {round.counts ? 'counts' : 'doesn’t count'}
              </button>
              {' · '}
              <button className="rounds-meta-toggle" onClick={() => setConfirmDelete(true)} type="button">delete</button>
            </p>
            {confirmDelete ? (
              <div className="rounds-manage-bar">
                <span>Delete this round from Looper? Its shots are removed for good, and your sim PC won’t send it back.</span>
                <button
                  className="is-danger"
                  disabled={deleting}
                  onClick={() => {
                    setDeleting(true)
                    void onDelete().catch(() => undefined).finally(() => setDeleting(false))
                  }}
                  type="button"
                >
                  {deleting ? 'Deleting…' : 'Delete'}
                </button>
                <button disabled={deleting} onClick={() => setConfirmDelete(false)} type="button">Keep it</button>
              </div>
            ) : null}
            {manageError ? <p className="rounds-note">{manageError}</p> : null}
          </div>
          <div className="rounds-score-inline">
            <div className="rounds-score-main">
              <span className="rounds-label">Score</span>
              <span className="rounds-score-pair">
                {round.completeHoles === 0 ? (
                  <strong>–</strong>
                ) : round.status === 'full' || !parKnown ? (
                  <>
                    <strong>{round.strokes}</strong>
                    {parKnown ? (
                      <span aria-label={`${vsPar(round.strokes, round.par ?? 0)} against par ${round.par}`} className="rounds-score-vspar">
                        {vsPar(round.strokes, round.par ?? 0)}
                      </span>
                    ) : null}
                  </>
                ) : (
                  // Partial round: strokes alone mean little; to-par through N holes.
                  <>
                    <strong className="is-topar">{vsPar(round.strokes, round.par ?? 0)}</strong>
                    <span className="rounds-score-thru">thru {round.completeHoles}</span>
                  </>
                )}
              </span>
            </div>
            <div className="rounds-score-side">
              <span className="rounds-label">SG vs tour</span>
              <strong className={tone(round.sg.total)}>{round.sg.total != null ? signed(round.sg.total) : '–'}</strong>
            </div>
          </div>
        </div>
      </section>

      <section className="rounds-catstrip">
        <div className="rounds-catstrip-row" role="group" aria-label="Strokes gained by category">
          {(Object.keys(CATEGORY_LABEL) as ShotCategory[]).map((category) => {
            const value = cats[category].shots > 0 ? cats[category].sg : null
            const width = value == null ? 0 : Math.min(Math.abs(value), 3) / 3 * 100
            const on = focus === category
            return (
              <button
                aria-pressed={on}
                className={`rounds-catcell${on ? ' is-on' : ''}`}
                key={category}
                onClick={() => setFocus(on ? null : category)}
                type="button"
              >
                <span className="rounds-catcell-top">
                  <span>{CATEGORY_LABEL[category]}</span>
                  <strong className={tone(value)}>{value == null ? '–' : signed(value)}</strong>
                </span>
                <span className="rounds-diverge" aria-hidden="true">
                  <span className="rounds-diverge-half is-left">
                    {value != null && value < 0 ? <span className="is-loss-bar" style={{ width: `${width}%` }} /> : null}
                  </span>
                  <span className="rounds-diverge-axis" />
                  <span className="rounds-diverge-half">
                    {value != null && value > 0 ? <span className="is-gain-bar" style={{ width: `${width}%` }} /> : null}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
        <p className="rounds-catstrip-foot rounds-muted">
          {focus ? captions[focus] : `${facts}. Pick a category to see it hole by hole.`}
        </p>
      </section>

      {best.length + worst.length > 0 ? (
        <section className="rounds-keyshots" aria-label="Key shots">
          {[
            { label: 'Hero shots', shots: best },
            // Voice guide: light ragging is fine, hype isn't. "Carnage" only for a real blow-up.
            { label: (worst[0]?.sg ?? 0) <= CARNAGE_SG ? 'Carnage' : 'Got away', shots: worst },
          ].filter((line) => line.shots.length > 0).map((line) => (
            <div className="rounds-keyline" key={line.label}>
              <span className={`rounds-keyline-label ${line.label === 'Hero shots' ? 'is-hero' : 'is-carnage'}`}>{line.label}</span>
              <div className="rounds-keyline-shots">
                {line.shots.map((shot) => (
                  <button
                    className="rounds-keyshot"
                    key={`${shot.holeNumber}-${shot.number}`}
                    onClick={() => {
                      setSelectedHole(shot.holeNumber)
                      document.getElementById('rounds-hole-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }}
                    type="button"
                  >
                    {shot.category ? <span className="rounds-keyshot-area">{AREA_TAG[shot.category]}</span> : null}
                    <strong className={tone(shot.sg)}>{shot.sg != null ? signed(shot.sg) : '–'}</strong>
                    <span>{keyShotHeadline(shot)}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      ) : null}

      <section className="rounds-card rounds-section">
        <div className="rounds-section-head">
          <h2>Hole by hole</h2>
          <span className="rounds-muted">
            {focus ? `Bar = ${CATEGORY_LABEL[focus].toLowerCase()} strokes gained on each hole.` : 'Bar = strokes gained on the hole.'} {[half(front, 'Out'), half(back, 'In')].filter(Boolean).join(' · ')}
          </span>
        </div>
        <div className="rounds-scorecard-wrap">
          <div className="rounds-scorecard">
            {/* Row labels, scorecard style. */}
            <div aria-hidden="true" className="rounds-cell rounds-cell-labels">
              <span className="rounds-cell-num">Hole</span>
              <span className="rounds-cell-par">{round.holes.some((entry) => entry.par != null) ? 'Par' : '\u00a0'}</span>
              <span className="rounds-mark rounds-label-mark">Score</span>
              <span className="rounds-cell-bar is-up" />
              <span className="rounds-cell-axis" />
              <span className="rounds-cell-bar is-down" />
              <span className="rounds-cell-sg">SG</span>
            </div>
            {round.holes.map((entry) => {
              const diff = entry.par != null && entry.complete ? entry.strokes - entry.par : null
              const mark = diff == null ? '' : diff <= -2 ? 'is-eagle' : diff === -1 ? 'is-birdie' : diff === 1 ? 'is-bogey' : diff >= 2 ? 'is-double' : ''
              const value = holeValue(entry)
              const sgHeight = value == null ? 0 : Math.max(2, Math.min(Math.abs(value), 1.1) / 1.1 * 26)
              const key = keyHoles.get(entry.holeNumber)
              return (
                <button
                  aria-label={`Hole ${entry.holeNumber}`}
                  aria-pressed={entry.holeNumber === holeNumber}
                  className={`rounds-cell${entry.holeNumber === holeNumber ? ' is-on' : ''}${entry.complete ? '' : ' is-incomplete'}`}
                  key={entry.holeNumber}
                  onClick={() => setSelectedHole(entry.holeNumber)}
                  type="button"
                >
                  <span className="rounds-cell-num">
                    {entry.holeNumber}
                    {key ? <span aria-label="key shot" className={`rounds-cell-key is-${key}`} /> : null}
                  </span>
                  <span className="rounds-cell-par">{entry.par != null ? `P${entry.par}` : '\u00a0'}</span>
                  <span className={`rounds-mark ${mark}`}>{entry.complete ? entry.strokes : '–'}</span>
                  <span className="rounds-cell-bar is-up">
                    {value != null && value > 0 ? <span className="is-gain-bar" style={{ height: sgHeight }} /> : null}
                  </span>
                  <span className="rounds-cell-axis" />
                  <span className="rounds-cell-bar is-down">
                    {value != null && value < 0 ? <span className="is-loss-bar" style={{ height: sgHeight }} /> : null}
                  </span>
                  <span className={`rounds-cell-sg ${tone(value)}`}>{value != null ? signed(value) : ''}</span>
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {hole ? (
        <section className="rounds-hole" id="rounds-hole-panel">
          <div className="rounds-card rounds-map-card">
            {isPureplayCourseKey(round.courseKey)
              ? (
                <>
                  <div className="rounds-section-head"><strong>Shot map · hole {hole.holeNumber}</strong></div>
                  <p className="rounds-muted">No shot map: Pureplay doesn't share where the ball is.</p>
                </>
              )
              : <ShotMap courseKey={round.courseKey} courseName={round.courseName} hole={hole} round={round} />}
          </div>
          <div className="rounds-hole-side">
            <div className="rounds-card rounds-shots">
              <div className="rounds-hole-title">
                <span className={`rounds-mark is-large ${holeMarkClass(hole)}`}>{hole.complete ? hole.strokes : '–'}</span>
                <div>
                  <strong>Hole {hole.holeNumber}{hole.par != null ? ` · Par ${hole.par}` : ''}{hole.shots[0]?.startYds != null ? ` · ${Math.round(hole.shots[0].startYds)} yd` : ''}</strong>
                  <span className="rounds-muted">
                    {hole.conceded ? `Conceded: ${isPureplayCourseKey(round.courseKey) ? 'Pureplay' : 'GSPro'} gave this hole a ${hole.strokes}` : hole.scoredByGspro ? `GSPro's score: ${hole.strokes}. Its shots can't all be followed from the tee to the cup, so no strokes gained` : hole.complete ? (hole.sg != null ? <>SG <span className={tone(hole.sg)}>{signed(hole.sg)}</span></> : 'Strokes gained not available') : hole.broken ? 'Shots don’t follow on from each other; not scored' : 'Hole not finished'}
                  </span>
                </div>
              </div>
              <div className="rounds-shots-table-wrap">
                <table className="rounds-shots-table">
                  <tbody>
                    {hole.shots.map((shot) => {
                      const width = shot.sg == null ? 0 : Math.round(Math.min(Math.abs(shot.sg), 1.2) / 1.2 * 56)
                      return (
                        <tr className={focus && shot.category !== focus ? 'is-dim' : undefined} key={shot.number}>
                          <td className="rounds-muted">{shot.number}</td>
                          <td>
                            <strong>{clubName(shot.club)}</strong>
                            {shot.clubSource === 'inferred' && shot.clubConfidence != null && shot.clubConfidence < 0.6 ? (
                              <span className="rounds-muted rounds-small"> guess</span>
                            ) : null}
                            {shot.lockedByLooper && shot.lockFits === false ? (
                              <span className="rounds-muted rounds-small" title="Looper locked this club in and the ball doesn&#8217;t look like it. It isn&#8217;t used for your bag."> ?</span>
                            ) : null}
                            {(() => {
                              // How far it went (Brian, 8 Dec): feet on the green, yards elsewhere.
                              const length = shotLengthYds(shot)
                              return length != null ? <span className="rounds-shot-length">{distance(length, shot.startLie)}</span> : null
                            })()}
                          </td>
                          <td className="rounds-muted">{shot.category ? CATEGORY_LABEL[shot.category] : '—'}</td>
                          <td>{shotFrom(shot)} → {shotTo(shot)}{shot.provisional ? <span className="rounds-muted"> *</span> : null}</td>
                          <td className="is-num">
                            <span className="rounds-sgcell">
                              <span className="rounds-sgbar is-left">{shot.sg != null && shot.sg < 0 ? <span className="is-loss-bar" style={{ width }} /> : null}</span>
                              <span className="rounds-sgaxis" />
                              <span className="rounds-sgbar">{shot.sg != null && shot.sg > 0 ? <span className="is-gain-bar" style={{ width }} /> : null}</span>
                              <span className={`rounds-sgnum ${tone(shot.sg)}`}>{shot.sg != null ? signed(shot.sg) : '–'}</span>
                            </span>
                          </td>
                          <td className="rounds-shot-moment">{(() => {
                            // Tagged when it is one of this round's, or on Your game's lists.
                            const tag = heroes.includes(shot) ? 'Hero'
                              : !shot.conceded && (shot.sg ?? 0) <= CARNAGE_SG ? 'Carnage'
                                : momentTags.get(`${round.roundId}-${shot.holeNumber}-${shot.number}`)
                            return tag ? <span className={`putting-moment-tag ${tag === 'Hero' ? 'is-hero' : 'is-carnage'}`}>{tag}</span> : null
                          })()}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            {/* This hole only; the whole round's list is its own section further down. */}
            {liveCaddieShots.length > 0 ? (
              <div className="rounds-card is-dashed">
                <strong>Caddie vs you · hole {hole.holeNumber}</strong>
                {liveCaddieShots.some((shot) => shot.holeNumber === hole.holeNumber) ? (
                  <ul className="rounds-caddie-list">
                    {liveCaddieShots.filter((shot) => shot.holeNumber === hole.holeNumber).map((shot) => (
                      <li key={shot.number}>
                        Shot {shot.number}: Looper said {clubName(shot.recommendedClub)}{youHit(shot)}
                        {paperCostText(shot) ? <span className="rounds-muted"> · {paperCostText(shot)}</span> : null}
                        <CaddieResult shot={shot} />
                      </li>
                    ))}
                  </ul>
                ) : <p className="rounds-muted">No Looper pick was saved on this hole.</p>}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {liveCaddieShots.length > 0 ? (
      <section className="rounds-section rounds-caddie" aria-label="Caddie vs you">
        <div className="rounds-section-head">
          <h2>Caddie vs you</h2>
          <span className="rounds-muted">Where you didn’t take the pick. Tap a shot to open its hole.</span>
        </div>
        {liveCaddieShots.length > 0 ? (
          <>
            <p className="rounds-caddie-count">{myCalls.summary}</p>
            <ul className="rounds-caddie-list">
              {myCalls.changed.map((shot) => (
                <li key={`${shot.holeNumber}-${shot.number}`}>
                  <button
                    className="rounds-caddie-jump"
                    onClick={() => {
                      setSelectedHole(shot.holeNumber)
                      document.getElementById('rounds-hole-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }}
                    type="button"
                  >Hole {shot.holeNumber}, shot {shot.number}</button>: Looper said {clubName(shot.recommendedClub)}{youHit(shot)}
                  {paperCostText(shot) ? <span className="rounds-muted"> · {paperCostText(shot)}</span> : null}
                  <CaddieResult shot={shot} />
                </li>
              ))}
            </ul>
            {myCalls.changed.length === 0 ? null : liveCaddieShots.some((shot) => shot.paperCostStrokes != null) ? (() => {
              // One short line (Brian, 7 Dec): what the choices looked like on paper, how they turned
              // out against what the picks were expected to do, and a verdict.
              const priced = liveCaddieShots.filter(pricedOnMeasuredModel)
              // The result counts the shots where the player went against the pick, and only when every
              // one of them has both halves, so the two numbers cover the same shots.
              const changed = priced.filter(changedClub)
              const total = changed.reduce((sum, shot) => sum + (shot.paperCostStrokes ?? 0), 0)
              const played = changed.filter((shot) => caddieOutcome(shot) != null)
              const actual = played.reduce((sum, shot) => sum + (caddieOutcome(shot) ?? 0), 0)
              const unpriced = myCalls.changed.filter((shot) => shot.paperCostStrokes != null && !pricedOnMeasuredModel(shot)).length
              const paper = Math.abs(total) < 0.005 ? 'even' : `${Math.abs(total).toFixed(2)} ${total > 0 ? 'worse' : 'better'}`
              const verdict = actual >= CADDIE_VERDICT_SG ? 'Your choices worked.' : actual <= -CADDIE_VERDICT_SG ? 'They cost you.' : 'A mixed bag.'
              return (
                <>
                  {changed.length > 0 && played.length === changed.length ? (
                    <p className="rounds-caddie-verdict" title="On paper: what Looper expected your club changes to cost or save before the swing. Result: the strokes Looper expected its picks to leave, less the strokes you went on to take, on the shots where you went your own way.">
                      <span>Club choices <strong>{paper}</strong> on paper</span>
                      <span>Result <strong className={tone(actual)}>{signed(actual)}</strong></span>
                      <span>{verdict}</span>
                    </p>
                  ) : null}
                  {unpriced > 0 ? (
                    <p className="rounds-muted rounds-small">{unpriced} starting-bag {unpriced === 1 ? 'decision is' : 'decisions are'} shown but not counted.</p>
                  ) : null}
                </>
              )
            })() : (
              <p className="rounds-muted">What each choice cost or saved on paper shows for rounds armed from 6 Nov on.</p>
            )}
          </>
        ) : null}
      </section>
      ) : null}

      <ClubsVsRange round={round} />

      <section className="rounds-small rounds-muted rounds-footnote">
        {round.courseKey ? (
          <label className="rounds-backdrop-pick">
            Backdrop
            <select
              onChange={(event) => onBackdrop(isBackdrop(event.target.value) ? event.target.value : null)}
              value={scene.reason === 'override' ? scene.backdrop : 'auto'}
            >
              <option value="auto">
                Automatic ({BACKDROP_LABEL[pickBackdrop({ keywords: course?.keywords, altitudeFt: course?.altitudeFt }).backdrop].toLowerCase()})
              </option>
              {BACKDROPS.map((backdrop) => (
                <option key={backdrop} value={backdrop}>{BACKDROP_LABEL[backdrop]}</option>
              ))}
            </select>
          </label>
        ) : null}
        <span>
          Strokes gained is measured against the PGA Tour.{round.unknownLieShots > 0 ? ` Shots marked * are valued as from the rough.` : ''}
        </span>
      </section>
    </main>
  )
}

type MapState =
  | { status: 'loading' }
  | { status: 'plain'; reason: string; gap: HoleMapGap }
  | { status: 'real'; geometry: CourseHoleGeometry; toLocal: (world: { x: number; z: number }) => CoursePointYds | null; source: string }

function ShotMap({ hole, courseKey, courseName, round }: { hole: RoundHole; courseKey: string | null; courseName: string; round: RoundSummary }) {
  const [state, setState] = useState<MapState>({ status: 'loading' })
  const shown = state
  // A Muni round lines its course up from its own shots (22 Dec): where each hole was holed is that
  // hole's pin, and every ball at rest is a point on the ground.
  const muniPoints = useMemo<MuniRoundPoints | null>(() => {
    if (!isMuniCourseKey(courseKey)) return null
    const pins: Record<string, { x: number; y: number; z: number }> = {}
    const atRest: { x: number; y: number; z: number }[] = []
    for (const played of round.holes) {
      for (const shot of played.shots) if (shot.end) atRest.push(shot.end)
      const last = played.shots[played.shots.length - 1]
      if (last?.end && (last.holed || last.conceded || last.endLie === 'holed')) pins[String(played.holeNumber)] = last.end
    }
    return { pins, atRest }
  }, [courseKey, round])
  const worldPoints = useMemo(
    () => hole.shots.flatMap((shot) => [shot.start, shot.end]).filter((point): point is NonNullable<typeof point> => point != null),
    [hole],
  )
  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    void loadHoleMap(courseKey, courseName, hole.holeNumber, worldPoints, muniPoints)
      .then((result) => {
        if (cancelled) return
        setState(result.status === 'ready'
          ? { status: 'real', geometry: result.geometry, toLocal: result.toLocal, source: result.source }
          : { status: 'plain', reason: result.reason, gap: result.gap })
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'plain', reason: 'could not load the course', gap: 'other' })
      })
    return () => {
      cancelled = true
    }
  }, [courseKey, courseName, hole, worldPoints, muniPoints])

  return (
    <>
      <div className="rounds-section-head">
        <strong>Shot map · hole {hole.holeNumber}</strong>
        <span className="rounds-muted">Tee at bottom</span>
      </div>
      {shown.status === 'real'
        ? <RealHoleMap geometry={shown.geometry} hole={hole} toLocal={shown.toLocal} />
        : <PlainShotMap hole={hole} />}
      <p className="rounds-muted rounds-small">
        {shown.status === 'real'
          ? 'Dashed lines are putts.'
          : shown.status === 'loading'
            ? 'Loading the hole…'
            : `Dashed lines are putts. ${MAP_GAP_NOTE[shown.gap]}`}
      </p>
    </>
  )
}

/** Why this is the plain map and not the real hole. */
const MAP_GAP_NOTE: Record<HoleMapGap, string> = {
  'not-loaded': 'Load this course to see the real hole.',
  'needs-sim-pc': 'Open this round once on your GSPro PC and the real hole will show here too.',
  'area-needs-live-caddie': 'Play this course beside Live Caddie once more and the real hole will show on your GSPro PC.',
  'sim-pc-only': "This course's holes are drawn from GSPro's own course file, so the real hole shows on your GSPro PC only.",
  other: "The real hole couldn't be drawn for these shots.",
  muni: "Muni's course couldn't be lined up with the map for this round (it needs three finished holes).",
}

const SURFACE_ORDER: readonly CourseSurfaceKind[] = ['rough', 'deep-rough', 'fairway', 'tee', 'penalty', 'water', 'bunker', 'green']

function RealHoleMap({
  hole,
  geometry,
  toLocal,
}: {
  hole: RoundHole
  geometry: CourseHoleGeometry
  toLocal: (world: { x: number; z: number }) => CoursePointYds | null
}) {
  const segments = hole.shots
    .map((shot) => ({ shot, from: shot.start ? toLocal(shot.start) : null, to: shot.end ? toLocal(shot.end) : null }))
    .filter((segment): segment is { shot: RoundShot; from: CoursePointYds; to: CoursePointYds } => segment.from != null && segment.to != null)
  if (segments.length === 0) return <PlainShotMap hole={hole} />
  const pin = hole.pin ? toLocal(hole.pin) : segments[segments.length - 1].to
  // The frame is the shots themselves, tee to pin, with a little ground round them. It used to be
  // the whole mapped hole, which left a wide empty band above the green and below the tee and made
  // the map far taller than the shot list beside it (Brian, 22 Dec).
  const points = [...segments.flatMap((segment) => [segment.from, segment.to]), ...(pin ? [pin] : [])]
  const pad = 22
  const fit = (low: number, high: number, least: number): [number, number] => {
    const mid = (low + high) / 2
    const half = Math.max(least, high - low + 2 * pad) / 2
    return [mid - half, mid + half]
  }
  const [minX, maxX] = fit(Math.min(...points.map((p) => p[0])), Math.max(...points.map((p) => p[0])), 110)
  const [minY, maxY] = fit(Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[1])), 90)
  const width = 320
  const scale = width / (maxX - minX)
  // No taller than the shot list is likely to be. A long hole is fitted by its length, and the
  // course either side fills the width.
  const height = Math.max(220, Math.min(400, (maxY - minY) * scale))
  // Keep yards square: if the hole is taller than the frame allows, fit by height.
  const s = Math.min(scale, height / (maxY - minY))
  const offsetX = (width - (maxX - minX) * s) / 2
  const offsetY = (height - (maxY - minY) * s) / 2
  const x = (p: CoursePointYds) => offsetX + (p[0] - minX) * s
  const y = (p: CoursePointYds) => offsetY + (maxY - p[1]) * s
  const path = (polygon: readonly CoursePointYds[]) =>
    polygon.length < 3 ? '' : `M${polygon.map((p) => `${x(p).toFixed(1)},${y(p).toFixed(1)}`).join('L')}Z`
  const surfaces = [...geometry.surfaces].sort((a, b) => SURFACE_ORDER.indexOf(a.kind) - SURFACE_ORDER.indexOf(b.kind))
  const fifty = 50 * s
  return (
    <svg className="rounds-map is-real" role="img" aria-label={`Shots on hole ${hole.holeNumber}, drawn on the course`} viewBox={`0 0 ${width} ${height.toFixed(0)}`}>
      <rect className="rounds-map-ground" height={height} width={width} x={0} y={0} />
      {surfaces.map((surface) => (
        <path className={`rounds-surf is-${surface.kind}`} d={surface.polygons.map(path).join(' ')} key={surface.id} />
      ))}
      {segments.map(({ shot, from, to }) => (
        <line className={shot.isPutt ? 'rounds-map-putt' : 'rounds-map-shot'} key={`l-${shot.number}`} x1={x(from)} x2={x(to)} y1={y(from)} y2={y(to)} />
      ))}
      {segments.slice(0, -1).map(({ shot, to }) => (
        <circle className="rounds-map-dot" cx={x(to)} cy={y(to)} key={`d-${shot.number}`} r={4} />
      ))}
      <rect className="rounds-map-tee" height={10} width={10} x={x(segments[0].from) - 5} y={y(segments[0].from) - 5} />
      {pin ? <circle className="rounds-map-pin" cx={x(pin)} cy={y(pin)} r={6} /> : null}
      {fifty > 12 ? (
        <g className="rounds-map-scale">
          <line x1={12} x2={12 + fifty} y1={height - 12} y2={height - 12} />
          <text x={12} y={height - 18}>50 yd</text>
        </g>
      ) : null}
    </svg>
  )
}

function PlainShotMap({ hole }: { hole: RoundHole }) {
  const map = holeShotMap(hole)
  if (!map) return <p className="rounds-muted">No positions recorded for this hole.</p>
  const width = 320
  const height = 400
  const pad = 26
  const points = [map.tee, map.pin, ...map.segments.flatMap((segment) => [segment.from, segment.to])]
  const minForward = Math.min(...points.map((p) => p.forward))
  const maxForward = Math.max(...points.map((p) => p.forward))
  const maxRight = Math.max(25, ...points.map((p) => Math.abs(p.right))) + 10
  const scale = Math.min((height - 2 * pad) / Math.max(40, maxForward - minForward), (width / 2 - pad) / maxRight)
  const x = (p: { right: number }) => width / 2 + p.right * scale
  const y = (p: { forward: number }) => height - pad - (p.forward - minForward) * scale
  const fifty = 50 * scale
  return (
    <svg className="rounds-map" role="img" aria-label={`Shots on hole ${hole.holeNumber}`} viewBox={`0 0 ${width} ${height}`}>
      <line className="rounds-map-axis" x1={width / 2} x2={width / 2} y1={pad / 2} y2={height - pad / 2} />
      {map.segments.map(({ shot, from, to }) => (
        <line
          className={shot.isPutt ? 'rounds-map-putt' : 'rounds-map-shot'}
          key={`l-${shot.number}`}
          x1={x(from)}
          x2={x(to)}
          y1={y(from)}
          y2={y(to)}
        />
      ))}
      {map.segments.slice(0, -1).map(({ shot, to }) => (
        <circle className="rounds-map-dot" cx={x(to)} cy={y(to)} key={`d-${shot.number}`} r={4.5} />
      ))}
      <rect className="rounds-map-tee" height={11} width={11} x={x(map.tee) - 5.5} y={y(map.tee) - 5.5} />
      <circle className="rounds-map-pin" cx={x(map.pin)} cy={y(map.pin)} r={6.5} />
      {fifty > 12 ? (
        <g className="rounds-map-scale">
          <line x1={14} x2={14 + fifty} y1={height - 14} y2={height - 14} />
          <text x={14} y={height - 20}>50 yd</text>
        </g>
      ) : null}
    </svg>
  )
}

function ClubsVsRange({ round }: { round: RoundSummary }) {
  const range = useMemo(() => {
    try {
      return loadRangeCarries()
    } catch {
      return new Map<string, RangeClubNumbers>()
    }
  }, [])
  const carries = onCourseCarriesByClub([round])
  const rows = [...carries.entries()]
    .map(([club, entry]) => {
      const numbers = range.get(club) ?? null
      // Leave out partial swings and duffs: only shots near a full carry compare.
      const full = numbers ? entry.carries.filter((carry) => carry >= numbers.carry * 0.75) : entry.carries
      return { club, numbers, carries: full, entry }
    })
    .filter((row) => row.carries.length > 0)
    .sort((a, b) => (b.numbers?.carry ?? median(b.carries) ?? 0) - (a.numbers?.carry ?? median(a.carries) ?? 0))
  if (rows.length === 0) return null
  const anyGuessed = rows.some((row) => row.entry.armed < row.carries.length)

  return (
    <section className="rounds-card rounds-section">
      <div className="rounds-section-head">
        <h2>Your clubs out here vs on the range</h2>
        <span className="rounds-muted">Dots = this round’s carries. Band = your range middle 50%. Line = range stock.</span>
      </div>
      <div className="rounds-shots-table-wrap">
        <table className="rounds-clubs-table">
          <thead>
            <tr>
              <th scope="col">Club</th>
              <th scope="col">Carry, ±35 yd around range stock</th>
              <th className="is-num" scope="col">Course</th>
              <th className="is-num" scope="col">Range</th>
              <th className="is-num" scope="col">Gap</th>
              <th scope="col">Club source</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ club, numbers, carries: clubCarries, entry }) => {
              const courseMedian = median(clubCarries) ?? 0
              const center = numbers?.carry ?? courseMedian
              const pos = (value: number) => Math.max(0, Math.min(100, ((value - (center - 35)) / 70) * 100))
              const gap = numbers ? courseMedian - numbers.carry : null
              const meanConfidence = entry.confidences.length > 0
                ? entry.confidences.reduce((sum, value) => sum + value, 0) / entry.confidences.length
                : null
              const source = entry.armed >= clubCarries.length
                ? 'Armed'
                : meanConfidence != null
                  ? `${meanConfidence < 0.5 ? 'Low' : meanConfidence < 0.7 ? 'Medium' : 'High'} (${Math.round(meanConfidence * 100)}%)${gap != null && Math.abs(gap) >= 12 ? ' · check' : ''}`
                  : 'Guessed'
              return (
                <tr key={club}>
                  <td><strong>{clubName(club)}</strong> <span className="rounds-muted rounds-small">×{clubCarries.length}</span></td>
                  <td>
                    <div className="rounds-strip">
                      {numbers?.low != null && numbers.high != null ? (
                        <div className="rounds-strip-band" style={{ left: `${pos(numbers.low)}%`, width: `${pos(numbers.high) - pos(numbers.low)}%` }} />
                      ) : null}
                      {numbers ? <div className="rounds-strip-line" style={{ left: '50%' }} /> : null}
                      {clubCarries.map((carry, i) => (
                        <div className="rounds-strip-dot" key={i} style={{ left: `${pos(carry)}%` }} />
                      ))}
                    </div>
                  </td>
                  <td className="is-num">{Math.round(courseMedian)}</td>
                  <td className="is-num rounds-muted">{numbers ? Math.round(numbers.carry) : '–'}</td>
                  <td className="is-num"><strong>{gap != null ? signed(gap, 0) : '–'}</strong></td>
                  <td className="rounds-small">{source}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {anyGuessed ? (
        <p className="rounds-muted rounds-small">
          Clubs you didn’t arm in Live Caddie are Looper’s best guess from the ball flight; a gap of 12+ yards on a guess usually means the wrong club. Carries aren’t adjusted for elevation.
        </p>
      ) : null}
    </section>
  )
}
