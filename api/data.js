// Plain web API: GET /api/data?kind=course_shots&since=2026-12-01 with "Authorization: Bearer <key>".
// GET /api/data with no kind returns the guide and the list of kinds.
import { GUIDE, KINDS, cors, keyFrom, readLooperData } from './_looperData.js'

export default async function handler(req, res) {
  cors(res)
  if (req.method === 'OPTIONS') return res.status(204).end()
  if (req.method !== 'GET') return res.status(405).json({ error: 'Read-only: use GET.' })
  const url = new URL(req.url || '/', 'https://thelooper.golf')
  const kind = url.searchParams.get('kind')
  if (!kind) return res.status(200).json({ guide: GUIDE, kinds: KINDS, example: '/api/data?kind=course_shots&limit=200' })
  const args = Object.fromEntries(url.searchParams.entries())
  const result = await readLooperData(keyFrom(req), kind, args)
  return res.status(result.status).json(result.body)
}
