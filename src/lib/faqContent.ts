/**
 * The FAQ, as data. Add a question by adding an item; add a topic by adding a
 * section. Answers are short paragraphs; `steps` renders a numbered list and
 * `table` a two-column table under the answer.
 */
export type FaqItem = Readonly<{
  q: string
  /** For links that go straight to this question. */
  id?: string
  a: readonly string[]
  steps?: readonly string[]
  table?: Readonly<{ head: readonly [string, string]; rows: readonly (readonly [string, string])[] }>
  link?: Readonly<{ href: string; label: string }>
}>

export type FaqSection = Readonly<{ id: string; title: string; /** A small label beside the title. */ tag?: string; note?: string; items: readonly FaqItem[] }>

export type StartStep = Readonly<{
  title: string
  /** When in the player's first weeks this step belongs. */
  when: string
  body: readonly string[]
  link?: Readonly<{ href: string; label: string }>
}>

export type WhatsNewItem = Readonly<{
  title: string
  body: string
  /** What the player needs for it, when it isn't just the site: "Companion 1.2.1". */
  needs?: string
  link?: Readonly<{ href: string; label: string }>
}>

/**
 * The latest enhancements, first thing on the FAQ (Brian, 23 Nov). The companion's update box
 * links here, so this is where "what else changed" lives. Newest first; keep it to about six,
 * dropping the oldest as new ones go in, and move the date.
 */
export const WHATS_NEW: Readonly<{ updated: string; items: readonly WhatsNewItem[] }> = {
  updated: 'December 26, 2026',
  items: [
    {
      title: 'Practice on the course',
      body: 'Beside GSPro, pick On course under Practice on the front page. Hit from anywhere, drop the ball somewhere new, and Looper reads the yardage off GSPro’s screen. Nothing goes to Rounds. Experimental.',
      needs: 'Companion 1.4.0',
      link: { href: '/round-setup?practice=1', label: 'On-course practice' },
    },
    {
      title: 'Play with others on one sim',
      body: 'Add everyone on Start a Round. Looper follows whose turn it is, and a linked player gets picks from their own bag. Online play is not supported. Experimental.',
      link: { href: '/round-setup', label: 'Start a Round' },
    },
    {
      title: 'Looper works beside Muni Golf',
      body: 'Live Caddie, Auto Aim, the Practice Range and your rounds, the same way they work beside GSPro. It is experimental: Muni’s ball flight and rollout are still being tuned.',
      needs: 'Companion 1.3.0',
      link: { href: '#muni', label: 'Set up Muni Golf' },
    },
    {
      title: 'Say “lock”',
      body: '“Looper, lock seven” arms your seven iron and aims for you. “Looper, lock it in” takes the club on screen. The Voice button turns light green while it listens, and in Muni Golf your words press Muni’s own keys.',
      needs: 'Companion 1.3.0',
      link: { href: '#voice', label: 'Everything you can say' },
    },
    {
      title: 'Looper talks back',
      body: 'Your caddie says its pick out loud when it is your shot: four voices, just the facts or cheeky. Experimental, and off until you pick a voice in Settings.',
      needs: 'Companion 1.4.0',
      link: { href: '#voice-out', label: 'How it works' },
    },
    {
      title: 'Ask Claude or Gemini about your game',
      body: 'Connect your Looper data once, then ask about any round, club or putt in plain words.',
      link: { href: '/data', label: 'Your data' },
    },
  ],
}

/**
 * The path a new player follows, shown open at the top of the FAQ (Brian,
 * 18 Nov: "this is how you get going"). Assumes they have signed in.
 */
