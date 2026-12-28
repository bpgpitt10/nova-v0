import { swingBall, wedgeSwingYds, CHIP_LABEL, CHIP_NOTE, WEDGE_NOTE, chipClubHint, chipLieRead, defaultChip, familyOf, type ChipOption, type ChipType, type LandingSurface, type WedgeType } from '../liveCaddie/chipOptions'
import { useState } from 'react'
import './ChipOptionsCard.css'

/**
 * How aiming this chip went. aimed: GSPro's aim marker seen where Looper clicked (button fills);
 * unconfirmed: clicked, marker not seen (fills too, nothing for the player to do); mismatch: the marker is somewhere else, and
 * not-aimed: couldn't click (both red: the player has to do something).
 */
export type ChipAimState = 'aiming' | 'aimed' | 'unconfirmed' | 'mismatch' | 'not-aimed'

type Props = {
  distanceYds: number
  options: readonly ChipOption[]
  /** The chip whose landing is on the map. */
  shown: ChipType | null
  onShow: (type: ChipType) => void
  /** e.g. "Bermuda · medium green, firm fairway · stimp 12". Not shown on the card (the player set them). */
  conditions?: string
  /** False: no green map here, so no break. */
  hasGreenMap: boolean
  fromSand?: boolean
  /** The sim's own penalty for this lie (Muni Golf), shown in place of GSPro's wording. */
  lieFactors?: Readonly<{ speed: number; spin: number }> | null
  /** GSPro's lie: + starts the ball left, + uphill. Null when it hasn't been read. */
  lieLeftRightDeg?: number | null
  lieUpDownDeg?: number | null
  /** What the ball is sitting on, in plain words. */
  surface?: string
  /** Feet to aim left (+) or right (-) so each chip's run breaks to the hole; null when not known. */
  breakLeftFt?: Partial<Record<ChipType, number | null>> | null
  /** The break was scaled to GSPro's own height for this line (the map and GSPro's green differ). */
  breakScaled?: boolean
  /** Height of the hole above (+) or below (-) the ball, feet, and where it was read. */
  riseFt?: number | null
  riseSource?: 'GSPro' | 'Muni' | 'green map' | null
  /** Aim GSPro for this chip (Auto Aim). */
  onAim?: (type: ChipType) => void
  aim?: { type: ChipType; state: ChipAimState; message: string } | null
  /** Around the pin: one or two short lines, only what changes how to play the chip. */
  pinNotes?: readonly string[]
  /** Looper's green outline ends close to the pin (or misses it): where GSPro's green starts is unsure. */
  greenEdgeUncertain?: boolean
  /**
   * Partial wedges only. What the wind, height and air do to the carry: the swing to make is the
   * carry times this (1.05: plays 5% longer). And how far left (+) to aim for the wind, feet.
   */
  playRatio?: number
  windAimLeftFt?: number | null
  /** Yards of the swing that the lie (rough, sand) takes; it is already in `playRatio`. Null: the card prices the rough itself. */
  lieYds?: number | null
  /** The ball is in mapped trees: the numbers hold, the line out is the player's to find. */
  inTrees?: boolean
}

const SURFACE: Readonly<Record<LandingSurface, string>> = {
  green: 'green', fairway: 'fairway', fringe: 'fringe', rough: 'rough', 'deep-rough': 'deep rough', bunker: 'bunker', water: 'water', other: 'off the map',
}

const TAG: Readonly<Record<ChipOption['verdict'], string | null>> = {
  good: 'Best here', fine: null, short: 'Lands short', 'not-needed': 'Not needed', avoid: 'Avoid',
}

/** Under 3 inches of break reads as straight. */
const BREAK_STRAIGHT_FT = 0.25

const yd = (value: number) => (value < 10 ? value.toFixed(1) : String(Math.round(value)))
const heightText = (ft: number) => {
  const a = Math.abs(ft)
  const inches = Math.round(a * 12)
  return a >= 3 ? `${Math.round(a)} ft` : `${Math.floor(inches / 12)} ft ${inches % 12} in`.replace(/^0 ft /, '')
}
const feet = (value: number) => (Math.abs(value) >= 9.5 ? `${Math.round(Math.abs(value) / 3)} yd` : `${Math.max(1, Math.round(Math.abs(value)))} ft`)

