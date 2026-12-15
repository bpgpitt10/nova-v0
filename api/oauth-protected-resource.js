// Where AI assistants learn how to sign a player in to The Looper's connector (MCP authorization,
// RFC 9728). Served at /.well-known/oauth-protected-resource and .../api/mcp (vercel.json).
import { AUTH_ISSUER, MCP_RESOURCE, cors } from './_looperData.js'

export default function handler(req, res) {
  cors(res)
  if (req.method === 'OPTIONS') return res.status(204).end()
  res.setHeader('Cache-Control', 'public, max-age=3600')
  return res.status(200).json({
    resource: MCP_RESOURCE,
    authorization_servers: [AUTH_ISSUER],
    bearer_methods_supported: ['header'],
    scopes_supported: ['openid', 'email', 'profile'],
    resource_name: 'The Looper',
    resource_documentation: 'https://thelooper.golf/data',
  })
}
