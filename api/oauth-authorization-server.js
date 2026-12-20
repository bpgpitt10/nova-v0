// Supabase's sign-in details (its OAuth server metadata, RFC 8414), also answered on
// thelooper.golf for assistants that look for them next to the connector. Served at
// /.well-known/oauth-authorization-server (vercel.json).
import { AUTH_ISSUER, cors } from './_looperData.js'

const METADATA_URL = AUTH_ISSUER.replace(/\/auth\/v1$/, '/.well-known/oauth-authorization-server/auth/v1')

export default async function handler(req, res) {
  cors(res)
  if (req.method === 'OPTIONS') return res.status(204).end()
  try {
    const response = await fetch(METADATA_URL)
    if (!response.ok) return res.status(502).json({ error: 'The sign-in service did not answer.' })
    res.setHeader('Cache-Control', 'public, max-age=3600')
    return res.status(200).json(await response.json())
  } catch {
    return res.status(502).json({ error: 'The sign-in service did not answer.' })
  }
}
