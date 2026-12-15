// Signing in to The Looper from an AI assistant (15 Dec 2026): the connector asks to sign in, reads as
// the signed-in player, renews an expired sign-in, and still takes keys. The database call is faked.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

process.env.VITE_SUPABASE_URL = 'https://example.supabase.co'
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'public-key'
const calls = []
let answerWith = null
globalThis.fetch = async (url, init) => {
  const body = init?.body ? JSON.parse(init.body) : null
  calls.push({ url: String(url), headers: init?.headers ?? {}, body })
  if (answerWith) return answerWith()
  if (String(url).includes('/.well-known/oauth-authorization-server/auth/v1')) return new Response(JSON.stringify({ issuer: 'https://example.supabase.co/auth/v1', authorization_endpoint: 'x' }), { status: 200 })
  const payload = body?.p_key === 'bad' ? { error: 'That key is not valid or has been turned off.' } : { rounds: 3 }
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
}
const { default: mcp } = await import('../api/mcp.js')
const { default: resource } = await import('../api/oauth-protected-resource.js')
const { default: authServer } = await import('../api/oauth-authorization-server.js')
const send = async (handler, req) => {
  const res = { headers: {}, code: 0, body: undefined, setHeader(k, v) { this.headers[k] = v }, status(c) { this.code = c; return this }, json(b) { this.body = b; return this }, end() { return this } }
  await handler({ headers: {}, ...req }, res)
  return res
}
const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, params })
const jwt = (claims) => ['{"alg":"ES256","typ":"JWT"}', JSON.stringify(claims), 'sig'].map((part, i) => (i < 2 ? Buffer.from(part).toString('base64url') : part)).join('.')
const now = Math.floor(Date.now() / 1000)
const good = jwt({ iss: 'https://example.supabase.co/auth/v1', sub: 'player-1', exp: now + 3600, role: 'authenticated', client_id: 'claude' })

// 1. No key, no sign-in: 401 saying where to sign in.
let res = await send(mcp, { method: 'POST', url: '/api/mcp', body: rpc(1, 'initialize', {}) })
assert.equal(res.code, 401)
assert.match(res.headers['WWW-Authenticate'], /^Bearer resource_metadata="https:\/\/thelooper\.golf\/\.well-known\/oauth-protected-resource\/api\/mcp"$/)
// 2. Where to sign in: Supabase's OAuth server for this project.
res = await send(resource, { method: 'GET', url: '/.well-known/oauth-protected-resource' })
assert.deepEqual(res.body.authorization_servers, ['https://example.supabase.co/auth/v1'])
assert.equal(res.body.resource, 'https://thelooper.golf/api/mcp')
res = await send(authServer, { method: 'GET', url: '/.well-known/oauth-authorization-server' })
assert.equal(res.body.issuer, 'https://example.supabase.co/auth/v1')
assert.equal(calls.at(-1).url, 'https://example.supabase.co/.well-known/oauth-authorization-server/auth/v1')

// 3. Signed in: reads as the player (data_api_me with their token), never with a key.
calls.length = 0
res = await send(mcp, { method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${good}` }, body: rpc(2, 'tools/call', { name: 'looper_summary', arguments: {} }) })
assert.equal(res.code, 200)
assert.equal(JSON.parse(res.body.result.content[0].text).rounds, 3)
assert.equal(calls[0].url, 'https://example.supabase.co/rest/v1/rpc/data_api_me')
assert.equal(calls[0].headers.Authorization, `Bearer ${good}`)
assert.equal(calls[0].headers.apikey, 'public-key')
assert.deepEqual(calls[0].body, { p_resource: 'summary', p_args: {} })
// The tools say they only read.
res = await send(mcp, { method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${good}` }, body: rpc(3, 'tools/list') })
assert.ok(res.body.result.tools.every((tool) => tool.annotations?.readOnlyHint === true && tool.annotations.destructiveHint === false))

// 4. Expired, or from another service: 401 so the assistant signs in again; nothing is read.
calls.length = 0
for (const token of [jwt({ iss: 'https://example.supabase.co/auth/v1', sub: 'p', exp: now - 10 }), jwt({ iss: 'https://evil.example/auth/v1', sub: 'p', exp: now + 3600 })]) {
  res = await send(mcp, { method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${token}` }, body: rpc(4, 'tools/call', { name: 'looper_summary', arguments: {} }) })
  assert.equal(res.code, 401)
  assert.match(res.headers['WWW-Authenticate'], /error="invalid_token"/)
}
assert.equal(calls.length, 0)
// Supabase turns the token down (bad signature): also 401.
answerWith = () => new Response(JSON.stringify({ message: 'JWT expired' }), { status: 401 })
res = await send(mcp, { method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${good}` }, body: rpc(5, 'tools/call', { name: 'looper_summary', arguments: {} }) })
assert.equal(res.code, 401)
answerWith = null

// 5. Keys still work as before (data_api with the key, the site's public key as the credential).
calls.length = 0
res = await send(mcp, { method: 'POST', url: '/api/mcp?key=abc123', body: rpc(6, 'tools/call', { name: 'looper_summary', arguments: {} }) })
assert.equal(res.code, 200)
assert.equal(calls[0].url, 'https://example.supabase.co/rest/v1/rpc/data_api')
assert.equal(calls[0].body.p_key, 'abc123')
assert.equal(calls[0].headers.Authorization, 'Bearer public-key')

// 6. The sign-in request survives signing in with Google (back on the home page within 10 minutes).
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const consent = await server.ssrLoadModule('/src/lib/oauthConsent.ts')
  const memory = new Map()
  const storage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) }
  consent.notePendingOAuthConsent('?authorization_id=abc%20def', 1_000, storage)
  assert.equal(consent.pendingOAuthConsentPath(1_000 + 9 * 60_000, storage), '/oauth/consent?authorization_id=abc%20def')
  assert.equal(consent.pendingOAuthConsentPath(1_000 + 11 * 60_000, storage), null, 'too old')
  assert.equal(consent.pendingOAuthConsentPath(1_000, storage), null, 'and forgotten')
  consent.notePendingOAuthConsent('', 1_000, storage)
  assert.equal(consent.pendingOAuthConsentPath(1_000, storage), null, 'nothing without an id')
} finally {
  await server.close()
}
console.log('mcp sign-in ok')
