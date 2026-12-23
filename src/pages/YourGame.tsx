import { buildYourGame, FIRM_SHOTS, GIMME_CIRCLE_FT, SHOTS_PER_DOT, type LadderRung, type Moment, type MomentBucket, type Segment, type StackColumn } from '../lib/yourGame'
import { useMemo, useState } from 'react'
import type { RoundSummary } from '../lib/roundHistory'
import { describeRoundWindow, EARLY_READ_ROUNDS, roundsInWindow, type RoundWindow } from '../lib/roundWindow'

/** Full rounds (90 holes) before most calls here are firm. */
const FIRM_HOLES = 90
/** Bars run from −0.5 to +0.5 strokes per shot. */
const BAR_SCALE = 0.5

const MINUS = '−'
const signed = (value: number, digits = 2) => {
  const rounded = Number(value.toFixed(digits))
  if (rounded === 0) return (0).toFixed(digits)
  return `${rounded > 0 ? '+' : MINUS}${Math.abs(rounded).toFixed(digits)}`
}
/** A miss at the hole: inches up to 3 ft, then feet and inches. */
const inchesAtHole = (feet: number | null) => {
  if (feet == null) return '–'
  const inches = Math.round(feet * 12)
  return inches < 36 ? `${inches} in.` : `${Math.floor(inches / 12)} ft ${inches % 12} in.`
}

const tone = (value: number | null) =>
  value == null ? 'is-even' : value >= 0.05 ? 'is-gain' : value <= -0.05 ? 'is-loss' : 'is-even'

/** Diverging bar around zero, with an optional marker (your typical shot). */
function PerShotBar({ value, marker }: { value: number | null; marker?: number | null }) {
  const width = value == null ? 0 : (Math.min(Math.abs(value), BAR_SCALE) / BAR_SCALE) * 50
  const markerLeft = marker == null ? null : 50 + (Math.max(-BAR_SCALE, Math.min(BAR_SCALE, marker)) / BAR_SCALE) * 50
  return (
    <span className="yourgame-bar" aria-hidden="true">
      <span className="yourgame-bar-axis" />
      {value != null ? (
        <span
          className={value >= 0 ? 'is-gain-bar' : 'is-loss-bar'}
          style={value >= 0 ? { left: '50%', width: `${width}%` } : { left: `${50 - width}%`, width: `${width}%` }}
        />
      ) : null}
      {markerLeft != null ? <span className="yourgame-bar-marker" style={{ left: `${markerLeft}%` }} /> : null}
    </span>
  )
}

function Dots({ shots }: { shots: number }) {
  const on = Math.min(5, Math.floor(shots / SHOTS_PER_DOT))
  return (
    <span className="yourgame-dots" aria-label={`${shots} of ${FIRM_SHOTS} shots for a firm call`} role="img">
      {[0, 1, 2, 3, 4].map((i) => <span className={i < on ? 'is-on' : undefined} key={i} />)}
    </span>
  )
}

/** Height of the stacked chart's plot, px. */
const STACK_HEIGHT = 240
/** Room each part's name needs, px. */
const STACK_ROW_PX = 22
/** Width of the lines tying names to their parts, px. */
const STACK_TIE_PX = 18

/**
 * Every area of the game as one slim column, split into its parts (Brian, 7 Dec: the spider idea
 * as stacked bars). Each area is one shape, so the four compare at a glance; its parts are tints
 * of one colour, named beside the bar, and only compare with each other. Below the line is
 * strokes lost per round, above it strokes gained, on one scale for all four.
 */
