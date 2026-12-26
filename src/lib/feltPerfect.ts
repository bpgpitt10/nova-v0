import type { Shot } from '../types'

export const toggleFeltPerfectShot = (
  shot: Shot,
  source: 'session_intelligence' | 'data_management',
): Shot => {
  if (shot.feltPerfect) {
    return {
      ...shot,
      feltPerfect: undefined,
      feltPerfectTaggedAt: undefined,
      feltPerfectSource: undefined,
    }
  }

  return {
    ...(shot.feltMishit ? toggleFeltMishitShot(shot) : shot),
    feltPerfect: true,
    feltPerfectTaggedAt: new Date().toISOString(),
    feltPerfectSource: source,
  }
}

/**
 * The player's own "that was a mishit" (Brian, 26 Dec). The shot stays; it counts as a mishit and not toward
 * the club's numbers (mishitPlanningPopulation). A shot is perfect or a mishit, never both.
 */
export const toggleFeltMishitShot = (shot: Shot): Shot => {
  // false, not undefined: the tag taken off has to reach the cloud too.
  if (shot.feltMishit) return { ...shot, feltMishit: false, feltMishitTaggedAt: undefined }
  return {
    ...shot,
    feltPerfect: undefined,
    feltPerfectTaggedAt: undefined,
    feltPerfectSource: undefined,
    feltMishit: true,
    feltMishitTaggedAt: new Date().toISOString(),
  }
}
