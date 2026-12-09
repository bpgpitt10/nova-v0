// The one starting-bag question (course-shots plan, step 2, 8 Dec 2026): range and course shots
// together, on the Bag and Rounds pages. A course answer is written into the bag as typed numbers.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const qb = await server.ssrLoadModule('/src/lib/quickBag.ts')
  const q = await server.ssrLoadModule('/src/lib/bagQuestion.ts')
  const input = {
    version: 1, handicap: 15, handed: 'right', savedAt: '2026-12-01T00:00:00Z', carryOverrides: {},
    anchors: { Driver: { carryYds: 240, shape: 'neutral' }, '7i': { carryYds: 155, shape: 'neutral' }, PW: { carryYds: 120, shape: 'neutral' } },
    clubs: ['Driver', '3W', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW'],
  }
  const prior = qb.buildQuickBagPrior(input)
  const typed = (club) => Math.round(prior.clubs.find((c) => c.club === club).carryYds)
  const none = new Map()

  // 1. A starting-bag Driver that carries 20 yd less on the course (the shadow run's player A).
  const course = new Map([['Driver', { club: 'Driver', carryYds: 220, shots: 44, mishits: 2 }]])
  const ask = q.bagQuestion(prior, [], course, [])
  assert.ok(ask, 'asked')
  assert.equal(ask.off[0].club, 'Driver')
  assert.equal(ask.off[0].source, 'course')
  assert.equal(ask.writesNumbers, true)
  assert.match(q.bagQuestionTitle(ask), /^Your Driver is carrying 220 on the course, not the 240 in your starting bag\.$/)
  const driverMove = ask.moves.find((move) => move.club === 'Driver')
  assert.deepEqual([driverMove.fromYds, driverMove.toYds, driverMove.source], [240, 220, 'course'])
  assert.ok(ask.moves.some((move) => move.club === '3W' && move.toYds < typed('3W')), 'the untested 3W follows it down')
  // Only clubs near it follow (Brian, 8 Dec): the wedges and short irons stay where they are.
  for (const club of ['7i', '9i', 'PW', 'SW', 'LW']) assert.ok(!ask.moves.some((move) => move.club === club), `${club} doesn't move`)

  // 2. "Use these numbers" writes them as typed numbers; "Put it back" restores what was there.
  const adjusted = q.answerBagQuestion({ ...input, carryOverrides: { '4H': 190 } }, ask, 'adjust', 'now')
  assert.equal(adjusted.carryOverrides.Driver, 220)
  assert.equal(adjusted.rescale.choice, 'adjust')
  assert.deepEqual(adjusted.rescale.clubs, ['Driver'])
  const back = q.undoBagAnswer(adjusted)
  assert.equal(back.carryOverrides.Driver, undefined, 'nothing was typed for the Driver before')
  assert.equal(back.carryOverrides['4H'], 190, 'a number the player typed is left alone')
  assert.equal(q.undoBagAnswer(back), null, 'once')
  // Asked once per club: answered clubs aren't asked again.
  assert.equal(q.bagQuestion(qb.buildQuickBagPrior(adjusted), [], course, ['Driver']), null)
  assert.equal(q.bagQuestion(prior, [], course, ['Driver']), null, '"Keep mine" counts as an answer')
  const kept = q.answerBagQuestion(input, ask, 'leave', 'now')
  assert.deepEqual(kept.carryOverrides, {}, '"Keep mine" changes no number')

  // 3. Not enough: under 5 course shots, close to the bag, or the club has range swings of its own.
  assert.equal(q.bagQuestion(prior, [], new Map([['Driver', { club: 'Driver', carryYds: 220, shots: 4, mishits: 0 }]]), []), null)
  assert.equal(q.bagQuestion(prior, [], new Map([['Driver', { club: 'Driver', carryYds: 235, shots: 30, mishits: 0 }]]), []), null)
  const withRange = q.bagQuestion(prior, [{ club: 'Driver', carryYds: 238, shots: 12 }], course, [])
  assert.equal(withRange, null, 'a club with range numbers is left to the range')
  assert.equal(q.bagQuestion(null, [], course, []), null)

  // 4. Range only (the 1 Dec question, Jason's bag): asked the same way, nothing written as typed numbers.
  const range = q.bagQuestion(prior, [{ club: '7i', carryYds: 143, shots: 10 }], none, [])
  assert.ok(range)
  assert.equal(range.off[0].source, 'range')
  assert.equal(range.writesNumbers, false)
  assert.match(q.bagQuestionTitle(range), /on the range/)
  const rangeAnswer = q.answerBagQuestion(input, range, 'adjust', 'now')
  assert.deepEqual(rangeAnswer.carryOverrides, {}, 'Live Caddie moves the clubs from the range numbers itself')
  assert.equal(rangeAnswer.rescale.choice, 'adjust')
  // Three range clubs off the same way: Live Caddie already follows them, no question.
  const three = [{ club: 'Driver', carryYds: 222, shots: 8 }, { club: '7i', carryYds: 143, shots: 9 }, { club: 'PW', carryYds: 110, shots: 8 }]
  assert.equal(q.bagQuestion(prior, three, none, []), null)
  // 5. Step 3: 15+ course shots still 10+ yd off switch on their own, whatever was answered.
  const many = new Map([['Driver', { club: 'Driver', carryYds: 222, shots: 18, mishits: 1 }]])
  const sw = q.bagAutoSwitch(prior, [], many)
  assert.ok(sw, 'switched')
  assert.equal(sw.off[0].club, 'Driver')
  assert.equal(q.bagAutoSwitch(prior, [], new Map([['Driver', { club: 'Driver', carryYds: 222, shots: 14, mishits: 0 }]])), null, 'under 15 shots: asked, not switched')
  assert.equal(q.bagAutoSwitch(prior, [], new Map([['Driver', { club: 'Driver', carryYds: 232, shots: 30, mishits: 0 }]])), null, 'under 10 yd off: not switched')
  // "Keep mine" earlier doesn't stop it.
  const keptMine = q.answerBagQuestion(input, ask, 'leave', 'then')
  const switched = q.applyAutoSwitch(keptMine, q.bagAutoSwitch(qb.buildQuickBagPrior(keptMine), [], many), 'now')
  assert.equal(switched.carryOverrides.Driver, 222)
  assert.deepEqual(switched.rescale.switched, [{ club: 'Driver', fromYds: 240, toYds: 222, shots: 18 }], 'said once')
  // Once switched, nothing more to switch or ask.
  const after = qb.buildQuickBagPrior(switched)
  assert.equal(q.bagAutoSwitch(after, [], many), null)
  assert.equal(q.bagQuestion(after, [], many, ['Driver']), null)
  assert.equal(q.switchSeen(switched).rescale.switched, undefined)
  // "Put it back" restores the number and locks it, so it isn't switched straight back.
  const back3 = q.undoBagAnswer(switched)
  assert.equal(back3.carryOverrides.Driver, undefined)
  assert.deepEqual(back3.rescale.kept, ['Driver'])
  const locked = qb.buildQuickBagPrior(back3)
  assert.equal(q.bagAutoSwitch(locked, [], many), null, 'locked: never switched')
  assert.equal(q.bagQuestion(locked, [], many, []), null, 'locked: never asked')
  // "Keep my number" on and off from the Bag page; answers keep the lock.
  const on = q.setKeepNumber(input, 'Driver', true)
  assert.deepEqual(on.rescale.kept, ['Driver'])
  assert.equal(q.bagAutoSwitch(qb.buildQuickBagPrior(on), [], many), null)
  assert.deepEqual(q.setKeepNumber(on, 'Driver', false).rescale.kept, [])
  assert.deepEqual(q.answerBagQuestion(on, range, 'leave', 'x').rescale.kept, ['Driver'], 'an answer keeps the lock')

  console.log('bag question ok')
} finally {
  await server.close()
}
