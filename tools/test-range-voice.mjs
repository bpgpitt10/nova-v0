// Voice and the Mishit tag on the Practice Range (Brian, 26 Dec 2026).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { rangeVoiceStep } = await server.ssrLoadModule('/src/lib/rangeVoice.ts')
  const bag = ['Driver', '3W', '7i', '8i', 'PW', 'LW']
  const step = (command, selected = '7i') => rangeVoiceStep({ club: null, ...command }, bag, selected)
  assert.deepEqual(step({ action: 'arm', club: 'LW' }), { do: 'club', club: 'LW' })
  assert.equal(step({ action: 'arm', club: '5W' }).do, 'nothing', 'not in the bag')
  assert.deepEqual(step({ action: 'arm', number: 8 }), { do: 'club', club: '8i' })
  assert.deepEqual(step({ action: 'club-step', direction: 'up' }, '8i'), { do: 'club', club: '7i' })
  assert.equal(step({ action: 'club-step', direction: 'up' }, 'Driver').do, 'nothing')
  for (const mark of ['delete', 'perfect', 'mishit', 'undo']) assert.deepEqual(step({ action: 'shot', mark }), { do: mark })
  // Live Caddie's own commands never touch a shot here.
  for (const action of ['aim', 'clear', 'confirm', 'retry', 'wind', 'gspro', 'arm-shown', 'arm-recommended', 'refresh', 'chip']) {
    assert.equal(step({ action }).do, 'nothing', action)
  }
  // And marking a shot never arms a club in Live Caddie: it is answered before anything that arms.
  const live = readFileSync(new URL('../src/pages/LiveCaddiePage.tsx', import.meta.url), 'utf8')
  assert.ok(live.indexOf("command.action === 'shot'") > 0 && live.indexOf("command.action === 'shot'") < live.indexOf("voiceDid('Arm it')"))

  // The tag: perfect or a mishit, never both; taken off it is false, so the cloud hears about it.
  const { toggleFeltMishitShot, toggleFeltPerfectShot } = await server.ssrLoadModule('/src/lib/feltPerfect.ts')
  const shot = { id: 's', club: '7i' }
  const bad = toggleFeltMishitShot(toggleFeltPerfectShot(shot, 'session_intelligence'))
  assert.equal(bad.feltMishit, true)
  assert.equal(bad.feltPerfect, undefined)
  const good = toggleFeltPerfectShot(bad, 'session_intelligence')
  assert.equal(good.feltPerfect, true)
  assert.equal(good.feltMishit, false)
  assert.equal(toggleFeltMishitShot(bad).feltMishit, false)

  // A shot the player calls a mishit is one, however good its numbers; the rest are judged as before.
  const { buildMishitPlanningState } = await server.ssrLoadModule('/src/lib/mishitPlanningPopulation.ts')
  const shots = Array.from({ length: 24 }, (_, i) => ({
    id: `r${i}`, club: '7i', included: true, capturedAt: new Date(Date.UTC(2026, 11, 26, 15, i)).toISOString(), source: 'nova', enrichmentStatus: 'complete',
    carryYards: 150 + (i % 5), totalYards: 158 + (i % 5), offlineYards: (i % 7) - 3, ballSpeedMph: 112 + (i % 3), clubSpeed: 82, smashFactor: 1.37,
    verticalLaunchAngleDegrees: 18, totalSpinRpm: 6400,
  }))
  const session = (list) => [{ id: 'x', startedAt: shots[0].capturedAt, endedAt: shots[23].capturedAt, shots: list }]
  const before = buildMishitPlanningState(session(shots))
  assert.ok(before.planningEligibleShotIds.has('r5'))
  const after = buildMishitPlanningState(session(shots.map((s) => (s.id === 'r5' ? { ...s, feltMishit: true } : s))))
  assert.ok(!after.planningEligibleShotIds.has('r5'))
  assert.equal(after.classificationByShotId.get('r5').classification, 'mishit')
  for (const s of shots) {
    if (s.id !== 'r5') assert.deepEqual(after.classificationByShotId.get(s.id), before.classificationByShotId.get(s.id), s.id)
  }
  // Before the database has the columns, only a session with a tagged shot sends them.
  const cloud = readFileSync(new URL('../src/cloud/cloudPersistence.ts', import.meta.url), 'utf8')
  assert.match(cloud, /shots\.some\(\(shot\) => shot\.feltMishit != null\)/)
  console.log('range voice: ok')
} finally {
  await server.close()
}
