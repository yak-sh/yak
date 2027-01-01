import { querySearch } from '@yaks/query'
// The desk and the body of a persona's and a skill's Full page over a small
// graph, mounted through the inspector contract browse uses: every persona and
// skill on the desk, found by what is typed; a persona opened beside it, its
// Full page in the middle; every document it contains and reads, typed into
// where it shows on a click, with nothing on it to drag; a new document
// written into a list; and a skill's instructions.
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { act as flush } from '@yaks/react/testing'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { equal, lend, ok, test } from '@yaks/testing'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { and } from '@yaks/query'
import { define, resolve } from '@yaks/render'
import { client } from '@yaks/client'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { memoryDoc } from '@yaks/memory/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { heldDrafts, type Host as UxHost, Ux } from '@yaks/ux'
import { docs as uxDocs } from '@yaks/ux/vocab'
import {
  all,
  type Answer,
  type Asks,
  type Bundle,
  type Io,
  type View,
} from '@yaks/inspect'
import { personaDoc } from './comp.ts'
import { inspectViews } from './inspect.ts'
import { FINDING } from './desk.ts'
import { voice } from './voice.ts'
import { served, wear } from './worn.ts'
import { renderSkill } from './skill-text.ts'
import { draftAt } from './printed-page.ts'

// What a persona's page reads of @yaks/trial, which depends on this package:
// a proposal's `variant`, and the behaviors a part `shapes`, as trial
// declares them.
let trialish = {
  $id: 'urn:uuid:ea9c19e2-5172-4542-a283-2aec314b6f5b',
  $vocabulary: {
    'https://yak.sh/vocab/core': true,
    'https://yak.sh/vocab/edge': true,
  },
  title: 'trial',
  $defs: {
    topic: { component: true, type: 'object', kind: true, prefix: 'Q' },
    variant: {
      $id: 'urn:uuid:83b9db92-d33b-46a8-a618-0477a6cb48e2',
      component: true,
      type: 'object',
      properties: {
        body: {
          $id: 'urn:uuid:d956903e-75a0-4a57-aef5-0682c1cc7765',
          type: 'string',
        },
        sets: {
          $id: 'urn:uuid:72eff389-ad19-43ca-ac97-04df163472ec',
          type: 'array',
          items: { type: 'object' },
        },
      },
    },
    behavior: {
      $id: 'urn:uuid:7c7fbd85-8a03-4bad-8ec7-df4fcc156b10',
      component: true,
      type: 'object',
      properties: {},
    },
    shapes: {
      $id: 'urn:uuid:5af1984e-830d-403a-abbd-ab64e35a820e',
      component: true,
      type: 'object',
      edge: 'shapes',
      properties: {},
    },
  },
} as unknown as VocabDoc

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  edgeDoc,
  docDoc,
  taskDoc,
  projectDoc,
  toolsDoc,
  memoryDoc,
  personaDoc,
  trialish,
], [kernelKeywords, edgeKeywords])

let doc = (eid: string, title: string, more: Bundle = { entity: { eid } }) => ({
  ...more,
  entity: { eid },
  doc: { title, body: `What ${title} says.` },
})
let memory = (eid: string, title: string, scope?: string) =>
  doc(eid, title, {
    entity: { eid },
    memory: scope ? { scope } : {},
    created: { at: `2026-10-0${eid.length}T00:00:00Z` },
  })
