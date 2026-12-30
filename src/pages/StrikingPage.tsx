import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { getClubLabel, type Club } from '../lib/bagConfig'
import { sessionsForSim } from '../lib/bagSim'
import { loadQuickBagInput } from '../lib/quickBagStore'
import { loadSavedSessions, SESSION_HISTORY_UPDATED_EVENT } from '../lib/sessions'
import {
  buildStrikingProfile, COSTLY_CARRY_SHARE, FAIRWAY_HALF_DEPTH_YDS, FAIRWAY_HALF_WIDTH_YDS, greenRadiusYds, isFairwayClub,
  PLAYABLE_CARRY_SHARE, STRIKE_MIN_SWINGS, STRIKE_PARTS, STRIKE_TIERS, strikingInSessions,
  type ClubStriking, type StrikeCause, type StrikePart, type StrikeSwing, type StrikeTier,
} from '../lib/strikingProfile'
import './StrikingPage.css'

const PART_LABEL: Record<StrikePart, string> = { start: 'Start', curve: 'Curve', distance: 'Distance' }
const PART_COLOR: Record<StrikePart, string> = { start: 'var(--strike-start)', curve: 'var(--strike-curve)', distance: 'var(--strike-distance)' }
const TIER_LABEL: Record<StrikeTier, string> = { 'on-target': 'On target', playable: 'Playable', costly: 'Costly', severe: 'Severe' }
const CAUSES: readonly { id: StrikeCause; label: string }[] = [
  { id: 'toe', label: 'Toe hooks' }, { id: 'heel', label: 'Heel fades' }, { id: 'popup', label: 'Pop-ups' }, { id: 'speed', label: 'Speed changes' },
]
type Span = 'last' | 'five' | 'all'
const SPANS: readonly { id: Span; label: string }[] = [{ id: 'last', label: 'Last session' }, { id: 'five', label: 'Last 5' }, { id: 'all', label: 'All' }]
/** One thing at a time picks out swings on the chart. */
type Filter = { by: 'part'; value: StrikePart } | { by: 'tier'; value: StrikeTier } | { by: 'cause'; value: StrikeCause } | null

const percent = (part: number, whole: number) => `${whole ? Math.round((part / whole) * 100) : 0}%`
const biggest = (parts: Readonly<Record<StrikePart, number>>) => STRIKE_PARTS.reduce((best, part) => (parts[part] > parts[best] ? part : best))
/** Shown to a tenth; the biggest part takes up the rounding so the three always add up to the total. */
const shownParts = (parts: Readonly<Record<StrikePart, number>>, total: number) => {
  const round = (value: number) => Math.round(value * 10) / 10
  const main = biggest(parts)
  const shown = { start: round(parts.start), curve: round(parts.curve), distance: round(parts.distance) }
  shown[main] = round(round(total) - STRIKE_PARTS.filter((part) => part !== main).reduce((sum, part) => sum + shown[part], 0))
  return shown
}
const swingColor = (swing: StrikeSwing) => (swing.tier === 'on-target' ? 'var(--strike-on)' : PART_COLOR[swing.mainPart])
const matches = (swing: StrikeSwing, filter: Filter) => !filter
  || (filter.by === 'part' ? swing.tier !== 'on-target' && swing.mainPart === filter.value
    : filter.by === 'tier' ? swing.tier === filter.value : swing.cause === filter.value)
const sideWords = (yds: number, left: string, right: string, none: string) =>
  (Math.round(yds) === 0 ? none : `${Math.abs(Math.round(yds))} ${yds < 0 ? left : right}`)

/** A swing on the chart: the shape says the likely cause, the color the main part. */
function SwingMark({ x, y, size, swing, faded, plain }: { x: number; y: number; size: number; swing: StrikeSwing; faded: boolean; plain: boolean }) {
  const fill = swingColor(swing)
  const opacity = faded ? 0.1 : 1
  const cause = plain ? null : swing.cause
  if (cause === 'toe') return <rect fill={fill} height={size * 1.7} opacity={opacity} transform={`rotate(45 ${x} ${y})`} width={size * 1.7} x={x - size * 0.85} y={y - size * 0.85} />
  if (cause === 'popup') return <rect fill={fill} height={size * 1.9} opacity={opacity} rx={2} width={size * 1.9} x={x - size * 0.95} y={y - size * 0.95} />
  if (cause === 'heel') return <circle cx={x} cy={y} fill="none" opacity={opacity} r={size * 0.8} stroke={fill} strokeWidth={size * 0.55} />
  return <circle cx={x} cy={y} fill={fill} opacity={opacity} r={size} />
}

const CHART = 520
const HALF = CHART / 2

