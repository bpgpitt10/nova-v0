// Switches (lib/experiments): on thelooper.golf multiplayer and on-course practice are on for everyone
// (26 Dec, practice with companion 1.4.0). `=0` turns either off in one browser, and there a round with
// others, or practice shots, in the file is read exactly as a solo round.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const experiments = await server.ssrLoadModule('/src/lib/experiments.ts')
  const core = await server.ssrLoadModule('/src/adapters/browserGsproCourseStateCore.ts')
  const { saveLineup } = await server.ssrLoadModule('/src/liveCaddie/roundLineup.ts')
  const browser = (hostname, search = '', store = new Map([['looper-active-local-user-v1', 'u1'],
    ['looper.gspro-players.v1:u1', JSON.stringify([{ player_guid: 'b', player_name: 'Me', verdict: 'mine' }])]])) => {
    globalThis.window = {
      location: { hostname, search },
      localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
      setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t }, clearTimeout,
    }
    experiments.__forgetExperimentsForTests()
    return store
  }
  const at = (x, z) => ({ x, y: 0, z })
  const rec = (who, hole, hs, g, s, e, extra = {}) => ({
    RoundID: 9, ShotID: `${who}${hole}${hs}${g}`, Hole: hole, HoleShot: hs, GlobalShotNumber: g, UserGuid: who, CourseKey: 'c',
    PlayerName: who === 'b' ? 'Me' : 'Mike', StartingPOS: s, EndingPOS: e, BallSpeed: 100, TotalDistance: 200, DistanceToPin: 120,
    StartingSurface: hs === 1 ? 18 : 2, EndingSurface: 2, ...extra,
  })
  const text = (records) => JSON.stringify({ CurrentShot: null, Shots: records })
  const two = text([rec('b', 0, 1, 1, at(0, 0), at(0, 200)), rec('m', 0, 1, 1, at(0, 0), at(5, 210))])
  const practice = text([rec('b', 0, 1, 1, at(0, 0), at(0, 200)), rec('b', 0, 2, 0, at(0, 200), at(0, 300)), rec('b', 0, 3, 0, at(0, 200), at(0, 310))])

  // The live site, no link needed: both on.
  browser('thelooper.golf')
  assert.equal(experiments.multiplayerOn(), true)
  assert.equal(experiments.newPicksOn(), true)
  assert.equal(experiments.coursePracticeOn(), true)
  assert.ok((await core.__buildSnapshotForTests(practice)).practice, 'practice is followed')
  const notes = await server.ssrLoadModule('/src/lib/whatsNew.ts')
  assert.equal(notes.whatsNewNote({ getItem: () => notes.ARM_NOTE_ID }), 'new', 'everyone hears about it once')
  assert.equal(core.multiplayerForRound(two)?.players.length, 2, 'followed with no link')

  // Turned off in one browser: everything reads as it did before multiplayer.
  browser('thelooper.golf', '?multiplayer=0&coursepractice=0')
  assert.equal(experiments.multiplayerOn(), false)
  assert.equal(experiments.newPicksOn(), false)
  assert.equal(experiments.coursePracticeOn(), false)
  const { whatsNewNote, ARM_NOTE_ID } = await server.ssrLoadModule('/src/lib/whatsNew.ts')
  assert.equal(whatsNewNote({ getItem: () => ARM_NOTE_ID }), 'new', "what's new is for everyone; its multiplayer line is hidden in the note itself")
  assert.equal(whatsNewNote({ getItem: () => null }), 'arm', 'a new player still gets the arming note')
  assert.equal(core.multiplayerForRound(two), null, 'others in the file: read as before')
  saveLineup([{ kind: 'you', name: 'You' }, { kind: 'guest', name: 'Mike' }])
  assert.equal(core.firstTeeView(), null)
  const plain = await core.__buildSnapshotForTests(practice)
  assert.equal(plain.practice ?? null, null)
  assert.equal(plain.multiplayer ?? null, null)

  // The testers' link still works: kept after the address changes, and off again with =0.
  const his = browser('thelooper.golf', '?multiplayer=1')
  assert.equal(experiments.multiplayerOn(), true)
  browser('thelooper.golf', '', his)
  assert.equal(experiments.multiplayerOn(), true, 'remembered')
  assert.equal(core.multiplayerForRound(two)?.players.length, 2)
  assert.equal(core.firstTeeView()?.players.length, 2)
  browser('thelooper.golf', '?multiplayer=0', his)
  assert.equal(experiments.multiplayerOn(), false)
  browser('thelooper.golf', '', his)
  assert.equal(experiments.multiplayerOn(), false)

  // The test site: on, unless turned off there.
  browser('looper-web-git-web-test-multiplayer-x.vercel.app')
  assert.equal(experiments.multiplayerOn(), true)
  assert.ok((await core.__buildSnapshotForTests(practice)).practice, 'practice is followed there')
  saveLineup([])

  // Every door is behind its switch.
  const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  assert.match(read('pages/RoundSetupPage.tsx'), /multiplayerOn\(\) \? <RoundLineupPicker/)
  assert.match(read('pages/RoundSetupPage.tsx'), /coursePracticeOn\(\) \? <div className="round-setup-sims round-setup-mode"/)
  assert.match(read('lib/linkedPlayerRounds.ts'), /if \(!multiplayerOn\(\)\) return Promise\.resolve\(\)/)
  assert.match(read('courseGeometry/nativeCourseRuntime.ts'), /inGsproYards: newPicksOn\(\)/)
  assert.match(read('liveCaddie/punchOut.ts'), /underTrees && !newPicksOn\(\)\) return true/)
  assert.match(read('main.tsx'), /^multiplayerOn\(\)$/m)
  console.log('experiments: ok')
} finally {
  await server.close()
}
