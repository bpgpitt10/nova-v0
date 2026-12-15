import { useCallback, useEffect, useState } from 'react'
import { getSupabaseClient } from '../cloud/supabaseClient'
import looperLogoWhite from '../assets/LooperLogo.webp'
import './FaqPage.css'
import './YourDataPage.css'

/**
 * Your data, live (11 Dec 2026). A player makes a personal key here and gives it to their own AI
 * assistant (as a connector) or their own page (the web API). The key reads their data only and
 * can't change anything (supabase/migrations/20261211_data_api.sql).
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
  ['rounds', 'one row per round: course, when, shots, hole scores, round settings, and whether it counts.'],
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
   If I have to add it myself, walk me through it for the app I'm using (in Claude: Settings, Connectors, Add custom connector, paste the address). Tools: looper_guide, looper_summary, looper_bag, looper_data.
2. Web requests. If you can fetch URLs or run code, use plain GET requests that return JSON:
   ${origin}/api/data?kind=summary&key=${k}
   (or send the key as a header instead: "Authorization: Bearer ${k}")
   kind is one of: summary, bag, range_sessions, range_shots, rounds, course_shots, putts, caddie_records.
   Filters: since, until (ISO times), round, course, club, type, counts (true or false), limit (up to 2000, default 500), offset.
   Lists return { rows, total, limit, offset, more }, newest first. Keep paging with offset while more is true.
3. Neither. Tell me plainly you can't reach the web from here, and give me the exact links to open so I can paste the results back to you, starting with the summary link above.

BEFORE YOU ANALYZE
- Read the guide first: ${origin}/api/data (no key needed), or the looper_guide tool. It explains the columns and the traps. The big ones: distance_to_pin_yards is the distance left AFTER the shot; a hole's score is its highest hole_shot; a gimme is its own row and counts as a stroke; use actual_club, else inferred_club; gspro_round_id -1 is the practice range, not a round.
- Only use what counts. Some rounds are testing or a hole or two then quit. Every round has "counts" (true or false, the same as I see in Looper; if I marked a round as counting or not, that wins), and every course shot and putt has "round_counts". For scores, strokes gained and anything about my game, ask with counts=true and tell me you did. Use everything only if I ask.
- Then get the summary so you know how much data there is, how much of it counts, and which courses.
- Pull only what a question needs, and say how many shots or rounds an answer is based on. Small samples should be called small.

WHAT I WANT
Start by reading the guide and my summary, then tell me in a few plain sentences what you can see (how many rounds, range swings, which courses, date range) and suggest three things worth looking at. After that, answer my questions. If I ask for a chart or dashboard, build it from the live data so it can be refreshed.`
}

const ASK = [
  'Where am I losing the most strokes?',
  'How far do I really hit each club on the course, against my range numbers?',
  'When I ignore the caddie off the tee, how do I score?',
  'Chart my putts by length: how many do I make?',
]

export default function YourDataPage() {
  const [keys, setKeys] = useState<KeyRow[] | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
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

  return (
    <main className="faq-page">
      <div className="faq-shell your-data">
        <header className="faq-header">
          <a aria-label="Go to Looper home" href="/looper"><img alt="The Looper" src={looperLogoWhite} /></a>
          <div>
            <h1>Your data</h1>
            <p>Every swing, round, putt and caddie pick, live, for your own AI assistant or your own charts.</p>
          </div>
        </header>

        {/* Sign-in (15 Dec 2026): no key to copy. The assistant opens a Looper page to allow it. */}
        <section className="your-data-card">
          <h2>Quickest: sign in from your assistant</h2>
          <p>Add this address as a connector, and your assistant asks you to sign in to The Looper. No key needed.</p>
          <div className="your-data-fresh">
            <code>https://thelooper.golf/api/mcp</code>
            <button onClick={() => copy('signin', 'https://thelooper.golf/api/mcp')} type="button">{copied === 'signin' ? 'Copied' : 'Copy address'}</button>
          </div>
          <ul>
            <li><strong>Claude</strong> (free plans too): Settings, then Connectors, then Add custom connector.</li>
            <li><strong>Gemini</strong> (personal Google account): Settings, then Connected Apps, then Add a custom app.</li>
            <li><strong>ChatGPT</strong>: not yet. It only allows this on Business plans for now.</li>
          </ul>
          <p className="your-data-dim">Prefer a key, or using something else? The steps below work everywhere.</p>
        </section>

        <section className="your-data-card">
          <h2>1. Make a key</h2>
          <p>A key reads your data only. It can&rsquo;t change anything, and you can turn it off any time.</p>
          <div className="your-data-row">
            <input aria-label="Name for this key" maxLength={60} onChange={(event) => setLabel(event.target.value)} placeholder="Name it (optional): Claude, my dashboard…" value={label} />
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
        </section>

        <section className="your-data-card">
          <h2>2. The easy way: hand this to your AI</h2>
          <p>Copy this and paste it into Claude, ChatGPT or whatever you use. It tells the assistant what your data is, how to reach it, and how to walk you through anything it needs from you.{fresh ? ' Your new key is already in it.' : ' Make a key first and it is filled in for you.'}</p>
          <button disabled={!fresh} onClick={() => fresh && copy('prompt', assistantPrompt(origin, fresh))} type="button">{!fresh ? 'Make a key first' : copied === 'prompt' ? 'Copied' : 'Copy the instructions'}</button>
          <details className="your-data-prompt">
            <summary>See what it says</summary>
            <pre>{assistantPrompt(origin, fresh ? `${fresh.slice(0, 11)}…(your key)` : null)}</pre>
          </details>
        </section>

        <section className="your-data-card">
          <h2>3. Or connect it yourself</h2>
          <p>In Claude (web or desktop): Settings, Connectors, Add custom connector. Name it The Looper and paste this address:</p>
          <div className={fresh ? 'your-data-fresh' : 'your-data-fresh is-waiting'}>
            <code>{connectorUrl}</code>
            <button disabled={!fresh} onClick={() => fresh && copy('url', connectorUrl)} type="button">{!fresh ? 'Make a key first' : copied === 'url' ? 'Copied' : 'Copy address'}</button>
          </div>
          <p>Then just ask. A few to start with:</p>
          <ul>{ASK.map((line) => <li key={line}>{line}</li>)}</ul>
          <p className="your-data-dim">Any assistant that can add a custom connector (MCP) works the same way.</p>
        </section>

        <section className="your-data-card">
          <h2>4. Or build on it</h2>
          <p>A plain web API with the same data, for a chart, a spreadsheet or your own page:</p>
          <pre>{apiExample}</pre>
          <button disabled={!fresh} onClick={() => fresh && copy('api', apiExample)} type="button">{!fresh ? 'Make a key first' : copied === 'api' ? 'Copied' : 'Copy the example'}</button>
          <details className="your-data-prompt">
            <summary>What each kind holds</summary>
            <ul>{KIND_NOTES.map(([kind, note]) => <li key={kind}><code>{kind}</code>: {note}</li>)}</ul>
            <p className="your-data-dim">The full guide, with the traps to avoid, is what <a href={`${origin}/api/data`} rel="noreferrer" target="_blank">{origin}/api/data</a> returns with no key.</p>
          </details>
        </section>

        <section className="your-data-card">
          <h2>Your keys</h2>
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
        </section>
      </div>
    </main>
  )
}
