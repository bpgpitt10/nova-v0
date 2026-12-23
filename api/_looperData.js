// Your data, live: shared by /api/mcp (for AI assistants) and /api/data (plain web API).
// No secret is used here. The database function data_api() takes the player's own key and
// returns that player's rows only (supabase/migrations/20261211_data_api.sql).

// The same publishable project settings the site itself ships in its browser bundle
// (src/cloud/supabaseClient.ts). Not secrets. Environment variables can override them.
const DEFAULT_SUPABASE_URL = 'https://kdjfdchzfemjpmaqpobn.supabase.co'
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Lu_EV3L6mSIzQzcB0fESsA_4bJcnT4T'
const SUPABASE_URL = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).trim().replace(/\/$/, '')
const SUPABASE_KEY = (process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY).trim()

/** Supabase's OAuth server for Looper accounts: AI assistants sign players in here (15 Dec). */
export const AUTH_ISSUER = `${SUPABASE_URL}/auth/v1`
export const MCP_RESOURCE = 'https://thelooper.golf/api/mcp'
export const RESOURCE_METADATA_URL = 'https://thelooper.golf/.well-known/oauth-protected-resource/api/mcp'

/** A sign-in token (a Supabase access token, a JWT) rather than a key from the Your data page. */
export const isSignInToken = (credential) => typeof credential === 'string' && /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(credential)

/**
 * A sign-in token's own claims, unchecked. Only used to turn an expired or foreign token away early
 * with a 401, so the assistant renews it; Supabase checks the signature on every read.
 */
export const signInTokenProblem = (token, nowMs = Date.now()) => {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
    if (claims.iss && claims.iss !== AUTH_ISSUER) return 'This sign-in is for another service.'
    if (typeof claims.exp === 'number' && claims.exp * 1000 <= nowMs) return 'This sign-in has expired.'
    if (!claims.sub) return 'This sign-in has no player.'
    return null
  } catch {
    return 'This sign-in could not be read.'
  }
}

export const KINDS = ['summary', 'bag', 'range_sessions', 'range_shots', 'rounds', 'course_shots', 'putts', 'caddie_records']

