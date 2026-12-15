import type { SessionMetadata, SessionSource, Shot } from '../types'

export type LegacySessionFeedMode = 'mock' | 'real'

export const SESSION_SOURCE_PARAM = 'source'
export const LEGACY_SESSION_FEED_PARAM = 'feed'

export const resolveSessionSource = (value: string | null | undefined): SessionSource | null => {
  // The direct Nova launch-monitor feed is retired (Brian, 12 Dec): the range takes its shots from the
  // sim. An old link or draft that names it opens on the GSPro feed.
  switch (value) {
    case 'gspro':
    case 'muni':
    case 'mock':
      return value
    case 'nova':
    case 'simread':
    case 'real':
      return 'gspro'
    default:
      return null
  }
}

export const sessionSourceFromLegacyFeedMode = (
  feedMode: LegacySessionFeedMode | undefined,
): SessionSource | null => {
  if (feedMode === 'mock') {
    return 'mock'
  }
  if (feedMode === 'real') {
    return 'gspro'
  }
  return null
}

export const legacyFeedModeForSessionSource = (
  source: SessionSource,
): LegacySessionFeedMode => (source === 'mock' ? 'mock' : 'real')

export const sessionSourceFromMetadata = (
  metadata: SessionMetadata | undefined,
): SessionSource | null =>
  resolveSessionSource(metadata?.source) ?? sessionSourceFromLegacyFeedMode(metadata?.feedMode)

export const sessionSourceFromSearchParams = (search: URLSearchParams | null) =>
  resolveSessionSource(search?.get(SESSION_SOURCE_PARAM)) ??
  resolveSessionSource(search?.get(LEGACY_SESSION_FEED_PARAM)) ??
  'gspro'

export const shotSourceForSessionSource = (source: SessionSource): Shot['source'] => {
  if (source === 'mock') {
    return 'mock'
  }
  if (source === 'gspro' || source === 'muni') {
    return 'simread'
  }
  return 'nova'
}

export const sessionSourceLabel = (source: SessionSource) => {
  switch (source) {
    case 'nova':
      return 'Nova'
    case 'gspro':
      return 'GSPro'
    case 'muni':
      return 'Muni Golf'
    case 'mock':
      return 'Mock'
  }
}
