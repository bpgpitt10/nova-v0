// The starting bag against what the player really hits (1 Dec): ask at one club, follow the data at three.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const qb = await server.ssrLoadModule('/src/lib/quickBag.ts')
  const r = await server.ssrLoadModule('/src/lib/quickBagRescale.ts')
  const { applyQuickBagToProfileSet, applyQuickBagToPlayers, measuredClubsOf } = await server.ssrLoadModule('/src/liveCaddie/quickBagProfiles.ts')

  // The Pinehurst player (30 Nov): typed Driver 255, 7i 162, PW 125; measured 6i 160.5 on 19 range shots.
  const input = {
    version: 1, handicap: 12, handed: 'right', savedAt: '2026-11-30T00:00:00Z',
    anchors: { Driver: { carryYds: 255, shape: 'neutral' }, '7i': { carryYds: 162, shape: 'neutral' }, PW: { carryYds: 125, shape: 'neutral' } },
    clubs: ['Driver', '3W', '5W', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW'],
  }
  const prior = qb.buildQuickBagPrior(input)
  const carry = (p, club) => p.clubs.find((c) => c.club === club).carryYds
  const expected6 = carry(prior, '6i')
  assert.ok(expected6 > 168 && expected6 < 180, `starting-bag 6i: ${expected6}`)

  const one = [{ club: '6i', carryYds: 160.5, shots: 19 }]
  const ask = r.bagEvidence(prior, one)
  assert.equal(ask.verdict, 'ask', 'one club 8+ yd off: ask')
  assert.equal(ask.off[0].club, '6i')
  assert.equal(r.rescaleQuestion(ask, null), true)
  assert.equal(r.rescaleApplies(ask, null), false, 'nothing moves until he answers')
  assert.equal(r.rescaleApplies(ask, { choice: 'leave', clubs: ['6i'], at: '' }), false)
  assert.equal(r.rescaleQuestion(ask, { choice: 'leave', clubs: ['6i'], at: '' }), false, 'asked once per club')
  assert.equal(r.rescaleApplies(ask, { choice: 'adjust', clubs: ['6i'], at: '' }), true)
  // Too few shots, or close enough: no question.
  assert.equal(r.bagEvidence(prior, [{ club: '6i', carryYds: 160.5, shots: 4 }]).verdict, 'none')
  assert.equal(r.bagEvidence(prior, [{ club: '6i', carryYds: expected6 - 5, shots: 19 }]).verdict, 'none')
  assert.equal(r.bagEvidence(null, one).verdict, 'none')
  // Scattered shots (a couple of poor ones among few): not evidence yet. Ten shots, or a tight group, is.
  assert.equal(r.bagEvidence(prior, [{ club: '6i', carryYds: 160.5, shots: 6, carrySigmaYds: 19 }]).verdict, 'none')
  assert.equal(r.bagEvidence(prior, [{ club: '6i', carryYds: 160.5, shots: 10, carrySigmaYds: 19 }]).verdict, 'ask')
  assert.equal(r.bagEvidence(prior, [{ club: '6i', carryYds: 160.5, shots: 6, carrySigmaYds: 7 }]).verdict, 'ask')

  // Adjust: the rest of the bag moves by the same share; the measured club and a typed carry don't.
  const ratio = 160.5 / expected6
  const moved = r.rescaleQuickBagPrior(prior, ask)
  assert.ok(Math.abs(carry(moved.prior, '5i') - carry(prior, '5i') * ratio) < 0.01, 'the 5i comes down with it')
  assert.ok(carry(moved.prior, '5i') < 178, `no 25 yd jump over the measured 6i: ${carry(moved.prior, '5i')}`)
  // Far from the measured club, a club doesn't follow it (Brian, 8 Dec): the Driver is 80 yd past the 6i.
  assert.equal(carry(moved.prior, 'Driver'), carry(prior, 'Driver'), 'a short 6i leaves the Driver alone')
  assert.equal(carry(moved.prior, 'LW'), carry(prior, 'LW'), 'and the lob wedge')
  assert.equal(carry(moved.prior, '6i'), expected6, 'the measured club keeps its own entry (its range numbers are used anyway)')
  assert.ok(moved.prior.clubs.find((c) => c.club === '5i').launch.ballSpeedMph < prior.clubs.find((c) => c.club === '5i').launch.ballSpeedMph)
  const typed = qb.buildQuickBagPrior({ ...input, carryOverrides: { '5i': 180 } })
  assert.equal(carry(r.rescaleQuickBagPrior(typed, r.bagEvidence(typed, one)).prior, '5i'), 180, 'a carry typed for that club is his')
  const preview = r.rescalePreview(prior, ask)
  assert.ok(preview.length >= 3 && preview.length <= 8, `only the clubs near the 6i move: ${preview.map((row) => row.club).join(' ')}`)
  assert.ok(!preview.some((row) => row.club === 'Driver' || row.club === 'LW'))
  assert.ok(preview.every((row) => row.toYds < row.fromYds))
  assert.ok(!preview.some((row) => row.club === '6i'))

  // Three clubs off the same way: seen enough, no question. Between two measured clubs the share is blended.
  const three = [
    { club: 'Driver', carryYds: 230, shots: 8 },   // 255 expected: 0.902
    { club: '6i', carryYds: 160.5, shots: 19 },
    { club: 'PW', carryYds: 118, shots: 10 },      // 125 expected: 0.944
  ]
  const auto = r.bagEvidence(prior, three)
  assert.equal(auto.verdict, 'auto')
  assert.equal(r.rescaleQuestion(auto, null), false)
  assert.equal(r.rescaleApplies(auto, { choice: 'leave', clubs: ['6i'], at: '' }), true, '"Leave it" holds until three clubs agree')
  const r8 = r.rescaleRatioAt(auto, carry(prior, '8i'))
  assert.ok(r8 > Math.min(ratio, 0.944) - 1e-9 && r8 < Math.max(ratio, 0.944) + 1e-9, `8i sits between the 6i's and the PW's share: ${r8}`)
  assert.ok(Math.abs(r.rescaleRatioAt(auto, 270) - 230 / 255) < 1e-9, "a little longer than every measured club: the longest one's share")
  assert.equal(r.rescaleRatioAt(auto, 330), 1, 'far longer: not moved')
  const halfway = r.rescaleRatioAt(auto, 255 + 45)
  assert.ok(Math.abs(halfway - (1 + (230 / 255 - 1) / 2)) < 1e-9, 'in between it fades')
  // Three clubs that disagree (two short, one long): not "seen enough"; ask instead.
  assert.equal(r.bagEvidence(prior, [three[0], three[1], { club: 'PW', carryYds: 134, shots: 10 }]).verdict, 'ask')
  // A wild number can't drag the bag more than a quarter.
  assert.equal(r.rescaleRatioAt(r.bagEvidence(prior, [{ club: '6i', carryYds: 90, shots: 9 }]), 150), 0.75)

  // Through the engine's profile builder: nothing moves unanswered; "Adjust" moves the unmeasured clubs.
  const set = (rows) => ({ schema_version: 'x', generated_at: '', source: '', historical_model_now: '', session_count: 1, shot_count: 0,
    clubs: rows.map((m) => ({ club: m.club, stock_carry_yds: m.carryYds, stock_total_yds: m.carryYds + 8, carry_sigma_yds: 7, total_sigma_yds: 8, lateral_bias_yds: 0, lateral_sigma_yds: 9 })),
    club_support: rows.map((m) => ({ club: m.club, included_stock_shots: m.shots, sessions: 1, pure_tagged_shots: 0 })) })
  assert.deepEqual(measuredClubsOf(set(one)), [{ ...one[0], carrySigmaYds: 7 }])
  const stock = (profiles, club) => profiles.clubs.find((c) => c.club === club).stock_carry_yds
  const unanswered = applyQuickBagToProfileSet(set(one), prior)
  assert.equal(stock(unanswered, '5i'), carry(prior, '5i'))
  const agreed = qb.buildQuickBagPrior({ ...input, rescale: { choice: 'adjust', clubs: ['6i'], at: '2026-12-01T00:00:00Z' } })
  const adjusted = applyQuickBagToProfileSet(set(one), agreed)
  assert.ok(Math.abs(stock(adjusted, '5i') - carry(prior, '5i') * ratio) < 0.01)
  assert.equal(stock(adjusted, '6i'), 160.5, 'the measured club is its range number')
  assert.ok(Math.abs(adjusted.starting_bag['5i'].rescaleRatio - ratio) < 1e-9)
  assert.equal(adjusted.starting_bag['6i']?.rescaleRatio, undefined)
  const carries = input.clubs.map((club) => stock(adjusted, club))
  assert.ok(carries.every((c, i) => i === 0 || c < carries[i - 1]), `the bag is in order: ${carries.map((c) => Math.round(c)).join(' ')}`)
  // The replayed starting-bag shots sit on the adjusted number too.
  const players = applyQuickBagToPlayers([], adjusted, agreed, Date.parse('2026-12-01T00:00:00Z'))
  const five = players.find((p) => p.club === '5i')
  const mean = five.samples.reduce((sum, s) => sum + s.carryYds * s.weight, 0) / five.samples.reduce((sum, s) => sum + s.weight, 0)
  assert.ok(Math.abs(mean - stock(adjusted, '5i')) < 6, `5i's replayed shots center on ${Math.round(stock(adjusted, '5i'))}: ${Math.round(mean)}`)
  // Three clubs: no answer needed.
  const followed = applyQuickBagToProfileSet(set(three), prior)
  assert.ok(stock(followed, '8i') < carry(prior, '8i') - 5)
  console.log('bag rescale ok:', carries.map((c) => Math.round(c)).join(' '))
} finally {
  await server.close()
}
