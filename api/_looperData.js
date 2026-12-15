// Your data, live: shared by /api/mcp (for AI assistants) and /api/data (plain web API).
// No secret is used here. The database function data_api() takes the player's own key and
// returns that player's rows only (supabase/migrations/20261211_data_api.sql).

// The same publishable project settings the site itself ships in its browser bundle
// (src/cloud/supabaseClient.ts). Not secrets. Environment variables can override them.
const DEFAULT_SUPABASE_URL = 'https://kdjfdchzfemjpmaqpobn.supabase.co'
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Lu_EV3L6mSIzQzcB0fESsA_4bJcnT4T'
const SUPABASE_URL = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).trim().replace(/\/$/, '')
const SUPABASE_KEY = (process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY).trim()

export const KINDS = ['summary', 'bag', 'range_sessions', 'range_shots', 'rounds', 'course_shots', 'putts', 'caddie_records']

/** What every assistant should know before reading the numbers. Kept short and plain. */
export const GUIDE = `The Looper is a golf simulator caddie for GSPro. This is one player's own data, read-only.

Kinds of data
- summary: counts, date range and courses. Start here.
- bag: the clubs in the bag, the starting bag (handicap, anchor carries), and named shot variants.
- range_sessions / range_shots: practice range swings with full launch data (carry_yards, total_yards, offline_yards, ball_speed_mph, launch angles, spin, club data). "included" false or "warmup" true means the swing is left out of the bag.
- rounds: one row per GSPro round (course_key, first/last_observed_at, shot_count, hole_scores, round_settings).
- course_shots: every shot hit on a course, putts included.
- putts: extra detail per putt (read, start line, pace) in "detail".
- caddie_records: Live Caddie's history. record_type is one of round, state, decision, shot_spec, shot_attempt, shot_outcome. A decision's payload.options lists the ranked clubs with expectedStrokes; payload.stateId points at the state it was made for.

What counts (important)
- Not every round is real golf: some are testing, a hole or two then quit, or messing around. Each round has "counts" (true or false), the same answer the player sees on Looper's Rounds page.
- "counts_decided_by" says who decided: "player" (they marked the round as counting or not counting, and that always wins), "looper" (Looper's own call: rounds that look like testing don't count), or "estimate" (Looper hasn't saved its call for this round yet, so this is worked out from the holes finished).
- Every course shot and putt has "round_counts": whether its round counts.
- For scoring, strokes gained, tendencies and anything about "my game", use only what counts: pass counts=true. Say so in the answer. Use everything only when the player asks for it.
- The summary gives both totals (rounds and rounds_that_count). Deleted rounds are never returned.
- Separate from that, on each course shot include_in_analysis says whether that one swing feeds the player's club distances (their bag), and on range shots "included" false or "warmup" true means the swing is left out of the bag.

Reading course_shots correctly
- Club: actual_club is what the player locked in; inferred_club is Looper's guess when they didn't. Use actual_club, else inferred_club. recommended_club is Looper's pick.
- distance_to_pin_yards is the distance left AFTER the shot. A shot's starting distance is the previous shot's value on the same hole (same gspro_round_id and hole_number, hole_shot - 1). For a tee shot, hole length is about total_yards + distance_to_pin_yards.
- A hole's score is its highest hole_shot. A gimme is its own row (raw_metrics.isGimme true) and counts as a stroke. raw_metrics.isHoled true means the ball went in.
- starting_surface_raw / ending_surface_raw: 18 tee, 2 fairway, 12 semi-rough, 1 and 16 rough, 3 deep rough, 11 sand, 5 green. Other codes are unconfirmed.
- gspro_round_id -1 is the practice range inside GSPro, not a round (it never counts).
- raw_metrics has positions in meters (startingPositionMeters, endingPositionMeters; x and z are the ground plane, y is height) and gsproPlayer (who hit it on a shared sim).
- Times are UTC.

Paging: every list returns { rows, total, limit, offset, more }. limit is at most 2000 (default 500); newest rows come first. Filter with since / until (ISO times), round (gspro_round_id), course (course_key), club, counts (true or false; rounds, course_shots and putts), and type (caddie_records only).`

export const keyFrom = (req) => {
  const header = String(req.headers?.authorization || '')
  const bearer = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim()
  const url = new URL(req.url || '/', 'https://thelooper.golf')
  return bearer || url.searchParams.get('key') || String(req.headers?.['x-looper-key'] || '') || null
}

export const cleanArgs = (input) => {
  const out = {}
  for (const name of ['since', 'until', 'limit', 'offset', 'round', 'course', 'club', 'type', 'counts']) {
    const value = input?.[name]
    if (value != null && value !== '') out[name] = String(value).slice(0, 80)
  }
  return out
}

/** One read. Returns { ok, status, body }. */
export const readLooperData = async (key, kind, args) => {
  if (!SUPABASE_URL || !SUPABASE_KEY) return { ok: false, status: 503, body: { error: 'Looper data is not set up on this site yet.' } }
  if (!key) return { ok: false, status: 401, body: { error: 'Add your Looper data key (from the Your data page at thelooper.golf/data).' } }
  if (!KINDS.includes(kind)) return { ok: false, status: 404, body: { error: `Unknown kind of data: ${kind}`, kinds: KINDS } }
  let response
  try {
    response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/data_api`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: key, p_resource: kind, p_args: cleanArgs(args) }),
    })
  } catch {
    return { ok: false, status: 502, body: { error: 'Could not reach Looper data. Try again.' } }
  }
  const body = await response.json().catch(() => null)
  if (!response.ok || body == null) return { ok: false, status: 502, body: { error: 'Looper data could not answer that.', detail: body?.message ?? null } }
  if (body.error) return { ok: false, status: /not valid/.test(body.error) ? 401 : 400, body }
  return { ok: true, status: 200, body }
}

export const cors = (res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Looper-Key, Mcp-Session-Id, Mcp-Protocol-Version')
  res.setHeader('Cache-Control', 'no-store')
}
