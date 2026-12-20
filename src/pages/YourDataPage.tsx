import { useCallback, useEffect, useRef, useState } from 'react'
import { getSupabaseClient } from '../cloud/supabaseClient'
import looperLogoWhite from '../assets/LooperLogo.webp'
import './FaqPage.css'
import './YourDataPage.css'

/**
 * Your data, live (11 Dec 2026). Since 15 Dec the main way in is signing in from the player's own
 * Claude or Gemini (a custom connector at /api/mcp, OAuth through Supabase): no key, read-only, on
 * their own plan. Each assistant gets its own steps and a setup prompt that walks the player
 * through them (Brian, 15 Dec). ChatGPT can't add it on personal plans yet, said plainly at the
 * bottom. Keys stay for anything else and for people building their own charts or pages
 * (supabase/migrations/20261211_data_api.sql).
 */
type KeyRow = { id: string; key_hint: string; label: string | null; created_at: string; last_used_at: string | null; revoked_at: string | null }

/**
 * The all-in-one prompt (Brian, 11 Dec): paste it into any AI assistant and it can work out the
 * rest, including telling the player how to get a key or add a connector if it needs one.
 */
const KIND_NOTES: readonly (readonly [string, string])[] = [
  ['summary', 'counts, date range and courses. Start here.'],
  ['bag', 'your clubs, your starting bag and your named shot variants.'],
  ['range_sessions, range_shots', 'practice range swings with full launch data (carry, total, offline, ball speed, launch, spin, club data).'],
  ['rounds', 'one row per round: course, par, score, strokes gained by category and by hole, round settings, and whether it counts.'],
  ['course_shots', 'every shot hit on a course, putts included: club, lie, distance left, launch data.'],
  ['putts', 'extra detail per putt: the read, start line and pace.'],
  ['caddie_records', "Live Caddie's history: what it saw, what it picked and what you hit."],
]

const assistantPrompt = (origin: string, key: string | null) => {
  const k = key ?? 'YOUR-KEY'
  return `You are helping me analyze my own golf simulator data from The Looper (thelooper.golf), a caddie app for GSPro. Everything below is read-only access to my data only.

MY KEY: ${key ?? 'I have not pasted one yet. If you need it, tell me to: 1) sign in at ' + origin + '/data, 2) press "Make a key", 3) copy the key and paste it to you. It is shown once.'}
Treat the key like a password: never repeat it back in full, and never put it anywhere public.

HOW TO REACH THE DATA (use the first one you can do)
1. Connector (MCP). If you support custom connectors / MCP servers, the address is:
   ${origin}/api/mcp?key=${k}
   If I have to add it myself, walk me through it for the app I'm using. Tools: looper_guide, looper_summary, looper_bag, looper_data.
2. Web requests. If you can fetch URLs or run code, use plain GET requests that return JSON:
   ${origin}/api/data?kind=summary&key=${k}
   (or send the key as a header instead: "Authorization: Bearer ${k}")
   kind is one of: summary, bag, range_sessions, range_shots, rounds, course_shots, putts, caddie_records.
   Filters: since, until (ISO times), round, course, club, type, counts (true or false), limit (up to 2000, default 500), offset.
   Lists return { rows, total, limit, offset, more }, newest first. Keep paging with offset while more is true.
3. Neither. Tell me plainly you can't reach the web from here, and give me the exact links to open so I can paste the results back to you, starting with the summary link above.

BEFORE YOU ANALYZE
- Read the guide first: ${origin}/api/data (no key needed), or the looper_guide tool. It explains the columns and the traps. The big ones: distance_to_pin_yards is the distance left AFTER the shot; use each round's own score and strokes_gained (from kind=rounds) rather than counting shots; trust a club only when club_source is "user"; gspro_round_id -1 is the practice range, not a round.
- Only use what counts. Some rounds are testing or a hole or two then quit. Every round has "counts" (true or false, the same as I see in Looper; if I marked a round as counting or not, that wins), and every course shot and putt has "round_counts". For scores, strokes gained and anything about my game, ask with counts=true and tell me you did. Use everything only if I ask.
- Then get the summary so you know how much data there is, how much of it counts, and which courses.
- Pull only what a question needs, and say how many shots or rounds an answer is based on. Small samples should be called small.

WHAT I WANT
Start by reading the guide and my summary, then tell me in a few plain sentences what you can see (how many rounds, range swings, which courses, date range) and suggest three things worth looking at. After that, answer my questions. If I ask for a chart or dashboard, build it from the live data so it can be refreshed.`
}

