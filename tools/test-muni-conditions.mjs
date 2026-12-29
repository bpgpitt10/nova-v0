// EXPERIMENTAL Muni Golf (30 Nov): the round's own green speed, wind and lie penalties, as Brian's
// first Muni round saved them (Jefferson District, Breezy from the south, greens at 10).
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { muniConditions, muniLieFactors, muniLieLabel } = await server.ssrLoadModule('/src/muni/muniConditions.ts')
  const { muniLieForNextShot, muniRawLieForNextShot, muniRoundIsOver } = await server.ssrLoadModule('/src/muni/muniLiveState.ts')

  // The round being followed ended in Muni (22 Dec: a gimme on the last hole, and Live Caddie sat on the putt).
  assert.equal(muniRoundIsOver('a', { status: 'idle' }), true, 'Muni has no round now')
  assert.equal(muniRoundIsOver('a', { status: 'live', sessionId: 'old', leftOver: true }), true, 'only an older unfinished round is left')
  assert.equal(muniRoundIsOver('a', { status: 'live', sessionId: 'a', leftOver: false }), false, 'still this round')
  assert.equal(muniRoundIsOver('a', { status: 'live', sessionId: 'b', leftOver: false }), false, 'a new round started: follow it, no notice')
  assert.equal(muniRoundIsOver('a', { status: 'busy' }), false, "Muni's store was mid-write")
  assert.equal(muniRoundIsOver('a', { status: 'error' }), false)
  assert.equal(muniRoundIsOver(null, { status: 'idle' }), false, 'no round was being followed')
  const { surfaceResponseFromFactors, getSurfaceResponse } = await server.ssrLoadModule('/src/liveCaddie/surfaceResponse.ts')
  const { modelShotContext } = await server.ssrLoadModule('/src/liveCaddie/shotContextModel.ts')
  const { chipOptions } = await server.ssrLoadModule('/src/liveCaddie/chipOptions.ts')

  const live = {
    status: 'live', holeNumber: 2, shotNumber: 2,
    settings: { windDirection: 'North', windSpeed: 'Breezy', greenStimp: 10, greenFirmness: 'Normal', fairwayFirmness: 'Normal' },
    lastShot: { id: 's', hole_number: 2, shot_number: 1, end_surface: 'semi_rough' },
    conditions: {
      round: { green_stimp: 10, green_firmness: 'normal', fairway_firmness: 'normal', altitude_feet: 357, wind_direction: 'north', wind_speed: 'breezy',
        wind_speed_mph: 10, wind_toward_deg: 0, wind_speed_min_mph: 8, wind_speed_max_mph: 12, wind_direction_range_deg: 22.5, enable_surface_penalties: 1 },
      surfaces: {
        fairway: { lie_speed_kept_pct: 100, lie_spin_kept_pct: 100 }, semiRough: { lie_speed_kept_pct: 97, lie_spin_kept_pct: 95 },
        rough: { lie_speed_kept_pct: 92, lie_spin_kept_pct: 85 }, deepRough: { lie_speed_kept_pct: 84, lie_spin_kept_pct: 75 },
        sand: { lie_speed_kept_pct: 95, lie_spin_kept_pct: 95 }, greensideSand: { lie_speed_kept_pct: 70, lie_spin_kept_pct: 80 },
      },
    },
  }
  const c = muniConditions(live)
  assert.equal(c.stimp, 10)
  assert.equal(c.greenFirmness, 'medium', "Muni's Normal is Looper's medium")
  assert.equal(c.fairwayFirmness, 'medium')
  assert.equal(c.altitudeFt, 357)
  // The course's own elevation saved as 0 ft (6 Dec) is "not known"; a 0 the player set is 0.
  const at = (settings) => muniConditions({ ...live, settings, conditions: { ...live.conditions, round: { ...live.conditions.round, altitude_feet: 0 } } }).altitudeFt
  assert.equal(at({ bUseCourseElevation: true }), null)
  assert.equal(at({ bUseCourseElevation: false }), 0)
  assert.equal(at({}), 0)
  // Muni's flight mode, by whatever name Muni gives it.
  const mode = (physics_model) => muniConditions({ ...live, conditions: { ...live.conditions, round: { ...live.conditions.round, physics_model } } }).physicsModel
  assert.equal(mode('beta'), 'beta')
  assert.equal(mode(1), '1')
  assert.equal(c.physicsModel, null)
  // Breezy: the middle of 8 to 12 mph. Muni's direction is where the wind blows TO (its HUD arrow on
  // Jefferson 2, playing 51 deg, pointed up and left for "N"): north is a wind FROM the south.
  assert.deepEqual(c.wind, { speedMph: 10, fromDeg: 180, speedRangeMph: [8, 12], directionRangeDeg: 22.5 })
  // Lie: Muni's own name, Looper's label, Muni's own numbers.
  assert.equal(muniRawLieForNextShot(live), 'semi_rough')
  assert.equal(muniLieForNextShot(live), 'semi-rough')
  assert.deepEqual(muniLieFactors(c, 'semi_rough'), { speed: 0.97, spin: 0.95 })
  assert.deepEqual(muniLieFactors(c, 'deep_rough'), { speed: 0.84, spin: 0.75 })
  assert.deepEqual(muniLieFactors(c, 'greenside_sand'), { speed: 0.7, spin: 0.8 })
  assert.equal(muniLieFactors(c, 'fairway'), null, 'a clean lie has nothing to apply')
  // Two kinds of sand, by the distance to the pin (first sim test, 7 Dec: Pebble 1 greenside, Pebble 2 at 276 yd).
  assert.deepEqual(muniLieFactors(c, 'sand', 12), { speed: 0.7, spin: 0.8 }, 'beside the green')
  assert.deepEqual(muniLieFactors(c, 'sand', 276), { speed: 0.95, spin: 0.95 }, 'a fairway bunker')
  assert.deepEqual(muniLieFactors(c, 'sand'), { speed: 0.95, spin: 0.95 }, 'no distance: what Muni saved')
  const between = muniLieFactors(c, 'sand', 45)
  assert.ok(Math.abs(between.speed - 0.825) < 1e-9 && Math.abs(between.spin - 0.875) < 1e-9, 'halfway between the two')
  assert.equal(muniLieFactors(c, 'pine_straw'), null, "a lie Muni didn't list")
  assert.equal(muniLieLabel('deep_rough'), 'deep-rough')
  assert.equal(muniLieForNextShot({ ...live, shotNumber: 1 }), 'tee')
  assert.equal(muniLieForNextShot({ ...live, lastShot: { ...live.lastShot, end_surface: 'rough' } }), 'rough')

  // No wind, the name only (an older companion): still known. A name nobody has seen: unknown.
  assert.equal(muniConditions({ status: 'live', settings: { windSpeed: 'NoWind', windDirection: 'North' } }).wind.speedMph, 0)
  assert.equal(muniConditions({ status: 'live', settings: { windSpeed: 'Breezy', windDirection: 'SouthWest' } }).wind.fromDeg, 45)
  assert.equal(muniConditions({ status: 'live', settings: { windSpeed: 'Hurricane', windDirection: 'North' } }).wind, null)
  assert.equal(muniConditions({ status: 'idle' }), null)
  // Penalties switched off in Muni: nothing to apply.
  const off = muniConditions({ ...live, conditions: { ...live.conditions, round: { ...live.conditions.round, enable_surface_penalties: 0 } } })
  assert.equal(muniLieFactors(off, 'rough'), null)

  // Full shots: Muni's rough (92% speed, 85% spin) costs far less than GSPro's deep rough, and its
  // semi-rough a little. The given numbers are used as they are.
  const given = surfaceResponseFromFactors('rough', { speed: 0.92, spin: 0.85, source: 'Muni' })
  assert.deepEqual(given.factors, { speed: 0.92, spin: 0.85, vla: 1 })
  assert.equal(given.kind, 'rough')
  assert.equal(surfaceResponseFromFactors('fairway', { speed: 1, spin: 1, source: 'Muni' }).kind, 'baseline')
  const seven = { club: '7i', variant: 'Stock', stockCarryYds: 160, carrySigmaYds: 6, lateralBiasYds: 0, lateralSigmaYds: 8, supportShots: 30,
    launchBallSpeedMph: 118, launchVlaDeg: 17.5, launchHlaDeg: 0, launchSpinRpm: 6400, launchSpinAxisDeg: 0 }
  const carry = (surface, surfaceFactors) => modelShotContext(seven, { targetDistanceYds: 160, surface, surfaceFactors, windMph: 0, windRelativeDeg: 0, elevationDeltaFt: 0 }).modeledCarryYds
  const clean = carry('fairway', null)
  const muniSemi = carry('semi-rough', { speed: 0.97, spin: 0.95, source: 'Muni' })
  const muniRough = carry('rough', { speed: 0.92, spin: 0.85, source: 'Muni' })
  const muniDeep = carry('deep-rough', { speed: 0.84, spin: 0.75, source: 'Muni' })
  const gsproDeep = carry('deep-rough', null)
  assert.ok(clean - muniSemi > 1 && clean - muniSemi < 9, `semi-rough costs a few yards (${clean} -> ${muniSemi})`)
  assert.ok(muniSemi > muniRough && muniRough > muniDeep, 'the deeper the lie, the shorter')
  assert.ok(muniDeep > gsproDeep + 10, `Muni's deep rough (84%) is kinder than GSPro's to a 7 iron (${muniDeep} vs ${gsproDeep})`)
  assert.ok(getSurfaceResponse('rough', { ballSpeedMph: 118, vlaDeg: 17.5 }).factors.spin < 0.85, "GSPro's own rough is untouched")

  // Chips: the sim's own lie numbers in place of GSPro's rough (a third of the spin gone).
  const setting = { green: { courseType: 'medium', greenFirmness: 'medium', stimp: 10 }, fairway: { courseType: 'medium', fairwayFirmness: 'medium' }, fromRough: false }
  const probe = (at) => ({ surface: at < 4 ? 'fairway' : 'green', gradeToHole: 0 })
  const pitchOf = (extra) => chipOptions(18, probe, { ...setting, ...extra }, 14).find((o) => o.type === 'pitch')
  const cleanPitch = pitchOf({}), muniPitch = pitchOf({ lieFactors: { speed: 0.92, spin: 0.85 } }), gsproPitch = pitchOf({ fromRough: true })
  assert.ok(muniPitch.runYds >= cleanPitch.runYds - 0.05, 'less spin never runs less')
  // A little less spin barely moves a pitch: both sims' rough stay within a couple of yards of clean.
  assert.ok(Math.abs(muniPitch.runYds - cleanPitch.runYds) < 2 && Math.abs(gsproPitch.runYds - cleanPitch.runYds) < 2,
    `${cleanPitch.runYds} clean, ${muniPitch.runYds} Muni rough, ${gsproPitch.runYds} GSPro rough`)
  assert.equal(muniPitch.swingLikeYds, null, 'a lie that keeps 92% needs no bigger-swing note')
  const sandPitch = pitchOf({ fromSand: true, lieFactors: { speed: 0.7, spin: 0.8 } })
  assert.ok(sandPitch.swingLikeYds > sandPitch.flight.carryYds * 1.5, `greenside sand keeps 70%: a much bigger swing (${sandPitch.swingLikeYds} for ${sandPitch.flight.carryYds})`)
  // The screen (30 Nov): the slope under the ball and the wind right now, off Muni's own window.
  const { muniLieObservation, muniScreenMissWords, muniScreenShowsLie, muniWindNow } = await server.ssrLoadModule('/src/muni/muniScreen.ts')
  {
    const { muniGreenYards } = await server.ssrLoadModule('/src/muni/muniScreen.ts')
    const read = (green) => ({ status: 'ok', green })
    assert.deepEqual(muniGreenYards(read({ status: 'READY', frontYds: 142, pinYds: 150, backYds: 161 }), 151),
      { frontYds: 142, backYds: 161, pinYds: 150 })
    assert.equal(muniGreenYards(read({ status: 'READY', frontYds: 142, pinYds: 150, backYds: 161 }), 180), null, 'the last ball')
    assert.equal(muniGreenYards(read({ status: 'not-read' }), 150), null)
    assert.equal(muniGreenYards(read({ status: 'READY', frontYds: 170, backYds: 161 }), null), null, 'out of order')
  }
  const screen = { status: 'ok', lie: { status: 'READY', lie: 'semi-rough', sidehillDegrees: 1.7, slopeDegrees: 1.1 }, wind: { status: 'READY', speedMph: 9, cardinal: 'N' } }
  assert.equal(c.lieAngleStrength, 1)
  const slope = muniLieObservation(screen, c)
  assert.deepEqual([slope.status, slope.upDownDegrees, slope.leftRightDegrees], ['READY', 1.1, 1.7], 'up is +, Right is +, as GSPro words it')
  assert.equal(muniLieObservation(screen, { ...c, lieAngleStrength: 0.5 }).upDownDegrees, 0.55, "Muni's lie angle strength scales it")
  const anglesOff = muniConditions({ ...live, conditions: { ...live.conditions, round: { ...live.conditions.round, enable_lie_angles: 0 } } })
  assert.equal(muniLieObservation(screen, anglesOff).leftRightDegrees, 0, 'lie angles switched off in Muni: flat')
  assert.equal(muniLieObservation({ status: 'ok', lie: { status: 'UNAVAILABLE', lie: 'rough', sidehillDegrees: null, slopeDegrees: null } }, c), null)
  assert.equal(muniLieObservation({ status: 'unavailable' }, c), null)
  assert.equal(muniLieObservation(null, c), null)
  // The panel still showing the last ball's lie is not this ball's slope.
  assert.equal(muniScreenShowsLie(screen, 'semi_rough'), true)
  assert.equal(muniScreenShowsLie(screen, 'deep_rough'), false)
  assert.equal(muniScreenShowsLie({ ...screen, lie: { ...screen.lie, lie: null } }, 'rough'), true, 'a name that could not be read does not block the numbers')
  // Why the box gave no slope: not on the screen (moved, hidden, popped out) is its own reason.
  assert.equal(muniScreenMissWords({ status: 'ok', lie: { status: 'UNAVAILABLE', box: 'not-found' } }, 'rough'), "Muni's lie box wasn't found on the screen")
  assert.equal(muniScreenMissWords({ status: 'ok', lie: { status: 'UNAVAILABLE', box: 'found' } }, 'rough'), "the numbers in Muni's lie box couldn't be read")
  // Wind on refresh: the screen's speed from the round's direction; the middle when it can't be read or is a misread.
  assert.deepEqual(muniWindNow(screen, c), { speedMph: 9, fromDeg: 180, fromScreen: true })
  assert.deepEqual(muniWindNow({ status: 'unavailable' }, c), { speedMph: 10, fromDeg: 180, fromScreen: false })
  assert.deepEqual(muniWindNow(null, c), { speedMph: 10, fromDeg: 180, fromScreen: false })
  assert.equal(muniWindNow({ ...screen, wind: { status: 'READY', speedMph: 90 } }, c).fromScreen, false, '90 mph in a breeze is a misread')
  assert.equal(muniWindNow(screen, { ...c, wind: null }), null)
  console.log('muni conditions ok', clean.toFixed(0), muniSemi.toFixed(0), muniRough.toFixed(0), muniDeep.toFixed(0), 'gspro deep', gsproDeep.toFixed(0))

  // 12 Dec, Williamsport 1: the first drive went out, Muni put the ball back on the tee hitting 3.
  // That is a tee shot again, not the rough the first drive ended in.
  {
    const { muniBackOnTee } = await server.ssrLoadModule('/src/muni/muniLiveState.ts')
    const tee = { status: 'live', roundId: 'r-ob', holeNumber: 1, shotNumber: 1, ball: [1000, 2000], lastShot: null }
    assert.equal(muniLieForNextShot(tee), 'tee')
    const back = { ...tee, shotNumber: 3, ball: [1040, 2010], lastShot: { id: 'a', hole_number: 1, shot_number: 1, end_surface: 'rough' } }
    assert.equal(muniBackOnTee(back), true)
    assert.equal(muniLieForNextShot(back), 'tee')
    assert.equal(muniRawLieForNextShot(back), null)
    const away = { ...back, shotNumber: 4, ball: [1200, 22000] }
    assert.equal(muniLieForNextShot(away), 'rough')
    assert.equal(muniRawLieForNextShot(away), 'rough')
    // Another hole's tee is not this hole's.
    assert.equal(muniLieForNextShot({ ...back, holeNumber: 2, lastShot: { id: 'b', hole_number: 2, shot_number: 1, end_surface: 'rough' } }), 'rough')
  }

  // The pick goes on the shot by where it was hit from: Muni's shot number counts the penalty stroke.
  {
    const { muniPicksForShots } = await server.ssrLoadModule('/src/muni/muniPickLog.ts')
    const kept = { 77: [
      { hole: 1, toPinYds: 322.2, tee: true, club: 'Driver' },
      { hole: 1, toPinYds: 86.0, tee: false, club: 'LW' },
      { hole: 1, toPinYds: 11.0, tee: false, club: 'LW' },
      { hole: 2, toPinYds: 419.5, tee: true, club: 'Driver' },
    ] }
    const shots = [
      { hole_number: 1, hole_shot: 1, starting_surface_raw: 18, distance_to_pin_yards: 83.1 },
      { hole_number: 1, hole_shot: 2, starting_surface_raw: 18, distance_to_pin_yards: 86.0 },
      { hole_number: 1, hole_shot: 3, starting_surface_raw: 1, distance_to_pin_yards: 11.0 },
      { hole_number: 1, hole_shot: 4, starting_surface_raw: 12, distance_to_pin_yards: 1.9 },
      { hole_number: 1, hole_shot: 5, starting_surface_raw: 5, distance_to_pin_yards: 0 },
      { hole_number: 2, hole_shot: 1, starting_surface_raw: 18, distance_to_pin_yards: 236.9 },
    ]
    assert.deepEqual(muniPicksForShots(77, shots, kept), ['Driver', 'Driver', 'LW', 'LW', null, 'Driver'])
    assert.deepEqual(muniPicksForShots(78, shots, kept), [null, null, null, null, null, null])
  }
} finally {
  await server.close()
}
