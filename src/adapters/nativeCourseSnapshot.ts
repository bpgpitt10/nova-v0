import {
  gkdTeeForTeeSet,
  NATIVE_METERS_TO_YARDS,
  nativeHole,
  nativePinForDay,
  normalizePinDay,
  nativeStraightDistanceM,
  resolveNativePinSlot,
  resolveNativeTee,
  type GsproPinDay,
  type NativePin,
  type NativeXYZ,
} from '../courseGeometry/nativeGkd'
import type { NativeCourseContext } from '../courseGeometry/nativeCourseRuntime'
import { nativeWorldToHoleLocalYds, type NativeRegistration } from '../courseGeometry/nativeRegistration'
import type { CoursePointYds } from '../courseGeometry/types'
import type { BrowserGsproCourseSnapshot } from './browserGsproCourseState'
import type { GsproStartingPositionObservation } from './gsproStartingPosition'
import { LOG_PIN_GREEN_M } from './gsproLogPin'

/**
 * Native positions (beta): overlay GKD tee, ball and pin onto a snapshot that
 * the existing pipeline already built. Pure, so it can be tested without a
 * browser. If anything needed is missing, the input snapshot passes through.
 *
 * Tee (before shot 1): GSPro's pre-shot StartingPOS when it sits on a GKD tee,
 *   otherwise the GKD tee for the round's tee set (by GSPro name, e.g. "White",
 *   only once the layout is confirmed; or, for a legacy OSM pick like "Tee 3",
 *   the GKD tee at that map spot).
 * The caller picks the layout (selectNativeLayout) before calling this.
 * Pin: the GKD pin slot that matches GSPro's own DistanceToPin (pre-shot from
 *   the tee, or from the latest shot's end); else the slot learned earlier this
 *   round; else unknown (the existing pin estimate stays).
 * Distance to pin before shot 1: straight line tee -> pin slot in GSPro metres.
 */

export type NativeSnapshotInputs = Readonly<{
  base: BrowserGsproCourseSnapshot
  context: NativeCourseContext
  holeNumber: number
  teeContext: boolean
  preShotStart: GsproStartingPositionObservation | null
  normalizedTeeSet: string | null
  rememberedPinSlot: number | null
  /** Map position of the round's OSM tee pick, for legacy names like "Tee 3". */
  legacyTeeLocal?: CoursePointYds | null
  /** This hole's tee and pin from GSPro's round layout (output_log). Trusted
   * only when its pin is one of this hole's GKD pins. */
  roundLayout?: Readonly<{ tee: NativeXYZ; pin: NativeXYZ }> | null
  /** The pin day the player picked in GSPro's round setup: names the pin on
   * every hole before any shot. GSPro's own shot evidence still wins. */
  pinDay?: GsproPinDay | null
  /** The pin GSPro last wrote to Player.log (gsproLogPin): exact, before the tee shot. Used only
   * when it sits on this hole's green. */
  logPin?: NativeXYZ | null
}>

// GKD pin slots on one green sit metres apart; allow for cup vs flag base.
const LAYOUT_PIN_MATCH_M = 2
// GSPro logs the pin at the bottom of the cup: the green is this far above it (1,555 holed putts:
// the ball's centre crosses the hole a median 0.169 m above the cup point, less the ball's radius).
const LOG_PIN_CUP_DEPTH_M = 0.148


