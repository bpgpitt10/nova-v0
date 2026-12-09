/**
 * The pin in play, from GSPro 4's Player.log (Brian, 9 Dec 2026). When a hole loads, and again
 * before each shot on it, GSPro writes its aim waypoints and the pin in its own world metres:
 *
 *   SCM_ShotWPPos0: (1606.48, 20.60, 926.11) ShotWPPos1: (1492.15, 21.69, 958.01) pinPos: (1388.26, 23.50, 972.46)
 *
 * The line has no hole number: it is the hole GSPro has loaded. On Pebble 1 to 2 it came right after
 * the last putt on 1, before anyone teed off on 2. The caller checks it against the hole (it must be
 * on that hole's green) before trusting it.
 */
import type { NativeXYZ } from '../courseGeometry/nativeGkd'

export type LogPin = Readonly<{
  pin: NativeXYZ
  /** GSPro's aim waypoints for the hole, in order. */
  waypoints: readonly NativeXYZ[]
  /** Counts up with each new pin, so a caller can tell a fresh one. */
  seq: number
}>

const LINE = /SCM_ShotWPPos\d+:.*pinPos:\s*\(\s*(-?[\d.]+),\s*(-?[\d.]+),\s*(-?[\d.]+)\s*\)/
const WAYPOINT = /ShotWPPos\d+:\s*\(\s*(-?[\d.]+),\s*(-?[\d.]+),\s*(-?[\d.]+)\s*\)/g

/** The last pin line in this text, or null. */
export const parseLogPin = (text: string): Omit<LogPin, 'seq'> | null => {
  let found: Omit<LogPin, 'seq'> | null = null
  for (const raw of text.split(/\r?\n/)) {
    const match = LINE.exec(raw)
    if (!match) continue
    const pin = { x: Number(match[1]), y: Number(match[2]), z: Number(match[3]) }
    if (![pin.x, pin.y, pin.z].every(Number.isFinite)) continue
    const waypoints = [...raw.matchAll(WAYPOINT)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) }))
    found = { pin, waypoints }
  }
  return found
}

let latest: LogPin | null = null

/** A newly read piece of Player.log. `restarted`: GSPro was reopened, the log began again. */
export const noteLogPinText = (text: string, restarted = false) => {
  if (restarted) latest = null
  const found = parseLogPin(text)
  if (!found) return
  const same = latest && Math.hypot(latest.pin.x - found.pin.x, latest.pin.z - found.pin.z) < 0.01
  if (same) return
  latest = { ...found, seq: (latest?.seq ?? 0) + 1 }
}

/** The pin GSPro last logged, or null when none since Live Caddie started reading. */
export const latestLogPin = (): LogPin | null => latest

/** Tests only. */
export const __resetLogPinForTests = () => { latest = null }

/** A logged pin this far from the hole's green centre isn't this hole's. */
export const LOG_PIN_GREEN_M = 45
