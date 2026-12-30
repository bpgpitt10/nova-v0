import type { ReactNode } from 'react'
import type { ClubAimEvaluation } from '../liveCaddie/aimOptimization'
import './LiveCaddieMapPolish.css'
import './LiveCaddieIA.css'
import './LiveCaddieDesignTune.css'
import { outcomeTiles } from '../liveCaddie/outcomeShares'

const OUTCOME_PLACEHOLDER = ['Success', 'Manageable', 'Trouble', 'Catastrophe']
  .map((label) => ({ label, percent: 0, text: '—' }))

type ConditionsMathPanelProps = {
  evaluation: ClubAimEvaluation | null
  /** Yards the asked-for smooth swing lands under a full one here. */
  smoothYds?: number
  windMph: number
  windRelativeDeg: number
  hasLiveWind: boolean
  elevationDeltaFt: number | null
  lieUpDownDeg?: number | null
  /** Where the lie slope came from, in the player's words. Null: GSPro's own wording. */
  lieDetail?: string | null
  lieLeftRightDeg?: number | null
  strategyMode?: boolean
  strategyEffectiveDistanceYds?: number | null
  strategyEffectiveLateralYds?: number | null
  /** A part wedge flown on its own (partialSwing): its own rows, in place of a share of the full club's. */
  strategyParts?: Readonly<{ swingYds: number; altitudeYds: number; windYds: number; heightYds: number; surfaceYds: number; windDriftYds: number }> | null
  strategyRiseFt?: number | null
  strategyAdjustmentScale?: number
  /** GSPro-only course: unmapped ground shows as "In play", not trouble. */
  unmappedInPlay?: boolean
  /** Distance from the expected finish to the pin (yd); null when unknown. */
  leavesYds?: number | null
  /** Where the altitude came from, for its row: GSPro's own, or Looper's map before GSPro reports it. */
  altitudeSource?: 'gspro' | 'muni' | 'map' | null
  /** Read GSPro's wind again now (gusty days swirl). */
  onRefreshWind?: () => void
  windRefreshing?: boolean
  /**
   * The engine's numbers for the pick and the alternatives, serialized, so the
   * Arm bridge (liveClubAttribution) can record them with the decision.
   */
  decisionOptions?: string | null
}

type LandingElevationAwareEvaluation = ClubAimEvaluation & {
  landingElevationDeltaFt?: number | null
  landingElevationSource?: string | null
}

const finite = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const signedYards = (value: number | null | undefined) =>
  finite(value) ? `${value >= 0 ? '+' : ''}${value.toFixed(1)} yd` : '—'

/**
 * What a condition does to the yardage the shot PLAYS: a ball that carries 4 yd farther plays 4 yd
 * shorter, so it shows as -4. The same sign as the Simple card and as "147 plays like 143". Until
 * 22 Dec the rows showed the ball's own change (+3.8 beside Simple's -4 on the same shot; Brian:
 * "seemingly very wrong").
 */
const playsYards = (carryDeltaYds: number | null | undefined) => {
  if (!finite(carryDeltaYds)) return '—'
  if (Math.abs(carryDeltaYds) < 0.05) return '0.0 yd'
  return `${carryDeltaYds < 0 ? '+' : '−'}${Math.abs(carryDeltaYds).toFixed(1)} yd`
}

const lateralYards = (value: number | null | undefined) => {
  if (!finite(value)) return '—'
  if (Math.abs(value) < 0.05) return '0.0 yd'
  return `${Math.abs(value).toFixed(1)} yd ${value > 0 ? 'R' : 'L'}`
}

const carrySummary = (value: number | null | undefined) => {
  if (!finite(value) || Math.abs(value) < 0.05) return 'plays its distance'
  return `plays ${Math.abs(value).toFixed(1)} yd ${value > 0 ? 'shorter' : 'longer'}`
}

const lateralSummary = (value: number | null | undefined) => {
  if (!finite(value) || Math.abs(value) < 0.05) return 'no lateral change'
  return `${Math.abs(value).toFixed(1)} yd ${value > 0 ? 'right' : 'left'}`
}

/**
 * What the expected shot leaves to the pin. Replaced "Expected finish", the
 * shot's average miss off the aim line ("0.4 yd right" on a drive): true,
 * but nothing a golfer plays off (Brian, 11/9). Inside 30 yd, feet.
 */
