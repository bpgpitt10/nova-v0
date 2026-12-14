/**
 * EXPERIMENTAL (12 Dec 2026): the conversation with Pureplay's Accessory API, with no socket in it
 * (so it can be tested). Pureplay speaks first (`hello`); Looper pairs with its saved token, or with
 * none the first time, when Pureplay asks the player to approve "The Looper" on screen; then Looper
 * subscribes to everything with a snapshot. Looper only listens: it never sends a command.
 *
 * Protocol: github.com/PureplayGolf/Pureplay-Accessory docs/protocol.md (1.1).
 */

export const PUREPLAY_URL = 'ws://127.0.0.1:9770/'
export const PUREPLAY_SUBPROTOCOL = 'binary'
export const PUREPLAY_CLIENT_NAME = 'The Looper'

export type PureplayLinkStatus =
  /** Socket open, waiting for Pureplay's hello or its answer to pairing. */
  | 'pairing'
  /** Pureplay is asking the player to approve The Looper on its screen. */
  | 'waiting-approval'
  /** Paired and subscribed: shots are arriving. */
  | 'listening'
  /** The saved token was refused: pair again without it. */
  | 'token-refused'
  /** Pureplay isn't taking new apps (Settings > Accessories is off), or the player said no. */
  | 'refused'

export type PureplaySessionStep = {
  /** Messages to send, in order. */
  send: Record<string, unknown>[]
  status: PureplayLinkStatus | null
  /** A new token to keep; null to forget the saved one. Undefined leaves it alone. */
  token?: string | null
  /** An event for the round state (pureplayRound `reducePureplay`). */
  event: unknown | null
  /** The major protocol version isn't 1: stop, this build can't read it. */
  unsupported?: boolean
}

const obj = (value: unknown): Record<string, unknown> | null =>
  (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null)

/** One side of the conversation. `onMessage` takes each parsed frame and says what to do next. */
export const createPureplaySession = (options: { token: string | null; version: string }) => {
  let token = options.token
  let paired = false
  return {
    onMessage(message: unknown): PureplaySessionStep {
      const frame = obj(message)
      const data = obj(frame?.data) ?? {}
      const none: PureplaySessionStep = { send: [], status: null, event: null }
      if (!frame) return none
      switch (frame.type) {
        case 'hello': {
          const major = typeof data.version === 'number' ? data.version : 1
          if (major !== 1) return { ...none, unsupported: true }
          return {
            ...none, status: 'pairing',
            send: [{ type: 'pair', data: { client: PUREPLAY_CLIENT_NAME, version: options.version, token } }],
          }
        }
        case 'pairing.pending':
          return { ...none, status: 'waiting-approval' }
        case 'paired': {
          paired = true
          token = typeof data.token === 'string' ? data.token : token
          return {
            ...none, status: 'listening', token,
            // No event list: everything Pureplay sends, so new events reach the round state as they're added.
            send: [{ type: 'subscribe', id: 'looper-subscribe', data: { snapshot: true } }],
          }
        }
        case 'response': {
          const code = obj(frame.error)?.code ?? obj(data.error)?.code
          if (frame.ok === false && !paired) {
            // A token Pureplay no longer knows (the player removed the app): ask again from scratch.
            if (code === 'unauthorised' && token) { token = null; return { ...none, status: 'token-refused', token: null } }
            if (code === 'unauthorised' || code === 'forbidden_scope') return { ...none, status: 'refused' }
          }
          return none
        }
        case 'event':
          // A new round: ask for the whole state again, so the round's mode and settings are in hand.
          return frame.event === 'match.started'
            ? { ...none, event: frame, send: [{ type: 'state.get', id: 'looper-round-start' }] }
            : { ...none, event: frame }
        default:
          return none
      }
    },
    /** What a close code from Pureplay means for the next try. */
    onClose(code: number): PureplayLinkStatus | null {
      if (code === 4401) return token ? 'token-refused' : 'refused'
      if (code === 4403) return 'refused'
      return null
    },
  }
}

/** Pureplay's frames are binary: UTF-8 JSON. Text frames are read too, in case that changes. */
export const decodePureplayFrame = (data: unknown): unknown => {
  try {
    if (typeof data === 'string') return JSON.parse(data)
    if (data instanceof ArrayBuffer) return JSON.parse(new TextDecoder().decode(data))
    if (ArrayBuffer.isView(data)) return JSON.parse(new TextDecoder().decode(data as ArrayBufferView))
  } catch {
    return null
  }
  return null
}

export const encodePureplayFrame = (message: Record<string, unknown>): Uint8Array => new TextEncoder().encode(JSON.stringify(message))