let signal = [
  '## What to keep',
  '',
  'Keep **the signal** and [read the guide](/guide).',
  '',
  '> Listen first.',
  '',
  '```ts',
  'say("hello")',
  '```',
].join('\n')
let topic = (num: number, title: string, body: string) => ({
  entity: { eid: `abc123def${num}`, prefix: 'Q', num },
  doc: { title, body },
  topic: {},
})
let seed = [
  { entity: { eid: 'tasks' }, project: {}, doc: { title: 'Task Graph' } },
  doc('common', 'tasks-v2 common persona', {
    entity: { eid: 'common' },
    persona: { home: 'tasks' },
  }),
  doc('fleet', 'fleet base', { entity: { eid: 'fleet' }, persona: {} }),
  doc('testing', 'testing', {
    entity: { eid: 'testing' },
    skill: { invoke: 'both' },
    content: { body: 'Run **only** what your change could break.' },
  }),
  doc('ui', 'ui-building', {
    entity: { eid: 'ui' },
    skill: {},
    content: { body: 'Build with the kit.' },
  }),
  {
    ...memory('m1', 'signal over noise', 'tasks'),
    doc: { title: 'signal over noise', body: signal },
    feedback: { by: 'jeff' },
  },
  topic(1, 'Stack', 'A **bundle** of plugins.'),
  topic(2, 'Plugin', 'A package.'),
  link('common', 'contains', 'abc123def1'),
  link('abc123def1', 'requires', 'abc123def2'),
  { entity: { eid: 'jeff' }, person: {}, doc: { title: 'Jeff' } },
  // a correction m1 was the fact for, the behavior it shapes, and an edit
  // proposed to m22
  { entity: { eid: 'c1' }, miss: { entry: 'e1', needed: 'm1' } },
  { entity: { eid: 'asks' }, behavior: {}, doc: { title: 'Every ask done' } },
  link('m1', 'shapes', 'asks'),
  {
    entity: { eid: 'edit' },
    doc: { title: 'Edit map' },
    variant: {
      body: 'the persona as it would be',
      sets: [{ entity: { eid: 'm22' }, doc: { body: 'A shorter map.' } }],
    },
    proposed: {},
  },
  memory('m22', 'map', 'tasks'),
  memory('m333', 'one idea', 'tasks'),
  memory('m4444', 'not linked', 'tasks'),
  { entity: { eid: 'grep' }, tool: { name: 'grep' } },
  link('common', 'contains', 'm22'),
  link('common', 'contains', 'm1', 1),
  link('common', 'contains', 'fleet'),
  link('common', 'contains', 'grep'),
  link('common', 'reads', 'm333'),
  link('common', 'reads', 'm22'),
]
let fresh = () => {
  let at = ram(vocab)
  at.tx((tx) => tx.patch(seed))
  return at
}
let store = fresh()

let asked = (q: string): Answer =>
  q.endsWith('&.count')
    ? { rows: [], count: store.read(q.slice(0, -7)).length, ready: true }
    : { rows: store.read(q), ready: true }
let title = (e?: Bundle) => String((e?.doc as { title?: string })?.title ?? '')
// The host's own faces: a tile for anything and a conversation; and Full, as
// browse draws it, its title over its body, saying whether it drew its chat.
let face = (view: string, tag: string): View => ({
  view,
  match: and(),
  Render: ({ e }) => h('span', { [`data-${tag}`]: e.entity.eid }, title(e)),
})
let registry = define<View>([
  ...inspectViews,
  ...all,
  face('Tile', 'tile'),
  face('Conversation', 'chat'),
  {
    view: 'Full',
    match: and(),
    Render: ({ e, io, ctx }) =>
      h(
        'div',
        { 'data-full': e.entity.eid, 'data-beside': String(ctx.chat) },
        h('h1', {}, title(e)),
        io.show(e, 'Full.Body'),
      ),
  },
])

// The page's own graph, as browse keeps it: where a typed value's `Edit`
// state lives.
type Page = ReturnType<typeof client>
let page = (): Page =>
  client(loadVocab([...uxDocs]), [], { vault: false, wireVault: false })

let host = (
  front: Page,
  wrote: Bundle[][] = [],
  redraw = () => {},
): Io => {
  let answers = (asks: Asks) =>
    Object.fromEntries(
      Object.entries(asks).map((
        [key, ask],
      ) => [key, asked(typeof ask == 'string' ? ask : ask.query)]),
    )
  let io: Io = {
    vocab,
    ask: answers,
    get: (id) => store.get([id])[0],
    show: (e, view, ctx = {}) => {
      let r = resolve(registry, e, view, vocab)
      return r
        ? h(r.Render, { e, got: answers(r.asks?.(e, io, ctx) ?? {}), io, ctx })
        : null
    },
    can: (e, view) => !!resolve(registry, e, view, vocab),
    state: (eid) => front.ent(eid),
    set: (bs) => {
      front.mutate(bs)
      redraw()
    },
    apply: (bs) => {
      wrote.push(bs)
    },
    edits: true,
    link: (id) => `/${id}`,
    find: (q) => `/${querySearch(q)}`,
    go: () => {},
    id: (e) => e.entity.eid,
    kind: () => 'persona',
    name: (id) => title(store.get([id])[0]) || id,
    when: (at) => at,
  }
  return io
}
let typing = (said: string, front: Page) => {
  let drafts = heldDrafts()
  drafts.type(FINDING, said)
  return { vocab, write: () => {}, front, drafts } as unknown as UxHost
}
let tree = (
  eid: string,
  view: string,
  said: string,
  front: Page,
  io: Io,
  ux = typing(said, front),
) =>
  h(
    Ux,
    { host: ux },
    h('main', {}, io.show(store.get([eid])[0] ?? { entity: { eid } }, view)),
  )
