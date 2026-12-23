/**
 * Lines with a bit of home in them, for the voices from somewhere (Brian, 22 Dec: "if someone chose
 * the English or Scottish one, have things with their slang in it"). The American voice keeps to the
 * main book. Each of these is said about two times in five when its group comes up; the rest of the
 * time the voice says a line from the main book, so the accent carries most of it and the slang is
 * the seasoning.
 *
 * The same rules as the main book, and three more:
 * - Words and turns of phrase, never a joke about the people. Nothing about drink, money or temper.
 * - Spelled so an English text-to-speech voice says it right: "nae", "dinnae", "wee", "aye", "nowt",
 *   "summat" are safe; spellings that need a Scots or Yorkshire reader are left out.
 * - Nobody is "he", "sir", "lad" or "lass": the player could be anyone.
 */
import type { BanterGroup } from './caddieBanter'

type Pack = Partial<Record<BanterGroup, readonly string[]>>

/** Said by all three British voices: plain British golf talk. */
export const BRITISH: Pack = {
  afterWater: ["Oh dear. That's in the drink.", "That's gone for a swim.", 'In the water. What a shame.', 'A bit of a splash, that.'],
  afterSand: ['In the bunker. Bad luck.', 'Found the sand. Bother.', 'Bunkered. Typical.'],
  afterDeepRough: ["That's in the thick stuff. Good luck.", 'Deep in the rough. Rotten luck.'],
  afterDuff: ['Oh dear, oh dear.', 'That was a shocker.', 'A bit of a howler, that.', 'Fluffed it.', "You duffed that one, I'm afraid.", 'Topped it. It happens.'],
  afterRough: ['In the rough. A bit scruffy.', 'Missed the fairway. Never mind.', 'A touch wayward.'],
  afterFairway: ['A lovely drive.', 'Smashing. Middle of the fairway.', 'Well struck. On the fairway.', "That's a cracker. Fairway."],
  afterBomb: ['An absolute rocket.', "That's gone miles.", 'What a belter.'],
  afterGreen: ['On the green. Well played.', 'Good shot. Putting.', 'Nicely done. On the green.'],
  afterClose: ['What a shot. Stone dead, nearly.', "Brilliant. That's close.", 'A lovely shot. Right by the pin.'],
  afterMissedGreen: ['Missed the green. A bit of a nuisance.', 'Not on. A fiddly one coming up.', 'Just off. A bit of bother.'],
  afterPuttMissed: ['Unlucky. Shaved the hole.', 'Oh, so close.', 'Missed it. Rotten luck.', "Didn't drop. What a pity."],
  afterLagPoor: ['A bit of work left, that.', 'Not close. A proper one coming back.'],
  afterLagGood: ['Lovely weight on that.', 'Well judged. Tidy it up.'],
  lastHoleBirdie: ['Birdie. Well played.', 'A birdie. Brilliant.', 'A lovely birdie. Keep it up.'],
  lastHolePar: ['Par. Tidy.', 'A solid par. Well done.', "Par. Can't grumble."],
  lastHoleBogey: ['Bogey. Never mind.', 'A bogey. A bit careless.', 'Dropped a shot. Not to worry.'],
  lastHoleDouble: ['A double. A bit of a mess, that.', 'Double bogey. Oh dear.'],
  lastHoleBlowup: ['That hole was a shambles.', 'What a palaver that was.', 'A bit of a nightmare, that hole.', 'Well, that was a disaster.'],
  firstTee: ['Right then. Off we go.', 'A lovely day for it. Fairway, please.'],
  driver: ['Give it a good whack.', 'Have a go at it.'],
  any: ["Right. Let's have a good one.", 'Steady now.', 'Nice and easy does it.', 'A good swing, please.'],
  chip: ['A little chip. Nip it nicely.'],
  bunker: ['Splash it out. Nothing fancy.', "Out of the sand in one, if you don't mind."],
  puttMid: ['Have a go at this one.', 'Give it a chance. It might drop.'],
  puttShort: ['Pop it in.', 'Tidy that up.'],
  puttForBirdie: ['For birdie. Have a proper go.'],
}

