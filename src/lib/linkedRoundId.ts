/**
 * The number a round played on someone else's sim is saved under in the player's own account
 * (12 Dec 2026). GSPro numbers rounds 1, 2, 3… on each PC, so the host's round 193 and the player's
 * own round 193 at home would be saved as one round: course overwritten, shots mixed. Rounds on a
 * host's sim get their own range instead, above every GSPro number and below Muni's
 * (MUNI_ROUND_ID_BASE, 8e15): the same host and round always give the same number, so saving again
 * adds nothing twice. The host's own number is kept in source_round_id.
 */
export const LINKED_ROUND_ID_BASE = 4_000_000_000_000_000
const HOST_SLOTS = 2 ** 20
const ROUNDS_PER_HOST = 2 ** 31
export const linkedRoundId = (hostUserId: string, hostRoundId: number): number => {
  if (!Number.isFinite(hostRoundId) || hostRoundId < 0 || hostRoundId >= ROUNDS_PER_HOST) return hostRoundId // the range (-1), or already moved
  let hash = 2166136261
  for (let index = 0; index < hostUserId.length; index += 1) hash = Math.imul(hash ^ hostUserId.charCodeAt(index), 16777619) >>> 0
  return LINKED_ROUND_ID_BASE + (hash % HOST_SLOTS) * ROUNDS_PER_HOST + Math.trunc(hostRoundId)
}
export const isLinkedRoundId = (roundId: number) => roundId >= LINKED_ROUND_ID_BASE && roundId < 8_000_000_000_000_000