const CONNECTOR = 'https://thelooper.golf/api/mcp'

type Assistant = 'claude' | 'gemini'

const CLAUDE_STEPS: readonly string[] = [
  'On a computer, open claude.ai/customize/connectors (Claude on the web or the desktop app).',
  'Click + Add, then Add custom connector.',
  `Paste ${CONNECTOR}, name it The Looper, and click Continue.`,
  'Sign-in method: OAuth. If it asks how Claude identifies itself, pick Automatic registration (DCR). Then click Add.',
  'Click Connect next to The Looper. A Looper page opens: sign in with your Looper account and click Allow.',
  'Start a new chat, click + at the bottom left, open Connectors and turn on The Looper. It works in the Claude phone app too from then on.',
]

const GEMINI_STEPS: readonly string[] = [
  'On a computer, open gemini.google.com, signed in with a personal Google account (not a work or school one).',
  'Click Settings, then Connected Apps. Not there? Click Personal Intelligence first and look under Custom apps.',
  `Click Add a custom app, paste ${CONNECTOR}, accept the notice and connect.`,
  'Still no Custom apps? Settings, then Developer Mode (or go to gemini.google.com/devmode), then + Create new, and paste the same address.',
  'A Looper page opens: sign in with your Looper account and click Allow.',
  'Start a new chat and ask away. It works in the Gemini phone app too once it is connected.',
  'Neither Custom apps nor Developer Mode there? Google hasn\'t turned this on for every Google account yet, and a paid plan doesn\'t change it. Try another of your Google accounts: close every tab signed in to Google (or open a private window), sign in to gemini.google.com with the other account and look again. One player had it on his second account. Still nothing? Use Claude for now: its free plan works.',
]

const ONCE_CONNECTED = `ONCE IT IS CONNECTED
- Call looper_guide first and follow it: it explains every column and the traps.
- Then call looper_summary and tell me in a few plain sentences what you can see (rounds, range swings, courses, dates) and suggest three things worth looking at.
- For anything about my game, use only rounds that count (counts=true) and say so.
- Use each round's own score and strokes_gained from kind=rounds. Don't count shots or work strokes gained out yourself.
- Trust a club only when club_source is "user" (I armed it in Looper).
- Say how many rounds or shots each answer rests on, and call small samples small.`

const setupPrompt = (assistant: Assistant) => {
  const name = assistant === 'claude' ? 'Claude' : 'Gemini'
  const steps = assistant === 'claude' ? CLAUDE_STEPS : GEMINI_STEPS
  const notes = assistant === 'claude'
    ? '- Free Claude plans allow one custom connector. Paid plans allow more.\n- If Connect fails or loops, ask me for the exact words on the screen.'
    : '- Custom apps need Keep Activity turned on (Gemini Apps Activity) and English as Gemini\'s language.\n- Gemini adds custom apps only on the web on a computer. After that it works on the phone too.\n- If the sign-in step stalls, ask me for the exact words on the screen. Developer Mode shows the details.\n- Google hasn\'t turned custom apps on for every Google account yet, and a paid plan doesn\'t change it. If I can find neither Custom apps nor Developer Mode (gemini.google.com/devmode just opens a normal chat), have me try another of my Google accounts: close every tab signed in to Google (or open a private window), sign in to gemini.google.com with the other account, paste this prompt again and check Settings. If no account has it, say so plainly and suggest Claude, whose free plan works.'
  return `I want to connect my golf data from The Looper (thelooper.golf, a caddie app for golf simulators) to you, ${name}, so we can look at my game together.

Walk me through it ONE step at a time: give me a step, wait until I say done or ask a question, then give the next. Menus move around, so if my screen doesn't match a step, ask me what I see and help me find the right place.

WHAT WE ARE SETTING UP
A custom connector (MCP) at this address: ${CONNECTOR}
No key or password goes into ${name}. When it connects, a Looper page opens where I sign in with my Looper account and click Allow. It is read-only: you can read my rounds, shots, putts, range swings, bag and caddie picks, and change nothing. I can disconnect it any time.

THE STEPS IN ${name.toUpperCase()}
${steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}

GOOD TO KNOW
${notes}

${ONCE_CONNECTED}`
}