let drawn = (eid: string, view: string, said = '') => {
  let front = page()
  try {
    return parseHTML(
      renderToString(tree(eid, view, said, front, host(front))),
    ).document.querySelector('main')!
  } finally {
    front.close()
  }
}

let shelf = (page: Element, heading: string) =>
  [...page.querySelectorAll(`[data-shelf="${heading}"] [data-given]`)]
    .map((n) => n.getAttribute('data-given'))
let part = (page: Element, heading: string) =>
  page.querySelector(`[data-section="${heading}"]`)
let carried = (page: Element, heading: string) =>
  [...part(page, heading)?.querySelectorAll('[data-carried]') ?? []]
    .map((n) => n.getAttribute('data-carried'))

let desk = drawn('context', 'Context.Page')
let found = drawn('context', 'Context.Page', 'BUILD')
let none = drawn('context', 'Context.Page', 'zzz')
let opened = drawn('common', 'Context')
let body = drawn('common', 'Full.Body')
let skill = drawn('testing', 'Context')

// A view mounted on a page, as a browser mounts it: its effects run, and
// `act` presses on it once what it asked for has come.
let settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((go) => setTimeout(go, 0))
}
let mounted = async (
  eid: string,
  view: string,
  act: (root: Element, ux: UxHost) => unknown = () => {},
  wrote: Bundle[][] = [],
) => {
  let { document } = parseHTML('<html><body><main></main></body></html>')
  let back = lend('document', document)
  let root = document.querySelector('main')!
  let front = page()
  let ux = typing('', front)
  // The inspector's own state is drawn again as it is written, as a host
  // that reads it reactively draws it.
  let draw = (): void => render(tree(eid, view, '', front, io, ux), root)
  let io = host(front, wrote, draw)
  try {
    await flush(draw)
    await settle()
    let did = await act(root, ux)
    await settle()
    return { html: root.innerHTML, did }
  } finally {
    render(null, root)
    back()
    front.close()
  }
}
let press = (root: Element, el: Element | null) =>
  el?.dispatchEvent(
    new (root.ownerDocument!.defaultView!.Event)('click', { bubbles: true }),
  )
let source = (html: string) =>
  parseHTML(`<main>${html}</main>`).document
    .querySelector('[data-markdown] pre')?.textContent
let personaMd = source((await mounted('common', 'Markdown')).html)
let skillMd = source((await mounted('testing', 'Markdown')).html)
let shown = parseHTML(
  `<main>${(await mounted('common', 'Context')).html}</main>`,
).document.querySelector('main')!
let said = voice(vocab)((await wear(store, vocab)('common'))!)

// A persona's lists, read from a store: the far ends of each, in the order
// an agent reads them.
let lists = (at = store) =>
  Object.fromEntries(
    ['contains', 'reads'].map((rel) => [
      rel,
      at.read(`.edge.from=common&.${rel}&*`).toSorted(served)
        .map((b) => (b.edge as { to: string }).to),
    ]),
  )

// A click on a carried document's title, then on its body: each is typed
// into where it stands.
let clicked = (await mounted('common', 'Full.Body', async (root) => {
  let doc = () => root.querySelector('[data-carried="m22"]')!
  let typed = (at: string) =>
    !!doc().querySelector(`${at} .Edit`)?.hasAttribute('contenteditable')
  let before = { title: typed('.Doc_Title'), body: typed('[data-words]') }
  press(root, doc().querySelector('.Doc_Title'))
  await settle()
  let title = typed('.Doc_Title')
  press(root, doc().querySelector('[data-words]'))
  await settle()
  return {
    before,
    title,
    body: typed('[data-words]'),
    drags: root.querySelectorAll('[data-section] [draggable="true"]').length,
  }
})).did

// + new document under Contains: what it writes, and its title open.
let writing = await (async () => {
  let wrote: Bundle[][] = []
  let { did } = await mounted('common', 'Full.Body', async (root) => {
    press(root, root.querySelector('[data-write="contains"]'))
    await settle()
    return wrote[0]
  }, wrote)
  let batch = did as Bundle[]
  let after = fresh()
  after.tx((tx) => tx.patch(batch))
  return { made: batch[0].entity.eid, doc: batch[0], lists: lists(after) }
})()