/** The English commentator: southern, understated, a cricket turn of phrase now and then. */
export const ENGLISH: Pack = {
  afterWater: ["Oh, I say. That's rather wet.", 'Dear me. A watery grave.', "That's found the water, I'm afraid.", 'Oh, bad luck. Splash.'],
  afterSand: ["Oh, that's rather unfortunate. Sand.", 'In the bunker. How tiresome.', "That's found the sand. Not best pleased, I imagine."],
  afterDeepRough: ["That's in the cabbage patch, I'm afraid.", 'Oh dear. Deep in the hay.', 'A dreadful lie. Simply dreadful.'],
  afterDuff: ['Oh dear. That was a bit agricultural.', "I've seen better, I must say.", 'Not the finest, it must be said.', "Well, that was a pig's ear.", 'A touch of the heavies there.', 'Good grief.'],
  afterRough: ['Slightly wayward, that one.', "Oh, that's drifted into the rough. Pity."],
  afterFairway: ['Oh, well struck.', 'Splendid. Right down the middle.', 'A marvelous drive.', "That's rather good. Fairway.", 'Top drawer, that.', 'Jolly good. On the short stuff.'],
  afterBomb: ["Good heavens. That's enormous.", 'Oh, that was absolutely creamed.', "That's gone into the next county."],
  afterGreen: ['On the green. Rather tidy.', 'Safely on. Good show.', "That'll do nicely."],
  afterClose: ["Oh, I say. That's rather special.", "Oh, that's exquisite.", 'Marvelous. Absolutely marvelous.', "That's a peach.", 'Nearly holed it. Extraordinary.', 'Top shelf, that. Close.'],
  afterMissedGreen: ['Missed the green. A spot of bother.', "Oh, that's leaked away. A bit of work to do.", 'Not quite. A tricky little chip awaits.'],
  afterPuttMissed: ["Oh, that's slipped by. Agonizing.", 'Rather disappointing, that.', 'So near, and yet.', 'Oh, what a pity. Stayed out.', 'A touch of bad luck. Or bad putting.'],
  afterLagPoor: ['Oh. Rather a lot left.', 'Not terribly close, that.'],
  afterLagGood: ['Beautifully judged.', 'Lovely weight on that. Splendid.'],
  afterChipClose: ["Oh, that's deft.", 'A delicate touch. Lovely.'],
  inTrees: ['In the trees. How very awkward.', 'Oh dear. Rather a lot of timber about.'],
  lastHoleEagle: ['An eagle. Good heavens above.', 'An eagle, would you believe.'],
  lastHoleBirdie: ['A birdie. Jolly well played.', 'Birdie. Splendid stuff.', "A birdie. That's rather cheered things up.", 'Oh, well done. A birdie.', 'Birdie. Top marks.'],
  lastHolePar: ['Par. Perfectly respectable.', 'A par. Steady as she goes.', 'Par. All very proper.', 'A par. Nothing to write home about, nothing to hide.', 'Par. Quite satisfactory.'],
  lastHoleBogey: ['A bogey. A bit of a nuisance.', "Bogey. Mustn't grumble.", 'A bogey. Stiff upper lip.', 'Dropped one. Keep calm and carry on.', 'A bogey. Rather careless, that.'],
  lastHoleDouble: ['A double. Oh dear, oh dear.', 'Double bogey. A bit of a sticky wicket.', "A double. That was a dog's dinner.", 'Two dropped. How very annoying.'],
  lastHoleBlowup: ['That hole was an absolute shambles.', 'Well, that went horribly wrong.', 'That was a catastrophe. Tea will help.', 'Oh dear. Let us never speak of it.', 'Bowled out, that hole. New innings.'],
  firstTee: ['Good day. Shall we?', 'First tee. Do try to behave.', 'Off we go, then. Chin up, shoulders back.', "A fine day for it. Let's not spoil it."],
  driver: ['Give it a jolly good thump.', 'Driver. Do keep it on the golf course.', 'Steady on. A smooth swing.', 'A firm hand and a straight bat.'],
  midIron: ['A simple enough shot. In theory.', 'Nice and tidy, please.', 'Middle of the green would be splendid.'],
  shortIron: ['A short iron. Do be precise.', 'Rather a good chance, this.'],
  wedge: ['A delicate one. Do be gentle.', 'Just a little wedge. Lovely.'],
  layup: ['Laying up. Very sensible.', 'The prudent play. Quite right.'],
  water: ["Mind the water. It's rather deep.", "There's a spot of water about. Do avoid it."],
  windInto: ['A stiff breeze against. Do swing smoothly.', 'Into the wind. Rather bracing.'],
  any: ['Do try your best.', 'Keep your head down, now.', 'Calm and collected, please.', 'Best foot forward.', 'Steady the ship.', 'Nothing silly, now.'],
  chip: ['A little chip. Nothing too clever.', 'Do nip it cleanly.'],
  pitch: ['A gentle pitch. Softly does it.'],
  bunker: ["Out of the bunker, if you'd be so kind.", 'A firm splash. Jolly good.'],
  puttLag: ['A long one. Just coax it up there.', 'Rather a long way. Get it close.'],
  puttMid: ['A real chance here. Do give it a go.', 'This is rather makeable.'],
  puttShort: ['A short one. No dithering.', 'Pop it in. Lovely.'],
  puttTapIn: ['A tap-in. Do concentrate anyway.'],
  puttSlick: ['Rather quick, this one. Gently.'],
  puttForBirdie: ['For birdie. How exciting.', 'A birdie chance. Do make it count.'],
  puttForPar: ['For par. Hold your nerve.', 'A par putt. Steady the nerves.'],
  puttForBogey: ["For bogey. Let's limit the damage, shall we?"],
  puttForWorse: ["Let's draw a veil over this hole. Putt out."],
}

