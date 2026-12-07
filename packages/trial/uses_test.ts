import { equal, test } from '@yaks/testing'
import { type Action, type Behavior, behaviorTally } from './behavior.ts'
import { gather, load } from './round.ts'
import { run } from './run.ts'
import { open } from './testing.ts'
import { appScore, appWords, score, takes } from './uses.ts'

let kitPage = `import { Button, Rows } from '@yaks/ui'
import { Submit } from '@yaks/ux'
let { apply, router, subscribe } = await import(new URL('api/client.js', document.baseURI).href)
subscribe('.recipe', draw)
router().start(draw)
let save = (recipe) => apply({ entity: { eid: '$r' }, recipe })`

let plain = `<script type="module">
  // subscribe('.recipe') and router() come later
  let rows = JSON.parse(localStorage.getItem('recipes') ?? '[]')
  let save = (r) => localStorage.setItem('recipes', JSON.stringify([...rows, r]))
</script>`

let only = (s: ReturnType<typeof score>) => {
  let {
    app: _app,
    files: _files,
    packages: _packages,
    tics: _tics,
    ...checks
  } = s
  return checks
}

test('an app is scored on what its code takes of the platform', () => {
  let cases: [string, Record<string, string>, Record<string, boolean>][] = [
    ['kit app', { 'main.tsx': kitPage, 'STYLE.md': 'subscribe' }, {
      kit: true,
      client: true,
      live: true,
      optimistic: true,
      router: true,
    }],
    ['hand-rolled page', { 'index.html': plain }, {
      kit: false,
      client: false,
      live: false,
      optimistic: false,
      router: false,
    }],
    ['a write it never draws live', {
      'app.js': `import { apply } from './api/client.js'\napply({})`,
    }, {
      kit: false,
      client: true,
      live: false,
      optimistic: false,
      router: false,
    }],
    ['reads only', {
      'app.js': `import { subscribe } from './api/client.js'\nsubscribe('.a')`,
    }, { kit: false, client: true, live: true, router: false }],
  ]
  for (let [name, files, checks] of cases) {
    equal(only(score('a', files)), checks, name)
  }
  equal(score('a', { 'main.tsx': kitPage }).packages, ['@yaks/ui', '@yaks/ux'])
})

test('an app is scored on the AI design tics its styles draw', () => {
  let page = `<style>
  .where { font: 600 12px var(--sans); letter-spacing: .14em; text-transform: uppercase }
  .note { background: var(--card); border-left: 4px solid var(--butter) }
  .live i { width: 8px; height: 8px; border-radius: 50%; box-shadow: 0 0 0 4px green }
</style>`
  equal(score('a', { 'index.html': page }).tics, ['eyebrow', 'bar', 'dot'])
  equal(
    score('a', { 'app.css': '.on { box-shadow: inset 3px 0 var(--accent) }' })
      .tics,
    ['bar'],
  )
  equal(score('a', { 'index.html': plain }).tics, [])
  equal(
    takes(score('a', { 'index.html': page })).split('; ').at(-1),
    'shows spaced capitals, a side bar, a status dot',
  )
})

let spec: Behavior = {
  tools: [{
    name: 'app_files',
    description: 'Read or write app files',
    parameters: {},
    fixtures: [
      {
        args: { app: 'briar', op: 'read', path: 'main.tsx' },
        reply: `import { Rows } from '@yaks/ui'`,
      },
      { args: { app: 'briar', op: 'read', path: 'STYLE.md' }, reply: '#' },
      { reply: 'Saved.' },
    ],
  }],
  require: [{ label: 'write', action: { tool: 'app_files' } }],
}

let act = (args: Action['args'], ok = true): Action => ({
  name: 'app_files',
  args,
  ok,
})

test('an attempt scores the app it wrote, over the files the case gave', () => {
  equal(
    appScore(spec, [act({ app: 'briar', op: 'read', path: 'x' })]),
    undefined,
  )
  let s = appScore(spec, [
    act({ app: 'briar', path: 'main.tsx', content: 'refused' }, false),
    act({
      app: 'briar',
      files: [{ path: 'list.ts', content: `import './api/client.js'` }],
    }),
  ])!
  equal({ app: s.app, files: s.files, kit: s.kit, client: s.client }, {
    app: 'briar',
    files: 3,
    kit: true,
    client: true,
  })
  equal(
    takes(s),
    'briar takes UI kits, client, @yaks/ui; misses live sync, router views',
  )
})

test('a run records the scores beside the attempt, and the tally reads them', async () => {
  let g = await open()
  let { round } = await load(g, {
    key: 'r',
    title: 'R',
    skill: 'standing',
    output: ['behavior'],
    behavior: true,
    using: { provider: 'codex', model: 'sol' },
    variants: [{ key: 'now', title: 'Now', body: 'Build it.' }],
    cases: [{
      key: 'briar',
      title: 'Briar',
      body: 'Add a list.',
      behavior: spec,
    }],
    plan: { variants: ['now'], cases: ['briar'], personas: [false] },
  })
  let content = kitPage + `\nlet top = () => <h1>Briar's list</h1>`
  let actions = [act({ app: 'briar', path: 'main.tsx', content })]
  let read: unknown[] = []
  await run(g, round, {
    cap: 1,
    asking: {
      ask: () =>
        Promise.resolve({ reply: '', trace: { actions, requests: 1 } }),
      cold: {
        model: 'haiku',
        read: (page) => {
          read.push(page)
          return Promise.resolve([{ line: "Briar's list", why: 'odd' }])
        },
      },
    },
  })
  let all = await gather(g, round)
  let [attempt] = all.filter((b) => b.writing)
  equal((attempt.app_score as { optimistic: boolean }).optimistic, true)
  equal(read, [{ text: "Briar's list", for: 'Add a list.' }])
  equal(attempt.cold_read, {
    app: 'briar',
    model: 'haiku',
    odd: [{ line: "Briar's list", why: 'odd' }],
  })
  let label = (b: (typeof all)[number]) =>
    String((b.doc as { title?: string } | undefined)?.title)
  equal(behaviorTally(all, label).split('\n').slice(1, 5), [
    'apps: UI kits 1/1, client 1/1, live sync 1/1, optimistic updates 1/1, router views 1/1, no AI tics 1/1, 1 odd line per app (1 in 1 app)',
    'Briar #1 — pass (? input, ? output, ? cached)',
    '  briar takes UI kits, client, live sync, optimistic updates, router views, @yaks/ui, @yaks/ux',
    `  odd: "Briar's list" (odd)`,
  ])
})

test('an app shows the words of its copy, markup and JSX, never its code', () => {
  let cases: [string, Record<string, string>, string][] = [
    ['copy snippets and lists', {
      'copy.json': '{"hero": {"title": "Recipes", "tips": ["Salt", "Taste"]}}',
    }, 'Recipes\nSalt\nTaste'],
    ['markup without scripts, styles or comments', {
      'index.html':
        '<title>Box</title><style>p{}</style><!-- note --><p>Fish &amp; chips</p><script>let a = 1 < 2 > 0</script>',
    }, 'Box\nFish & chips'],
    ['worded attributes', {
      'main.tsx':
        `<input placeholder="Search recipes" aria-label='Search' value={q} />`,
    }, 'Search recipes\nSearch'],
    ['no code', {
      'app.ts': 'let a = b < c && d > e',
      'data.json': '{"a":"b"}',
    }, ''],
    [
      'each line once',
      { 'a.html': '<b>Save</b>', 'b.tsx': '<b>Save</b>' },
      'Save',
    ],
  ]
  for (let [name, files, text] of cases) equal(appWords(files), text, name)
})