const leavesText = (yds: number | null | undefined) => {
  if (!finite(yds)) return '—'
  if (yds < 1) return 'In the hole'
  if (yds < 30) return `${Math.round(yds * 3)} ft`
  return `${Math.round(yds)} yd`
}

const pct = (value: number | null | undefined) => {
  if (!finite(value)) return '—'
  const percentage = value * 100
  if (percentage > 0 && percentage < 1) return '<1%'
  return `${Math.round(percentage)}%`
}

const upDownLie = (value: number | null | undefined) => {
  if (!finite(value)) return '—'
  if (Math.abs(value) < 0.05) return '0.0° UP'
  return `${Math.abs(value).toFixed(1)}° ${value > 0 ? 'UP' : 'DOWN'}`
}

const leftRightLie = (value: number | null | undefined) => {
  if (!finite(value)) return '—'
  if (Math.abs(value) < 0.05) return '0.0° RIGHT'
  // Live Caddie's model convention is +LEFT / -RIGHT.
  return `${Math.abs(value).toFixed(1)}° ${value > 0 ? 'LEFT' : 'RIGHT'}`
}

/** GSPro's Course Type, in the words its menu uses. */
const GRASS_LABEL = { soft: 'Bentgrass', medium: 'Bermuda', firm: 'Links' } as const

/**
 * What the ball does after it lands, for where this shot mostly finishes.
 * One row instead of a green row and a fairway row side by side: only the
 * surface the ball actually ends up on says anything about this shot.
 */
function afterLanding(evaluation: ClubAimEvaluation | null): { yards: number; detail: string } | null {
  if (!evaluation) return null
  const total = evaluation.expectedTotalYds ?? evaluation.modeledTotalYds
  if (!finite(total)) return null
  const yards = total - evaluation.modeledCarryYds
  const bySurface = evaluation.bestCandidate?.riskProfile?.bySurface ?? {}
  let where: string | null = null
  let best = 0
  for (const [surface, share] of Object.entries(bySurface)) {
    const kind = surface === 'tee' ? 'fairway' : surface
    if (typeof share === 'number' && share > best) { best = share; where = kind }
  }
  const green = evaluation.greenRelease
  const fairway = evaluation.fairwayRoll
  const notApplied = ' Course settings not applied yet: this is your range rollout.'
  if (where === 'green' && green) {
    const release = green.predictedYds < -0.5
      ? `spins back ${Math.abs(green.predictedYds).toFixed(0)} yd`
      : `releases ${Math.max(0, green.predictedYds).toFixed(0)} yd`
    return {
      yards,
      detail: `Mostly finishes on the green. ${GRASS_LABEL[green.conditions.courseType]}, ${green.conditions.greenFirmness} greens: it ${release} on a level green.`
        + (green.applied ? '' : notApplied),
    }
  }
  if (where === 'fairway' && fairway) {
    return {
      yards,
      detail: `Mostly finishes on the fairway. ${GRASS_LABEL[fairway.conditions.courseType]}, ${fairway.conditions.fairwayFirmness} fairways: ${Math.round(fairway.predictedYds)} yd of roll on a level fairway.`
        + (fairway.applied ? '' : notApplied),
    }
  }
  // No course settings yet (GSPro reports them after the first shot): the roll is the range's.
  const fromRange = ' Your range rollout until the course settings come in after your first shot.'
  const words: Record<string, string> = {
    green: `Mostly finishes on the green.${green ? '' : fromRange}`,
    fairway: `Mostly finishes on the fairway.${fairway ? '' : fromRange}`,
    rough: 'Mostly finishes in the rough: it stops quickly.',
    'deep-rough': 'Mostly finishes in deep rough or trees: it stops where it lands.',
    bunker: 'Mostly finishes in sand: it stops where it lands.',
    water: 'Mostly finishes in water.',
    penalty: 'Mostly finishes in a penalty area.',
  }
  return { yards, detail: (where && words[where]) || 'Roll to where the ball comes to rest, slopes included.' }
}

function AdjustmentRow({
  label,
  distance,
  lateral,
  detail,
  muted = false,
  action = null,
}: {
  label: string
  distance: string
  lateral: string
  detail: string
  muted?: boolean
  action?: ReactNode
}) {
  return (
    <div className={`live-condition-row${muted ? ' muted' : ''}`}>
      <span className="live-condition-factor">{label}{action}</span>
      <strong className="live-condition-distance">{distance}</strong>
      <strong className="live-condition-lateral">{lateral}</strong>
      <small>{detail}</small>
    </div>
  )
}

