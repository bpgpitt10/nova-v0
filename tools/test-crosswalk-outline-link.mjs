// A course loaded by name search links to the player's GSPro course (30 Nov 2026).
// 27 Nov: Wildwood Green was loaded from "Find a course"; nothing linked it to
// WildwoodGreen_GSP, so the player's rounds there ran without the loaded map.
// Run: node tools/test-crosswalk-outline-link.mjs
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { gsproKeysForOutline, yourGsproCourseForOutline } = await server.ssrLoadModule('/src/courseLoading/courseCrosswalk.ts')
  const { gsproCoursesToAsk } = await server.ssrLoadModule('/src/courseLoading/gsproLinkQuestion.ts')

  const row = (name, keys, osmId, osmType = 'way') => ({ name, gspro_folder: keys[0], gspro_keys: keys, osm_type: osmType, osm_id: osmId })
  const rows = [
    row('Wildwood Green', ['WildwoodGreen_GSP'], 189279367),
    row('Streamsong Red', ['streamsong_gsp'], 500),
    row('Streamsong Blue', ['streamsongblue_gsp'], 500),
    row('RTJ Grand National (Lake Course)', ['RTJ_GrandNational_Lake'], 600),
    row('RTJ Grand National (Links Course)', ['RTJ_GrandNational_Links'], 600),
    row('Northern Twin Cities Golf Course', ['northtwincities_gsp'], 16135348, 'relation'),
    row('Oak Quarry Golf Club', ['oak_quarry_gsp'], 30885000),
    row('Oak Quarry', ['oakquarry_gsp'], 30885000),
  ]
  const wildwood = { name: 'Wildwood Green Golf Club', osmType: 'way', osmId: 189279367 }

  // One matched row, names agree.
  assert.deepEqual(gsproKeysForOutline(rows, wildwood), ['WildwoodGreen_GSP'])
  // Same id, other OSM type: not the same outline.
  assert.deepEqual(gsproKeysForOutline(rows, { ...wildwood, osmType: 'relation' }), [])
  // A shared outline needs the exact name.
  assert.deepEqual(gsproKeysForOutline(rows, { name: 'Streamsong Blue', osmType: 'way', osmId: 500 }), ['streamsongblue_gsp'])
  assert.deepEqual(gsproKeysForOutline(rows, { name: 'Streamsong Resort', osmType: 'way', osmId: 500 }), [])
  assert.deepEqual(gsproKeysForOutline(rows, { name: 'RTJ Grand National (Lake Course)', osmType: 'way', osmId: 600 }), ['RTJ_GrandNational_Lake'])
  // A wrong crosswalk row on the outline: names disagree.
  assert.deepEqual(gsproKeysForOutline(rows, { name: 'TPC Twin Cities', osmType: 'relation', osmId: 16135348 }), [])
  // Two GSPro versions of one course: both.
  assert.deepEqual(gsproKeysForOutline(rows, { name: 'Oak Quarry', osmType: 'way', osmId: 30885000 }), ['oak_quarry_gsp', 'oakquarry_gsp'])

  // The Load page: "This is your GSPro course Wildwood Green".
  const library = [{ courseKey: 'WildwoodGreen_GSP', courseName: 'Wildwood Green' }, { courseKey: 'streamsong_gsp', courseName: 'Streamsong Red' }]
  assert.equal(yourGsproCourseForOutline(rows, wildwood, library)?.courseKey, 'WildwoodGreen_GSP')
  assert.equal(yourGsproCourseForOutline(rows, wildwood, []), null, 'not in the player\'s library: no link')
  assert.equal(yourGsproCourseForOutline(rows, { name: 'Streamsong Blue', osmType: 'way', osmId: 500 }, library), null,
    'Blue is not the player\'s Red')
  // Keys compare without case (GSPro keys vary: CapeKidnappers_gsp / capekidnappers_gsp).
  assert.equal(yourGsproCourseForOutline(rows, wildwood, [{ courseKey: 'wildwoodgreen_gsp', courseName: 'WG' }])?.courseName, 'WG')

  // "Which of your GSPro courses is this?" after a name-search load nothing links.
  const loaded = { status: 'ready', slug: 'inverness-club', course_name: 'Inverness Club', gspro_course_key: null }
  const mine = [
    { courseKey: 'Inverness_gsp', courseName: 'Inverness' },
    { courseKey: 'WildwoodGreen_GSP', courseName: 'Wildwood Green' },
    { courseKey: 'Erin_gsp', courseName: 'Erin Hills' },
  ]
  const ids = { 'inverness-club': 'inverness-club', 'wildwood-green': 'wildwood-green' }
  const links = { WildwoodGreen_GSP: 'wildwood-green' }
  const resolve = (key) => links[key] ?? null
  const asked = gsproCoursesToAsk(loaded, mine, resolve, (slug) => ids[slug] ?? null)
  assert.deepEqual(asked.map((c) => c.courseKey), ['Inverness_gsp', 'Erin_gsp'], 'best name first; linked courses left out')
  // Nothing to ask once one of the player's courses leads there.
  assert.equal(gsproCoursesToAsk(loaded, mine, (key) => (key === 'Inverness_gsp' ? 'inverness-club' : resolve(key)), (slug) => ids[slug] ?? null), null)
  // Loaded from a GSPro course, still loading, not in the catalog, or no library: nothing to ask.
  assert.equal(gsproCoursesToAsk({ ...loaded, gspro_course_key: 'Inverness_gsp' }, mine, resolve, (s) => ids[s] ?? null), null)
  assert.equal(gsproCoursesToAsk({ ...loaded, status: 'running' }, mine, resolve, (s) => ids[s] ?? null), null)
  assert.equal(gsproCoursesToAsk(loaded, mine, resolve, () => null), null)
  assert.equal(gsproCoursesToAsk(loaded, [], resolve, (s) => ids[s] ?? null), null)

  console.log('crosswalk outline link ok')
} finally {
  await server.close()
}