test('the desk lists every persona and skill by title, each with its cover', () => {
  equal(shelf(desk, 'Personas'), ['fleet', 'common'])
  equal(shelf(desk, 'Skills'), ['testing', 'ui'])
  ok(desk.textContent?.includes('for Task Graph'))
  ok(desk.textContent?.includes('What ui-building says.'))
  ok(desk.querySelector('.Head_Facts')?.textContent?.includes('2 skills'))
})

test('what is typed finds a persona or a skill by its words', () => {
  equal(shelf(found, 'Skills'), ['ui'])
  equal(shelf(found, 'Personas'), [])
  ok(none.textContent?.includes('none fits “zzz”'))
})

test('a persona opens beside the desk, lit, as it is printed, its try-out beside', () => {
  let lit = opened.querySelector('[data-given="common"] > .Tile')
  equal(lit?.getAttribute('aria-current'), 'page')
  ok(opened.querySelector('[data-printed="common"]'))
  equal(opened.querySelector('[data-full]'), null)
  ok(opened.querySelector('[data-chat="common"]'))
  ok(opened.textContent?.includes('Works for Task Graph'))
})

test("a persona's page shows each document it contains and reads, title and body, in the order an agent is given them", () => {
  equal(carried(body, 'Contains'), ['m1', 'abc123def1', 'fleet', 'm22'])
  equal(carried(body, 'Reads'), ['m22', 'm333'])
  let doc = part(body, 'Contains')?.querySelector('[data-carried="m1"]')
  ok(doc?.textContent?.includes('signal over noise'))
  ok(doc?.textContent?.includes('Keep the signal'))
})

test('a click types into a carried document where it shows, and nothing on it drags', () => {
  equal(clicked, {
    before: { title: false, body: false },
    title: true,
    body: true,
    drags: 0,
  })
})

test('a new document is written into the list after the others, its title open for typing', () => {
  equal(writing.doc, {
    entity: { eid: writing.made },
    doc: { title: '', body: '' },
  })
  equal(writing.lists.contains, [
    'm1',
    'abc123def1',
    'fleet',
    'grep',
    'm22',
    writing.made,
  ])
})

test('a skill opens at the desk on its description and instructions', () => {
  ok(skill.querySelector('[data-body="testing"]'))
  ok(skill.textContent?.includes('What testing says.'))
  let said = part(skill, 'Instructions')?.querySelector('strong')
  equal(said?.textContent, 'only')
})

test("a persona's Markdown view is the whole text an agent wearing it is given", () => {
  equal(personaMd, said)
  let at = (words: string) => said.indexOf(words)
  ok(at(signal) < at('What fleet base says.'))
  ok(at('What fleet base says.') < at('## Reads'))
})

test("a skill's Markdown view is its SKILL.md", () => {
  let [b] = store.get(['testing'])
  equal(
    skillMd,
    renderSkill({ doc: b.doc, skill: b.skill, content: b.content }),
  )
})

test('the persona page renders Markdown while Reads still show only their titles', () => {
  let part = shown.querySelector('[data-part="m1"]')!
  equal(part.querySelector('h2')?.textContent, 'What to keep')
  equal(part.querySelector('strong')?.textContent, 'the signal')
  equal(part.querySelector('a[href="/guide"]')?.textContent, 'read the guide')
  equal(part.querySelector('blockquote p')?.textContent, 'Listen first.')
  equal(part.querySelector('pre code')?.textContent?.trim(), 'say("hello")')
  equal(
    shown.querySelector('[data-read="m333"]')?.textContent,
    '- #m333 one idea',
  )
  equal(shown.querySelector('[data-peek]'), null)
})

test('the glossary renders as a nested list with links to the topics', () => {
  let glossary = shown.querySelector('[data-part="topics"]')!
  equal(
    glossary.querySelector('ul > li > a[href="/abc123def1"]')?.textContent,
    'Stack',
  )
  equal(
    glossary.querySelector('ul > li > ul > li > a[href="/abc123def2"]')
      ?.textContent,
    'Plugin',
  )
  equal(glossary.querySelector('li strong')?.textContent, 'bundle')
})

let switched = (await mounted('common', 'Context', async (root) => {
  let toggle = () => press(root, root.querySelector('[data-persona-source]'))
  toggle()
  await settle()
  let text = root.querySelector('[data-persona-text]')?.textContent
  toggle()
  await settle()
  return { text, rendered: !!root.querySelector('[data-part="m1"] h2') }
})).did

test('the persona page toggles between rendered Markdown and the exact source agents receive', () => {
  equal(switched, { text: said, rendered: true })
})