/** Where the wind comes from, relative to the shot line, in golfer words:
 * 0° = straight in your face, 90° = from your right, 180° = from behind. */
const windFromWords = (relativeFromDeg: number): string => {
  const d = ((relativeFromDeg % 360) + 360) % 360
  const side = d < 180 ? 'right' : 'left'
  const off = d < 180 ? d : 360 - d // 0 = ahead, 90 = side, 180 = behind
  if (off < 22.5) return 'straight ahead (into you)'
  if (off > 157.5) return 'behind (helping)'
  if (off < 67.5) return `ahead and ${side} (into you, off the ${side})`
  if (off <= 112.5) return `the ${side}`
  return `behind and ${side} (helping, off the ${side})`
}

export default function ConditionsMathPanel({
  unmappedInPlay = false,
  leavesYds = null,
  onRefreshWind,
  windRefreshing = false,
  evaluation,
  smoothYds = 0,
  windMph,
  windRelativeDeg,
  hasLiveWind,
  elevationDeltaFt,
  lieUpDownDeg = null,
  lieDetail: lieDetailGiven = null,
  lieLeftRightDeg = null,
  strategyMode = false,
  strategyEffectiveDistanceYds = null,
  strategyEffectiveLateralYds = null,
  strategyParts = null,
  strategyRiseFt = null,
  strategyAdjustmentScale = 1,
  decisionOptions = null,
  altitudeSource = null,
}: ConditionsMathPanelProps) {
  const parts = strategyMode ? strategyParts : null
  const rawCarryDelta = evaluation
    ? evaluation.modeledCarryYds - evaluation.stockCarryYds
    : null
  const rawLateralDelta = evaluation
    ? evaluation.modeledLateralBiasYds - evaluation.lateralBiasYds
    : null
  const adjustmentScale = strategyMode
    ? Math.max(0, Math.min(1, strategyAdjustmentScale))
    : 1
  const carryDelta = finite(rawCarryDelta) ? rawCarryDelta * adjustmentScale : null
  const lateralDelta = finite(rawLateralDelta) ? rawLateralDelta * adjustmentScale : null

  // The operative flight model applies wind + landing elevation together. For the
  // player-facing ledger, show Wind as its isolated delta and assign the remaining
  // airborne delta to Elevation. That residual includes any wind/elevation
  // interaction, so the visible rows reconcile exactly to the modeled net instead
  // of hiding part of the adjustment in the combined trajectory.
  const rawWindCarryDelta = evaluation ? (evaluation.windCarryDeltaYds ?? 0) : null
  const rawWindLateralDelta = evaluation ? (evaluation.windLateralDeltaYds ?? 0) : null
  const rawElevationCarryLedgerDelta = evaluation
    ? evaluation.airborneCarryDeltaYds - (rawWindCarryDelta ?? 0)
    : null
  const windCarryDelta = finite(rawWindCarryDelta) ? rawWindCarryDelta * adjustmentScale : null
  const windLateralDelta = finite(rawWindLateralDelta) ? rawWindLateralDelta * adjustmentScale : null
  const elevationCarryLedgerDelta = finite(rawElevationCarryLedgerDelta)
    ? rawElevationCarryLedgerDelta * adjustmentScale
    : null
  const combinedPhysicsLateralDelta = evaluation
    ? evaluation.airborneLateralDeltaYds - evaluation.altitudeLateralDeltaYds
    : null
  const rawElevationLateralLedgerDelta = evaluation && finite(combinedPhysicsLateralDelta)
    ? combinedPhysicsLateralDelta - (rawWindLateralDelta ?? 0)
    : null
  const elevationLateralLedgerDelta = finite(rawElevationLateralLedgerDelta)
    ? rawElevationLateralLedgerDelta * adjustmentScale
    : null

  const elevationAware = evaluation as LandingElevationAwareEvaluation | null
  const modeledLandingElevationDeltaFt = strategyMode
    ? strategyRiseFt ?? elevationDeltaFt
    : finite(elevationAware?.landingElevationDeltaFt)
      ? elevationAware.landingElevationDeltaFt
      : elevationDeltaFt
  const risk = evaluation?.bestCandidate?.riskProfile ?? null

  const windDetail = hasLiveWind
    ? `${windMph.toFixed(1)} mph from ${windFromWords(windRelativeDeg)} (${windRelativeDeg.toFixed(0)}°)`
    : 'No live wind input · model assumes calm'
  const elevationDetail = finite(modeledLandingElevationDeltaFt)
    ? `${modeledLandingElevationDeltaFt >= 0 ? '+' : ''}${modeledLandingElevationDeltaFt.toFixed(0)} ft to modeled carry landing${hasLiveWind ? ' · includes air interaction' : ''}`
    : 'No terrain elevation available'
  const altitudeDetail = evaluation?.airAltitudeFt != null
    ? `${Math.round(evaluation.airAltitudeFt).toLocaleString()} ft above sea level`
      + (altitudeSource === 'gspro' ? ', from GSPro' : altitudeSource === 'muni' ? ", from Muni's round settings" : altitudeSource === 'map' ? ", Looper's map until GSPro reports it after your first shot" : '')
    : 'Base altitude unavailable'
  const landing = strategyMode ? null : afterLanding(evaluation)
  const hasLie = finite(lieUpDownDeg) || finite(lieLeftRightDeg)
  const lieUpDownLabel = upDownLie(lieUpDownDeg)
  const lieLeftRightLabel = leftRightLie(lieLeftRightDeg)
  const lieDetail = lieDetailGiven ?? (hasLie ? 'GSPro minimap lie input' : 'Lie angle not captured yet')

  const outcomeDetails = risk ? [
    ['Bunker', risk.bySurface.bunker ?? 0],
    ['Woods', risk.bySurface['deep-rough'] ?? 0],
    ['Water', risk.bySurface.water ?? 0],
    ['Penalty', risk.bySurface.penalty ?? 0],
  ].filter(([, value]) => typeof value === 'number' && value > 0.002) as Array<[string, number]> : []

  return (
    <div className="live-conditions-shell">
      <section
        className={`live-expected-shot-block${strategyMode ? ' live-strategy-shot-block' : ''}`}
        data-shot-variant={strategyMode ? 'strategy' : evaluation?.variant ?? undefined}
        data-club={!strategyMode && evaluation ? evaluation.club : undefined}
        data-stock-carry-yds={!strategyMode && evaluation ? String(evaluation.stockCarryYds) : undefined}
        data-planned-carry-yds={!strategyMode && evaluation ? String(evaluation.stockCarryYds) : undefined}
        data-modeled-carry-yds={!strategyMode && evaluation ? String(evaluation.modeledCarryYds) : undefined}
        data-modeled-total-yds={!strategyMode && evaluation ? String(evaluation.modeledTotalYds) : undefined}
        data-decision-options={!strategyMode && decisionOptions ? decisionOptions : undefined}
      >
        <div className="live-expected-shot-heading">
          <span>{strategyMode ? 'SHOT REQUIREMENT' : 'EXPECTED SHOT'}</span>
        </div>

        <div className="live-shot-stat-grid">
          {strategyMode ? (
            <>
              <div>
                <span>Playing distance</span>
                <strong>{finite(strategyEffectiveDistanceYds) ? `${Math.round(strategyEffectiveDistanceYds)} yd` : '—'}</strong>
              </div>
              <div>
                <span>L/R change</span>
                <strong>{lateralYards(strategyEffectiveLateralYds)}</strong>
              </div>
              <div>
                <span>Club</span>
                <strong>Player choice</strong>
              </div>
            </>
          ) : (
            <>
              <div>
                <span>Carry</span>
                <strong>{evaluation ? `${Math.round(evaluation.modeledCarryYds - smoothYds)} yd` : '—'}</strong>
              </div>
              <div>
                <span>Total</span>
                <strong>{evaluation ? `${Math.round((evaluation.expectedTotalYds ?? evaluation.modeledTotalYds) - smoothYds)} yd` : '—'}</strong>
              </div>
              <div>
                <span>Leaves</span>
                <strong>{leavesText(leavesYds)}</strong>
              </div>
            </>
          )}
        </div>

        {!strategyMode ? (
          <>
            <div className="live-hero-outcomes">
              {(outcomeTiles(risk, unmappedInPlay ? 'in-play' : 'trouble') ?? OUTCOME_PLACEHOLDER).map((tile) => (
                <div key={tile.label} className={`outcome-${tile.label.toLowerCase()}`}><strong>{tile.text}</strong><span>{tile.label}</span></div>
              ))}
            </div>

            {outcomeDetails.length > 0 ? (
              <div className="live-hero-outcome-detail">
                {outcomeDetails.map(([label, value]) => <span key={label}>{label} {pct(value)}</span>)}
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      <section className="live-conditions-panel">
        <div className="live-conditions-heading">
          <span>{strategyMode ? 'SHOT ADJUSTMENTS' : 'WHY THIS SHOT'}</span>
          <strong>
            {strategyMode && finite(strategyEffectiveDistanceYds)
              ? `Plays ${Math.round(strategyEffectiveDistanceYds)} yd · ${lateralSummary(strategyEffectiveLateralYds)}`
              : evaluation
                ? `${carrySummary(carryDelta)} · ${lateralSummary(lateralDelta)}`
                : 'Waiting for shot model'}
          </strong>
        </div>

        <div className="live-condition-table-head" aria-hidden="true">
          <span>FACTOR</span>
          <strong>PLAYS</strong>
          <strong>LATERAL</strong>
        </div>

        <div className="live-condition-rows">
          <AdjustmentRow
            label="Altitude"
            distance={parts ? playsYards(-parts.altitudeYds) : evaluation ? playsYards(evaluation.altitudeCarryDeltaYds * adjustmentScale) : '—'}
            lateral={parts ? '—' : evaluation ? lateralYards(evaluation.altitudeLateralDeltaYds * adjustmentScale) : '—'}
            detail={altitudeDetail}
          />
          <AdjustmentRow
            label="Elevation"
            distance={parts ? playsYards(-parts.heightYds) : evaluation ? playsYards(elevationCarryLedgerDelta) : '—'}
            lateral={parts ? '—' : evaluation ? lateralYards(elevationLateralLedgerDelta) : '—'}
            detail={elevationDetail}
          />
          <AdjustmentRow
            label="Wind"
            distance={parts && hasLiveWind ? playsYards(-parts.windYds) : evaluation && hasLiveWind ? playsYards(windCarryDelta) : '—'}
            lateral={parts && hasLiveWind ? lateralYards(parts.windDriftYds) : evaluation && hasLiveWind ? lateralYards(windLateralDelta) : '—'}
            detail={windDetail}
            muted={!hasLiveWind}
            action={onRefreshWind ? (
              <button type="button" className={`live-condition-refresh${windRefreshing ? ' is-refreshing' : ''}`}
                disabled={windRefreshing} onClick={onRefreshWind}
                aria-label="Refresh wind" title="Read GSPro's wind again (it swirls on gusty days)">
                <span aria-hidden="true">↻</span>
              </button>
            ) : null}
          />
          <AdjustmentRow
            label="Surface"
            distance={parts ? playsYards(-parts.surfaceYds) : evaluation ? playsYards(evaluation.surfaceCarryDeltaYds * adjustmentScale) : '—'}
            lateral={parts ? '—' : evaluation ? lateralYards(evaluation.surfaceLateralDeltaYds * adjustmentScale) : '—'}
            detail={evaluation?.surfaceLabel ?? 'Surface unavailable'}
          />
          <AdjustmentRow
            label="Lie"
            distance={hasLie ? lieUpDownLabel : '—'}
            lateral={hasLie ? lieLeftRightLabel : '—'}
            detail={lieDetail}
            muted={!hasLie}
          />
        </div>

        <div className="live-condition-net">
          <span>{strategyMode ? 'NET ADJUSTMENT' : 'ADJUSTMENT'}</span>
          <strong>{parts ? playsYards(-(parts.altitudeYds + parts.windYds + parts.heightYds + parts.surfaceYds)) : evaluation ? playsYards(carryDelta) : '—'}</strong>
          <strong>{parts ? lateralYards(strategyEffectiveLateralYds) : evaluation ? lateralYards(lateralDelta) : '—'}</strong>
        </div>

        {landing ? (
          // Set apart from the carry factors: it is part of the total, not the carry.
          <div className="live-condition-after-landing">
            <div className="live-condition-row">
              <span className="live-condition-factor">Expected rollout</span>
              <strong className="live-condition-distance">{signedYards(landing.yards)}</strong>
              <strong className="live-condition-lateral" aria-hidden="true" />
              <small>{landing.detail} Carry plus this is the Total.</small>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  )
}
