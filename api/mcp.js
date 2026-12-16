// Connector for AI assistants (Model Context Protocol, streamable HTTP, no sessions).
// The player adds https://thelooper.golf/api/mcp as a custom connector and signs in to The Looper
// (OAuth, through Supabase's OAuth server; 15 Dec), or adds ?key=<their key> from the Your data page.
import { GUIDE, KINDS, RESOURCE_METADATA_URL, cors, isSignInToken, keyFrom, readLooperData, signInTokenProblem } from './_looperData.js'

// Every tool only reads the player's own data.
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const LIST_KINDS = KINDS.filter((kind) => kind !== 'summary' && kind !== 'bag')
const TOOLS = [
  {
    name: 'looper_guide',
    description: 'How The Looper golf data is laid out and how to read it correctly. Call this first.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'looper_summary',
    description: "Counts, date range and courses in this player's Looper data.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'looper_bag',
    description: "The player's bag: clubs, starting bag (handicap and anchor carries) and named shot variants.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'looper_data',
    description: `Read rows of the player's Looper data, newest first. kind is one of: ${LIST_KINDS.join(', ')}. Returns { rows, total, limit, offset, more }; page with offset while more is true. For scoring or anything about the player's game pass counts: true. Read looper_guide first for what the columns mean.`,
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: LIST_KINDS },
        since: { type: 'string', description: 'ISO time; only rows at or after it' },
        until: { type: 'string', description: 'ISO time; only rows before it' },
        limit: { type: 'integer', minimum: 1, maximum: 2000, description: 'Rows per page (default 500)' },
        offset: { type: 'integer', minimum: 0 },
        round: { type: 'integer', description: 'The round, as gspro_round_id in kind=rounds (course_shots, putts, caddie_records). Can be a very large number, or a large negative one for a round Looper numbered.' },
        course: { type: 'string', description: 'course_key (rounds, course_shots, putts)' },
        club: { type: 'string', description: 'Club name such as Driver, 7i, PW (range_shots, course_shots)' },
        counts: { type: 'boolean', description: 'rounds, course_shots, putts: true = only rounds that count (use this for anything about the player\'s game), false = only those that do not' },
        type: { type: 'string', description: 'caddie_records only: round, state, decision, shot_spec, shot_attempt or shot_outcome' },
      },
      required: ['kind'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
]

const text = (value, isError = false) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
})

/** 401 that tells an assistant where to sign the player in (MCP authorization). */
const askToSignIn = (res, problem) => {
  res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${RESOURCE_METADATA_URL}"${problem ? `, error="invalid_token", error_description="${problem}"` : ''}`)
  return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: problem ?? 'Sign in to The Looper.' } })
}

class SignInNeeded extends Error {}

const callTool = async (key, name, args) => {
  if (name === 'looper_guide') return text(GUIDE)
  const kind = name === 'looper_summary' ? 'summary' : name === 'looper_bag' ? 'bag' : name === 'looper_data' ? String(args?.kind ?? '') : null
  if (kind == null) return text(`Unknown tool: ${name}`, true)
  if (name === 'looper_data' && !LIST_KINDS.includes(kind)) return text(`kind must be one of: ${LIST_KINDS.join(', ')}`, true)
  const result = await readLooperData(key, kind, args)
  // A sign-in Supabase turned down goes back as HTTP 401, so the assistant renews it.
  if (result.status === 401 && isSignInToken(key)) throw new SignInNeeded(result.body?.error ?? 'Sign in to The Looper again.')
  return text(result.body, !result.ok)
}

const answer = async (key, message) => {
  const { id, method, params } = message ?? {}
  const reply = (result) => ({ jsonrpc: '2.0', id, result })
  if (method === 'initialize') {
    return reply({
      protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'the-looper', title: 'The Looper', version: '1.0.0' },
      instructions: "Read-only access to one player's golf simulator data from The Looper. Call looper_guide first.",
    })
  }
  if (method === 'ping') return reply({})
  if (method === 'tools/list') return reply({ tools: TOOLS })
  if (method === 'tools/call') return reply(await callTool(key, params?.name, params?.arguments ?? {}))
  if (id === undefined || id === null) return null // a notification: nothing to say
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
}

export default async function handler(req, res) {
  cors(res)
  if (req.method === 'OPTIONS') return res.status(204).end()
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS')
    return res.status(405).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Use POST.' } })
  }
  let body = req.body
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = null } }
  if (body == null) return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
  const key = keyFrom(req)
  // No key and no sign-in: say where to sign in. An expired sign-in: the same, so it's renewed.
  if (!key) return askToSignIn(res, null)
  if (isSignInToken(key)) {
    const problem = signInTokenProblem(key)
    if (problem) return askToSignIn(res, problem)
  }
  try {
    if (Array.isArray(body)) {
      const replies = (await Promise.all(body.map((message) => answer(key, message)))).filter(Boolean)
      return replies.length ? res.status(200).json(replies) : res.status(202).end()
    }
    const one = await answer(key, body)
    return one ? res.status(200).json(one) : res.status(202).end()
  } catch (error) {
    if (error instanceof SignInNeeded) return askToSignIn(res, error.message)
    throw error
  }
}
