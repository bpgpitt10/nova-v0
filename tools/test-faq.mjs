// The FAQ promises only what works: every "Looper, …" in its voice tables is run through the
// companion's own parser, and the Muni table is checked against Muni's keys (Brian, 23 Dec).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const helpers = fileURLToPath(new URL('../helpers', import.meta.url))
const parseAll = (phrases) => JSON.parse(execFileSync('python3', ['-c',
  'import sys, json; sys.path.insert(0, sys.argv[1]); import looper_voice as v; print(json.dumps([v.parse_command("looper " + p) for p in json.loads(sys.stdin.read())]))',
  helpers], { input: JSON.stringify(phrases), encoding: 'utf8' }))

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } })
try {
  const { FAQ_SECTIONS, GETTING_STARTED, WHATS_NEW } = await server.ssrLoadModule('/src/lib/faqContent.ts')
  const { MUNI_KEYS, MUNI_ONLY_KEYS } = await server.ssrLoadModule('/src/liveCaddie/voiceCommands.ts')
  const voice = FAQ_SECTIONS.find((section) => section.id === 'voice')
  const table = (q) => {
    const item = voice.items.find((candidate) => candidate.q === q)
    assert.ok(item?.table, q)
    // "Also works" lists wordings between dots; a sentence after a full stop is a note.
    return item.table.rows.map(([say, also]) => {
      const main = say.replace(/^Looper, /, '')
      const noteOnly = /^[A-Z]/.test(also)
      const others = noteOnly || !also ? [] : also.split('. ')[0].replace(/\.$/, '').split(' · ')
      return { main, phrases: [main, ...others.map((w) => (/^(cancel|stop|kill|escape|skip)$/.test(w) && main === 'end flyover' ? `${w} flyover` : w))] }
    })
  }
  const check = (rows, allowed) => {
    const flat = rows.flatMap((row) => row.phrases)
    const parsed = parseAll(flat)
    flat.forEach((phrase, i) => {
      assert.ok(parsed[i], `"Looper, ${phrase}" is in the FAQ but the companion doesn't know it`)
      allowed(parsed[i], phrase)
    })
    return parsed
  }
  check(table('What can I say?'), () => {})
  check(table('Which GSPro screens can I open by voice?'), (command, phrase) => {
    if (command.action === 'gspro') assert.ok(!MUNI_ONLY_KEYS.has(command.key), `${phrase}: GSPro has no key for that`)
  })
  const muni = check(table('Which Muni Golf screens can I open by voice?'), (command, phrase) => {
    assert.ok(command.action === 'gspro' && MUNI_KEYS.has(command.key), `${phrase}: Muni Golf has no key for that`)
  })
  // Everything Muni can do is listed (its aim reset is "reset aim", in the first table).
  assert.deepEqual([...MUNI_KEYS].filter((key) => key !== 'aimreset' && !muni.some((command) => command.key === key)), [])

  // Links inside the page land on something.
  const ids = new Set(['whats-new', 'start-here', 'contact', ...FAQ_SECTIONS.flatMap((s) => [s.id, ...s.items.map((i) => i.id).filter(Boolean)])])
  const links = [...WHATS_NEW.items, ...GETTING_STARTED, ...FAQ_SECTIONS.flatMap((s) => s.items)].map((i) => i.link?.href).filter((h) => h?.startsWith('#'))
  for (const href of links) assert.ok(ids.has(href.slice(1)), `${href} goes nowhere`)
  assert.ok(links.includes('#muni'))
  // What Muni needs on screen is said.
  const muniText = JSON.stringify(FAQ_SECTIONS.find((s) => s.id === 'muni'))
  for (const word of ['Lie box', 'Minimap', 'Auto Putt off', '1.3.0']) assert.ok(muniText.includes(word), word)
  console.log('faq: ok')
} finally { await server.close() }
