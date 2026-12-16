// Your data, live: the connector (/api/mcp) and the web API (/api/data), with the database call faked.
import assert from 'node:assert/strict'

process.env.VITE_SUPABASE_URL = 'https://example.supabase.co'
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'public-key'
const calls = []
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body)
  calls.push({ url: String(url), headers: init.headers, body })
  const payload = body.p_key === 'good'
    ? (body.p_resource === 'summary' ? { rounds: 3 } : { rows: [{ club: '7i' }], total: 1, limit: 500, offset: 0, more: false })
    : { error: 'That key is not valid or has been turned off.' }
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
}
const { default: mcp } = await import('../api/mcp.js')
const { default: data } = await import('../api/data.js')
const send = async (handler, req) => {
  const res = { headers: {}, code: 0, body: undefined, setHeader(k, v) { this.headers[k] = v }, status(c) { this.code = c; return this }, json(b) { this.body = b; return this }, end() { return this } }
  await handler({ headers: {}, ...req }, res)
  return res
}
const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, params })

// The connector: handshake, tool list, and a notification gets no body.
let res = await send(mcp, { method: 'POST', url: '/api/mcp?key=good', body: rpc(1, 'initialize', { protocolVersion: '2025-06-18' }) })
assert.equal(res.body.result.serverInfo.name, 'the-looper')
assert.equal(res.body.result.protocolVersion, '2025-06-18')
res = await send(mcp, { method: 'POST', url: '/api/mcp?key=good', body: { jsonrpc: '2.0', method: 'notifications/initialized' } })
assert.equal(res.code, 202)
res = await send(mcp, { method: 'POST', url: '/api/mcp?key=good', body: rpc(2, 'tools/list') })
assert.deepEqual(res.body.result.tools.map((t) => t.name), ['looper_guide', 'looper_summary', 'looper_bag', 'looper_data'])
// The guide needs no database call and says the things an assistant gets wrong.
res = await send(mcp, { method: 'POST', url: '/api/mcp?key=good', body: rpc(3, 'tools/call', { name: 'looper_guide', arguments: {} }) })
assert.match(res.body.result.content[0].text, /AFTER the shot/)
assert.match(res.body.result.content[0].text, /gimme/i)
assert.equal(calls.length, 0)
// A read passes the player's key and only the known filters; the site's public key is the only credential.
res = await send(mcp, { method: 'POST', url: '/api/mcp?key=good', body: rpc(4, 'tools/call', { name: 'looper_data', arguments: { kind: 'course_shots', club: '7i', limit: 50, sql: 'drop table' } }) })
assert.equal(JSON.parse(res.body.result.content[0].text).rows[0].club, '7i')
assert.deepEqual(calls[0].body, { p_key: 'good', p_resource: 'course_shots', p_args: { club: '7i', limit: '50' } })
// "Only what counts" is passed through, and the guide tells the assistant to use it.
await send(mcp, { method: 'POST', url: '/api/mcp?key=good', body: rpc(41, 'tools/call', { name: 'looper_data', arguments: { kind: 'rounds', counts: true } }) })
// (A rounds read then reads the rounds' shots to add their scores: test-data-api-scores.mjs.)
assert.deepEqual(calls.filter((call) => call.body.p_resource === 'rounds').at(-1).body.p_args, { counts: 'true' })
const { GUIDE } = await import('../api/_looperData.js')
assert.match(GUIDE, /counts=true/); assert.match(GUIDE, /counts_decided_by/); assert.match(GUIDE, /unless it was marked as not counting/)
assert.equal(calls[0].headers.apikey, 'public-key')
assert.match(calls[0].url, /\/rest\/v1\/rpc\/data_api$/)
// The key can come as a header instead; a bad key is an error the assistant can read.
res = await send(mcp, { method: 'POST', url: '/api/mcp', headers: { authorization: 'Bearer nope' }, body: rpc(5, 'tools/call', { name: 'looper_summary', arguments: {} }) })
assert.equal(res.body.result.isError, true)
assert.match(res.body.result.content[0].text, /not valid/)
// summary and bag aren't list kinds; unknown tools and methods are refused.
res = await send(mcp, { method: 'POST', url: '/api/mcp?key=good', body: rpc(6, 'tools/call', { name: 'looper_data', arguments: { kind: 'profiles' } }) })
assert.equal(res.body.result.isError, true)
res = await send(mcp, { method: 'POST', url: '/api/mcp?key=good', body: rpc(7, 'resources/list') })
assert.equal(res.body.error.code, -32601)
res = await send(mcp, { method: 'GET', url: '/api/mcp?key=good' })
assert.equal(res.code, 405)

// The web API: read-only, guide with no kind, key required.
res = await send(data, { method: 'GET', url: '/api/data' })
assert.equal(res.code, 200); assert.ok(res.body.kinds.includes('putts'))
res = await send(data, { method: 'GET', url: '/api/data?kind=summary', headers: { authorization: 'Bearer good' } })
assert.deepEqual(res.body, { rounds: 3 })
assert.equal(res.headers['Access-Control-Allow-Origin'], '*')
res = await send(data, { method: 'GET', url: '/api/data?kind=summary' })
assert.equal(res.code, 401)
res = await send(data, { method: 'GET', url: '/api/data?kind=summary', headers: { authorization: 'Bearer nope' } })
assert.equal(res.code, 401)
res = await send(data, { method: 'GET', url: '/api/data?kind=secrets', headers: { authorization: 'Bearer good' } })
assert.equal(res.code, 404)
res = await send(data, { method: 'POST', url: '/api/data?kind=summary', headers: { authorization: 'Bearer good' } })
assert.equal(res.code, 405)
console.log('data api: ok')