const ASK = [
  'Where am I losing the most strokes?',
  'What is my strokes gained by category over my last 10 rounds?',
  'How far do I really hit each club on the course, against my range numbers?',
  'When I ignore the caddie off the tee, how do I score?',
  'Chart my putts by length: how many do I make?',
  'Which holes cost me the most on the courses I play most?',
]

export default function YourDataPage() {
  const [keys, setKeys] = useState<KeyRow[] | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  // ChatGPT's "not yet" sits closed at the bottom; the line at the top opens it and goes there.
  const chatGptRef = useRef<HTMLDetailsElement>(null)
  const showChatGpt = () => {
    const box = chatGptRef.current
    if (!box) return
    box.open = true
    box.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  // Always the live site's address: preview builds sit behind a team sign-in, so an AI assistant
  // given a preview address got a login page, not data (14 Dec). Keys work the same on both.
  const origin = typeof window !== 'undefined' && /(^|\.)thelooper\.golf$|^localhost$|^127\.0\.0\.1$/.test(window.location.hostname)
    ? window.location.origin : 'https://thelooper.golf'

  const load = useCallback(async () => {
    try {
      const client = await getSupabaseClient()
      const { data, error } = await client.from<KeyRow>('data_api_keys')
        .select('id,key_hint,label,created_at,last_used_at,revoked_at')
        .order('created_at', { ascending: false })
      if (error) throw new Error(error.message)
      setKeys(((data ?? []) as KeyRow[]).filter((row) => !row.revoked_at))
    } catch {
      setKeys([])
      setNote('Could not load your keys. Try again in a moment.')
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const create = async () => {
    setBusy(true); setNote(null)
    try {
      const client = await getSupabaseClient()
      const { data, error } = await client.rpc<{ id: string; key: string }>('create_data_api_key', { p_label: label })
      if (error || !data?.key) throw new Error(error?.message ?? 'No key came back.')
      setFresh(data.key); setLabel('')
      await load()
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Could not make a key.')
    } finally { setBusy(false) }
  }
  const turnOff = async (id: string) => {
    setBusy(true); setNote(null)
    try {
      const client = await getSupabaseClient()
      const { error } = await client.rpc('revoke_data_api_key', { p_id: id })
      if (error) throw new Error(error.message)
      await load()
    } catch { setNote('Could not turn that key off. Try again.') } finally { setBusy(false) }
  }
  const copy = (what: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => { setCopied(what); window.setTimeout(() => setCopied(null), 1800) })
  }
  // Until a key is made, every step shows where it will go and nothing can be copied (Brian, 14 Dec).
  const connectorUrl = `${origin}/api/mcp?key=${fresh ?? 'YOUR-KEY'}`
  const apiExample = `GET ${origin}/api/data?kind=course_shots&since=2026-12-01
Authorization: Bearer ${fresh ?? 'YOUR-KEY'}

(or add &key=${fresh ?? 'YOUR-KEY'} to the address)`

  const liveKeys = keys?.length ?? 0

  return (
    <main className="faq-page your-data-page">
      <div className="faq-shell your-data">
        <header className="faq-header">
          <a aria-label="Go to Looper home" href="/looper"><img alt="The Looper" src={looperLogoWhite} /></a>
        </header>

        <section className="your-data-open">
          <span className="your-data-eyebrow">How it works</span>
          <h1 className="your-data-lead">Your golf data, inside <em>your own Claude or Gemini</em>.</h1>
          <p>Connect once, on your own plan (Claude&rsquo;s free plan works), and your assistant can read every round, shot, putt, range swing, your bag and every caddie pick.</p>
          <ul className="your-data-pills">
            <li>Read-only</li>
            <li>Only your data, after you click Allow</li>
            <li>Turn it off any time</li>
          </ul>
        </section>

        <section className="your-data-open">
          <span className="your-data-eyebrow">Ask it anything</span>
          <div className="your-data-asks">
            {ASK.map((line) => (
              <button className="your-data-ask" key={line} onClick={() => copy(`ask:${line}`, line)} title="Copy this question" type="button">
                <span>{line}</span>
                <small>{copied === `ask:${line}` ? 'Copied' : 'Copy'}</small>
              </button>
            ))}
          </div>
          <p className="your-data-builds">
            <span>Or have it build:</span>
            <span className="your-data-tag">A stats dashboard</span>
            <span className="your-data-tag">Putting chart</span>
            <span className="your-data-tag">Club distance tracker</span>
          </p>
          <p className="your-data-dim">Using ChatGPT? It can&rsquo;t connect yet. <button className="your-data-link" onClick={showChatGpt} type="button">Why not</button></p>
        </section>

        <section className="your-data-open">
          <span className="your-data-eyebrow">Get set up</span>
          <h2>Let your assistant walk you through it</h2>
          <ol className="your-data-steps">
            <li><b>1</b><span>Copy the setup prompt for your assistant.</span></li>
            <li><b>2</b><span>Paste it into a new chat in Claude or Gemini.</span></li>
            <li><b>3</b><span>Follow along. Stuck on a screen? Ask it right there. When a Looper page opens, sign in and click Allow.</span></li>
          </ol>
          <div className="your-data-row">
            <button onClick={() => copy('setup-claude', setupPrompt('claude'))} type="button">{copied === 'setup-claude' ? 'Copied' : 'Copy for Claude'}</button>
            <button onClick={() => copy('setup-gemini', setupPrompt('gemini'))} type="button">{copied === 'setup-gemini' ? 'Copied' : 'Copy for Gemini'}</button>
          </div>
          <details className="your-data-prompt">
            <summary>See what it says</summary>
            <pre>{setupPrompt('claude')}</pre>
          </details>
        </section>

        <h2 className="your-data-divider">Or set it up yourself</h2>

        <details className="your-data-card your-data-fold">
          <summary>Claude: step-by-step instructions</summary>
          <p>The address to add:</p>
          <div className="your-data-fresh">
            <code>{CONNECTOR}</code>
            <button onClick={() => copy('signin-claude', CONNECTOR)} type="button">{copied === 'signin-claude' ? 'Copied' : 'Copy address'}</button>
          </div>
          <ol>{CLAUDE_STEPS.map((step) => <li key={step}>{step}</li>)}</ol>
          <p className="your-data-dim">Free plans can add one custom connector.</p>
        </details>

        <details className="your-data-card your-data-fold">
          <summary>Gemini: step-by-step instructions</summary>
          <p>The address to add:</p>
          <div className="your-data-fresh">
            <code>{CONNECTOR}</code>
            <button onClick={() => copy('signin-gemini', CONNECTOR)} type="button">{copied === 'signin-gemini' ? 'Copied' : 'Copy address'}</button>
          </div>
          <ol>{GEMINI_STEPS.map((step) => <li key={step}>{step}</li>)}</ol>
          <p className="your-data-dim">Gemini needs a personal Google account in the US, Gemini Apps Activity turned on and English, and adds custom apps only on the web. Google is still turning it on account by account, so if one of your Google accounts doesn&rsquo;t have it, try another.</p>
        </details>

        <details className="your-data-card your-data-fold">
          <summary>Keys and the web API: other assistants, or building your own{liveKeys > 0 ? ` (${liveKeys} key${liveKeys === 1 ? '' : 's'} on)` : ''}</summary>
          <p className="your-data-dim">Not needed for Claude or Gemini. A key is for an assistant that can&rsquo;t sign in, or for your own charts, spreadsheets or pages.</p>

          <h3>Make a key</h3>
          <p>A key reads your data only. It can&rsquo;t change anything, and you can turn it off any time.</p>
          <div className="your-data-row">
            <input aria-label="Name for this key" maxLength={60} onChange={(event) => setLabel(event.target.value)} placeholder="Name it (optional): my dashboard…" value={label} />
            <button disabled={busy} onClick={() => void create()} type="button">Make a key</button>
          </div>
          {note ? <p className="your-data-note">{note}</p> : null}
          {fresh ? (
            <div className="your-data-fresh">
              <p><strong>Copy this now.</strong> It is shown once. Treat it like a password.</p>
              <code>{fresh}</code>
              <button onClick={() => copy('key', fresh)} type="button">{copied === 'key' ? 'Copied' : 'Copy key'}</button>
            </div>
          ) : null}

          <h3>Instructions for your assistant, key included</h3>
          <p>Tells the assistant what your data is, how to reach it, and what it needs from you.{fresh ? ' Your new key is already in it.' : ' Make a key first and it is filled in for you.'}</p>
          <button disabled={!fresh} onClick={() => fresh && copy('prompt', assistantPrompt(origin, fresh))} type="button">{!fresh ? 'Make a key first' : copied === 'prompt' ? 'Copied' : 'Copy the instructions'}</button>
          <details className="your-data-prompt">
            <summary>See what it says</summary>
            <pre>{assistantPrompt(origin, fresh ? `${fresh.slice(0, 11)}…(your key)` : null)}</pre>
          </details>

          <h3>Connector address with a key</h3>
          <p>For an assistant that takes a connector (MCP) address but can&rsquo;t sign in:</p>
          <div className={fresh ? 'your-data-fresh' : 'your-data-fresh is-waiting'}>
            <code>{connectorUrl}</code>
            <button disabled={!fresh} onClick={() => fresh && copy('url', connectorUrl)} type="button">{!fresh ? 'Make a key first' : copied === 'url' ? 'Copied' : 'Copy address'}</button>
          </div>

          <h3>Build on it</h3>
          <p>A plain web API with the same data, for a chart, a spreadsheet or your own page:</p>
          <pre>{apiExample}</pre>
          <button disabled={!fresh} onClick={() => fresh && copy('api', apiExample)} type="button">{!fresh ? 'Make a key first' : copied === 'api' ? 'Copied' : 'Copy the example'}</button>
          <details className="your-data-prompt">
            <summary>What each kind holds</summary>
            <ul>{KIND_NOTES.map(([kind, kindNote]) => <li key={kind}><code>{kind}</code>: {kindNote}</li>)}</ul>
            <p className="your-data-dim">The full guide, with the traps to avoid, is what <a href={`${origin}/api/data`} rel="noreferrer" target="_blank">{origin}/api/data</a> returns with no key.</p>
          </details>

          <h3>Your keys</h3>
          {keys == null ? <p className="your-data-dim">Loading…</p> : keys.length === 0 ? <p className="your-data-dim">No keys yet.</p> : (
            <ul className="your-data-keys">
              {keys.map((row) => (
                <li key={row.id}>
                  <span><strong>{row.label ?? 'Key'}</strong> ending {row.key_hint}</span>
                  <span className="your-data-dim">made {new Date(row.created_at).toLocaleDateString()}{row.last_used_at ? `, last used ${new Date(row.last_used_at).toLocaleDateString()}` : ', never used'}</span>
                  <button disabled={busy} onClick={() => void turnOff(row.id)} type="button">Turn off</button>
                </li>
              ))}
            </ul>
          )}
        </details>

        <details className="your-data-card your-data-fold your-data-not-yet" id="chatgpt" ref={chatGptRef}>
          <summary>ChatGPT: not yet</summary>
          <p>ChatGPT can&rsquo;t connect to The Looper right now, and it isn&rsquo;t something we can fix on our side yet.</p>
          <ul>
            <li>ChatGPT only lets you add your own connector on Business, Enterprise and Edu plans, not on personal ones.</li>
            <li>The old route for personal plans, custom GPTs, is being retired by OpenAI.</li>
            <li>The only other way in is a listing in ChatGPT&rsquo;s app directory, which goes through OpenAI&rsquo;s own review.</li>
          </ul>
          <p>We&rsquo;ll keep checking and add it here as soon as there&rsquo;s a way. Until then, Claude (free plan included) or Gemini gets you everything.</p>
        </details>
      </div>
    </main>
  )
}
