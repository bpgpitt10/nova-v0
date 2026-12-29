import type { FlightPhysicsPrior } from './flightPhysics'
import {
  buildSidehillLieResponse,
  SIDEHILL_LIE_MODEL_VERSION,
  UPDOWN_LIE_MODEL_VERSION,
} from './lieResponse'
import { getSurfaceResponse, surfaceResponseFromFactors, type GivenSurfaceFactors } from './surfaceResponse'

export type CaddieModelStatus =
  | 'modeled'
  | 'calibrating'
  | 'review'
  | 'not-modeled'
  | 'unavailable'

export type CaddieModelConfidence = 'high' | 'medium' | 'low' | 'unknown'

export type CaddieModelEffect =
  | 'effective-distance'
  | 'carry-mean'
  | 'carry-dispersion'
  | 'lateral-mean'
  | 'lateral-dispersion'
  | 'aim'
  | 'surface-outcomes'
  | 'outcome-risk'

export type CaddieModelFactor = {
  id: string
  label: string
  category: 'player' | 'course' | 'environment' | 'lie' | 'risk'
  rawDisplay: string
  source: string
  sourceConfidence: CaddieModelConfidence
  transformation: string
  modeledDisplay: string
  affects: readonly CaddieModelEffect[]
  modelVersion: string
  status: CaddieModelStatus
  evidenceBasis: string
  notes?: readonly string[]
}

export type CaddieModelContract = {
  schemaVersion: 'looper-caddie-model-contract-v1'
  generatedAt: string
  factors: readonly CaddieModelFactor[]
}

export type PlayerBaselineInput = {
  club?: string | null
  variant?: string | null
  stockCarryYds?: number | null
  carrySigmaYds?: number | null
  lateralBiasYds?: number | null
  lateralSigmaYds?: number | null
  supportShots?: number | null
  launchBallSpeedMph?: number | null
  launchVlaDeg?: number | null
  launchHlaDeg?: number | null
  launchSpinRpm?: number | null
  launchSpinAxisDeg?: number | null
}

export type ShotContextInput = {
  targetDistanceYds?: number | null
  surface?: string | null
  /** The sim's own lie penalty for this shot, when it gives one (Muni Golf): used in place of GSPro's. */
  surfaceFactors?: GivenSurfaceFactors | null
  windMph?: number | null
  windRelativeDeg?: number | null
  elevationDeltaFt?: number | null
  elevationSource?: string | null
  elevationConfidence?: CaddieModelConfidence
  lieUpDownDeg?: number | null
  lieLeftRightDeg?: number | null
  lieSource?: string | null
  lieConfidence?: CaddieModelConfidence
  mishitEvidenceLabel?: string | null
  physicsPrior?: FlightPhysicsPrior | null
  /** Course altitude, for the air the drop and the wind are flown in. What altitude adds to a level carry is not in here. */
  airAltitudeFt?: number | null
  /** Set beside Muni Golf, which keeps the climb as it was: the upslope change was only checked in GSPro. */
  sim?: 'muni'
}

const finite = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const signed = (value: number, digits = 1) => `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`
const priorDelta = (value: number | null | undefined) => finite(value) ? `${signed(value)} yd` : 'unavailable'
const pct = (factor: number) => `${Number.isInteger(factor * 100) ? (factor * 100).toFixed(0) : (factor * 100).toFixed(1)}%`

