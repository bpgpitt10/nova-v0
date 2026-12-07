import { getCurrentLooperUser, getSupabaseClient, isSupabaseConfigured } from '../cloud/supabaseClient'
import type { NativeRegistration } from '../courseGeometry/nativeRegistration'

/**
 * The fit between GSPro's positions and a loaded course's map, kept on the player's account
 * (live_course_info.registration) so a round's shot map can draw the real hole on any device.
 * Only the fit's numbers are saved; GSPro's course file never leaves the sim PC.
 */
export const saveAccountRegistration = async (courseKey: string, courseId: string, registration: NativeRegistration) => {
  if (!isSupabaseConfigured()) return
  const user = await getCurrentLooperUser()
  if (!user) return
  const client = await getSupabaseClient()
  // One row, only these columns: the course's name and pars are left as stored.
  const result = await client.from<unknown>('live_course_info').upsert(
    {
      user_id: user.id,
      course_key: courseKey,
      course_id: courseId,
      registration,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,course_key' },
  )
  if (result.error) throw new Error(result.error.message)
}

const remembered = new Map<string, string>()

/**
 * Live Caddie works this fit out on every course it plays, but used to keep it in the sim PC's
 * browser only, so a round opened on a laptop had nothing to draw the hole with (Brian, 7 Dec:
 * Cape Kidnappers and Pasatiempo). Saved once per course and fit a session; never throws.
 */
export const rememberAlignmentOnAccount = (courseKey: string, courseId: string, registration: NativeRegistration) => {
  const key = `${courseId}|${courseKey.toLowerCase()}`
  const fingerprint = JSON.stringify(registration)
  if (remembered.get(key) === fingerprint) return
  remembered.set(key, fingerprint)
  void saveAccountRegistration(courseKey, courseId, registration).catch((error) => {
    remembered.delete(key)
    console.warn('[Live Caddie] could not save the course alignment to the account.', error)
  })
}
