// Settings → Aim for me → Every shot locks in Looper's pick as well as aiming it (Brian, 22 Dec:
// "make it work for both on course and real if that's what their setting asks for").
// A source check: the page can't be driven here (sign-in, a sim, a companion).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const page = readFileSync(new URL('../src/pages/LiveCaddiePage.tsx', import.meta.url), 'utf8')
const start = page.indexOf('const everyShotTrigger =')
const end = page.indexOf('const everyShotNote =')
assert.ok(start > 0 && end > start, 'the every-shot block is where it was')
const block = page.slice(start, end)

// Only on that setting, on a full shot, with no club picked or armed by the player.
const trigger = block.slice(0, block.indexOf('useEffect'))
for (const needs of ["autoAimSetting === 'every-shot'", '!isShotStrategy', '!chipLab', '!chosenClub', "armPhase === 'idle'"]) {
  assert.ok(trigger.includes(needs), `trigger needs ${needs}`)
}
// It locks in the club the card shows, the way Arm does...
for (const step of ['setArmedClub(club)', 'setPreviewClub(club)', 'setAimResult(result)', 'setArmedAimKey(aimKey)', "setArmPhase('armed')"]) {
  assert.ok(block.includes(step), `locks in with ${step}`)
}
// ...and saves it with the shot, marked as Looper's own (test-looper-lock.mjs follows it to the row).
assert.ok(block.includes("armClubOnCard('looper')"), 'without this the button fills and no swing keeps its club')
assert.ok(block.includes('releaseLooperLock()'))
// ...but not over the player: nothing if they armed or picked a club while Looper was aiming,
// or if the shot or the shown club has changed.
assert.match(block, /if \(run !== armRunRef\.current \|\| now\.shotKey !== shotKey \|\| now\.club !== club\) return/)
// It locks in even when it can't aim (no exact pin yet, the trees), and says so.
assert.ok(block.includes('PUNCH_OUT_AIM_NOTE'))
assert.ok(block.includes("reason: 'cannot-aim'"))
// If Looper changes its mind it lets go of its OWN lock only.
assert.ok(block.includes('armedClub !== auto.club'), "a club the player armed is never undone")
// The Settings card says what it does.
const settings = readFileSync(new URL('../src/pages/SettingsPage.tsx', import.meta.url), 'utf8')
assert.ok(settings.includes('Looper locks in its pick and aims it as soon as it has one.'))
assert.ok(!page.includes('Arm to lock in the club.'), 'the old "aimed but not locked" line is gone')
console.log('every shot locks: ok')