export const GETTING_STARTED: readonly StartStep[] = [
  {
    title: 'Check you are connected',
    when: 'First',
    body: [
      'On the PC that runs GSPro or Muni Golf, open thelooper.golf in Chrome or Edge. The Companion chip at the top right should be green. If you play GSPro, the home page also says GSPro connected.',
      'If the chip says Get the companion, click it and run the installer. It takes a minute and you only do it once.',
    ],
    link: { href: '/looper', label: 'Home page' },
  },
  {
    title: 'Try Live Caddie with your starting bag',
    when: 'Today',
    body: [
      'You do not need any practice data first. Your starting bag (three carries and your handicap) is enough for Looper to caddie a round.',
      'In GSPro, pick a course that is already loaded and match the tees and pins. In Muni Golf, just start your round: Looper takes the tees and pins from Muni.',
      'Play a few holes. Looper follows each shot and tells you the club and the line. This is the quickest way to get a feel for it.',
    ],
    link: { href: '/round-setup', label: 'Start a Round' },
  },
  {
    title: 'Build your real numbers on the range',
    when: 'This week',
    body: [
      'Open the range in GSPro or Muni Golf and choose Practice Range on the Looper home page. Every swing is captured: carry, total, spin, and how the ball moves.',
      'This is the foundation of The Looper. Each club replaces its starting guess with your own numbers after about five good swings, and the caddie gets sharper with every session.',
    ],
    link: { href: '/bag', label: 'Your bag' },
  },
  {
    title: 'Look back at your rounds',
    when: 'After each round',
    body: [
      'Every round you play in GSPro is recorded while the Companion is running, whether Live Caddie was on or not. Muni Golf rounds come over when you open your rounds on the Muni PC.',
      'The Rounds page shows the score, strokes gained by part of the game, a map of each hole, and your best and worst shots.',
    ],
    link: { href: '/rounds', label: 'Rounds' },
  },
  {
    title: 'Find where you lose strokes',
    when: 'After a few rounds',
    body: [
      'Your game adds your rounds together and ranks what costs you the most: tee shots, each approach distance, the rough, the sand and putting.',
      'The Putting page goes further and splits your putting into read, start line and pace. Play with auto putt off so your own putts count.',
    ],
    link: { href: '/game', label: 'Your game' },
  },
]