/** Every swing around the stock landing spot. The whole bag is shown as a share of each club's carry. */
function LandingChart({ club, swings, stockOf, filter }: {
  club: ClubStriking | null
  swings: readonly StrikeSwing[]
  stockOf: (club: string) => number
  filter: Filter
}) {
  const carry = club ? club.stock.carryYds : 100
  const spot = (swing: StrikeSwing) => {
    const scale = club ? 1 : 100 / stockOf(swing.club)
    return { side: swing.sideYds * scale, long: swing.longYds * scale }
  }
  const furthest = Math.max(carry * COSTLY_CARRY_SHARE * 1.1, ...swings.map((swing) => Math.max(Math.abs(spot(swing).side), Math.abs(spot(swing).long))))
  const px = (HALF - 14) / furthest
  const rings = [{ radius: carry * PLAYABLE_CARRY_SHARE * px, label: 'playable' }, { radius: carry * COSTLY_CARRY_SHARE * px, label: 'costly' }]
  return (
    <svg aria-label={`${swings.length} swings around the stock landing spot`} className="striking-chart" role="img" viewBox={`0 0 ${CHART} ${CHART}`}>
      <line className="striking-axis" x1={HALF} x2={HALF} y1={16} y2={CHART - 16} />
      <line className="striking-axis" x1={0} x2={CHART} y1={HALF} y2={HALF} />
      {rings.map((ring) => (
        <g key={ring.label}>
          <circle className="striking-ring" cx={HALF} cy={HALF} r={ring.radius} />
          <text className="striking-ring-label" x={HALF + ring.radius * 0.72 + 4} y={HALF + ring.radius * 0.72 + 12}>{ring.label}</text>
        </g>
      ))}
      {club ? (isFairwayClub(club.club)
        ? <rect className="striking-zone" height={FAIRWAY_HALF_DEPTH_YDS * 2 * px} rx={8} width={FAIRWAY_HALF_WIDTH_YDS * 2 * px} x={HALF - FAIRWAY_HALF_WIDTH_YDS * px} y={HALF - FAIRWAY_HALF_DEPTH_YDS * px} />
        : <circle className="striking-zone" cx={HALF} cy={HALF} r={greenRadiusYds(carry) * px} />) : null}
      {swings.map((swing) => {
        const { side, long } = spot(swing)
        return <SwingMark faded={!matches(swing, filter)} key={swing.id} plain={!club} size={club ? 6 : 4} swing={swing} x={HALF + side * px} y={HALF - long * px} />
      })}
      <circle className="striking-stock-spot" cx={HALF} cy={HALF} r={7} />
      <text className="striking-side" textAnchor="middle" x={HALF} y={12}>Long</text>
      <text className="striking-side" textAnchor="middle" x={HALF} y={CHART - 3}>Short</text>
      <text className="striking-side" x={0} y={HALF - 6}>Left</text>
      <text className="striking-side" textAnchor="end" x={CHART} y={HALF - 6}>Right</text>
    </svg>
  )
}

function StockShot({ club }: { club: ClubStriking }) {
  const { startYds, curveYds, carryYds } = club.stock
  const across = 90 / Math.max(20, Math.abs(startYds), Math.abs(startYds + curveYds))
  const startX = 110 + startYds * across
  const landX = 110 + (startYds + curveYds) * across
  const start = sideWords(startYds, 'left', 'right', 'on line')
  const curve = sideWords(curveYds, 'left', 'right', 'none')
  return (
    <div className="striking-stock">
      <h3>Your stock shot</h3>
      <svg aria-label={`Starts ${start}, curves ${curve}, carries ${Math.round(carryYds)}`} role="img" viewBox="0 0 220 260">
        <line className="striking-axis" strokeDasharray="3 5" x1={110} x2={110} y1={246} y2={14} />
        <line stroke="var(--strike-start)" strokeDasharray="5 5" strokeWidth={1.5} x1={110} x2={startX} y1={246} y2={22} />
        <path d={`M 110 246 Q ${110 + startYds * across * 0.6} 110 ${landX} 22`} fill="none" stroke="var(--strike-curve)" strokeLinecap="round" strokeWidth={3} />
        <circle cx={landX} cy={22} fill="var(--rounds-text)" r={6} />
        <circle cx={110} cy={246} fill="var(--rounds-muted)" r={4} />
      </svg>
      <dl>
        <div><dt>Starts</dt><dd style={{ color: 'var(--strike-start)' }}>{start}</dd></div>
        <div><dt>Curves</dt><dd style={{ color: 'var(--strike-curve)' }}>{curve}</dd></div>
        <div><dt>Carries</dt><dd>{Math.round(carryYds)}</dd></div>
      </dl>
    </div>
  )
}

