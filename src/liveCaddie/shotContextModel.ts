import { gsproAltitudeCarryFraction } from './airAltitudeAdjustment'
import { gsproCarryRatio } from './gsproCarryModel'
import { buildFlightPhysicsPrior, simulateFlight, type FlightLaunchInput, type FlightPhysicsPrior } from './flightPhysics'
import {
  buildSidehillLieResponse,
  buildUpDownLieResponse,
  upDownLieVlaDeltaDeg,
  type SidehillLieResponse,
  type UpDownLieResponse,
} from './lieResponse'
import {
  buildCaddieModelContract,
  type CaddieModelContract,
  type PlayerBaselineInput,
  type ShotContextInput,
} from './modelContract'
import {
  applySurfaceLaunchFactors,
  getSurfaceResponse,
  surfaceResponseFromFactors,
  type SurfaceResponse,
} from './surfaceResponse'

export type ModeledShotContext = {
  baseline: PlayerBaselineInput
  rawContext: ShotContextInput
  physicsPrior: FlightPhysicsPrior
  surfaceResponse: SurfaceResponse
  /**
   * The ball as the lie sends it (rough, deep rough, sand), and its landing angle with wind and
   * elevation; null from a clean lie. What happens after it lands follows this ball, not the clean one.
   */
  lieFlight: Readonly<{ ballSpeedMph: number; totalSpinRpm: number; landedDeg: number | null }> | null
  /** The flight this lie sends, for the tree check: its peak as a share of the club's usual one, and how much flatter (-) it comes down. */
  lieShape: Readonly<{ peakShare: number; descentChangeDeg: number }>
  /** Off an upslope: the landing angle of the ball that stance sends (higher, so steeper); null otherwise. */
  upslopeLandedDeg: number | null
  sidehillLieResponse: SidehillLieResponse
  upDownLieResponse: UpDownLieResponse
  effectiveTargetDistanceYds: number | null
  modeledCarryYds: number | null
  modeledCarrySigmaYds: number | null
  modeledLateralBiasYds: number | null
  modeledLateralSigmaYds: number | null
  appliedAdjustments: {
    elevationYds: number
    windCarryYds: number
    windLateralYds: number
    combinedAirborneCarryYds: number
    combinedAirborneLateralYds: number
    surfaceCarryYds: number
    surfaceLateralYds: number
    lieCarryYds: number
    lieLateralYds: number
  }
  contract: CaddieModelContract
}

const finite = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const launchFromBaseline = (baseline: PlayerBaselineInput): FlightLaunchInput | null => {
  if (
    !finite(baseline.launchBallSpeedMph) ||
    !finite(baseline.launchVlaDeg) ||
    !finite(baseline.launchSpinRpm)
  ) return null

  return {
    ballSpeedMph: baseline.launchBallSpeedMph,
    vlaDeg: baseline.launchVlaDeg,
    hlaDeg: baseline.launchHlaDeg ?? 0,
    totalSpinRpm: baseline.launchSpinRpm,
    spinAxisDeg: baseline.launchSpinAxisDeg ?? 0,
  }
}

/**
 * Canonical transformation boundary for Live Caddie context.
 *
 * V1 treats the open airborne physics model as the provisional operative model for
 * wind + landing elevation. Measured Stock carry remains the anchor; only the
 * condition delta from the physics model moves the shot center. GSPro-specific
 * residual calibration can be added later without changing that architecture.
 *
 * Surface response uses observed GSPro launch-condition modifiers. The modifiers
 * are applied to the representative Stock launch packet and converted into a
 * physics delta, so measured Stock carry still remains authoritative.
 *
 * Sidehill physical lie uses the existing conservative loft-aware geometric prior
 * at 50% of the raw geometric effect. Up/down uses a weaker provisional prior:
 * 25% of measured slope is applied to VLA, capped at ±3°, and the resulting carry
 * response is capped at ±3% of measured Stock carry.
 */