/**
 * Around the green, in the shot card's place. Left: the four chips as rows, each sized to finish at
 * the hole, and where to aim. Right: what is moving this chip (lie, surface, slope to the hole).
 * Tap a row to put its landing on the map.
 */
export default function ChipOptionsCard({
  distanceYds, options, shown, onShow, hasGreenMap, fromSand = false, lieFactors = null,
  lieLeftRightDeg = null, lieUpDownDeg = null, surface = '', onAim, aim = null,
  pinNotes = [], greenEdgeUncertain = false, riseFt = null, riseSource = null, breakLeftFt = null,
  playRatio = 1, windAimLeftFt = null, lieYds = null, inTrees = false,
}: Props) {
  // Four flights from 40 yd to the shortest full club, in place of the four chips (23 Nov).
  const wedge = options.length > 0 && familyOf(options[0].type) === 'wedge'
  // The model's ball data, folded to one line; the info button opens the rest (Brian, 2 Dec: nobody reads it all).
  const [ballInfoOpen, setBallInfoOpen] = useState(false)
  const word = wedge ? 'shot' : 'chip'
  const windFt = wedge ? windAimLeftFt ?? 0 : 0
  const riseText = riseFt == null ? null
    : Math.abs(riseFt) < 0.25 ? 'level'
      : `${riseFt > 0 ? '▲' : '▼'} ${Math.floor(Math.round(Math.abs(riseFt) * 12) / 12)} ft ${Math.round(Math.abs(riseFt) * 12) % 12} in`
  // A shot "landing short" of an outline we doubt may well land on GSPro's green: don't call it short.
  // Sand and water short of the green are still real.
  const edgeUnclear = (option: ChipOption) => greenEdgeUncertain && option.verdict === 'short'
    && option.landsOn !== 'bunker' && option.landsOn !== 'water'
  // Nothing lands on the green and stops: the shot to look at first is the highest one left, which
  // lands nearest the green. Never a low one landing short (Brian, 21 Nov).
  const nearest = options.some((o) => o.verdict === 'good') ? null : defaultChip(options, distanceYds)
  const tagFor = (option: ChipOption) => (option === nearest ? 'Best guess'
    : edgeUnclear(option) ? 'Edge unclear'
      : option.rarelyHit && option.verdict === 'fine' ? 'Rarely yours' : TAG[option.verdict] ?? '')
  const aimedThis = aim != null && aim.type === shown
  const current = options.find((o) => o.type === shown) ?? null
  const onlyLine = !current ? 'None of the four finishes at the hole cleanly from here.'
    : current === nearest && current.verdict === 'avoid'
      ? `Nothing finishes cleanly by Looper's map. This comes closest: ${current.reason ?? ''}`.trim()
      : current.verdict === 'avoid' ? current.reason
        : current === nearest && current.verdict === 'fine' && current.reason ? current.reason
        : current === nearest ? 'Nothing lands on the green and stops: the highest shot is the best guess.'
        : current.carries
          ? fromSand && current.carries.surface === 'bunker'
            ? `Out of the bunker: lands ${Math.round(current.carries.landsPastYds)} yd past its edge.`
            : `Carries the ${SURFACE[current.carries.surface]}: lands ${Math.round(current.carries.landsPastYds)} yd past it.`
          : null
  // Landing a yard or more off level changes the swing: say it like sand does (Brian, 21 Nov).
  const heightCounts = current != null && Math.abs(current.levelCarryYds - current.flight.carryYds) >= 1
  // A wedge card leads with the carry to swing for, always: wind, height and air are in it.
  // The same number on the row as in the heading: the carry to swing for.
  // From the rough a wedge needs a slightly bigger swing for the same carry (19 Dec, Brian).
  const playsFor = (option: ChipOption) => (wedge
    ? wedgeSwingYds(option, playRatio, lieYds != null)
    : option.swingLikeYds ?? option.levelCarryYds)
  const roughAdds = (option: ChipOption) => (wedge && lieYds != null ? lieYds : wedge && option.roughSwingRatio
    ? option.levelCarryYds * playRatio * (option.roughSwingRatio - 1) : 0)
  const swingYds = current == null ? null
    : playsFor(current)
  // From sand, or landing well above or below the ball, the swing differs from the flight: the line
  // under the number says why. Same name and colour either way (Brian, 23 Nov).
  const swingDiffers = !wedge && current != null && (current.swingLikeYds != null || heightCounts)
  // In whole yards, as shown, so the parts add up to the big number.
  const playsDelta = current && wedge
    ? Math.round(playsFor(current)) - Math.round(roughAdds(current)) - Math.round(current.flight.carryYds) : 0
  const roughYds = current ? roughAdds(current) : 0
  // The ball this swing sends: a part wedge is swung for the big number, not for where it lands (28 Dec).
  const ball = !current ? null : wedge && swingYds != null ? swingBall(current, swingYds) : current.swingFlight
  // Which flights are the player's own (from their rounds) and which are still GSPro's test shots.
  const own = options.filter((o) => o.ownFlight)
  const listNames = (names: string[]) => (names.length <= 1 ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)
  const sourceNote = own.length === 0
    ? 'From GSPro test shots, not your own swings yet.'
    : `${listNames(own.map((o) => CHIP_LABEL[o.type]))} ${own.length === 1 ? 'uses' : 'use'} your own launch and spin, from your rounds.`
      + (own.length < options.length ? ' The rest are GSPro test shots.' : '')
  const lieOnly = current ? chipLieRead(current, distanceYds, lieLeftRightDeg, lieUpDownDeg) : null
  const breakFt = current ? breakLeftFt?.[current.type] ?? null : null
  // The aim line is the two together; each row below shows its own share.
  const lie = lieOnly ? { ...lieOnly, aimLeftFt: lieOnly.aimLeftFt + (breakFt ?? 0) + windFt } : null
  const aimOff = lie && Math.abs(lie.aimLeftFt) >= 1
  const lieAimOff = lieOnly != null && Math.abs(lieOnly.aimLeftFt) >= 1
  const sideText = lieLeftRightDeg == null ? 'not read' : Math.abs(lieLeftRightDeg) < 0.25 ? 'level'
    : `${Math.abs(lieLeftRightDeg).toFixed(1)}° ${lieLeftRightDeg > 0 ? 'left' : 'right'}`
  const upText = lieUpDownDeg == null ? 'not read' : Math.abs(lieUpDownDeg) < 0.25 ? 'level'
    : `${Math.abs(lieUpDownDeg).toFixed(1)}° ${lieUpDownDeg > 0 ? 'up' : 'down'}`
  return (
    <>
      <section className={`chip-options${wedge ? ' is-wedge' : ''}`} aria-label={wedge ? 'Wedge flights' : 'Chip options'}>
        <div className="chip-options__head">
          {swingYds != null && current ? (
            // From sand, or landing well above or below the ball, the number to play is the swing, not
            // the distance: big and yellow, like a putt's Plays like.
            <div className="chip-options__swing">
              <span>{CHIP_LABEL[current.type]} · fly it</span>
              <b>{yd(swingYds)} YD CARRY</b>
              <small>
                {Math.round(distanceYds)} yd to the pin
                {` · runs ${yd(current.runYds)}`}
                {wedge && Math.abs(playsDelta) >= 1
                  ? ` · lands ${Math.round(current.flight.carryYds)} out: wind, height and air ${playsDelta > 0 ? 'take off' : 'add'} ${Math.round(Math.abs(playsDelta))}`
                  : ''}
                {roughYds >= 1 ? ` · the ${fromSand ? 'sand' : 'rough'} takes off ${Math.round(roughYds)}` : ''}
                {!swingDiffers ? '' : <>
                {heightCounts && current.landingRiseFt != null
                  ? ` · lands ${heightText(current.landingRiseFt)} ${current.landingRiseFt > 0 ? 'above' : 'below'} you`
                  : ''}
                {current.swingLikeYds != null ? ` · the sand takes it down to ${yd(current.flight.carryYds)}` : ` · flies ${yd(current.flight.carryYds)} on this ground`}
                </>}
              </small>
            </div>
          ) : (
            <div className="chip-options__distance">{Math.round(distanceYds)} YDS</div>
          )}
          <div className={`chip-options__aim${aimOff ? ' is-off' : ''}`}>
            <span>AIM</span>
            {aimOff && lie
              ? `${feet(lie.aimLeftFt)} ${lie.aimLeftFt > 0 ? 'left' : 'right'} of the pin`
              : 'at the pin'}
            {fromSand ? <em>Sand adjusted</em> : null}
          </div>
          {inTrees ? (
            <p className="chip-options__edge">
              In the trees. Looper has the read; find your own line out.
            </p>
          ) : null}
          {greenEdgeUncertain ? (
            <p className="chip-options__edge">
              Check where the green starts on your screen. Confirm your aim.
            </p>
          ) : null}
        </div>
        <div className="chip-options__rows" role="radiogroup" aria-label={wedge ? 'Flights' : 'Chips'}>
          <div className="chip-options__cols" aria-hidden="true">
            <span>{wedge ? 'Flight' : 'Shot'}</span><span>Fly</span><span>Run</span><span />
          </div>
          {options.map((option) => (
            <button
              key={option.type}
              type="button"
              role="radio"
              aria-checked={option.type === shown}
              className={`chip-row is-${option.verdict}${edgeUnclear(option) ? ' is-edge-unclear' : ''}${option === nearest ? ' is-nearest' : ''}${option.type === shown ? ' is-shown' : ''}`}
              onClick={() => onShow(option.type)}
            >
              <span className="chip-row__name">{CHIP_LABEL[option.type]}<small>{option.launchDeg}&deg;{wedge ? null : <> · {chipClubHint(option.launchDeg)}</>}</small></span>
              <span className="chip-row__num">{yd(playsFor(option))}</span>
              <span className="chip-row__num">{yd(option.runYds)}</span>
              <span className="chip-row__tag">{tagFor(option)}</span>

            </button>
          ))}
        </div>
        {/* One line, and only what the rows, the tags, the big number and the table don't already say. */}
        {onlyLine ? <p className="chip-options__reason">{onlyLine}</p> : null}
      </section>

      {onAim && current ? (
        <div className={`chip-options__arm-wrap${wedge ? ' is-wedge' : ''}`}>
          <button
            type="button"
            className={`chip-options__arm${!aimedThis || !aim ? '' : aim.state === 'aimed' || aim.state === 'unconfirmed' ? ' is-aimed'
                : aim.state === 'mismatch' || aim.state === 'not-aimed' ? ' is-failed' : ''}`}
            // Avoid is advice, not a lock: Looper's green can be off (Brian, 21 Nov), so any chip can be aimed.
            disabled={aimedThis && aim?.state === 'aiming'}
            onClick={() => onAim(current.type)}
          >
            {aimedThis && aim?.state === 'aiming' ? 'AIMING ON THE MINIMAP…'
              : aimedThis && aim?.state === 'aimed' ? `${CHIP_LABEL[current.type].toUpperCase()} · AIMED · TAP TO RE-AIM`
                : aimedThis && aim?.state === 'unconfirmed' ? `${CHIP_LABEL[current.type].toUpperCase()} · AIM SENT · TAP TO RE-AIM`
                  : aimedThis && aim?.state === 'mismatch' ? `${CHIP_LABEL[current.type].toUpperCase()} · AIM IS OFF · TAP TO RE-AIM`
                    : aimedThis && aim?.state === 'not-aimed' ? `${CHIP_LABEL[current.type].toUpperCase()} · AIM BY HAND · TAP TO RETRY`
                : `HITTING THE ${CHIP_LABEL[current.type].toUpperCase()} · TAP TO AIM`}
          </button>
          {/* Always there, so a message never moves the button. */}
          <p className={`chip-options__arm-note${aimedThis && (aim?.state === 'mismatch' || aim?.state === 'not-aimed') ? ' is-failed' : ''}`}>{aimedThis && aim && aim.state !== 'aiming' ? aim.message : ''}</p>
        </div>
      ) : null}

      <aside className={`chip-conditions${wedge ? ' is-wedge' : ''}`} aria-label={`What is moving this ${word}`}>
        <div className="chip-conditions__title">
          <span>What’s moving this {word}</span>
          <b>{current ? CHIP_LABEL[current.type] : '—'}</b>
        </div>
        {/* Under the ball first (up/down then side, as GSPro lists them), then the green, then the strike. */}
        <div className="chip-conditions__row">
          <span>Up or down slope</span>
          <b>{upText}</b>
          <em>
            {lie && Math.abs(lie.launchDeltaDeg) >= 0.75
              ? `launches ${Math.abs(lie.launchDeltaDeg).toFixed(0)}° ${lie.launchDeltaDeg > 0 ? 'higher: lands softer, runs less' : 'lower: comes in hotter, runs more'} · included in Fly and Run`
              : lieUpDownDeg == null ? '—' : 'no change'}
          </em>
        </div>
        <div className="chip-conditions__row">
          <span>Side slope</span>
          <b>{sideText}</b>
          <em className={lieAimOff ? 'is-off' : ''}>
            {lieAimOff && lieOnly ? `starts it ${lieOnly.aimLeftFt > 0 ? 'right' : 'left'}: ${feet(lieOnly.aimLeftFt)} ${lieOnly.aimLeftFt > 0 ? 'left' : 'right'}` : lieLeftRightDeg == null ? '—' : 'no change to the aim'}
          </em>
        </div>
        <div className="chip-conditions__row">
          <span>Lie</span>
          <b>{fromSand ? 'sand' : /semi/.test(surface) ? 'semi-rough' : /rough/.test(surface) ? 'rough' : 'clean'}</b>
          <em>
            {lieFactors
              ? `keeps ${Math.round(lieFactors.speed * 100)}% of the speed and ${Math.round(lieFactors.spin * 100)}% of the spin${fromSand ? ': pitch or flop only' : ''}`
              : fromSand && wedge ? 'sand takes some speed: included in Fly' : fromSand ? 'about a quarter of the speed gone: bigger swing, pitch or flop only'
                : /rough/.test(surface)
                  ? wedge ? 'a little speed and a third of the spin gone: swing a bit bigger, runs a little more'
                    : 'about a third less spin: runs a little more'
                  : 'no change'}
          </em>
        </div>
        {wedge ? (
          <div className="chip-conditions__row">
            <span>Wind, height and air</span>
            <b>{Math.abs(playsDelta) < 1 ? 'no change' : `${playsDelta > 0 ? '+' : '−'}${Math.round(Math.abs(playsDelta))} yd`}</b>
            <em className={Math.abs(windFt) >= 3 ? 'is-off' : ''}>
              {Math.abs(playsDelta) < 1 ? 'the carry is the number' : 'included in Fly'}
              {Math.abs(windFt) >= 3 ? ` · wind moves it ${windFt > 0 ? 'right' : 'left'}: ${feet(windFt)} ${windFt > 0 ? 'left' : 'right'}` : ''}
            </em>
          </div>
        ) : null}
        <div className="chip-conditions__row">
          <span>To the hole</span>
          <b>{riseText ?? '—'}</b>
          <em>
            {/* The run is what the slope changes, so say the slope it rolls over: from where this shot
                lands to the hole. That can fall away even when the hole is above the ball. */}
            {current?.runGrade != null && Math.abs(current.runGrade) >= 0.005
              ? `${(Math.abs(current.runGrade) * 100).toFixed(1)}% ${current.runGrade > 0 ? 'uphill' : 'downhill'} from where it lands: runs ${current.runGrade > 0 ? 'less' : 'more'} · included in Run`
              : current?.runGrade != null ? 'level from where it lands: no change'
              : riseFt == null ? '—'
              : Math.abs(riseFt) < 0.25 ? 'no change'
                : `${(Math.abs(riseFt) / (distanceYds * 3) * 100).toFixed(1)}% ${riseFt > 0 ? 'uphill: runs less' : 'downhill: runs more'}${hasGreenMap || riseSource === 'GSPro' || riseSource === 'Muni' ? ' · included in Run' : ''}`}
          </em>
        </div>
        <div className="chip-conditions__row">
          <span>Break on the green</span>
          {/* Under a foot still says which way and how many inches: "straight" only when it truly is. */}
          <b>{breakFt == null ? '—' : Math.abs(breakFt) < BREAK_STRAIGHT_FT ? 'straight'
            : Math.abs(breakFt) < 1 ? `${Math.round(Math.abs(breakFt) * 12)} in ${breakFt > 0 ? 'left' : 'right'}`
              : `${feet(breakFt)} ${breakFt > 0 ? 'left' : 'right'}`}</b>
          <em className={breakFt != null && Math.abs(breakFt) >= 1 ? 'is-off' : ''}>
            {breakFt == null ? (hasGreenMap ? '—' : 'no green map here') : Math.abs(breakFt) < BREAK_STRAIGHT_FT ? 'no change to the aim'
              : Math.abs(breakFt) < 1 ? `runs ${breakFt > 0 ? 'left to right' : 'right to left'}, a little: aim stays at the pin`
                : `runs ${breakFt > 0 ? 'left to right' : 'right to left'}: aim ${feet(breakFt)} ${breakFt > 0 ? 'left' : 'right'}`}
          </em>
        </div>
        {pinNotes.length ? (
          <div className="chip-conditions__row">
            <span>Around the pin</span><b />
            <ul className="chip-conditions__notes">{pinNotes.map((note) => <li key={note}>{note}</li>)}</ul>
          </div>
        ) : null}
        {/* The model's assumption, not a measurement: faded, and said so. One line; the info button opens the rest. */}
        <div className="chip-conditions__row is-modeled">
          <span className="chip-conditions__ball-label">
            Ball data
            <button
              type="button"
              className="chip-conditions__info"
              aria-expanded={ballInfoOpen}
              aria-label={ballInfoOpen ? 'Hide more about the ball data' : 'More about the ball data'}
              onClick={() => setBallInfoOpen((open) => !open)}
            >i</button>
          </span>
          <b>{current && ball ? `${Math.round(ball.ballSpeedMph)} mph · ${Math.round(ball.spinRpm / 50) * 50} rpm · ${Math.round(current.launchDeg + (lie?.launchDeltaDeg ?? 0))}°` : '—'}</b>
          {/* Only when mapped trees are within a few yards of this flight: one quiet line, always shown. */}
          {current?.treesClose && current.verdict !== 'avoid' ? (
            <em>Trees close on {current.treesClose === 'both' ? 'both sides' : `the ${current.treesClose}`} of this line.</em>
          ) : null}
          {ballInfoOpen && current ? (
            <>
              <em>{wedge
                ? `${WEDGE_NOTE[current.type as WedgeType].what} · usually ${WEDGE_NOTE[current.type as WedgeType].usually}`
                : `${CHIP_NOTE[current.type as keyof typeof CHIP_NOTE]} · usually a ${chipClubHint(current.launchDeg + (lie?.launchDeltaDeg ?? 0))}`}</em>
              {current.reason && (current.verdict === 'not-needed' || current.verdict === 'short' || current.verdict === 'good') ? (
                <em>{current.reason}</em>
              ) : null}
              <em>{sourceNote}</em>
            </>
          ) : null}
        </div>
      </aside>
    </>
  )
}