export function StrikingPage() {
  const [sessions, setSessions] = useState(() => loadSavedSessions())
  useEffect(() => {
    const refresh = () => setSessions(loadSavedSessions())
    window.addEventListener(SESSION_HISTORY_UPDATED_EVENT, refresh)
    return () => window.removeEventListener(SESSION_HISTORY_UPDATED_EVENT, refresh)
  }, [])
  const [span, setSpan] = useState<Span>('all')
  const [chosen, setChosen] = useState<string>('Driver')
  const [filter, setFilter] = useState<Filter>(null)

  const everything = useMemo(() => buildStrikingProfile(sessionsForSim(sessions, 'gspro'),
    { leftHanded: loadQuickBagInput()?.handed === 'left' }), [sessions])
  const profile = useMemo(() => {
    if (span === 'all') return everything
    const when = new Map(sessions.map((session) => [session.id, session.startedAt]))
    const played = [...new Set(everything.clubs.flatMap((club) => club.swings.map((swing) => swing.sessionId)))]
      .sort((a, b) => (when.get(b) ?? '').localeCompare(when.get(a) ?? ''))
    return strikingInSessions(everything, new Set(played.slice(0, span === 'last' ? 1 : 5)))
  }, [everything, sessions, span])
  const stockOf = (club: string) => everything.clubs.find((item) => item.club === club)?.stock.carryYds ?? 100

  if (!everything.bag) {
    return (
      <section className="striking">
        <h1>Striking</h1>
        <p className="striking-empty">
          Looper needs {STRIKE_MIN_SWINGS} range swings with one club to know its stock shot. <a href="/looper">Start a session</a> and hit {STRIKE_MIN_SWINGS} with your Driver or 7 iron.
        </p>
      </section>
    )
  }

  const usable = profile.clubs.filter((club) => club.enough)
  const club = chosen === 'bag' ? null : usable.find((item) => item.club === chosen) ?? usable[0] ?? null
  const swings = club ? club.swings : usable.flatMap((item) => item.swings)
  const summary = club ?? profile.bag
  const toggle = (next: NonNullable<Filter>) => setFilter((now) => (now && now.by === next.by && now.value === next.value ? null : next))
  const choose = (next: string) => { setChosen(next); setFilter(null) }
  const tallest = Math.max(1, ...usable.map((item) => item.typicalMissYds))
  const ribbon = [
    ...(profile.bag ? [{ id: 'bag', label: 'Bag', total: profile.bag.typicalMissYds, parts: profile.bag.parts, on: profile.bag.onTarget, swings: profile.bag.swings, enough: true }] : []),
    ...profile.clubs.map((item) => ({ id: item.club, label: item.club, total: item.typicalMissYds, parts: item.parts, on: item.onTarget, swings: item.swings.length, enough: item.enough })),
  ]
  const tierRange = (tier: StrikeTier) => {
    if (tier === 'on-target') return club ? (isFairwayClub(club.club) ? 'finds the fairway' : 'finds the green') : 'finds the fairway or green'
    if (!club) return tier === 'playable' ? 'up to 10% of carry' : tier === 'costly' ? '10 to 20% of carry' : 'over 20%'
    const near = Math.round(club.stock.carryYds * PLAYABLE_CARRY_SHARE)
    const far = Math.round(club.stock.carryYds * COSTLY_CARRY_SHARE)
    return tier === 'playable' ? `up to ${near} yd` : tier === 'costly' ? `${near} to ${far} yd` : `over ${far} yd`
  }
  const shown = summary ? shownParts(summary.parts, summary.typicalMissYds) : null
  const main = summary ? biggest(summary.parts) : null
  const causes = club ? CAUSES.map((cause) => ({ ...cause, count: club.swings.filter((swing) => swing.cause === cause.id).length })).filter((cause) => cause.count > 0) : []

  return (
    <section className="striking">
      <header className="striking-header">
        <div>
          <h1>Striking</h1>
          <p>How far your range swings finish from your own stock shot, and why.</p>
        </div>
        <div aria-label="Sessions" className="striking-windows" role="radiogroup">
          {SPANS.map((item) => (
            <button aria-checked={span === item.id} key={item.id} onClick={() => { setSpan(item.id); setFilter(null) }} role="radio" type="button">{item.label}</button>
          ))}
        </div>
      </header>

      <div aria-label="Clubs" className="striking-ribbon" role="group">
        {ribbon.map((item) => (
          <button
            aria-pressed={item.id === (club?.club ?? 'bag')} className={item.enough ? undefined : 'is-thin'} disabled={!item.enough}
            key={item.id} onClick={() => choose(item.id)} type="button"
          >
            <strong>{item.label}</strong>
            <span aria-hidden="true" className="striking-bar">
              {item.enough ? (['distance', 'curve', 'start'] as const).map((part) => (
                <i key={part} style={{ height: `${(Math.max(0, item.parts[part]) / tallest) * 100}%`, background: PART_COLOR[part] }} />
              )) : null}
            </span>
            {item.enough ? <><span>{Math.round(item.total)} yd</span><b>{percent(item.on, item.swings)}</b></> : <span>{item.swings} of {STRIKE_MIN_SWINGS}</span>}
          </button>
        ))}
      </div>
      <p className="striking-key">
        {STRIKE_PARTS.map((part) => <span key={part}><i style={{ background: PART_COLOR[part] }} />{PART_LABEL[part]}</span>)}
        <span>Bar: typical miss. Percent: swings on target.</span>
      </p>

      {summary && shown && main ? (
        <>
          <div className="striking-main">
            <div className="striking-total">
              <h2>{club ? getClubLabel(club.club as Club) : 'Your bag'}</h2>
              <p className="striking-big">{Math.round(summary.typicalMissYds)}<small> yd</small></p>
              <p>typical miss, {swings.length} {swings.length === 1 ? 'swing' : 'swings'}</p>
              <p className="striking-on"><strong>{percent(summary.onTarget, swings.length)}</strong> on target</p>
              <p className="striking-mostly" style={{ background: PART_COLOR[main] }}>Mostly {PART_LABEL[main].toLowerCase()}</p>
            </div>
            <div className="striking-detail">
              <div aria-hidden="true" className="striking-split">
                {STRIKE_PARTS.map((part) => <i key={part} style={{ flexGrow: Math.max(0, shown[part]), background: PART_COLOR[part] }} />)}
              </div>
              <div className="striking-parts">
                {STRIKE_PARTS.map((part) => {
                  const why = club && part !== 'start' ? club.why[part] : null
                  return (
                    <button
                      aria-pressed={filter?.by === 'part' && filter.value === part} key={part} onClick={() => toggle({ by: 'part', value: part })}
                      style={{ '--part': PART_COLOR[part] } as CSSProperties} type="button"
                    >
                      <span className="striking-part-head"><b>{PART_LABEL[part]}</b><strong>{shown[part].toFixed(1)}</strong></span>
                      {why ? (
                        <>
                          <span aria-hidden="true" className="striking-why"><i style={{ width: percent(why.first.yds, why.first.yds + why.second.yds) }} /></span>
                          <span className="striking-why-row"><span>{why.first.label}</span><span>{why.first.yds.toFixed(1)}</span></span>
                          <span className="striking-why-row is-second"><span>{why.second.label}</span><span>{why.second.yds.toFixed(1)}</span></span>
                        </>
                      ) : null}
                    </button>
                  )
                })}
              </div>
              <div className="striking-tiers">
                {STRIKE_TIERS.map((tier) => {
                  const mine = swings.filter((swing) => swing.tier === tier)
                    .sort((a, b) => STRIKE_PARTS.indexOf(a.mainPart) - STRIKE_PARTS.indexOf(b.mainPart))
                  return (
                    <button aria-pressed={filter?.by === 'tier' && filter.value === tier} key={tier} onClick={() => toggle({ by: 'tier', value: tier })} type="button">
                      <span className="striking-tier-name"><b>{TIER_LABEL[tier]}</b><small>{tierRange(tier)}</small></span>
                      <span aria-hidden="true" className={`striking-squares${club ? '' : ' is-small'}`}>
                        {mine.map((swing) => <i key={swing.id} style={{ background: swingColor(swing) }} />)}
                      </span>
                      <span className="striking-tier-count"><b>{mine.length}</b><small>{percent(mine.length, swings.length)}</small></span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          <div className="striking-lower">
            <LandingChart club={club} filter={filter} stockOf={stockOf} swings={swings} />
            {club ? <StockShot club={club} /> : null}
            {club ? (
              <div className="striking-causes">
                <h3>Likely causes</h3>
                {causes.map((cause) => (
                  <button aria-pressed={filter?.by === 'cause' && filter.value === cause.id} key={cause.id} onClick={() => toggle({ by: 'cause', value: cause.id })} type="button">
                    <i aria-hidden="true" className={`striking-mark is-${cause.id}`} /><span>{cause.label}</span><strong>{cause.count}</strong>
                  </button>
                ))}
                {causes.length === 0 ? <p>No toe, heel, pop-up or speed pattern with this club.</p> : <p>Worked out from how the ball flew, not measured on the face.</p>}
              </div>
            ) : null}
          </div>
        </>
      ) : <p className="striking-empty">No swings here with a club Looper knows yet. Try All.</p>}
    </section>
  )
}
