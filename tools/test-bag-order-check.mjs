// A club's range number out of loft order (Brian, 9 Dec 2026): flagged, held back from Live Caddie
// until the player answers, and the answers (save as a shot, skip, keep) change the right swings.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const qb = await server.ssrLoadModule('/src/lib/quickBag.ts')
  const o = await server.ssrLoadModule('/src/lib/bagOrderCheck.ts')
  const { applyQuickBagToProfileSet, applyQuickBagToPlayers } = await server.ssrLoadModule('/src/liveCaddie/quickBagProfiles.ts')

  // The 3s Greenville player (30 Nov): Driver 275, 7i 185, PW 130; 5 range swings with SW picked at 52 yd.
  const input = {
    version: 1, handicap: 10, handed: 'right', savedAt: '2026-11-30T15:53:51Z',
    anchors: { Driver: { carryYds: 275, shape: 'fade' }, '7i': { carryYds: 185, shape: 'neutral' }, PW: { carryYds: 130, shape: 'neutral' } },
    clubs: ['Driver', '3W', '5W', '2i', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW'],
  }
  const prior = qb.buildQuickBagPrior(input)
  const carry = (p, club) => p.clubs.find((c) => c.club === club).carryYds
  assert.equal(Math.round(carry(prior, 'SW')), 100)
  assert.equal(Math.round(carry(prior, 'LW')), 88)

  const halfSwings = [{ club: 'SW', carryYds: 52.4, shots: 5 }]
  const [flag, ...rest] = o.bagOrderFlags(prior, halfSwings)
  assert.equal(rest.length, 0)
  assert.equal(flag.club, 'SW')
  assert.equal(flag.direction, 'short')
  assert.equal(flag.neighbor, 'LW')
  assert.equal(Math.round(flag.neighborYds), 88)
  assert.equal(Math.round(flag.startingYds), 100)

  // "No, that's my full swing" (Keep my number): never flagged again.
  const kept = qb.buildQuickBagPrior({ ...input, rescale: { choice: 'leave', clubs: [], at: '', kept: ['SW'] } })
  assert.deepEqual(o.bagOrderFlags(kept, halfSwings), [])
  // A full SW: nothing to say.
  assert.deepEqual(o.bagOrderFlags(prior, [{ club: 'SW', carryYds: 97, shots: 12 }]), [])
  assert.deepEqual(o.bagOrderFlags(null, halfSwings), [])

  // #288's case stays the starting bag's to fix: a measured 6i a little under a starting-bag 7i.
  const pinehurst = qb.buildQuickBagPrior({
    ...input, anchors: { Driver: { carryYds: 255, shape: 'neutral' }, '7i': { carryYds: 162, shape: 'neutral' }, PW: { carryYds: 125, shape: 'neutral' } },
  })
  assert.deepEqual(o.bagOrderFlags(pinehurst, [{ club: '6i', carryYds: 160.5, shots: 19 }]), [], 'a 1.5 yd overlap with a starting-bag club is not a flag')
  // Two measured clubs out of order: flagged at any amount; the one further from its starting bag.
  const two = o.bagOrderFlags(prior, [{ club: '6i', carryYds: 196, shots: 10 }, { club: '7i', carryYds: 199, shots: 6 }])
  assert.equal(two.length, 1)
  assert.equal(two[0].club, '7i', '7i at 199 is further from its 185 than the 6i at 196 from its 195')
  assert.equal(two[0].direction, 'long')
  assert.equal(two[0].neighbor, '6i')
  // Different families never conflict: a hybrid past an iron is normal.
  const hybrids = qb.buildQuickBagPrior({ ...input, clubs: ['Driver', '4H', '4i', '5i', '7i', 'PW', 'SW'] })
  assert.deepEqual(o.bagOrderFlags(hybrids, [{ club: '4H', carryYds: 200, shots: 8 }, { club: '4i', carryYds: 214, shots: 8 }]), [])

  // Live Caddie: the SW stays on its starting bag until he answers, and doesn't drag the LW down.
  const set = (rows) => ({ schema_version: 'x', generated_at: '', source: '', historical_model_now: '', session_count: 1, shot_count: 0,
    clubs: rows.map((m) => ({ club: m.club, stock_carry_yds: m.carryYds, stock_total_yds: m.carryYds + 3, carry_sigma_yds: 6, total_sigma_yds: 7, lateral_bias_yds: 0, lateral_sigma_yds: 6 })),
    club_support: rows.map((m) => ({ club: m.club, included_stock_shots: m.shots, sessions: 1, pure_tagged_shots: 0 })) })
  const stock = (profiles, club) => profiles.clubs.find((c) => c.club === club).stock_carry_yds
  const held = applyQuickBagToProfileSet(set(halfSwings), prior)
  assert.equal(Math.round(stock(held, 'SW')), 100, 'SW on its starting bag while it waits')
  assert.equal(Math.round(stock(held, 'LW')), 88, 'and the LW is left alone')
  assert.equal(held.starting_bag.SW.heldBack, true)
  assert.equal(held.starting_bag.SW.shots, 0)
  const players = applyQuickBagToPlayers([{
    club: 'SW', variantId: 'stock', variantLabel: 'Stock', stockCarryYds: 52, carrySigmaYds: 6, lateralBiasYds: 0, lateralSigmaYds: 6,
    supportShots: 5, supportingSessions: 1,
    samples: [1, 2, 3, 4, 5].map((i) => ({ shotId: `half-${i}`, capturedAt: '', carryYds: 50 + i, totalYds: 52 + i, offlineYds: 0, weight: 1, quality: 'normal', planningEligible: true, classificationConfidence: null })),
    representativeLaunch: { ballSpeedMph: 55, vlaDeg: 26, hlaDeg: 0, totalSpinRpm: 6000, spinAxisDeg: 0, peakHeightYds: null, descentAngleDeg: null },
    representativeClub: { clubPathDeg: null, angleOfAttackDeg: null },
  }], held, prior, Date.parse('2026-12-09T00:00:00Z'))
  const sw = players.find((p) => p.club === 'SW')
  assert.ok(!sw.samples.some((s) => s.shotId.startsWith('half-')), 'the half swings are not replayed')
  const mean = sw.samples.reduce((sum, s) => sum + s.carryYds * s.weight, 0) / sw.samples.reduce((sum, s) => sum + s.weight, 0)
  assert.ok(mean > 90, `replayed SW centers on the starting bag: ${Math.round(mean)}`)
  // Kept: his number is used for the SW, but it moves nothing else, and no second question follows
  // (checking the card's exits, 9 Dec: "Keep" was followed by "move your PW from 130 to 98?").
  const keptSet = applyQuickBagToProfileSet(set(halfSwings), kept)
  assert.equal(Math.round(stock(keptSet, 'SW')), 52)
  assert.equal(Math.round(stock(keptSet, 'PW')), 130, 'the PW stays on 130')
  assert.equal(Math.round(stock(keptSet, 'GW')), 110, 'the GW stays on 110')
  assert.deepEqual([...o.outOfOrderClubs(kept, halfSwings)], ['SW'])
  const bq = await server.ssrLoadModule('/src/lib/bagQuestion.ts')
  const keptRange = halfSwings.filter((club) => !o.outOfOrderClubs(kept, halfSwings).has(club.club))
  assert.equal(bq.bagQuestion(kept, keptRange, new Map(), []), null, 'no bag question after "No, that\'s my full swing"')
  console.log('  kept: LW now', Math.round(stock(keptSet, 'LW')))

  // The answers.
  const shot = (id, club, extra = {}) => ({ id, club, included: true, capturedAt: '2026-11-30T23:33:30Z', enrichmentStatus: 'raw_only', ...extra })
  const sessions = [{
    id: 's1', startedAt: '2026-11-30T23:33:05Z', endedAt: '2026-11-30T23:34:18Z',
    shots: [shot('a', 'SW', { shotVariantId: 'stock' }), shot('b', 'SW'), shot('c', 'SW', { included: false }), shot('d', 'SW', { shotVariantId: 'v-old' }), shot('e', 'LW')],
  }, { id: 's2', startedAt: '2026-12-01T00:00:00Z', endedAt: '2026-12-01T00:10:00Z', shots: [shot('f', '7i')] }]
  assert.equal(o.flaggedSwingCount(sessions, 'SW'), 2, 'only the Stock swings still counted')
  const moved = o.moveFlaggedSwings(sessions, 'SW', 'v-half')
  assert.deepEqual(moved[0].shots.map((s) => s.shotVariantId ?? null), ['v-half', 'v-half', null, 'v-old', null])
  assert.equal(moved[1], sessions[1], 'a session with none of them is untouched')
  const skipped = o.skipFlaggedSwings(sessions, 'SW')
  assert.deepEqual(skipped[0].shots.map((s) => s.included), [false, false, false, true, true])
  assert.equal(o.flaggedSwingCount(skipped, 'SW'), 0)

  // Naming the shot: a new one, or the one he already has with that name.
  const made = o.shotVariantFor([], 'SW', ' Half ', () => 'new-id')
  assert.deepEqual(made, { variant: { id: 'new-id', name: 'Half', club: 'SW' }, isNew: true })
  const reused = o.shotVariantFor([{ id: 'v1', name: 'half', club: 'SW' }, { id: 'v2', name: 'Half', club: 'GW' }], 'SW', 'Half', () => 'x')
  assert.deepEqual(reused, { variant: { id: 'v1', name: 'half', club: 'SW' }, isNew: false })
  assert.equal(o.clubInWords('SW'), 'sand wedge')
  assert.equal(o.clubInWords('7i'), '7 iron')

  console.log('bag order check ok')
} finally {
  await server.close()
}