test("each part's margin says what it costs, whose words they are and the corrections that needed it", () => {
  let margin = (eid: string) =>
    shown.querySelector(`[data-part="${eid}"] .Printed_Margin`)!
  let cost = Number(margin('m1').querySelector('[data-cost]')!
    .getAttribute('data-cost'))
  equal(
    cost,
    Math.ceil(
      said.split('\n\n---\n\n').find((text) => text.endsWith(signal))!.length /
        4,
    ),
  )
  ok(margin('m1').textContent?.includes('Jeff’s correction'))
  ok(
    margin('m1').querySelector('[data-holds="m1"]')?.textContent
      ?.includes('1 correction needed it'),
  )
  ok(margin('common').textContent?.includes('its own words'))
  equal(margin('common').querySelector('[data-remove]'), null)
})

test('a proposal waits under the part it would replace, as a diff, and the bar marks it', () => {
  let p = shown.querySelector('[data-part="m22"]')!
  ok(p.classList.contains('Printed_Part-pending'))
  ok(
    p.querySelector('[data-proposal="edit"] .Diff_Line-added')?.textContent
      ?.includes('A shorter map.'),
  )
  ok(shown.querySelector('.Shares_Share-pending[href="#part-m22"]'))
  ok(
    shown.querySelector('[data-facts]')?.textContent?.includes(
      '1 proposal waiting',
    ),
  )
})

test('a persona and a skill are typed into where they stand, with no edit view', () => {
  for (let page of [body, skill]) {
    equal(page.querySelectorAll('[data-body] [aria-pressed]').length, 0)
    equal(page.querySelectorAll('[data-body] select').length, 0)
    ok(page.querySelector('[data-body] [data-words="doc.body"].Body-typed'))
  }
  ok(
    skill.querySelector(
      '[data-section="Instructions"] [data-words="content.body"]',
    ),
  )
})

// Edit on a part, words typed over it, Save: a proposal, never a write to
// what the persona says; Remove proposes it with no words; Withdraw deletes
// a proposal; a Read pressed opens what it names, marked as not given.
let proposed = await (async () => {
  let wrote: Bundle[][] = []
  let { did } = await mounted('common', 'Context', async (root, ux) => {
    press(root, root.querySelector('[data-edit="m1"]'))
    await settle()
    let field = (root.querySelector('[data-editing="m1"] textarea') as
      | HTMLTextAreaElement
      | null)?.value
    ux.drafts.type(draftAt('common', 'm1'), 'Signal, shorter.')
    await settle()
    press(root, root.querySelector('[data-save="m1"]'))
    await settle()
    press(root, root.querySelector('[data-remove="fleet"]'))
    press(root, root.querySelector('[data-withdraw="edit"]'))
    press(root, root.querySelector('[data-read="m333"]'))
    await settle()
    return {
      field,
      closed: !root.querySelector('[data-editing]'),
      draft: ux.drafts.text(draftAt('common', 'm1')),
      peek: root.querySelector('[data-peek="m333"]')?.textContent ?? '',
    }
  }, wrote)
  return {
    ...did as { field: string; closed: boolean; draft: string; peek: string },
    wrote,
  }
})()

test('an edit saves as a proposal: the persona as it would be printed, and what adopting it sets', async () => {
  let [[made]] = proposed.wrote
  let worn = (await wear(store, vocab)('common'))!
  let m1 = worn.contains.find((b) => b.entity.eid == 'm1')!
  let then = voice(vocab)({
    ...worn,
    contains: worn.contains.map((b) =>
      b == m1
        ? { ...b, doc: { ...b.doc as object, body: 'Signal, shorter.' } }
        : b
    ),
  })
  equal(made.variant, {
    body: then,
    sets: [{ entity: { eid: 'm1' }, doc: { body: 'Signal, shorter.' } }],
  })
  equal(made.proposed, {})
  equal([proposed.field, proposed.closed, proposed.draft], [signal, true, ''])
  equal(said.includes('Signal, shorter.'), false)
})

test('Remove proposes taking contains off the edge that says the part, and Withdraw deletes a proposal', () => {
  let [, [remove], withdraw] = proposed.wrote
  let [edge] = store.read('.edge.from=common&.edge.to=fleet&.contains')
  equal((remove.variant as { sets: unknown }).sets, [
    { entity: { eid: edge.entity.eid }, contains: null },
  ])
  ok(!String((remove.variant as { body: string }).body).includes('fleet base'))
  equal(withdraw, [{ entity: { eid: 'edit' }, $delete: true }])
})

test('a Read opens what it names, marked as not given', () => {
  ok(String(proposed.peek).startsWith('Not given'))
  ok(String(proposed.peek).includes('What one idea says.'))
})