export const modelShotContext = (
  baseline: PlayerBaselineInput,
  context: ShotContextInput,
): ModeledShotContext => {
  const stockCarry = finite(baseline.stockCarryYds) ? baseline.stockCarryYds : null
  const carrySigma = finite(baseline.carrySigmaYds) ? baseline.carrySigmaYds : null
  const lateralBias = finite(baseline.lateralBiasYds) ? baseline.lateralBiasYds : null
  const lateralSigma = finite(baseline.lateralSigmaYds) ? baseline.lateralSigmaYds : null
  const targetDistance = finite(context.targetDistanceYds) ? context.targetDistanceYds : null
  const launch = launchFromBaseline(baseline)
  // The height and the wind are flown in the course's own air. Thin air takes less off a falling ball, and a
  // headwind bites less: at The Sanctuary (6,801 ft) shots dropping 80+ ft carried 12 yd past a sea-level sum
  // (Brian, 29 Dec: "some of my clubs sailed very long today"). What the altitude adds to a level carry is
  // GSPro's measured share (airAltitudeAdjustment.ts), added by the caller. Only checked in GSPro, so not Muni.
  const airAltitudeFt = context.sim !== 'muni' && finite(context.airAltitudeFt) ? context.airAltitudeFt : 0
  const air = airAltitudeFt !== 0 ? { airAltitudeFt } : {}
  const flightEnvironment = {
    ...air,
    windMph: context.windMph ?? 0,
    windRelativeDeg: context.windRelativeDeg ?? 0,
    landingElevationDeltaFt: context.elevationDeltaFt ?? 0,
  }

  const physicsPrior = buildFlightPhysicsPrior(launch, flightEnvironment, air)

  // The flight model runs long against GSPro: its changes in yards are taken as a share of
  // its own carry and applied to the player's measured carry.
  const simulatedStock = physicsPrior.baseline?.carryYds
  const carryScale = stockCarry != null && finite(simulatedStock) && simulatedStock > 1
    ? Math.min(1.25, Math.max(0.75, stockCarry * (launch && airAltitudeFt !== 0 ? 1 + gsproAltitudeCarryFraction(launch, airAltitudeFt) : 1) / simulatedStock))
    : 1
  const surfaceResponse = context.surfaceFactors
    ? surfaceResponseFromFactors(context.surface, context.surfaceFactors)
    : getSurfaceResponse(context.surface, launch)
  const surfaceLaunch = launch && surfaceResponse.modeled
    ? applySurfaceLaunchFactors(launch, surfaceResponse)
    : null
  const surfacePhysics =
    surfaceLaunch && surfaceResponse.kind !== 'baseline'
      ? buildFlightPhysicsPrior(surfaceLaunch, flightEnvironment, air)
      : null
  // Wind and elevation act on the ball the lie sends: a 3 wood out of deep rough comes out low and
  // slow and loses far more climbing to a raised green than the clean one (Brian, 21 Nov: Shinnecock 9).
  const levelStance = surfacePhysics?.status === 'ready' && finite(surfacePhysics.deltas.combinedCarryYds)
    && surfacePhysics.baseline && physicsPrior.baseline
    ? surfacePhysics : physicsPrior
  // An upslope sends the ball up higher, and it is that ball that has to climb to a raised green (Brian, 28 Dec,
  // Sanctuary 18: 5i from a 4.8 degree upslope, landing 33 ft up, carried 119; flown at its level-stance launch it
  // said 91, this way 121). Checked on 355 real shots with GSPro's own slope read: launches under 16 degrees off
  // an upslope to ground 10+ ft up went from a typical miss of 12.9 yd to 3.9 (13 shots), and their landing
  // angle from 8.8 degrees off to 2.8; the rest hardly moved. Off a
  // downslope the same change was no better (2.0 to 2.7 yd), so those keep the level-stance flight.
  const deliveredLaunch = surfaceLaunch ?? launch
  const uphillDeg = context.sim !== 'muni' && finite(context.lieUpDownDeg) && context.lieUpDownDeg > 0 ? context.lieUpDownDeg : 0
  const stancePhysics = deliveredLaunch && uphillDeg > 0 && (flightEnvironment.windMph !== 0 || flightEnvironment.landingElevationDeltaFt !== 0)
    ? buildFlightPhysicsPrior({ ...deliveredLaunch, vlaDeg: deliveredLaunch.vlaDeg + upDownLieVlaDeltaDeg(deliveredLaunch.vlaDeg, uphillDeg) }, flightEnvironment, air)
    : null
  const airborne = stancePhysics?.status === 'ready' && finite(stancePhysics.deltas.combinedCarryYds) ? stancePhysics : levelStance

  // The peak from here, for the tree check. Sanctuary 2, 29 Dec: a 7i from deep rough on a 22 degree downslope
  // leaves at about 2 degrees, and the check had it over the trees at its usual 28 yd.
  const slopeDeg = finite(context.lieUpDownDeg) ? context.lieUpDownDeg : 0
  const lieFlown = deliveredLaunch && (surfaceLaunch != null || slopeDeg !== 0)
    ? simulateFlight({ ...deliveredLaunch, vlaDeg: Math.max(0.5, deliveredLaunch.vlaDeg + upDownLieVlaDeltaDeg(deliveredLaunch.vlaDeg, slopeDeg)) }, {})
    : null
  const usual = lieFlown && launch ? simulateFlight(launch, {}) : null
  const peakShare = finite(usual?.apexFt) && usual.apexFt > 1 && finite(lieFlown?.apexFt) ? Math.min(1.6, Math.max(0.02, lieFlown.apexFt / usual.apexFt)) : 1
  const descentChangeDeg = finite(usual?.landingAngleDeg) && finite(lieFlown?.landingAngleDeg) ? lieFlown.landingAngleDeg - usual.landingAngleDeg : 0

  const combinedAirborneCarryYds = finite(airborne.deltas.combinedCarryYds)
    ? airborne.deltas.combinedCarryYds * carryScale
    : 0
  const combinedAirborneLateralYds = finite(airborne.deltas.combinedLateralYds)
    ? airborne.deltas.combinedLateralYds
    : 0

  // What the lie takes off the carry: GSPro's own carry for the penalised launch against the
  // clean one, when both are inside what was measured; the flight model otherwise.
  const surfaceRatio = surfaceLaunch && surfaceResponse.kind !== 'baseline' ? gsproCarryRatio(launch, surfaceLaunch) : null
  // The lie's own change, in calm air on level ground (wind and elevation are in `airborne` above)
  // when the lie's flight carries them; otherwise the lie's change in these conditions, as before.
  const lieFrame = airborne !== physicsPrior ? 'baseline' : 'combined'
  const surfaceFlight = surfacePhysics?.[lieFrame]
  const cleanFlight = physicsPrior[lieFrame]
  const surfaceCarryYds =
    surfaceRatio != null && stockCarry != null
      ? stockCarry * (surfaceRatio - 1)
      : surfaceFlight &&
        cleanFlight &&
        finite(surfaceFlight.carryYds) &&
        finite(cleanFlight.carryYds)
        ? (surfaceFlight.carryYds - cleanFlight.carryYds) * carryScale
        : 0
  const surfaceLateralYds =
    surfaceFlight &&
    cleanFlight &&
    finite(surfaceFlight.offlineYds) &&
    finite(cleanFlight.offlineYds)
      ? surfaceFlight.offlineYds - cleanFlight.offlineYds
      : 0

  const preLieCarryYds = stockCarry == null
    ? null
    : stockCarry + combinedAirborneCarryYds + surfaceCarryYds
  const upDownLieResponse = buildUpDownLieResponse({
    launch: surfaceLaunch ?? launch,
    // Level and calm when the climb and the wind are already flown from this stance.
    environment: airborne === stancePhysics ? {} : flightEnvironment,
    lieUpDownDeg: context.lieUpDownDeg,
    stockCarryYds: stockCarry,
  })
  const physicalLieCarryYds = preLieCarryYds == null
    ? null
    : preLieCarryYds + (upDownLieResponse.status === 'ready' ? upDownLieResponse.carryDeltaYds : 0)
  // Convert sidehill angle to yards at the final carry after wind, elevation,
  // surface and the conservative fore/aft lie prior have all been applied.
  const sidehillLieResponse = buildSidehillLieResponse({
    club: baseline.club,
    lieLeftRightDeg: context.lieLeftRightDeg,
    carryYds: physicalLieCarryYds,
    launchVlaDeg: (surfaceLaunch ?? launch)?.vlaDeg,
  })

  const appliedAdjustments = {
    elevationYds: finite(airborne.deltas.elevationCarryYds)
      ? airborne.deltas.elevationCarryYds * carryScale
      : 0,
    windCarryYds: finite(airborne.deltas.windCarryYds)
      ? airborne.deltas.windCarryYds * carryScale
      : 0,
    windLateralYds: finite(airborne.deltas.windLateralYds)
      ? airborne.deltas.windLateralYds
      : 0,
    combinedAirborneCarryYds,
    combinedAirborneLateralYds,
    surfaceCarryYds,
    surfaceLateralYds,
    lieCarryYds: upDownLieResponse.status === 'ready'
      ? upDownLieResponse.carryDeltaYds
      : 0,
    lieLateralYds: sidehillLieResponse.status === 'ready'
      ? sidehillLieResponse.lateralDeltaYds
      : 0,
  }

  const contractContext: ShotContextInput = {
    ...context,
    physicsPrior,
  }

  return {
    baseline,
    rawContext: context,
    physicsPrior,
    surfaceResponse,
    lieFlight: surfaceLaunch && surfaceResponse.kind !== 'baseline'
      ? {
          ballSpeedMph: surfaceLaunch.ballSpeedMph,
          totalSpinRpm: surfaceLaunch.totalSpinRpm,
          landedDeg: finite(surfacePhysics?.combined?.landingAngleDeg) ? surfacePhysics!.combined!.landingAngleDeg : null,
        }
      : null,
    lieShape: { peakShare, descentChangeDeg },
    upslopeLandedDeg: airborne === stancePhysics && finite(stancePhysics?.combined?.landingAngleDeg)
      ? stancePhysics!.combined!.landingAngleDeg : null,
    sidehillLieResponse,
    upDownLieResponse,
    // Elevation is already represented by the airborne trajectory delta. Keeping
    // the geometric target unchanged prevents a second plays-like adjustment.
    effectiveTargetDistanceYds: targetDistance,
    modeledCarryYds:
      stockCarry == null
        ? null
        : stockCarry +
          combinedAirborneCarryYds +
          appliedAdjustments.surfaceCarryYds +
          appliedAdjustments.lieCarryYds,
    modeledCarrySigmaYds: carrySigma,
    modeledLateralBiasYds:
      lateralBias == null
        ? null
        : lateralBias +
          combinedAirborneLateralYds +
          appliedAdjustments.surfaceLateralYds +
          appliedAdjustments.lieLateralYds,
    modeledLateralSigmaYds: lateralSigma,
    appliedAdjustments,
    contract: buildCaddieModelContract(baseline, contractContext),
  }
}