const LEGACY_TEE_MATCH_YDS = 10
const LEGACY_TEE_NOTE = /^Provisional Hole \d+ tee \(/

export type NativeSnapshotResult = Readonly<{
  snapshot: BrowserGsproCourseSnapshot
  pinSlot: number | null
  /** Tee and pin both confirmed by GSPro's own shot evidence on this hole:
   * worth sharing (confirmedPositions). Null when either was inferred. */
  confirmed?: Readonly<{ teeName: string | null; teeWorld: NativeXYZ; pinSlot: number; pinLabel: string | null; pinWorld: NativeXYZ }> | null
  /** When GSPro's log named this hole's pin: the pin days whose pin sits there (empty: none). */
  logPinDays?: readonly GsproPinDay[] | null
}>

const NATIVE_NOTE = "Tee, ball and pin placed from GSPro's coordinates using the course's map match."

const yards = (metres: number) => metres * NATIVE_METERS_TO_YARDS

export const applyNativeCourseSnapshot = ({
  base,
  context,
  holeNumber,
  teeContext,
  preShotStart,
  normalizedTeeSet,
  rememberedPinSlot,
  legacyTeeLocal = null,
  roundLayout = null,
  pinDay = null,
  logPin = null,
}: NativeSnapshotInputs): NativeSnapshotResult => {
  const hole = nativeHole(context.layout, holeNumber)
  if (!hole) return { snapshot: base, pinSlot: rememberedPinSlot }
  const toLocal = (world: Readonly<{ x: number; z: number }>) =>
    nativeWorldToHoleLocalYds(context.registration, holeNumber, world)

  let pinSlot: number | null = null
  let pinErrorYds: number | null = null
  const preShotPin = teeContext && preShotStart?.world && preShotStart.distanceToPinYds != null
    ? resolveNativePinSlot(hole, preShotStart.world, preShotStart.distanceToPinYds / NATIVE_METERS_TO_YARDS)
    : null
  const latest = base.latestShot
  const latestPin = !preShotPin || preShotPin.status !== 'matched'
    ? latest?.holeNumber === holeNumber && latest.endWorld && latest.distanceToPinYds != null
      ? resolveNativePinSlot(hole, latest.endWorld, latest.distanceToPinYds / NATIVE_METERS_TO_YARDS)
      : null
    : null
  const observed = preShotPin?.status === 'matched' ? preShotPin : latestPin?.status === 'matched' ? latestPin : null
  // Pin, in order (Brian, 11/9: few layers, each one explainable):
  //   1. GSPro's own shot evidence (pre-shot start or latest shot + DistanceToPin);
  //   2. the pin day the player picked in GSPro's round setup;
  //   3. only without a day: a slot remembered earlier in the round.
  // GSPro's round layout (output_log) is no longer a pin source: exact when
  // present, almost never present, one more path to go wrong. It still vouches
  // for its tee below.
  const dayPin = nativePinForDay(hole, pinDay)
  const layoutPins = roundLayout
    ? hole.pins.filter((p) => Math.hypot(p.x - roundLayout.pin.x, p.z - roundLayout.pin.z) <= LAYOUT_PIN_MATCH_M)
    : []
  const layoutPin = layoutPins.length === 1 ? layoutPins[0] : null
  let pinNote: string | null = null
  if (observed) {
    pinSlot = observed.pin.slot
    pinErrorYds = yards(observed.errorM)
  } else if (dayPin) {
    pinSlot = dayPin.slot
    pinErrorYds = null
  } else {
    pinSlot = rememberedPinSlot
  }
  if (dayPin && pinSlot != null && pinSlot !== dayPin.slot) {
    const inPlay = hole.pins.find((p) => p.slot === pinSlot)
    pinNote = `GSPro's shots put this pin at the ${inPlay?.label ?? `slot ${pinSlot}`} position, not ${pinDay}: `
      + 'check the pin day picked in GSPro.'
  }
  // 0. GSPro's own log names the pin exactly, before any shot (Brian, 9 Dec). It wins; what the old
  //    layers would have picked is kept in a note, to see what they missed.
  const flat = (a: Readonly<{ x: number; z: number }>, b: Readonly<{ x: number; z: number }>) => Math.hypot(a.x - b.x, a.z - b.z)
  const logOnHole = logPin && (hole.greenCenter
    ? flat(logPin, hole.greenCenter) <= LOG_PIN_GREEN_M
    : hole.pins.some((p) => flat(p, logPin) <= LOG_PIN_GREEN_M))
    ? logPin : null
  let logPinWorld: NativePin | null = null
  let logPinDays: GsproPinDay[] | null = null
  if (logOnHole) {
    const slots = hole.pins.filter((p) => flat(p, logOnHole) <= LAYOUT_PIN_MATCH_M)
    logPinDays = [...new Set(slots.map((p) => normalizePinDay(p.label)).filter((d): d is GsproPinDay => d != null))]
    const before = pinSlot != null ? hole.pins.find((p) => p.slot === pinSlot) ?? null : null
    // The course file's pin is on the green; the log's is the bottom of the cup.
    logPinWorld = slots.length === 1 ? slots[0] : { ...logOnHole, y: logOnHole.y + LOG_PIN_CUP_DEPTH_M, slot: -1, label: null }
    const offYds = before ? yards(flat(before, logOnHole)) : null
    pinNote = offYds == null
      ? 'Pin from GSPro\'s log (exact).'
      : offYds < 1
        ? 'Pin from GSPro\'s log (exact); the old way agreed.'
        : `Pin from GSPro's log (exact); the old way had the ${before?.label ?? `slot ${before?.slot}`} position, ${Math.round(offYds)} yd away.`
    pinSlot = logPinWorld.slot >= 0 ? logPinWorld.slot : null
    if (!observed) pinErrorYds = null
  }
  const pin = logPinWorld ?? (pinSlot != null ? hole.pins.find((p) => p.slot === pinSlot) ?? null : null)
  const pinLocal = pin ? toLocal(pin) : null
  const withPin: BrowserGsproCourseSnapshot = pinLocal
    ? { ...base, pinLocalYds: pinLocal, pinSource: 'native-gkd', pinDistanceValidationErrorYds: pinErrorYds,
        pinWorldYM: Number.isFinite(pin?.y) ? pin!.y : null,
        warnings: pinNote ? [...new Set([...base.warnings, pinNote])] : base.warnings }
    : base

  // Tee and pin both from GSPro's own record, worth sharing (confirmedPositions):
  // the tee is where shot 1 started (or the pre-shot StartingPOS) on a GKD tee,
  // and the pin is the slot GSPro's DistanceToPin named. Shot 1's record is the
  // usual source: GSPro rarely writes a pre-shot start (Valhalla, 11/9: nothing
  // was being saved while the round played fine).
  const shotOneStart = latest?.holeNumber === holeNumber && latest.holeShot === 1 && latest.startWorld
    ? latest.startWorld : null
  const confirmTeeWorld = shotOneStart ?? preShotStart?.world ?? null
  const confirmTee = confirmTeeWorld ? resolveNativeTee(hole, confirmTeeWorld) : null
  const confirmed = (observed || logPinWorld) && pin && pin.slot >= 0 && confirmTee && confirmTee.status !== 'no-match' && confirmTeeWorld
    ? { teeName: confirmTee.status === 'matched' ? confirmTee.tee.name : null, teeWorld: confirmTeeWorld,
        pinSlot: pin.slot, pinLabel: pin.label, pinWorld: { x: pin.x, y: pin.y, z: pin.z } }
    : null

  if (!teeContext) {
    return { snapshot: withPin, pinSlot, confirmed, logPinDays }
  }

  const nearestGkdTeeTo = (local: CoursePointYds | null): NativeXYZ | null => {
    if (!local) return null
    let best: { tee: NativeXYZ; d: number } | null = null
    for (const tee of Object.values(hole.tees)) {
      const p = toLocal(tee)
      if (!p) continue
      const d = Math.hypot(p[0] - local[0], p[1] - local[1])
      if (d <= LEGACY_TEE_MATCH_YDS && (!best || d < best.d)) best = { tee, d }
    }
    return best?.tee ?? null
  }
  const preShotTee = preShotStart?.world ? resolveNativeTee(hole, preShotStart.world) : null
  const preShotOnTee = preShotTee && preShotTee.status !== 'no-match' ? preShotStart!.world : null
  // By-name lookup only once the layout is known: an alternate layout's
  // "White" can be 70 m from the main layout's "White".
  const layoutTee = layoutPin && roundLayout && resolveNativeTee(hole, roundLayout.tee).status !== 'no-match'
    ? roundLayout.tee : null
  const teeWorld: NativeXYZ | null = preShotOnTee
    ?? layoutTee
    ?? (context.layoutConfirmed ? gkdTeeForTeeSet(hole, normalizedTeeSet) : null)
    ?? nearestGkdTeeTo(legacyTeeLocal)
  const ball = teeWorld ? toLocal(teeWorld) : null
  if (!teeWorld || !ball) return { snapshot: withPin, pinSlot, logPinDays }

  const distanceToPinYds = pin
    ? yards(nativeStraightDistanceM(teeWorld, pin))
    : preShotStart?.distanceToPinYds
      ?? (hole.greenCenter ? yards(nativeStraightDistanceM(teeWorld, hole.greenCenter)) : withPin.distanceToPinYds)

  return {
    pinSlot,
    confirmed,
    logPinDays,
    snapshot: {
      ...withPin,
      holeNumber,
      ballLocalYds: ball,
      ballSource: 'native-gkd',
      teePlacement: 'mapped',
      teeUncertaintyYds: 1,
      surface: preShotStart?.surface ?? 'tee',
      surfaceSource: preShotStart ? 'gspro-startingpos' : 'cached-tee',
      distanceToPinYds,
      nextShotNumber: 1,
      // The tee is now GSPro's own; drop the legacy "Provisional Hole N tee"
      // estimate note that described the position this replaces.
      warnings: [...new Set([...withPin.warnings.filter((w) => !LEGACY_TEE_NOTE.test(w)), NATIVE_NOTE])],
    },
  }
}

/**
 * Without the course file: a position another round confirmed for this hole,
 * tee and day, placed with the published registration. Tee before shot 1 only;
 * the pin whenever the hole matches.
 */
export const applyConfirmedPosition = ({ base, registration, holeNumber, teeContext, position }: Readonly<{
  base: BrowserGsproCourseSnapshot
  registration: NativeRegistration
  holeNumber: number
  teeContext: boolean
  position: Readonly<{ teeWorld: NativeXYZ; pinWorld: NativeXYZ }>
}>): BrowserGsproCourseSnapshot => {
  const pinLocal = nativeWorldToHoleLocalYds(registration, holeNumber, position.pinWorld)
  const teeLocal = teeContext ? nativeWorldToHoleLocalYds(registration, holeNumber, position.teeWorld) : null
  if (!pinLocal) return base
  const note = 'Tee and pin from a round that confirmed them on this course (GSPro\'s course file not read here).'
  const withPin: BrowserGsproCourseSnapshot = {
    ...base, pinLocalYds: pinLocal, pinSource: 'native-gkd', pinDistanceValidationErrorYds: null,
    warnings: [...new Set([...base.warnings, note])],
  }
  if (!teeLocal) return withPin
  return {
    ...withPin,
    holeNumber,
    ballLocalYds: teeLocal,
    ballSource: 'native-gkd',
    teePlacement: 'mapped',
    teeUncertaintyYds: 1,
    distanceToPinYds: yards(nativeStraightDistanceM(position.teeWorld, position.pinWorld)),
    nextShotNumber: 1,
  }
}