/** What every assistant should know before reading the numbers. Kept short and plain. */
export const GUIDE = `The Looper is a golf simulator caddie for GSPro. This is one player's own data, read-only.

Kinds of data
- summary: counts, date range and courses. Start here.
- bag: the clubs in the bag, the starting bag (handicap, anchor carries), and named shot variants.
- range_sessions / range_shots: practice range swings with full launch data (carry_yards, total_yards, offline_yards, ball_speed_mph, launch angles, spin, club data). "included" false or "warmup" true means the swing is left out of the bag.
- rounds: one row per GSPro or Muni round (course_key, course_name, course_pars, first/last_observed_at, shot_count, round_settings), with its score worked out the way Looper's Rounds page shows it: "score" (strokes on finished holes), "par", "holes_finished", "holes_started", "mulligans", "strokes_gained", and "holes" (each hole's par, strokes, finished, conceded, putts, penalty_strokes, mulligans, strokes_gained). Use these for scores and strokes gained; don't count shots or work them out yourself.
- hole_scores on a round holds only holes GSPro conceded (the score GSPro gave a hole not played out). It is empty on most rounds; that is normal. Those holes are already in "score".
- first_observed_at equal to last_observed_at means the round was saved in one go (from GSPro's round file after play, not shot by shot). Its shots are still complete; just don't read time on the course from it.
- strokes_gained on a round is against the PGA Tour baseline, the same numbers as Looper's Rounds page and Your game: "total" plus off_the_tee, approach, around_green and putting (each with how many shots went into it). Finished holes only. Looper works it out from each shot's start and finish (distance and lie); it is not stored on shots. For "strokes gained per round" across rounds, do what Your game does: add up the holes' strokes_gained over the rounds that count (skip conceded holes and holes with strokes_gained null), divide by the number of those holes and multiply by 18.
- course_shots: every shot hit on a course, putts included.
- putts: extra detail per putt (read, start line, pace) in "detail".
- caddie_records: Live Caddie's history. record_type is one of round, state, decision, shot_spec, shot_attempt, shot_outcome. A decision's payload.options lists the ranked clubs with expectedStrokes; payload.stateId points at the state it was made for.

What counts (important)
- Each round has "counts" (true or false), the same answer the player sees on Looper's Rounds page. Every round counts unless it was marked as not counting (testing, messing around); the practice range never counts.
- "counts_decided_by" says who decided: "player" (marked as counting or not counting) or "looper" (not marked, so it counts; the range doesn't).
- Every course shot and putt has "round_counts": whether its round counts.
- For scoring, strokes gained, tendencies and anything about "my game", use only what counts: pass counts=true. Say so in the answer. Use everything only when the player asks for it.
- The summary gives both totals (rounds and rounds_that_count). Deleted rounds are never returned.
- Separate from that, on each course shot include_in_analysis says whether that one swing feeds the player's club distances (their bag), and on range shots "included" false or "warmup" true means the swing is left out of the bag.

Reading course_shots correctly
- Club: trust a club only when club_source is "user" (the player armed it in Looper); then actual_club is the club hit. club_source "sim" means actual_club is the simulator's own label (Muni or GSPro), which is often not the club really hit: don't use it for club stats or distances. club_source "looper" means Looper locked in its own pick with no tap from the player: probably the club, not certain. raw_metrics.looperLock.fits false means the ball doesn't look like it, so don't use that shot for club stats. With no club_source, inferred_club is Looper's guess and can be wrong; a guess on a shot that started on the green (starting_surface_raw 5) is a putt whatever it says. recommended_club is Looper's pick.
- armed_expected_strokes, recommended_expected_strokes and paper_cost_strokes are Live Caddie's own estimates (from its model of this player) for the club armed and the club it picked, filled only when a club was armed in Looper. They are not strokes gained; use the round's strokes_gained for that.
- distance_to_pin_yards is the distance left AFTER the shot. A shot's starting distance is the previous shot's value on the same hole (same round_id and hole_number, hole_shot - 1). For a tee shot, hole length is about total_yards + distance_to_pin_yards.
- Hole scores: use the round's "holes" (see rounds). Counting rows yourself goes wrong: a mulligan (a re-hit from the same spot) is an extra row that doesn't count, and a penalty drop is written as an extra row too. A gimme is its own row (raw_metrics.isGimme true) and does count as a stroke. raw_metrics.isHoled true means the ball went in.
- starting_surface_raw / ending_surface_raw: 18 tee, 2 fairway, 12 semi-rough, 1 and 16 rough, 3 deep rough, 11 sand, 5 green. Other codes are unconfirmed.
- gspro_round_id -1 is the practice range inside GSPro, not a round (it never counts). But GSPro sometimes plays a whole round on a real course under -1 too: Looper makes each sitting on a real course (one course, no gap over 2 hours, 3 holes or more) a round of its own, with a large negative number and "numbered_by_looper": true in kind=rounds. Course shots, putts and caddie records carry the round they belong to; for course shots and putts that is "round_id" (use it, not gspro_round_id, to group shots into rounds), and round=<that number> finds them.
- raw_metrics has positions in meters (startingPositionMeters, endingPositionMeters; x and z are the ground plane, y is height) and gsproPlayer (who hit it on a shared sim).
- Times are UTC.

Paging: every list returns { rows, total, limit, offset, more }. limit is at most 2000 (default 500); newest rows come first. Filter with since / until (ISO times), round (the round's number: gspro_round_id in kind=rounds), course (course_key), club, counts (true or false; rounds, course_shots and putts), and type (caddie_records only).`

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

/** One read. Returns { ok, status, body }. Rounds come back with their scores (withScores). */
export const readLooperData = async (key, kind, args) => {
  const result = await readRaw(key, kind, args)
  return kind === 'rounds' && result.ok ? withScores(key, result, args) : result
}

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_SHOT_PAGES = 15