function GameStack({ columns }: { columns: readonly StackColumn[] }) {
  const down = (column: StackColumn) => column.slices.reduce((sum, s) => sum + Math.max(0, -s.perRound), 0)
  const up = (column: StackColumn) => column.slices.reduce((sum, s) => sum + Math.max(0, s.perRound), 0)
  const maxDown = Math.max(0.2, ...columns.map(down))
  const maxUp = Math.max(0.2, ...columns.map(up))
  const perStroke = STACK_HEIGHT / (maxDown + maxUp)
  const zero = maxUp * perStroke
  return (
    <div className="yourgame-stack" role="group" aria-label="Strokes gained per round by area, split into parts">
      {columns.map((column) => {
        // The biggest part of each side is the strongest tint; smaller parts fade.
        const gains = column.slices.filter((s) => s.perRound > 0)
        const losses = column.slices.filter((s) => s.perRound <= 0)
        const tintOf = new Map<string, number>()
        for (const side of [losses, gains]) {
          [...side].sort((x, y) => Math.abs(y.perRound) - Math.abs(x.perRound))
            .forEach((s, rank) => tintOf.set(s.label, Math.max(0.24, 0.6 - rank * 0.12)))
        }
        const kind = (s: StackColumn['slices'][number]) => (s.label === 'Length vs tour' ? 'is-given' : s.perRound > 0 ? 'is-gain-part' : 'is-loss-part')
        // Where each part sits: gains stack up from the zero line, losses down from it.
        const placed: { slice: StackColumn['slices'][number]; top: number; height: number }[] = []
        let cursor = zero - gains.reduce((sum, s) => sum + s.perRound, 0) * perStroke
        for (const s of gains) { const height = s.perRound * perStroke; placed.push({ slice: s, top: cursor, height }); cursor += height }
        cursor = zero
        for (const s of losses) { const height = -s.perRound * perStroke; placed.push({ slice: s, top: cursor, height }); cursor += height }
        // Each name sits level with its part; where parts are thin the names spread out and a line ties them back.
        const labelY = placed.map((p) => p.top + p.height / 2)
        for (let i = 1; i < labelY.length; i += 1) labelY[i] = Math.max(labelY[i], labelY[i - 1] + STACK_ROW_PX)
        const floor = Math.max(STACK_HEIGHT, labelY.length * STACK_ROW_PX) - STACK_ROW_PX / 2
        if (labelY.length && labelY[labelY.length - 1] > floor) {
          labelY[labelY.length - 1] = floor
          for (let i = labelY.length - 2; i >= 0; i -= 1) labelY[i] = Math.min(labelY[i], labelY[i + 1] - STACK_ROW_PX)
        }
        const height = Math.max(STACK_HEIGHT, (labelY[labelY.length - 1] ?? 0) + STACK_ROW_PX / 2)
        const head = (
          <>
            <span>{column.label}</span>
            <strong className={tone(column.total)}>{column.total == null ? '–' : signed(column.total)}</strong>
          </>
        )
        return (
          <div className="yourgame-stack-col" key={column.id}>
            {column.href
              ? <a className="yourgame-stack-head" href={column.href}>{head}</a>
              : <div className="yourgame-stack-head">{head}</div>}
            <div className="yourgame-stack-body" style={{ height: `${height}px` }}>
              <span className="yourgame-stack-zero" style={{ top: `${zero}px` }} />
              {placed.map((p) => (
                <span
                  aria-hidden="true"
                  className={`yourgame-stack-part ${kind(p.slice)}`}
                  key={p.slice.label}
                  style={{ top: `${p.top}px`, height: `${Math.max(1, p.height - 1)}px`, opacity: tintOf.get(p.slice.label) }}
                  title={`${p.slice.label}: ${signed(p.slice.perRound)} a round, ${p.slice.shots} shots`}
                />
              ))}
              <svg aria-hidden="true" className="yourgame-stack-ties" height={height} width={STACK_TIE_PX}>
                {placed.map((p, i) => (
                  <line key={p.slice.label} x1={0} x2={STACK_TIE_PX} y1={p.top + p.height / 2} y2={labelY[i]} />
                ))}
              </svg>
              <ul className="yourgame-stack-key">
                {placed.map((p, i) => (
                  <li key={p.slice.label} style={{ top: `${labelY[i]}px` }}>
                    <i className={kind(p.slice)} style={{ opacity: Math.min(1, (tintOf.get(p.slice.label) ?? 0.5) + 0.25) }} />
                    <span>{p.slice.label}</span>
                    <span className={`yourgame-stack-num ${p.slice.label === 'Length vs tour' ? '' : tone(p.slice.perRound)}`}>{signed(p.slice.perRound, 1)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** Shots per area on show; "Show more" opens each area to five. */
const MOMENTS_SHOWN = 3

const LIE_WORDS: Record<string, string> = { rough: 'rough', 'deep-rough': 'deep rough', sand: 'sand', fringe: 'semi-rough' }

const AREA_WORDS: Record<string, string> = { 'off-the-tee': 'Tee', approach: 'Approach', 'around-green': 'Around green', putting: 'Putting' }

/**
 * The shot in a line. The club is named only when the player locked it in beside Live Caddie:
 * otherwise it is GSPro's guess from the bag mapping, which most players never set (Brian, 7 Dec),
 * so the shot goes by its number on the hole.
 */
const momentLine = ({ shot }: Moment) => {
  const feet = (yards: number) => `${Math.max(1, Math.round(yards * 3))} ft`
  const who = shot.clubSource === 'armed' && shot.club && shot.lockFits !== false ? shot.club : `Shot ${shot.number}`
  if (shot.isPutt) {
    const from = shot.startYds != null ? `${feet(shot.startYds)} putt` : 'putt'
    return `${who} · ${from}, ${shot.holed ? 'holed' : `left ${feet(shot.endYds)}`}`
  }
  const lie = LIE_WORDS[shot.startLie] ? ` in ${LIE_WORDS[shot.startLie]}` : ''
  const result = shot.penalty === 're-hit' ? 'out of bounds'
    : shot.penalty === 'drop' ? 'penalty drop'
    : shot.penalty === 'stroke' ? 'extra stroke counted'
      : shot.holed ? 'holed'
        : shot.endLie === 'green' ? `to ${feet(shot.endYds)}`
          : `${Math.round(shot.endYds)} yd left${LIE_WORDS[shot.endLie] ? ` in ${LIE_WORDS[shot.endLie]}` : ''}`
  if (shot.category === 'off-the-tee') {
    // How far it went, when GSPro's positions are there to measure it.
    const yards = shot.start && shot.end && !shot.penalty ? Math.round(Math.hypot(shot.end.x - shot.start.x, shot.end.z - shot.start.z) * 1.0936133) : null
    const where = shot.penalty ? result : shot.endLie === 'fairway' ? 'fairway' : LIE_WORDS[shot.endLie] ?? null
    return `${who} · ${yards != null ? `${yards} yd` : 'tee shot'}${where ? `, ${where}` : ''}${shot.penalty ? '' : `, ${Math.round(shot.endYds)} yd left`}`
  }
  return `${who} · ${shot.startYds != null ? `from ${Math.round(shot.startYds)} yd${lie}` : 'shot'}, ${result}`
}

const momentDay = (playedAt: string | null) => {
  if (!playedAt) return ''
  const date = new Date(playedAt)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Hero shots or Carnage, by area: one label on the left for the area's few shots. Each row opens its round. */
function Moments({ title, kind, buckets, all }: { title: string; kind: 'is-hero' | 'is-carnage'; buckets: readonly MomentBucket[]; all: boolean }) {
  const filled = buckets.filter((bucket) => bucket.moments.length > 0)
  return (
    <div className="yourgame-moments-col">
      <h2 className={kind}>
        <svg aria-hidden="true" className="yourgame-moment-icon" fill="none" height="18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 24 24" width="18">
          {kind === 'is-hero'
            ? <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />
            : <path d="M13.5 2.5L5 13.5h6l-1.5 8L19 10.5h-6z" />}
        </svg>
        <span>{title}</span>
      </h2>
      {filled.length === 0 ? <p className="rounds-muted">None yet in these rounds.</p> : filled.map((bucket) => (
        <div className="yourgame-moment-area" key={bucket.category}>
          <span className="yourgame-moment-tag">{AREA_WORDS[bucket.category]}</span>
          <ol>
            {(all ? bucket.moments : bucket.moments.slice(0, MOMENTS_SHOWN)).map((moment) => (
              <li key={`${moment.roundId}-${moment.shot.holeNumber}-${moment.shot.number}`}>
                <a href={`/rounds/${moment.roundId}?hole=${moment.shot.holeNumber}`}>
                  <strong className={tone(moment.shot.sg)}>{signed(moment.shot.sg as number)}</strong>
                  <span>
                    <span>{momentLine(moment)}</span>
                    <span className="rounds-muted" title={momentDay(moment.playedAt)}>{moment.courseName} · hole {moment.shot.holeNumber}</span>
                  </span>
                </a>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  )
}

/** Both lists side by side; one "Show more" opens every area in both, so the columns stay level. */
function MomentsSection({ heroes, carnage }: { heroes: readonly MomentBucket[]; carnage: readonly MomentBucket[] }) {
  const [all, setAll] = useState(false)
  const more = [...heroes, ...carnage].some((bucket) => bucket.moments.length > MOMENTS_SHOWN)
  return (
    <section className="rounds-section yourgame-moments" aria-label="Best and worst shots by area">
      <Moments all={all} buckets={heroes} kind="is-hero" title="Hero shots" />
      <Moments all={all} buckets={carnage} kind="is-carnage" title="Carnage" />
      {more ? (
        <button className="round-window-all yourgame-moments-more" onClick={() => setAll((value) => !value)} type="button">
          {all ? 'Show fewer' : 'Show more'}
        </button>
      ) : null}
    </section>
  )
}

function SegmentCell({ segment }: { segment: Segment }) {
  return (
    <div className="yourgame-leak">
      <strong className={tone(segment.perRound)}>{signed(segment.perRound, 1)}</strong>
      <span className="yourgame-leak-label">
        {segment.href ? <a className="yourgame-leak-link" href={segment.href}>{segment.label}</a> : segment.label}
      </span>
      <span className="rounds-muted">{segment.detail}</span>
      <span className={`yourgame-tag${segment.early ? ' is-early' : ''}`}>
        {segment.early ? `Early read · ${segment.shots} shots` : `${segment.shots} shots`}
      </span>
    </div>
  )
}

const rungRow = (rung: LadderRung, typical: number | null) => (
  <tr key={rung.label}>
    <td><strong>{rung.label}</strong></td>
    <td className="is-num">{rung.shots || '–'}</td>
    <td className="is-num">{rung.shots ? `${rung.onGreen}/${rung.shots}` : '–'}</td>
    <td className="is-num">{rung.avgLeaveFt != null ? `${Math.round(rung.avgLeaveFt)} ft` : '–'}</td>
    <td className="yourgame-bar-cell"><PerShotBar marker={typical} value={rung.sgPerShot} /></td>
    <td className={`is-num ${tone(rung.sgPerShot)}`}>{rung.sgPerShot != null ? signed(rung.sgPerShot) : '–'}</td>
    <td><Dots shots={rung.shots} /></td>
  </tr>
)

export function YourGame({ rounds, roundWindow, onRoundWindow }: {
  rounds: readonly RoundSummary[]
  /** Chosen in the top ribbon, shared with Putting. */
  roundWindow: RoundWindow
  onRoundWindow: (next: RoundWindow) => void
}) {
  // Old golf fades out: the page opens on the last six months, with the rest a tap away.
  const now = useMemo(() => new Date(), [])
  const inWindow = useMemo(() => roundsInWindow(rounds, roundWindow, now), [rounds, roundWindow, now])
  const allCount = useMemo(() => roundsInWindow(rounds, 'all', now).length, [rounds, now])
  const thinWindow = roundWindow === 'recent' && inWindow.length < EARLY_READ_ROUNDS && allCount > inWindow.length
  const game = useMemo(() => buildYourGame(inWindow), [inWindow])
  const progress = Math.min(100, (game.holes / FIRM_HOLES) * 100)

  return (
    <main className="rounds-main yourgame">
      <header className="yourgame-header">
        <div className="yourgame-intro">
          <span className="rounds-eyebrow">Your game</span>
          <div className="putting-title">
            <h1 className="rounds-display-title">Where you lose strokes</h1>
            <details className="putting-info">
              <summary aria-label="Why the tour benchmark"><span aria-hidden="true">i</span></summary>
              <div>
                <p><b>Why the tour.</b> Every number here is strokes gained against the PGA Tour average: how many strokes a tour player takes to hole out from the same spot, compared with what you took.</p>
                <p><b>Why not your handicap.</b> The tour is the only level with reliable, shot-by-shot numbers from every distance and lie. There is nothing as solid and widely usable for a 5, a 15 or a 25 handicap, so a handicap benchmark would be a guess.</p>
                <p><b>How to read it.</b> Nearly everyone is minus against the tour, so the total matters less than the shape: the tallest bar is where your strokes go, and its biggest part is where to start.</p>
              </div>
            </details>
          </div>
          <p className="rounds-muted">Strokes per round against the tour: lost below the line, gained above.</p>
          <a className="rounds-ai-link" href="/data">Ask Claude or Gemini about your game →</a>
        </div>
        <div className="yourgame-data">
          <span className="rounds-label">Data behind this page</span>
          <strong>{game.holes} holes</strong>
          <div className="rounds-progress" aria-hidden="true"><div style={{ width: `${progress}%` }} /></div>
          <span className="rounds-muted">
            From {describeRoundWindow(roundWindow, inWindow.length)}.
            {thinWindow ? (
              <> An early read: {allCount} rounds in all. <button className="round-window-all" onClick={() => onRoundWindow('all')} type="button">See all</button></>
            ) : null}
          </span>
        </div>
      </header>

      {game.holes === 0 ? (
        <section className="rounds-section">
          <p className="rounds-muted">Play a round in GSPro with the companion running and this page fills in.</p>
        </section>
      ) : (
        <>
          <section className="rounds-catstrip yourgame-catstrip">
            <GameStack columns={game.stack} />
          </section>

          <section className="rounds-section">
            <div className="rounds-section-head">
              <h2>Your biggest leaks</h2>
              <span className="rounds-muted">Strokes per round against the tour</span>
            </div>
            {game.leaks.length ? (
              <div className="yourgame-leaks">{game.leaks.map((s) => <SegmentCell key={s.id} segment={s} />)}</div>
            ) : (
              <p className="rounds-muted">Nothing costs you a tenth of a stroke a round against the tour yet.</p>
            )}
            {game.strengths.length ? (
              <div className="rounds-keyline yourgame-strengths">
                <span className="rounds-keyline-label is-hero">Holding up</span>
                <div className="rounds-keyline-shots">
                  {game.strengths.map((s) => (
                    <span className="yourgame-strength" key={s.id}>
                      <strong className={tone(s.perRound)}>{signed(s.perRound, 1)}</strong> {s.label}
                      <span className="rounds-muted"> · {s.shots} shots</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </section>

          <section className="rounds-section">
            <div className="rounds-section-head">
              <h2>Approach and short game, by distance</h2>
              <span className="rounds-muted">
                Bar = strokes gained per shot vs tour. Gold line = your typical shot
                {game.typical != null ? ` (${signed(game.typical)})` : ''}.
              </span>
            </div>
            <div className="rounds-table-wrap yourgame-table-wrap">
              <table className="rounds-table yourgame-ladder">
                <thead>
                  <tr>
                    <th scope="col">Distance</th>
                    <th className="is-num" scope="col">Shots</th>
                    <th className="is-num" scope="col">On green</th>
                    <th className="is-num" scope="col">Avg leave</th>
                    <th className="yourgame-bar-head" scope="col">{MINUS}0.5 · per shot · +0.5</th>
                    <th className="is-num" scope="col">SG / shot</th>
                    <th scope="col">Data</th>
                  </tr>
                </thead>
                <tbody>{game.ladder.map((rung) => rungRow(rung, game.typical))}</tbody>
              </table>
            </div>
            <p className="rounds-muted yourgame-foot">Each dot is {SHOTS_PER_DOT} shots; five dots ({FIRM_SHOTS} shots) is a firm call.</p>
          </section>

          <div className="yourgame-pair">
            <section className="rounds-section">
              <div className="rounds-section-head">
                <h2>Last round vs your normal</h2>
                <span className="rounds-muted">
                  {game.vsNormal
                    ? `${game.vsNormal.courseName} against your earlier rounds (${game.vsNormal.normalHoles} holes).`
                    : 'Needs a second round to compare with.'}
                </span>
              </div>
              {game.vsNormal ? (
                <div className="yourgame-scroll">
                <table className="rounds-table yourgame-vs">
                  <thead>
                    <tr>
                      <th scope="col">Shot type</th>
                      <th className="is-num" scope="col">Shots</th>
                      <th className="yourgame-bar-head" scope="col">Per shot</th>
                      <th className="is-num" scope="col">Round</th>
                    </tr>
                  </thead>
                  <tbody>
                    {game.vsNormal.rows.map((row) => (
                      <tr key={row.label}>
                        <td><strong>{row.label}</strong></td>
                        <td className="is-num">{row.shots || '–'}</td>
                        <td className="yourgame-bar-cell"><PerShotBar value={row.perShot} /></td>
                        <td className={`is-num ${tone(row.roundTotal)}`}>{row.roundTotal != null ? signed(row.roundTotal, 1) : '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              ) : (
                <p className="rounds-muted">Once there are two rounds, the latest is set against the ones before it, shot type by shot type.</p>
              )}
            </section>

            <section className="rounds-section">
              <div className="rounds-section-head">
                <h2>Putting by length</h2>
                <a className="yourgame-putting-link" href="/game/putting">Putting deep dive →</a>
                <span className="rounds-muted">
                  Inside the {GIMME_CIRCLE_FT}–6 ft gimme circle there&apos;s nothing to read
                  {game.gimmes ? ` (${game.gimmes} gimmes)` : ''}; rounds with auto putt on are left out.
                  Read, Line and Pace show how far each typically puts you from the hole at that length.
                </span>
              </div>
              <div className="yourgame-scroll">
              <table className="rounds-table yourgame-putts">
                <thead>
                  <tr>
                    <th scope="col">Length</th>
                    <th className="is-num" scope="col">Made</th>
                    <th className="is-num" scope="col">SG / putt</th>
                    <th className="is-num" scope="col">Read</th>
                    <th className="is-num" scope="col">Line</th>
                    <th className="is-num" scope="col">Pace</th>
                  </tr>
                </thead>
                <tbody>
                  {game.putting.map((bucket) => (
                    <tr key={bucket.label}>
                      <td><strong>{bucket.label}</strong></td>
                      <td className="is-num">{bucket.putts ? `${bucket.made} of ${bucket.putts}` : '–'}</td>
                      <td className={`is-num ${tone(bucket.sgPerPutt)}`}>{bucket.sgPerPutt != null ? signed(bucket.sgPerPutt) : '–'}</td>
                      <td className="is-num">{inchesAtHole(bucket.readFt)}</td>
                      <td className="is-num">{inchesAtHole(bucket.lineFt)}</td>
                      <td className="is-num">{inchesAtHole(bucket.paceFt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </section>
          </div>

          <div className="yourgame-pair">
            <section className="rounds-section yourgame-coming">
              <div className="rounds-section-head">
                <h2>When you take some off</h2>
                <span className="yourgame-tag">Needs Live Caddie logging</span>
              </div>
              <p className="rounds-muted">
                Shots where the club you armed was longer than the carry Looper asked for, by how much you took off:
                do you come up short, and how often do you find the green? Without the armed club, a smooth 7-iron looks
                like a full 8-iron, so this fills in from Live Caddie rounds.
              </p>
            </section>
            <section className="rounds-section yourgame-coming">
              <div className="rounds-section-head">
                <h2>Off the tee by hole shape</h2>
                <span className="yourgame-tag">Coming</span>
              </div>
              <p className="rounds-muted">
                Fairways, misses and strokes gained on dogleg lefts, straight holes and dogleg rights, set against your
                stock shot shape.
              </p>
            </section>
          </div>

          {[...game.heroes, ...game.carnage].some((bucket) => bucket.moments.length > 0) ? (
            <MomentsSection carnage={game.carnage} heroes={game.heroes} />
          ) : null}

          <section className="yourgame-how rounds-muted">
            <strong>How this is worked out.</strong> Every number is strokes gained against the PGA Tour baseline. A leak is
            what a shot type loses per shot, times how often it comes up in 18 holes. Tee shots, each approach and
            short-game distance, rough, sand and putting's read, start line and pace all compete for the three places.
            Your typical shot (the gold line) is your average approach or short-game shot{game.typical != null ? `: ${signed(game.typical)} vs tour` : ''}.
          </section>
        </>
      )}
    </main>
  )
}
