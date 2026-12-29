// "Use real course shots", step 1 (8 Dec 2026): what a player's locked-in full swings on the course
// say each club carries. Shown on the Bag page; changes no pick.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { courseClubNumbers, isFullCourseSwing, courseNumberLines, courseShotCount, splitsByTee, COURSE_SHOTS_TO_ASK } = await server.ssrLoadModule('/src/lib/courseClubNumbers.ts')
  let at = 0
  const shot = (over) => ({
    roundId: 7, courseKey: 'x', holeNumber: 1, holeShot: 1, observedAt: `2026-12-08T00:00:${String(at++).padStart(2, '0')}Z`,
    startSurface: 2, endSurface: 2, distanceToPinYds: 150, carryYards: 230, totalYards: 245, spinAxisDegrees: 0, gsproClubIndex: 1,
    isHoled: false, isGimme: false, start: null, end: null, club: 'Driver', clubSource: 'armed', clubConfidence: 1, recommendedClub: 'Driver',
    ballSpeedMph: 147.2, rawBallSpeedMph: 147.2, launchDeg: 9.1, spinRpm: 2661, ...over,
  })

  // 1. Real Driver swings (near-level landings, near sea level): the flat, calm carry sits close to GSPro's own.
  const real = [[147.2, 9.1, 2661, 230.3], [131.7, 13.7, 2301, 216.3], [142.7, 13.7, 2566, 229.8], [143.0, 13.1, 3196, 229.7], [133.6, 11.1, 3496, 206.0]]
  real.forEach(([speed, launch, spin, gspro], hole) => {
    const one = courseClubNumbers([shot({ holeNumber: hole + 1, ballSpeedMph: speed, rawBallSpeedMph: speed, launchDeg: launch, spinRpm: spin })], () => 240)
    const carry = one.get('Driver').carryYds
    assert.ok(Math.abs(carry - gspro) < 7, `${speed} mph: flat carry ${carry} vs GSPro ${gspro}`)
  })

  // 2. Who counts. A Driver off the tee always; a guessed club never; the range never.
  assert.equal(isFullCourseSwing(shot({}), undefined, 240), true)
  assert.equal(isFullCourseSwing(shot({ clubSource: 'inferred' }), undefined, 240), false, 'only a locked-in club')
  assert.equal(isFullCourseSwing(shot({ roundId: -1 }), undefined, 240), false, 'not the range')
  // 13 Dec: Muni swings count toward the Muni bag (callers keep the sims apart, lib/bagSim), with a club
  // armed in Looper, at Muni's own calm, flat carry. Pureplay's never count.
  assert.equal(isFullCourseSwing(shot({ sim: 'muni' }), undefined, 240), true, 'an armed Muni swing counts')
  assert.equal(isFullCourseSwing(shot({ sim: 'muni', clubSource: 'inferred' }), undefined, 240), false, "Muni's own club is a guess")
  assert.equal(isFullCourseSwing(shot({ sim: 'pureplay' }), undefined, 240), false, 'Pureplay never')
  assert.equal(courseClubNumbers([shot({ sim: 'muni', simFlatCarryYds: 251.3 })], () => 240).get('Driver').carryYds, 251, "Muni's flat carry, not Looper's flight model")
  assert.equal(courseClubNumbers([shot({ sim: 'muni', simFlatCarryYds: null })], () => 240).get('Driver'), undefined, 'no Muni flat carry: not counted')
  assert.equal(isFullCourseSwing(shot({ club: 'Putter', recommendedClub: 'Putter' }), undefined, 10), false)
  // From the rough: yes, at the speed and spin off the club, before GSPro takes any away (Brian, 29 Dec).
  const seven = { club: '7i', recommendedClub: '7i', holeShot: 2, ballSpeedMph: 110, rawBallSpeedMph: 110, launchDeg: 18, spinRpm: 6500 }
  const before = shot({ distanceToPinYds: 160 })
  for (const lie of [1, 3, 4, 12]) assert.equal(isFullCourseSwing(shot({ ...seven, startSurface: lie, ballSpeedMph: 92 }), before, 155), true, `lie ${lie}`)
  const [fairway, deepRough] = [2, 3].map((startSurface) => courseClubNumbers([
    before, shot({ ...seven, startSurface, ballSpeedMph: startSurface === 3 ? 85 : 110 })].map((s, i) => ({ ...s, holeShot: i + 1 })), () => 155).get('7i').carryYds)
  assert.equal(deepRough, fairway, 'the same swing gives the same number')
  // Not from sand (seven real ones came out at 88% of the club), a lie nobody knows, or with no launch monitor speed.
  assert.equal(isFullCourseSwing(shot({ ...seven, startSurface: 11 }), before, 155), false, 'sand')
  assert.equal(isFullCourseSwing(shot({ ...seven, startSurface: null }), before, 155), false)
  assert.equal(isFullCourseSwing(shot({ ...seven, startSurface: 1, rawBallSpeedMph: null }), before, 155), false)
  assert.equal(isFullCourseSwing(shot({ ...seven, startSurface: 1, sim: 'muni' }), before, 155), false, "Muni's own flat carry has the lie in it")
  // An iron counts when the pin was at least its stock carry away (Brian, 5 Dec).
  assert.equal(isFullCourseSwing(shot(seven), shot({ distanceToPinYds: 158 }), 155), true, 'needed the whole club')
  assert.equal(isFullCourseSwing(shot(seven), shot({ distanceToPinYds: 148 }), 155), false, 'pin inside the stock carry: a little taken off')
  assert.equal(isFullCourseSwing(shot({ ...seven, recommendedClub: '8i' }), shot({ distanceToPinYds: 158 }), 155), true, "a club changed from Looper's pick (Brian, 29 Dec)")
  assert.equal(isFullCourseSwing(shot({ ...seven, recommendedClub: '8i' }), shot({ distanceToPinYds: 148 }), 155), false, '...only when it needed all of that club')
  assert.equal(isFullCourseSwing(shot({ ...seven, recommendedClub: null }), shot({ distanceToPinYds: 158 }), 155), false, 'no pick: a wedge card or a chip')
  assert.equal(isFullCourseSwing(shot(seven), shot({ distanceToPinYds: 158 }), null), false, 'no bag number to compare with')
  // No shot before it on record: where it started and finished stands in.
  const far = { start: { x: 0, y: 0, z: 0 }, end: { x: 0, y: 0, z: 137 }, distanceToPinYds: 10 }
  assert.equal(isFullCourseSwing(shot({ ...seven, ...far }), undefined, 155), true)
  assert.equal(isFullCourseSwing(shot({ ...seven, ...far, end: { x: 0, y: 0, z: 110 } }), undefined, 155), false)
  // A locked-in club that wasn't the one swung (American Dunes 2, 10 Dec): LW locked in on a 420 yd
  // tee, then a 143 mph drive carrying 240. Not a LW swing, so it can't move the LW's number.
  const wrongLw = { club: 'LW', recommendedClub: 'LW', ballSpeedMph: 143.2, rawBallSpeedMph: 143.2, launchDeg: 12, spinRpm: 2700, ...far, end: { x: 0, y: 0, z: 250 } }
  assert.equal(isFullCourseSwing(shot(wrongLw), undefined, 80), false, 'a 240 yd LW')
  assert.equal(courseClubNumbers([shot(wrongLw)], () => 80).size, 0)
  // ...the same check off a tee with a Driver locked in and a pitch-length bag number (never in practice, but no free pass).
  assert.equal(isFullCourseSwing(shot({}), undefined, 120), false)
  // A typed number that is just short still learns: a 150 yd 6i that really carries about 186 (1 Dec, fixes-handoff §8).
  const six = { club: '6i', recommendedClub: '6i', holeShot: 2, ballSpeedMph: 124, rawBallSpeedMph: 124, launchDeg: 15, spinRpm: 5600 }
  const sixCarry = courseClubNumbers([shot(six)], () => 150)
  assert.equal(isFullCourseSwing(shot(six), shot({ distanceToPinYds: 190 }), 150), true, `6i carry ${JSON.stringify([...sixCarry.values()])}`)
  // And every real Driver from section 1 still counts against a 240 yd number.
  real.forEach(([speed, launch, spin]) => assert.equal(isFullCourseSwing(shot({ ballSpeedMph: speed, rawBallSpeedMph: speed, launchDeg: launch, spinRpm: spin }), undefined, 240), true))

  // 3. Mishits are dropped, and the number is the median of the rest.
  const drives = [147, 146, 148, 145, 149].map((speed, hole) => shot({ holeNumber: hole + 1, ballSpeedMph: speed, rawBallSpeedMph: speed }))
  const topped = shot({ holeNumber: 9, ballSpeedMph: 91.7, rawBallSpeedMph: 91.7, launchDeg: 40.6, spinRpm: 4990 })
  const numbers = courseClubNumbers([...drives, topped], () => 240)
  const driver = numbers.get('Driver')
  assert.equal(driver.shots, 5)
  assert.equal(driver.mishits, 1)
  const clean = courseClubNumbers(drives, () => 240).get('Driver')
  assert.equal(driver.carryYds, clean.carryYds, 'the topped one moved nothing')
  assert.ok(driver.carryYds > 215 && driver.carryYds < 245, `${driver.carryYds}`)
  // A shot with no launch numbers can't be worked out flat, so it isn't counted.
  assert.equal(courseClubNumbers([shot({ launchDeg: null })], () => 240).size, 0)

  // 4. Woods and hybrids are two numbers: players swing them harder off a tee (Brian, 8 Dec).
  for (const club of ['3W', '5W', '7W', '3H', '4H']) assert.equal(splitsByTee(club), true, club)
  for (const club of ['Driver', '5i', 'PW', '2i', 'Putter']) assert.equal(splitsByTee(club), false, club)
  const wood = { club: '3W', recommendedClub: '3W', launchDeg: 11, spinRpm: 3400 }
  const offTee = [150, 151, 149].map((speed, hole) => shot({ ...wood, holeNumber: hole + 1, ballSpeedMph: speed, rawBallSpeedMph: speed }))
  const offDeck = [138, 139].map((speed, hole) => shot({ ...wood, holeNumber: hole + 11, holeShot: 2, ballSpeedMph: speed, rawBallSpeedMph: speed, start: { x: 0, y: 0, z: 0 }, end: { x: 0, y: 0, z: 200 }, distanceToPinYds: 30 }))
  const threeWood = courseClubNumbers([...offTee, ...offDeck], () => 215).get('3W')
  assert.equal(threeWood.tee.shots, 3)
  assert.equal(threeWood.shots, 2, 'the main number is off the ground only')
  assert.ok(threeWood.tee.carryYds > threeWood.carryYds + 10, `tee ${threeWood.tee.carryYds} vs ground ${threeWood.carryYds}`)
  // Off the tee only: no ground number yet, and none invented.
  const teeOnly = courseClubNumbers(offTee, () => 215).get('3W')
  assert.equal(teeOnly.shots, 0)
  assert.equal(teeOnly.carryYds, null)
  // A Driver is all tee shots and stays one number.
  assert.equal(driver.tee, undefined)

  // 5. The lines on the Bag row.
  assert.deepEqual(courseNumberLines(null), [])
  assert.deepEqual(courseNumberLines({ club: 'Driver', carryYds: 221, shots: 3, mishits: 0 }), [`Course: 221 · 3 of ${COURSE_SHOTS_TO_ASK}`])
  assert.deepEqual(courseNumberLines({ club: 'Driver', carryYds: 221, shots: 18, mishits: 2 }), ['Course: 221 · 18 shots'])
  assert.deepEqual(courseNumberLines({ club: 'Driver', carryYds: null, shots: 0, mishits: 0 }), [])
  assert.deepEqual(courseNumberLines(threeWood), [
    `Course, tee: ${threeWood.tee.carryYds} · 3 of ${COURSE_SHOTS_TO_ASK}`,
    `Course, ground: ${threeWood.carryYds} · 2 of ${COURSE_SHOTS_TO_ASK}`,
  ])
  assert.deepEqual(courseNumberLines(teeOnly), [`Course, tee: ${teeOnly.tee.carryYds} · 3 of ${COURSE_SHOTS_TO_ASK}`])
  assert.equal(courseShotCount(threeWood.tee), '3 shots')
  assert.equal(courseShotCount({ carryYds: 202, shots: 1, mishits: 0 }), '1 shot')
  assert.equal(courseShotCount({ carryYds: 221, shots: 18, mishits: 0 }), '18 shots')
  assert.equal(courseShotCount(teeOnly), null, 'no ground shots: nothing to show on the main row')
  // Mishits: one number from the range and the course together (Brian, 8 Dec).
  const { blendMishits } = await server.ssrLoadModule('/src/lib/courseClubNumbers.ts')
  const range = { rate: 0.1, severeRate: 0.05, classifiedShots: 40 }
  assert.deepEqual(blendMishits(range, null), { rate: 0.1, severeRate: 0.05, classifiedShots: 40, rangeShots: 40, courseShots: 0 })
  const both = blendMishits(range, { carryYds: 160, shots: 8, mishits: 2, severe: 1 })
  assert.equal(both.classifiedShots, 50)
  assert.ok(Math.abs(both.rate - 6 / 50) < 1e-9, 'four range mishits and two on the course, of fifty')
  assert.ok(Math.abs(both.severeRate - 3 / 50) < 1e-9)
  assert.equal(blendMishits(range, { carryYds: 160, shots: 2, mishits: 0 }).courseShots, 0, 'under three course swings: not judged yet')
  assert.equal(blendMishits(null, { carryYds: 160, shots: 1, mishits: 0 }), null)
  assert.equal(blendMishits(null, { carryYds: 160, shots: 4, mishits: 1, severe: 0 }).rate, 0.2)
  // A built-in "Off the tee" on the range for every fairway wood and hybrid, not the Driver or irons.
  const { getShotVariantsForClub, TEE_SHOT_VARIANT_ID } = await server.ssrLoadModule('/src/lib/shotVariants.ts')
  assert.deepEqual(getShotVariantsForClub('3W').map((v) => v.name), ['Off the ground', 'Off the tee'])
  assert.deepEqual(getShotVariantsForClub('4H').map((v) => v.id), ['stock', TEE_SHOT_VARIANT_ID])
  assert.deepEqual(getShotVariantsForClub('Driver').map((v) => v.name), ['Full'])
  assert.deepEqual(getShotVariantsForClub('7i').map((v) => v.name), ['Full'])
  {
    // A player's own tee variant for the club, made before this existed, is kept instead.
    const { SHOT_VARIANTS_STORAGE_KEY } = await server.ssrLoadModule('/src/lib/localUserScope.ts')
    const stored = { [SHOT_VARIANTS_STORAGE_KEY]: JSON.stringify([{ id: 'v1', name: 'Off Tee', club: '3W' }, { id: 'v2', name: 'Knockdown' }]) }
    globalThis.window = { localStorage: { getItem: (k) => stored[k] ?? null, setItem() {}, removeItem() {} } }
    try {
      assert.deepEqual(getShotVariantsForClub('3W').map((v) => v.name), ['Off the ground', 'Off Tee', 'Knockdown'])
      assert.deepEqual(getShotVariantsForClub('5W').map((v) => v.name), ['Off the ground', 'Off the tee', 'Knockdown'])
    } finally {
      delete globalThis.window
    }
  }
  console.log('course club numbers ok')
} finally {
  await server.close()
}