export const FAQ_SECTIONS: readonly FaqSection[] = [
  {
    id: 'start',
    title: 'The basics',
    items: [
      {
        q: 'What is The Looper?',
        a: [
          'A caddie for GSPro and Muni Golf. It sits beside your sim, follows your round, and tells you which club to hit and where to aim.',
          'The advice is built from your own shots, so it knows how far and how straight you really hit each club.',
        ],
        link: { href: '/tour', label: 'Take the two-minute tour' },
      },
      {
        q: 'What do I need?',
        a: ['Three things, all on the PC that runs your sim:'],
        steps: [
          'GSPro (the regular release) or Muni Golf (experimental).',
          'Chrome or Microsoft Edge, with thelooper.golf open.',
          'The Looper Companion, a small free Windows app.',
        ],
      },
      {
        q: 'Can I use it on a Mac, phone or tablet?',
        a: [
          'You can sign in anywhere to look at your bag and past rounds.',
          'Live Caddie has to run on the PC with GSPro or Muni Golf, because that is where the round is happening.',
        ],
      },
      {
        q: 'Does it work with the GSPro beta?',
        a: ['Not yet. The beta stores shots differently, so Live Caddie only follows the regular GSPro release for now.'],
      },
      {
        q: 'Does it work with Muni Golf?',
        a: ['Yes, as an experiment. You need Looper Companion 1.3.0 or newer, and two things on Muni’s screen: the lie box and the minimap.'],
        link: { href: '#muni', label: 'Set up Muni Golf' },
      },
    ],
  },
  {
    id: 'companion',
    title: 'The Looper Companion',
    items: [
      {
        q: 'What is the Companion and why do I need it?',
        a: [
          'A small Windows app that lets this site see your GSPro or Muni Golf round and set the aim for you.',
          'It runs quietly in the background and starts with Windows. It only talks to thelooper.golf.',
        ],
      },
      {
        q: 'How do I install it?',
        a: ['On the PC that runs GSPro or Muni Golf (it is the same app for both):'],
        steps: [
          'Download LooperCompanionSetup.exe from the Looper home page and run it.',
          'If your browser asks, choose Keep.',
          'If Windows shows a blue “Windows protected your PC” box, click More info, then Run anyway.',
          'When the browser asks to allow local network access for thelooper.golf, click Allow.',
        ],
      },
      {
        q: 'Why does Windows warn me about it?',
        a: ['The Companion is new and not yet signed with a paid Microsoft certificate, so Windows shows its standard warning for unfamiliar apps. More info, then Run anyway, installs it.'],
      },
      {
        q: 'How do I know it is working?',
        a: ['Look for the green dot and version number in the upper right of the site. No green dot means the Companion is not running or the browser was not allowed to reach it.'],
      },
      {
        q: 'Does Looper upload my GSPro course files?',
        a: ['No. GSPro course files stay on your PC and are never uploaded.'],
      },
    ],
  },
  {
    id: 'live',
    title: 'Live Caddie',
    items: [
      {
        q: 'How do I start a round?',
        a: [
          'GSPro: open the course in GSPro, then on the site choose Start a Round, pick the same course and tees, and press Start Round. Live Caddie follows along from the first tee.',
          'Muni Golf: choose Start a Round, tap Muni Golf, press Open Live Caddie, and start your round in Muni. There are no tees or pins to match.',
        ],
        link: { href: '/round-setup', label: 'Start a Round' },
      },
      {
        q: 'Can we play together on one sim?',
        a: [
          'Yes, up to eight players at the same sim. Online play is not supported. It’s experimental, so tell us if it shows the wrong player.',
          'On Start a Round, add everyone under Who’s playing, in the same order as in GSPro. Looper follows whose turn it is.',
          'Someone with their own Looper account scans a code with their phone once. After that they get picks from their own bag, and their shots save to their account. Anyone else is a guest: Looper waits while they play.',
        ],
        link: { href: '/round-setup', label: 'Start a Round' },
      },
      {
        q: 'Can I practice on the course?',
        a: [
          'Yes, beside GSPro. It’s experimental. On the front page, under Practice, choose On course, then pick the course you have open in GSPro’s On Course Practice.',
          'The ball goes back to the same spot after each shot, as GSPro does. When you drop it somewhere new, Looper reads the new yardage off GSPro’s screen. If it doesn’t, press Refresh or say “Looper, refresh”.',
          'Practice shots never go to Rounds. The clubs you lock in still count toward your bag.',
        ],
        link: { href: '/round-setup?practice=1', label: 'On-course practice' },
      },
      {
        q: 'What does arming a club do?',
        a: [
          'Arming tells Looper which club you are about to hit. With the Companion running, Looper then moves the aim in GSPro or Muni Golf to the line shown on the map.',
          'Press Clear to disarm.',
        ],
      },
      {
        q: 'Can Looper aim for me without arming?',
        a: ['Yes. Open Settings from your account name and look for Aim for me.'],
        table: {
          head: ['Choice', 'What it does'],
          rows: [
            ['When I lock in a club', 'Looper aims when you arm. This is how it starts out.'],
            ['Every shot', 'Looper locks in its pick and aims it as soon as it has one. Tap another club to change it.'],
            ['Never', 'Arming still tells Looper your club. You aim yourself.'],
          ],
        },
        link: { href: '/settings?from=%2Ffaq', label: 'Settings' },
      },
      {
        q: 'What are the Aim line buttons on the map?',
        a: ['Three lines for the club you are looking at. Tap one to see its numbers and aim there; tap Best to go back to Looper’s line.'],
        table: {
          head: ['Button', 'What it is'],
          rows: [
            ['Best', 'The line with the lowest expected score.'],
            ['2nd best', 'The next-best line that is at least 6 yards away from Best.'],
            ['Safest', 'The line with the least water and out of bounds, then the least serious trouble. Shown only when it is clearly safer than Best.'],
          ],
        },
      },
      {
        q: 'Live Caddie is not following my round. What do I do?',
        a: [
          'Refresh the page first. If it still sits on the wrong hole, press Start Round again for the course you are playing. In Muni Golf, check Muni’s round has started.',
          'If GSPro and Muni Golf are both open, pick the one you are playing in the drop-down at the top of Live Caddie.',
          'If it keeps happening, open Details on the Live Caddie page and send us a screenshot.',
        ],
      },
    ],
  },
  {
    id: 'muni',
    title: 'Muni Golf',
    tag: 'Experimental',
    note: 'Looper works beside Muni Golf the way it does beside GSPro. It is newer, so expect a few rough edges.',
    items: [
      {
        q: 'How do I set up Looper with Muni Golf?',
        a: ['On the PC that runs Muni:'],
        steps: [
          'Install the Looper Companion, version 1.3.0 or newer. It is the same app GSPro players use.',
          'In Muni, keep the lie box and the minimap on screen, and turn Auto Putt off so your own putts count.',
          'Open thelooper.golf, choose Start a Round and tap Muni Golf.',
          'Press Open Live Caddie, then start your round in Muni. Looper picks up the course, tees, pins and wind.',
        ],
        link: { href: '/round-setup', label: 'Start a Round' },
      },
      {
        q: 'What has to be showing on Muni’s screen?',
        a: ['Looper reads these off Muni’s own window. Keep them in the main game window, not on a second screen.'],
        table: {
          head: ['Keep on screen', 'What Looper uses it for'],
          rows: [
            ['Lie box', 'The slope under your ball (SIDEHILL and SLOPE). Any spot, size or color is fine. Without it, Looper uses the slope from its own map, which can be off.'],
            ['Minimap', 'Aiming for you, and the yards to the front and back of the green. Without it, you aim by hand.'],
            ['Wind', 'The wind speed right now. Leave it at the top middle, where Muni puts it. Without it, Looper uses the wind your round was set up with.'],
          ],
        },
      },
      {
        q: 'What works beside Muni Golf?',
        a: ['Nearly everything GSPro players have.'],
        table: {
          head: ['Part of Looper', 'Beside Muni Golf'],
          rows: [
            ['Live Caddie', 'Yes: club, line, wedges, chips and putts.'],
            ['Aiming for you', 'Yes. Looper clicks Muni’s minimap when you arm.'],
            ['Voice commands', 'Yes, with Muni’s own keys.'],
            ['Practice Range', 'Yes. Pick your club in Looper before you hit.'],
            ['Rounds, Your game, Putting', 'Yes. Filter by GSPro or Muni Golf once you have both.'],
            ['On Course Practice', 'Not yet. It works beside GSPro.'],
          ],
        },
      },
      {
        q: 'Which courses can I play?',
        a: [
          'Any course Looper has fully mapped. Start a Round lists them when Muni Golf is picked.',
          'Once your round has started in Muni, that page says Ready or Not loaded. If it says Not loaded, press Load it. It takes about 10 minutes, once, and then the course is there for everyone.',
        ],
        link: { href: '/load-course', label: 'Load a course' },
      },
      {
        q: 'Why does it say to aim by hand?',
        a: [
          'Looper only clicks when it is sure of what it sees on Muni’s minimap. If the map is hidden, still moving or hard to read, it leaves the aim to you. Say “Looper, retry” or press Arm again to have another go.',
          'After it aims, glance at Muni’s red aim dot to check it.',
        ],
      },
      {
        q: 'Does Muni Golf use my GSPro numbers?',
        a: [
          'Each sim gets its own bag, because the ball does not fly the same in both. If you play both, your bag has a GSPro / Muni Golf switch.',
          'Until a club has 5 swings in Muni, Looper borrows its GSPro numbers. Arm the club you hit in Looper: the club set in Muni is not used.',
        ],
        link: { href: '/bag', label: 'Your bag' },
      },
      {
        q: 'What is still rough?',
        a: [
          'Muni’s ball flight and rollout are still being tuned, so short-game distances may be off.',
          'If something looks wrong, email us a screenshot of Muni and Live Caddie together.',
        ],
      },
    ],
  },
  {
    id: 'voice',
    title: 'Voice commands',
    tag: 'Experimental',
    note: 'Talk to Looper in GSPro or Muni Golf. Turn on Voice at the top of Live Caddie, then say a wake word followed by a command. You can also say the wake word, pause, and give the command within five seconds. The Voice button turns light green when it hears the wake word. Needs Companion 1.3.0.',
    items: [
      {
        q: 'What are the wake words?',
        a: ['Every command starts with one of these. They all do the same thing.'],
        table: { head: ['Say', 'Also works'], rows: [['Looper', 'Caddie']] },
      },
      {
        q: 'What can I say?',
        a: ['The first column is the plain way to say it. The second shows other wordings that do the same thing. Small words like “give me the” or “please” are ignored.'],
        table: {
          head: ['Say', 'Also works'],
          rows: [
            ['Looper, lock seven', 'lock the seven iron · lock in the seven iron · three wood · arm three wood. Any club in your bag. A number alone works when only one club in your bag has it. Lock and arm do the same thing.'],
            ['Looper, lock it in', 'lock it · lock · arm it · send it. Arms the club and line on screen.'],
            ['Looper, lock your pick', 'your call · your pick · the play. Arms Looper\u2019s recommended club.'],
            ['Looper, clear', 'cancel · never mind · stop. Lets go of the club; the aim stays.'],
            ['Looper, reset aim', 'reset · disarm · disarm club · default aim. Lets go of the club and puts the sim\u2019s own aim line back. Needs Companion 1.4.0.'],
            ['Looper, retry', 'try again · aim again. Aims again for what is on screen.'],
            ['Looper, pitch', 'bump and run · chip · flop · show me the pitch shot. Inside 40 yards: shows that chip. “Arm the pitch” aims it.'],
            ['Looper, standard', 'runner · flighted · high · the stock shot. From 40 yards to your shortest club: shows that wedge flight. “Arm the standard” aims it.'],
            ['Looper, arm second best', 'arm best · arm safest · arm the safe line. Arms that aim line for the club on screen.'],
            ['Looper, second best', 'best · safest · safe line. Shows that line without arming it.'],
            ['Looper, aim left five', 'five left · left five yards · move it left five. Moves from the current line to the nearest one Looper has numbers for, then aims there.'],
            ['Looper, a little right', 'right · aim right. Moves 3 yards and aims.'],
            ['Looper, center it', 'aim center · your line. Aims back on Looper\u2019s line.'],
            ['Looper, club up', 'more club · one more club · up a club. Arms the next longer club.'],
            ['Looper, club down', 'less club · down a club. Arms the next shorter club.'],
            ['Looper, perfect', 'felt perfect · pure. Practice Range: tags your last shot. “Looper, mishit” (or bad shot) keeps it but leaves it out of the club’s numbers. “Looper, delete” removes it; “Looper, undo delete” brings it back. Say a club, like “Looper, lob wedge”, to switch. Needs Companion 1.4.0.'],
            ['Looper, refresh', 'refresh yards · refresh distance · update. On-course practice: reads the yardage again after you drop the ball somewhere new. In a round it refreshes the wind. Needs Companion 1.4.0.'],
            ['Looper, refresh wind', 'update wind · new wind · fix the wind · check the wind. GSPro only.'],
            ['Looper, show details', 'detailed view · full view. The full card.'],
            ['Looper, simple', 'simple view · hide details. Just the club, the number and the odds.'],
            ['Looper, practice shots', 'ninety five · risk tail. Turns that layer on the shot map on or off.'],
            ['Looper, diagnostics', 'The Details panel at the top of the page.'],
          ],
        },
      },
      {
        q: 'Which GSPro screens can I open by voice?',
        a: ['These press GSPro\u2019s own hotkeys. Looper brings GSPro to the front first, so it cannot be minimized.'],
        table: {
          head: ['Say', 'Also works'],
          rows: [
            ['Looper, flyover', 'overview · hole overview'],
            ['Looper, end flyover', 'cancel · stop · kill · escape · skip flyover'],
            ['Looper, scorecard', 'card · score'],
            ['Looper, green grid', 'grid'],
            ['Looper, heat map', ''],
            ['Looper, shot cam', 'shot camera'],
            ['Looper, pin', 'flag · pin indicator'],
            ['Looper, putt mode', 'putting mode'],
            ['Looper, hide', 'hide screen'],
            ['Looper, tee left', 'tee right. Moves the ball on the tee box.'],
            ['Looper, rangefinder', 'range finder'],
            ['Looper, green dots', 'dots'],
            ['Looper, aim camera', 'aim view · landing view · camera. Each time: aim point, hole, ball.'],
            ['Looper, ball camera', 'ball view · camera ball'],
            ['Looper, mulligan', 'Then say “Looper, confirm” (or yes · do it).'],
            ['Looper, next hole', 'previous hole · last hole · go to ball. On Course Practice only. Next and previous hole need “Looper, confirm”.'],
          ],
        },
      },
      {
        q: 'Which Muni Golf screens can I open by voice?',
        a: ['These press Muni\u2019s own keys. Looper brings Muni to the front first, so it cannot be minimized.'],
        table: {
          head: ['Say', 'Also works'],
          rows: [
            ['Looper, flyover', 'overview · hole overview'],
            ['Looper, skip flyover', 'end flyover · stop flyover'],
            ['Looper, fast forward', 'speed up · hurry up. Speeds up the ball flight or the flyover.'],
            ['Looper, scorecard', 'card · score'],
            ['Looper, heat map', 'The green heat map.'],
            ['Looper, aim view', 'landing view · aim camera · camera'],
            ['Looper, ball view', 'ball camera · camera ball'],
            ['Looper, shot preview', ''],
            ['Looper, replay', ''],
            ['Looper, zoom', ''],
            ['Looper, putt mode', 'putting mode. Takes out the putter.'],
            ['Looper, hide', 'hide screen. Hides Muni\u2019s display. Say it again to bring it back, because Looper needs the lie box and minimap.'],
            ['Looper, tee left', 'tee right. Moves the ball on the tee box.'],
            ['Looper, move tee', 'tee move. Then use the arrow keys.'],
            ['Looper, free camera', 'free cam · drone. Say it again to go back.'],
            ['Looper, game club up', 'Changes the club in Muni, not in Looper.'],
            ['Looper, game club down', ''],
            ['Looper, next player', 'skip player'],
            ['Looper, previous player', 'last player'],
            ['Looper, mulligan', 'Then say “Looper, confirm” (or yes · do it).'],
            ['Looper, next hole', 'Then say “Looper, confirm”.'],
          ],
        },
      },
      {
        q: 'Can Looper talk to me?',
        id: 'voice-out',
        a: [
          'Yes, as an experiment. It is off until you turn it on. Looper says its pick once, when it is your shot, and covers chips and putts too.',
          'You choose the voice (American, English commentator, Scottish or Northern English), just the facts or cheeky, how fast it talks and how much it explains.',
          'It needs Companion 1.4.0 or newer. Each voice downloads once, about 60 MB, the first time you use it.',
        ],
        link: { href: '/settings?from=%2Ffaq', label: 'Settings' },
      },
      {
        q: 'Is my voice recorded?',
        a: ['No. Your speech is understood on your own PC, and no audio is saved or sent anywhere. The microphone is only open while Live Caddie is open with Voice on. When a command does not land, the words Looper thought it heard are saved to your account so we can make it better.'],
      },
      {
        q: 'It did not hear me, or heard the wrong thing.',
        a: [
          'The Voice button flashes red when it heard a wake word but could not make out a command. Open Details to see what it heard.',
          'It only listens for clubs that are in your bag, so a club you do not carry will never be picked.',
        ],
      },
    ],
  },
  {
    id: 'putting',
    title: 'Putting',
    items: [
      {
        q: 'Which putts does the Putting page count?',
        a: [
          'Putts of 5 ft and longer that you stroked yourself. Gimmes are left out, and so are rounds played with auto putt on.',
          'Sim gimme circles are usually 5 or 6 ft, so there is nothing to study inside that.',
        ],
        link: { href: '/game/putting', label: 'Putting' },
      },
      {
        q: 'What are Read, Pace and Line?',
        a: ['Every putt is split into three skills.'],
        table: {
          head: ['Skill', 'What it means'],
          rows: [
            ['Read', 'Where you placed your aim. Did you play the right amount of break?'],
            ['Line', 'Whether the ball started where you aimed, from the launch monitor\u2019s start direction.'],
            ['Pace', 'Distance. Right pace would finish about 1 ft past the hole.'],
          ],
        },
      },
      {
        q: 'How does it decide what a miss cost?',
        a: [
          'Each missed putt is replayed with one thing put right: the read, the pace, or the start line. Each skill is credited with the strokes its fix would have saved, and the three add up to your strokes gained putting against the tour benchmark.',
          'Each skill also shows a typical miss and a lean: which way it goes, when it clearly goes one way. Averages are not used, because a putt left short and a putt run past would cancel out and look fine.',
        ],
      },
      {
        q: 'Why does it say the numbers are early?',
        a: [
          'Read is judged at the right pace, about a foot past the hole. A putt hit too hard breaks less and one left short breaks more, so that part of a miss counts as Pace, not Read. This needs your aim and the roll of the ball, which Looper records from 18 November on; older putts use where the ball finished, with the start-line error taken out. Break size (minor, medium, big) arrives once enough putts carry them.',
          'A round has only 20 to 30 real putts, so numbers from one or two rounds move a lot.',
        ],
      },
      {
        q: 'What do holed, left a gimme and missed mean?',
        a: ['Holed went in. Left a gimme missed, but finished close enough that the next putt was given. Missed left another putt you had to hit.'],
      },
    ],
  },
  {
    id: 'courses',
    title: 'Courses',
    items: [
      {
        q: 'My course is not in the list.',
        a: ['Ask for it on the Load a course page, and it is added to the list once it has loaded.'],
        link: { href: '/courses', label: 'Load a course' },
      },
      {
        q: "Looper can't find my GSPro courses, or says a course I have isn't installed.",
        a: [
          "Looper looks for your courses beside GSPro and in GSPro's usual folders on every drive. If you keep them in a folder of your own on another drive, it may not find them.",
          'To point Looper at them: in Windows search, type "environment variables" and open "Edit environment variables for your account". Add a new variable named LOOPER_GSPRO_COURSES_DIR, and set its value to the full path of your courses folder (for example D:\\Golf\\Courses). Then quit and reopen the Looper Companion.',
        ],
      },
    ],
  },
  {
    id: 'your-data',
    title: 'Your data and AI',
    items: [
      {
        q: 'Can I use my Looper data with Claude, Gemini or ChatGPT?',
        a: [
          'Yes with Claude and Gemini, on your own plan (Claude’s free plan works). Connect The Looper once and your assistant can read every round, shot, putt, range swing, your bag and every caddie pick, then answer questions and chart anything. It is read-only and you can turn it off any time.',
          'ChatGPT can’t connect on personal plans yet. The Your data page says why and has a prompt that walks you through setup in Claude or Gemini.',
        ],
        link: { href: '/data', label: 'Your data' },
      },
    ],
  },
  {
    id: 'account',
    title: 'Account',
    items: [
      {
        q: 'I never got the email to confirm my account.',
        a: ['Check your spam folder, then use Resend on the “Check your email” screen. If it still does not arrive, get in touch and we will turn the account on for you.'],
      },
    ],
  },
]
