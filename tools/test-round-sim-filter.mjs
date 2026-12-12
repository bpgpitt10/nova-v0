// GSPro / Muni / both on Rounds, Your game and Putting (Brian, 8 Dec).
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { roundSim, roundsForSim, playsBothSims } = await server.ssrLoadModule('/src/lib/roundSim.ts')
  const gspro = { roundId: 355, courseKey: 'pebble_gsp' }
  const range = { roundId: -1, courseKey: null }
  const muni = { roundId: 9e12, courseKey: 'muni:8d3746d9-aa0d-4807-8df3-6342812cdebf' }
  assert.equal(roundSim(gspro), 'gspro')
  assert.equal(roundSim(range), 'gspro')
  assert.equal(roundSim(muni), 'muni')
  assert.deepEqual(roundsForSim([gspro, muni, range], 'muni'), [muni])
  assert.deepEqual(roundsForSim([gspro, muni, range], 'gspro'), [gspro, range])
  assert.deepEqual(roundsForSim([gspro, muni], 'all'), [gspro, muni])
  assert.equal(playsBothSims([gspro, range]), false, 'GSPro only: no choice shown')
  assert.equal(playsBothSims([muni]), false)
  assert.equal(playsBothSims([gspro, muni]), true)
  console.log('round sim filter: ok')
} finally {
  await server.close()
}