/**
 * Each round's score, from its shots, by the Rounds page's own code (src/lib/roundScoresForApi.ts,
 * bundled as _roundScores.js). The shots are read over the rounds' own time span, 2,000 at a time.
 * If they can't be read, the rounds still go back, with scores_note saying why.
 */
const withScores = async (key, result, args) => {
  const rows = Array.isArray(result.body?.rows) ? result.body.rows : []
  if (!rows.length) return result
  const times = rows.flatMap((row) => [row.first_observed_at, row.last_observed_at]).map((value) => Date.parse(value)).filter(Number.isFinite)
  const shotArgs = args?.round != null && args.round !== ''
    ? { round: args.round }
    : times.length ? { since: new Date(Math.min(...times) - DAY_MS).toISOString(), until: new Date(Math.max(...times) + DAY_MS).toISOString() } : {}
  const shots = []
  for (let page = 0; page < MAX_SHOT_PAGES; page += 1) {
    const read = await readRaw(key, 'course_shots', { ...shotArgs, limit: 2000, offset: page * 2000 })
    if (!read.ok) return { ...result, body: { ...result.body, scores_note: 'Scores are missing: the shots could not be read.' } }
    shots.push(...(read.body.rows ?? []))
    if (!read.body.more) break
    if (page === MAX_SHOT_PAGES - 1) return { ...result, body: { ...result.body, scores_note: 'Scores are missing: too many shots in this page of rounds. Ask for fewer rounds (limit) or a shorter time (since / until).' } }
  }
  let scores = {}
  try {
    const { scoreRoundsForApi } = await import('./_roundScores.js')
    scores = scoreRoundsForApi(shots, rows)
  } catch {
    return { ...result, body: { ...result.body, scores_note: 'Scores are missing: they could not be worked out.' } }
  }
  const empty = { score: null, holes_finished: 0, holes_started: 0, mulligans: 0, holes: [] }
  return { ...result, body: { ...result.body, rows: rows.map((row) => ({ ...row, ...(scores[String(row.gspro_round_id)] ?? empty) })) } }
}

const readRaw = async (key, kind, args) => {
  if (!SUPABASE_URL || !SUPABASE_KEY) return { ok: false, status: 503, body: { error: 'Looper data is not set up on this site yet.' } }
  if (!key) return { ok: false, status: 401, body: { error: 'Sign in to The Looper, or add your Looper data key (from the Your data page at thelooper.golf/data).' } }
  if (!KINDS.includes(kind)) return { ok: false, status: 404, body: { error: `Unknown kind of data: ${kind}`, kinds: KINDS } }
  let response
  try {
    // A sign-in reads as the signed-in player (data_api_me); a key, as the key's owner (data_api).
    const signedIn = isSignInToken(key)
    response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${signedIn ? 'data_api_me' : 'data_api'}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${signedIn ? key : SUPABASE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(signedIn ? { p_resource: kind, p_args: cleanArgs(args) } : { p_key: key, p_resource: kind, p_args: cleanArgs(args) }),
    })
  } catch {
    return { ok: false, status: 502, body: { error: 'Could not reach Looper data. Try again.' } }
  }
  const body = await response.json().catch(() => null)
  // Supabase turned the sign-in down (expired or not genuine): the assistant should sign in again.
  if (response.status === 401) return { ok: false, status: 401, body: { error: 'Sign in to The Looper again.' } }
  if (!response.ok || body == null) return { ok: false, status: 502, body: { error: 'Looper data could not answer that.', detail: body?.message ?? null } }
  if (body.error) return { ok: false, status: /not valid/.test(body.error) ? 401 : 400, body }
  return { ok: true, status: 200, body }
}

export const cors = (res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Looper-Key, Mcp-Session-Id, Mcp-Protocol-Version')
  res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate')
  res.setHeader('Cache-Control', 'no-store')
}