export const buildCaddieModelContract = (
  baseline: PlayerBaselineInput,
  context: ShotContextInput,
  now = new Date(),
): CaddieModelContract => {
  const factors: CaddieModelFactor[] = []

  if (baseline.club && finite(baseline.stockCarryYds)) {
    factors.push({
      id: 'player-stock',
      label: 'Player Stock shot',
      category: 'player',
      rawDisplay: `${baseline.club}${baseline.variant ? ` · ${baseline.variant}` : ''} · ${baseline.stockCarryYds.toFixed(1)} yd`,
      source: 'Looper historical player profile',
      sourceConfidence: (baseline.supportShots ?? 0) >= 10 ? 'high' : (baseline.supportShots ?? 0) >= 5 ? 'medium' : 'low',
      transformation: 'Baseline carry and 2D normal-shot dispersion define the unadjusted shot distribution.',
      modeledDisplay: `carry ${baseline.stockCarryYds.toFixed(1)} yd · carry σ ${finite(baseline.carrySigmaYds) ? baseline.carrySigmaYds.toFixed(1) : '—'} · lateral bias ${finite(baseline.lateralBiasYds) ? signed(baseline.lateralBiasYds) : '—'} yd · lateral σ ${finite(baseline.lateralSigmaYds) ? baseline.lateralSigmaYds.toFixed(1) : '—'} yd`,
      affects: ['carry-mean', 'carry-dispersion', 'lateral-mean', 'lateral-dispersion'],
      modelVersion: 'player-profile-v1',
      status: 'modeled',
      evidenceBasis: `${baseline.supportShots ?? 0} included Stock shots`,
    })
  } else {
    factors.push({
      id: 'player-stock',
      label: 'Player Stock shot',
      category: 'player',
      rawDisplay: 'No selected player profile',
      source: 'Looper historical player profile',
      sourceConfidence: 'unknown',
      transformation: 'Cannot create a modeled shot distribution without a club profile.',
      modeledDisplay: 'Unavailable',
      affects: ['carry-mean', 'carry-dispersion', 'lateral-mean', 'lateral-dispersion'],
      modelVersion: 'player-profile-v1',
      status: 'unavailable',
      evidenceBasis: 'No usable selected profile',
    })
  }

  const hasLaunchPacket =
    finite(baseline.launchBallSpeedMph) &&
    finite(baseline.launchVlaDeg) &&
    finite(baseline.launchSpinRpm)
  factors.push({
    id: 'player-launch',
    label: 'Representative Stock launch',
    category: 'player',
    rawDisplay: hasLaunchPacket
      ? `${baseline.launchBallSpeedMph!.toFixed(1)} mph · ${baseline.launchVlaDeg!.toFixed(1)}° VLA · ${baseline.launchSpinRpm!.toFixed(0)} rpm · ${finite(baseline.launchSpinAxisDeg) ? `${signed(baseline.launchSpinAxisDeg)}° axis` : 'axis —'}`
      : 'Incomplete launch packet',
    source: 'Same Looper historical Stock profile as carry/dispersion',
    sourceConfidence: hasLaunchPacket
      ? (baseline.supportShots ?? 0) >= 10 ? 'high' : 'medium'
      : 'unknown',
    transformation: 'Feeds the airborne physics model. Absolute simulated carry never replaces measured Stock carry; wind/elevation condition deltas are applied to the measured baseline.',
    modeledDisplay: context.physicsPrior?.status === 'ready'
      ? `physics baseline ${context.physicsPrior.baseline?.carryYds?.toFixed(1) ?? '—'} yd (diagnostic only)`
      : 'Physics model unavailable',
    affects: ['carry-mean', 'lateral-mean'],
    modelVersion: 'looper-flight-physics-v1',
    status: hasLaunchPacket ? 'modeled' : 'unavailable',
    evidenceBasis: hasLaunchPacket
      ? 'Launch metrics are produced by the existing player-profile calculation.'
      : 'Ball speed + VLA + total spin are required.',
    notes: ['Physics absolute carry is diagnostic. Looper anchors recommendations to the player’s observed Stock carry.'],
  })

  factors.push({
    id: 'target-distance',
    label: 'Target / landing distance',
    category: 'course',
    rawDisplay: finite(context.targetDistanceYds) ? `${context.targetDistanceYds.toFixed(1)} yd` : 'Unavailable',
    source: 'Course / current shot geometry',
    sourceConfidence: finite(context.targetDistanceYds) ? 'high' : 'unknown',
    transformation: 'Compared with planned carry for club-fit scoring. It does not overwrite the player’s Stock carry.',
    modeledDisplay: finite(context.targetDistanceYds) ? `${context.targetDistanceYds.toFixed(1)} yd required horizontal distance` : 'Unavailable',
    affects: ['effective-distance', 'outcome-risk'],
    modelVersion: 'target-distance-v1',
    status: finite(context.targetDistanceYds) ? 'modeled' : 'unavailable',
    evidenceBasis: 'Deterministic geometric distance',
  })

  const elevationDelta = context.physicsPrior?.deltas.elevationCarryYds
  const hasElevation = finite(context.elevationDeltaFt)
  factors.push({
    id: 'elevation',
    label: 'Elevation to candidate landing',
    category: 'course',
    rawDisplay: hasElevation ? `${signed(context.elevationDeltaFt!)} ft` : 'Unavailable',
    source: context.elevationSource ?? 'LiDAR terrain model',
    sourceConfidence: context.elevationConfidence ?? (hasElevation ? 'medium' : 'unknown'),
    transformation: finite(elevationDelta)
      ? `The descending trajectory is intersected with the candidate landing elevation, producing a provisional ${priorDelta(elevationDelta)} carry delta.`
      : 'Candidate-specific start-to-landing elevation is measured; the airborne model cannot run without a representative launch packet.',
    modeledDisplay: hasElevation
      ? `${priorDelta(elevationDelta)} carry component · applied through combined airborne delta`
      : 'Unavailable',
    affects: ['carry-mean'],
    modelVersion: 'looper-flight-physics-v1-provisional',
    status: hasElevation && finite(elevationDelta) ? 'modeled' : hasElevation ? 'review' : 'unavailable',
    evidenceBasis: finite(elevationDelta)
      ? 'OpenFairway-derived trajectory physics is being used provisionally without a GSPro-specific residual correction.'
      : 'Terrain elevation can be measured; representative launch inputs may be incomplete.',
    notes: [
      'Stock carry remains the player baseline; elevation produces a condition delta rather than rewriting the baseline profile.',
      'GSPro-specific calibration remains optional future refinement, not a runtime gate.',
    ],
  })

  const hasWind = finite(context.windMph) && finite(context.windRelativeDeg)
  const windCarryDelta = context.physicsPrior?.deltas.windCarryYds
  const windLateralDelta = context.physicsPrior?.deltas.windLateralYds
  factors.push({
    id: 'wind',
    label: 'Wind',
    category: 'environment',
    rawDisplay: hasWind ? `${context.windMph!.toFixed(1)} mph @ ${context.windRelativeDeg!.toFixed(0)}° relative` : 'Unavailable',
    source: 'Live wind sensor / manual input',
    sourceConfidence: hasWind ? 'medium' : 'unknown',
    transformation: finite(windCarryDelta) && finite(windLateralDelta)
      ? `Air-relative velocity physics produces provisional ${priorDelta(windCarryDelta)} carry and ${priorDelta(windLateralDelta)} lateral components.`
      : 'Wind vector is captured, but the airborne model cannot run without a representative launch packet.',
    modeledDisplay: hasWind
      ? `${priorDelta(windCarryDelta)} carry component · ${priorDelta(windLateralDelta)} lateral component · applied through combined airborne delta`
      : 'Unavailable',
    affects: ['carry-mean', 'lateral-mean'],
    modelVersion: 'looper-flight-physics-v1-provisional',
    status: hasWind && finite(windCarryDelta) && finite(windLateralDelta) ? 'modeled' : hasWind ? 'review' : 'unavailable',
    evidenceBasis: finite(windCarryDelta)
      ? 'OpenFairway-derived airborne physics is being used provisionally without a GSPro-specific residual correction.'
      : 'Representative launch data are required.',
    notes: [
      '0° means wind from directly ahead (headwind); 90° means wind from the player’s right.',
      'GSPro-specific calibration remains optional future refinement, not a runtime gate.',
    ],
  })

  const surface = context.surface?.trim() || null
  const surfaceResponse = context.surfaceFactors
    ? surfaceResponseFromFactors(surface, context.surfaceFactors)
    : getSurfaceResponse(surface, {
      ballSpeedMph: baseline.launchBallSpeedMph, vlaDeg: baseline.launchVlaDeg, totalSpinRpm: baseline.launchSpinRpm,
    })
  const surfaceFactors = surfaceResponse.factors
  factors.push({
    id: 'surface',
    label: 'Surface / lie type',
    category: 'lie',
    rawDisplay: surface ?? 'Unavailable',
    source: 'GSPro lie state / course geometry',
    sourceConfidence: surface ? 'high' : 'unknown',
    transformation: !surface
      ? 'No current surface is available.'
      : surfaceResponse.kind === 'baseline'
        ? 'Baseline playable surface; no launch penalty applied.'
        : surfaceResponse.modeled
          ? `Representative Stock launch is modified to ${pct(surfaceFactors.speed)} ball speed, ${pct(surfaceFactors.spin)} spin, and ${pct(surfaceFactors.vla)} VLA before the physics delta is calculated.`
          : 'Surface is recognized, but no validated GSPro launch modifier is encoded for it.',
    modeledDisplay: !surface
      ? 'Unavailable'
      : surfaceResponse.kind === 'baseline'
        ? 'Baseline shot distribution'
        : surfaceResponse.modeled
          ? `${surfaceResponse.label}: ${pct(surfaceFactors.speed)} speed · ${pct(surfaceFactors.spin)} spin · ${pct(surfaceFactors.vla)} VLA`
          : '0 yd surface adjustment applied',
    affects: ['carry-mean', 'lateral-mean'],
    modelVersion: 'gspro-surface-response-v1',
    status: !surface ? 'unavailable' : surfaceResponse.modeled ? 'modeled' : 'calibrating',
    evidenceBasis: surfaceResponse.evidence,
    notes: surfaceResponse.modeled && surfaceResponse.kind !== 'baseline'
      ? ['Surface modifies the launch packet; Stock carry remains the anchor and only the resulting physics delta is applied. No empirical dispersion widening is applied yet.']
      : undefined,
  })

  const hasLie = finite(context.lieUpDownDeg) || finite(context.lieLeftRightDeg)
  const sidehillReference = buildSidehillLieResponse({
    club: baseline.club,
    lieLeftRightDeg: context.lieLeftRightDeg,
    carryYds: baseline.stockCarryYds,
    launchVlaDeg: baseline.launchVlaDeg,
  })
  const sidehillReady = sidehillReference.status === 'ready'
  const upDownReady = finite(context.lieUpDownDeg) && hasLaunchPacket && finite(baseline.stockCarryYds)
  const modeledLieParts = [
    sidehillReady
      ? `${signed(sidehillReference.appliedBiasDeg, 2)}° sidehill center tendency · ${signed(sidehillReference.lateralDeltaYds)} yd lateral on Stock-carry reference`
      : finite(context.lieLeftRightDeg)
        ? 'sidehill measured; model unavailable for this club/carry'
        : null,
    upDownReady
      ? 'up/down carry prior active: 25% of measured slope to VLA · ±3° VLA cap · ±3% Stock-carry cap'
      : finite(context.lieUpDownDeg)
        ? 'up/down measured; representative launch packet unavailable'
        : null,
  ].filter(Boolean).join(' · ')
  factors.push({
    id: 'physical-lie',
    label: 'Physical lie angle',
    category: 'lie',
    rawDisplay: hasLie
      ? `${finite(context.lieUpDownDeg) ? `${signed(context.lieUpDownDeg)}° up/down` : '— up/down'} · ${finite(context.lieLeftRightDeg) ? `${signed(context.lieLeftRightDeg)}° left/right` : '— left/right'}`
      : 'Unavailable',
    source: context.lieSource ?? 'GSPro lie footer / sensor',
    sourceConfidence: context.lieConfidence ?? (hasLie ? 'high' : 'unknown'),
    transformation: !hasLie
      ? 'No physical lie angle is available.'
      : 'Sidehill uses loft-aware face geometry with a conservative 50% gain. Up/down uses a weaker 25% VLA perturbation, capped at ±3° VLA and ±3% of measured Stock carry. Both are provisional V0 priors applied before aim/risk optimization.',
    modeledDisplay: !hasLie ? 'Unavailable' : modeledLieParts || 'Measurement retained; model unavailable',
    affects: ['carry-mean', 'lateral-mean', 'aim', 'surface-outcomes', 'outcome-risk'],
    modelVersion: `${SIDEHILL_LIE_MODEL_VERSION} + ${UPDOWN_LIE_MODEL_VERSION}`,
    status: hasLie ? 'calibrating' : 'unavailable',
    evidenceBasis: 'Conservative V0 physical-lie priors. Sidehill is loft/side-slope geometry at 50% gain; fore/aft lie perturbs VLA at 25% gain with tight safety caps until controlled GSPro observations can fit the response.',
    notes: hasLie
      ? [
          'Physical lie changes the modeled distribution before aim/risk optimization; it is not a post-hoc aim instruction.',
          'Up/down keeps ball speed and spin unchanged in V0; only VLA is perturbed, then the existing flight model determines carry direction and magnitude.',
        ]
      : undefined,
  })

  factors.push({
    id: 'mishit-tail',
    label: 'Mishit / severe-outcome tail',
    category: 'risk',
    rawDisplay: context.mishitEvidenceLabel ?? 'Evidence immature',
    source: 'Looper mishit classifier + all-shot history',
    sourceConfidence: 'low',
    transformation: 'Kept separate from the normal Stock distribution until enough player evidence exists.',
    modeledDisplay: 'Not included in aim score yet',
    affects: ['outcome-risk'],
    modelVersion: 'mishit-tail-v0',
    status: 'review',
    evidenceBasis: 'Player-specific evidence is intentionally not replaced with a generic prior.',
  })

  return {
    schemaVersion: 'looper-caddie-model-contract-v1',
    generatedAt: now.toISOString(),
    factors,
  }
}