/** The Scottish voice. Water is a burn, small things are wee, and a good shot is braw. */
export const SCOTTISH: Pack = {
  afterWater: ["Och. That's in the burn.", "Aye, that's away for a swim.", "That's a wee donation to the burn.", 'Away in the water. Never mind.'],
  afterSand: ['Och, in the bunker.', "Aye, that's found the sand.", 'In the bunker. Nae luck.'],
  afterDeepRough: ["That's in the whins.", 'Deep in the rough. Good luck, pal.', "Aye, that's in the jungle."],
  afterDuff: ['Och, that was mince.', 'What was that, pal?', 'That was pure rubbish, so it was.', 'Aye. Well. That happened.', 'That was a numpty of a shot.', 'A wee duff. Never mind.', 'That was a shocker, pal.'],
  afterRough: ['A wee bit wide, that.', 'In the rough. Nae bother.', "Aye, that's no the fairway."],
  afterFairway: ["Aye, that's braw.", 'A bonnie drive.', 'Ya beauty. Fairway.', 'Aye, right down the middle.', "That's a cracker, pal.", 'Pure dead brilliant. Fairway.', 'A lovely wee drive.'],
  afterBomb: ["Ya dancer. That's miles.", 'Aye, you leathered that.', "That's a belter of a drive."],
  afterGreen: ['On the green. Braw.', "Aye, that'll do nicely.", 'On the dance floor, pal.'],
  afterClose: ["Ya beauty. That's close.", "Aye, that's a bonnie shot.", 'Stone dead, near enough.', "That's magic, so it is.", 'Pure dead brilliant.', 'Och, lovely. Right by the pin.'],
  afterMissedGreen: ['Missed it. A wee chip, then.', 'Aye, no quite. Nae bother.', 'Off the green. A wee bit of work.'],
  afterPuttMissed: ['Och. So close.', "Aye, that's stayed out.", 'Missed it. Nae luck, pal.', 'Och, away. That was in.', 'A wee bit wide.'],
  afterLagPoor: ["Aye, that's a fair bit left.", 'No your best, that. A wee tester now.'],
  afterLagGood: ['Aye, lovely weight.', 'A braw wee putt, that.'],
  afterChipClose: ['A lovely wee chip.', 'Aye, a bonnie touch.'],
  inTrees: ['In the trees, pal. Och.', "Aye, you're in the woods."],
  lastHoleEagle: ['An eagle. Ya dancer.', 'An eagle, by jings.'],
  lastHoleBirdie: ['A birdie. Ya beauty.', 'Birdie. Braw.', 'Aye, a birdie. Lovely stuff.', 'A wee birdie. Get in.', 'Birdie. Pure magic.'],
  lastHolePar: ['Par. Aye, nae bother.', "A par. That'll do, pal.", 'Par. Canny golf.', 'Aye, a steady par.', 'A wee par. Lovely.'],
  lastHoleBogey: ['A bogey. Och, never mind.', 'Bogey. Dinnae fret.', 'A wee bogey. Nae harm done.', 'Aye, a bogey. Get it back.', 'Bogey. Dinnae let it bother you.'],
  lastHoleDouble: ['A double. Och, away.', 'Aye, that was a right mess.', 'A double. Dinnae dwell on it.', 'That hole was mince.'],
  lastHoleBlowup: ['That hole was a pure disaster.', 'Och, what a carry on.', 'That was a right shambles, pal.', "Aye. We'll no be talking about that hole.", 'A total nightmare, that. Onwards.'],
  firstTee: ['Right, pal. Away we go.', "A fine day for the golf. Let's go.", 'First tee. Nae pressure.', 'Aye, here we go. Keep it on the short stuff.'],
  driver: ['Give it laldy.', 'Driver. Give it a good skelp.', 'Away you go. A smooth swing.', 'Hit it a good dunt.'],
  midIron: ['A canny wee swing.', 'Nice and smooth, pal.'],
  shortIron: ['A wee short iron. Get it close.'],
  wedge: ['A wee wedge. Lovely.', 'Just a wee flick.'],
  layup: ['Laying up. Canny.', 'The canny play. Good.'],
  water: ['Mind the burn.', "There's a wee burn about. Keep it dry."],
  windInto: ["It's blowing a hoolie. Swing easy.", 'A stiff breeze in your face. Just like home.'],
  crosswind: ['A wee crosswind. Let it bring it back.'],
  any: ['Away you go, pal.', 'Nae bother. Just swing.', 'Dinnae rush it.', 'Nice and canny.', 'A wee smooth swing.', "Aye, you've got this."],
  chip: ['A wee chip. Nice and soft.', 'Just a wee dunt.'],
  bump: ['Run it along the ground. The Scottish way.', 'A wee bump and run. Proper golf.'],
  pitch: ['A wee pitch. Soft as you like.'],
  bunker: ['Out the bunker, pal. One go.', 'A good skelp through the sand.'],
  puttLag: ['A long one. Just get it up there, pal.', "A wee bit of pace and you're fine."],
  puttMid: ['Aye, you can hole this.', 'Give it a go, pal.'],
  puttShort: ['A wee one. Knock it in.', 'Dinnae miss this, pal.'],
  puttTapIn: ["A wee tap. That's all."],
  puttSlick: ['Downhill. Dinnae breathe on it.'],
  puttUphill: ['Uphill. Give it a wee rap.'],
  puttForBirdie: ['For birdie. Get in the hole.', 'A wee birdie chance. Go on.'],
  puttForPar: ['For par. Hold your nerve, pal.', 'Aye, hole this for your par.'],
  puttForBogey: ['For bogey. Just get it down, pal.'],
  puttForWorse: ['Just get it in, pal. Then we forget it.'],
}

/** The Northern English voice: plain-spoken, dry, and not one to make a fuss. */
export const NORTHERN: Pack = {
  afterWater: ["Well, that's wet.", 'In the water. Champion.', "That's gone in the drink, that has.", "Ee, that's a goner."],
  afterSand: ['In the bunker. Grand.', 'Sand. Lovely.', "It's in the bunker, is that."],
  afterDeepRough: ["That's in the long stuff, that.", "You'll not find that easy."],
  afterDuff: ['By heck. What was that?', 'That were rubbish.', 'Not good, that. Not good at all.', "You'll not want to see that again.", 'Give over. That was awful.', "That were a right dog's breakfast."],
  afterRough: ['A bit off, that.', "In the rough. It'll do."],
  afterFairway: ['Champion. Fairway.', "That's a proper drive, that.", 'Grand. Right down the middle.', "Now then. That's more like it.", 'Not bad, that. Not bad at all.', "Fairway. That'll do nicely."],
  afterBomb: ["By heck, that's gone a long way.", "That's a proper belter."],
  afterGreen: ["On the green. That'll do.", 'Grand. Putting.'],
  afterClose: ["Now that's a proper golf shot.", "By heck, that's close.", 'Champion. Right by the flag.', "That's a cracker, that.", "Can't say fairer than that."],
  afterMissedGreen: ['Missed it. Never mind.', 'Missed the green. Nowt to worry about.', "Not on. It'll be right."],
  afterPuttMissed: ['Missed. Nowt in it.', 'Ee, so close.', "That's not gone in, that.", "Unlucky. It'll be right."],
  afterLagPoor: ["That's left you summat to do.", 'Not close, that. Never mind.'],
  afterLagGood: ['Proper pace, that.', 'Grand putt. Finish it.'],
  afterChipClose: ['Proper little chip, that.'],
  inTrees: ["You're in the trees. Grand.", "Well, that's a daft place to be."],
  lastHoleEagle: ['An eagle. Well, I never.'],
  lastHoleBirdie: ['A birdie. Champion.', 'Birdie. Grand, that.', "A birdie. I'm right chuffed.", 'Not bad, that. A birdie.'],
  lastHolePar: ["Par. That'll do.", "A par. Can't complain.", 'Par. Nowt wrong with that.', 'A par. Steady away.', 'Par. Grand.'],
  lastHoleBogey: ['A bogey. Worse things happen.', 'Bogey. Never mind, crack on.', "A bogey. It's not the end of the world.", 'Bogey. Nowt to be done about it now.', 'A bogey. No sulking. Hit this.'],
  lastHoleDouble: ['A double. That were grim.', 'Double bogey. Crack on.', "A double. Let's not dwell."],
  lastHoleBlowup: ['That hole were a right mess.', 'By heck, that was grim.', 'Well, that were a disaster. Crack on.', "I've nowt to say about that hole."],
  firstTee: ["Ey up. Let's get going.", "Right. Let's crack on.", 'Now then. First tee.', "Fairway, please. That's all I ask."],
  driver: ['Give it some welly.', 'Have a proper go at it.', "Driver. Don't be soft with it.", 'Just hit the thing.'],
  midIron: ['Nowt fancy. Just hit it.', 'A proper swing, please.'],
  shortIron: ['A short iron. Get it close, then.'],
  wedge: ["Just a wedge. Don't faff about."],
  layup: ['Laying up. Sensible, that.'],
  water: ["There's water. Don't be daft."],
  windInto: ["It's blowing a bit. Swing easy."],
  any: ['Crack on.', "Don't faff. Hit it.", 'Nowt to it.', 'Get on with it.', "Just a proper swing. That's all.", "It'll be right.", 'No messing about.', 'Steady away.'],
  chip: ['A little chip. Nowt fancy.'],
  bunker: ['Get it out. No messing.'],
  puttLag: ['A long one. Just get it near.'],
  puttMid: ['You can hole that. Go on.'],
  puttShort: ['Knock it in. No faffing.', "A short one. Don't be soft with it."],
  puttTapIn: ['Just tap it in. Crack on.'],
  puttForBirdie: ['For birdie. Go on, then.'],
  puttForPar: ['For par. Get it in.'],
  puttForBogey: ['For bogey. Just get it down.'],
  puttForWorse: ["Get it in. We'll say nowt more."],
}

const PACKS: Record<string, readonly Pack[]> = {
  english: [ENGLISH, BRITISH],
  scottish: [SCOTTISH, BRITISH],
  northern: [NORTHERN, BRITISH],
}

/** The lines with a bit of home in them for this voice and this moment; none for the American voice. */
export const voiceBanter = (voice: string | null | undefined, group: BanterGroup): readonly string[] =>
  (voice ? PACKS[voice] ?? [] : []).flatMap((pack) => pack[group] ?? [])

/** How many lines of its own each voice has, shared British ones counted for each. */
export const voiceBanterCount = (voice: string) =>
  (PACKS[voice] ?? []).reduce((sum, pack) => sum + Object.values(pack).reduce((n, lines) => n + (lines?.length ?? 0), 0), 0)
