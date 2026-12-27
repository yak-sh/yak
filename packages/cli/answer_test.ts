import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertIsError,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge/vocab'
import { views as docViews } from '@yaks/doc/views'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { taskDoc } from '@yaks/task'
import { views as taskViews } from '@yaks/task/views'
import { toolsDoc } from '@yaks/tools'
import { views as toolViews } from '@yaks/tools/views'
import { loadVocab } from '@yaks/vocab'
import {
  define,
  prepared,
  type Registry,
  type Renderer,
  resolve,
} from '@yaks/render'
import type { Shown } from '@yaks/render/views'
import { graph, token } from '@yaks/graph'
import { parse, whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import {
  NONE,
  printed,
  referenced,
  registry,
  standing,
  terminal,
} from './answer.ts'
import { show } from './terminal.ts'

let vocab = loadVocab([kernelDoc, edgeDoc, docDoc, taskDoc, toolsDoc], [
  kernelKeywords,
  edgeKeywords,
])
let modules: Record<string, unknown> = {
  '@yaks/doc': { views: docViews },
  '@yaks/task': { views: taskViews },
  '@yaks/tools': { views: toolViews },
}
let views = await prepared(
  await registry(
    ['@yaks/doc', '@yaks/task'],
    (p) => Promise.resolve(modules[p] ?? null),
  ),
)
let said = (...answer: Record<string, unknown>[]) =>
  printed(views, vocab, answer as never)

let t9 = {
  entity: { eid: '11111111-1111-4111-8111-111111111111', num: 9, prefix: 'T' },
  doc: { title: 'Fix the bar' },
  task: {},
}
let t10 = {
  entity: { eid: '22222222-2222-4222-8222-222222222222', num: 10, prefix: 'T' },
  doc: { title: 'Ship it' },
  task: {},
  completed: {},
}

let dependency = '33333333-3333-4333-8333-333333333333'
// Keep the registrations stable, as a configured host does between answers.
let required = [true, false].map((declared) =>
  define([{
    view: 'Tile',
    match: parse('.task'),
    needs: () => declared ? [dependency] : [],
    render: <Node>(
      _b: unknown,
      h: import('@yaks/render').H<Node>,
      ctx: import('@yaks/render').RenderContext<Node>,
    ) => {
      let title =
        ((ctx as Shown<Node>).get!(dependency)!.doc as { title: string })
          .title
      return h('span', {}, title)
    },
  }])
)
let broken = define([{
  view: 'Tile',
  match: parse('.task'),
  render: () => {
    throw new Error('drawing failed')
  },
}])
// Prepare failed drawings once, like a host prepared before checking its output.
let failure = (views: Registry) =>
  show({ tui: false, out: () => {} }, views, vocab, [t9, t10]).then(
    () => undefined,
    (error: unknown) => error,
  )
let missing = await Promise.all(required.map(failure))
let drawingError = await failure(broken)
for (let [index, views] of required.entries()) {
  test(
    index == 0
      ? 'a drawing can require a reference, while missing data and drawing errors still fail'
      : 'a drawing can discover a required reference, while missing data still fails',
    async () => {
      let reads: string[][] = [], lines: string[] = []
      let c = { tui: false, out: (s: string) => lines.push(s) }
      await show(c, views, vocab, [t9, t10], {}, {
        lookup: (ids) => {
          reads.push(ids)
          return [{ entity: { eid: dependency }, doc: { title: 'Required' } }]
        },
        query: () => [],
      })
      assertEquals(reads, [[dependency]])
      assertEquals(lines, ['Required\nRequired'])
      assertIsError(missing[index], TypeError)
      if (index == 0) {
        assertIsError(drawingError, Error, 'drawing failed')
      }
    },
  )
}

test('a tool’s text prints as written, line for line', () => {
  let text = { entity: { eid: 'c' }, content: { body: 'one\ntwo\x1b[31m' } }
  assertEquals(said(text), 'one\ntwo[31m')
  assertEquals(said(text, text), 'one\ntwo[31m\none\ntwo[31m')
})

test('several entities are a line each; nothing is no lines', () => {
  assertEquals(said(t9, t10), 'T-9 Fix the bar open\nT-10 Ship it done')
  assertEquals(said(), '')
})

test('search hits show kind, title and marked excerpt even for one hit', async () => {
  let found = {
    entity: t9.entity,
    hit: {
      kind: 'task',
      title: 'Fix the bar',
      snippet: 'Find the \x01bar\x02 before it closes',
      source: 'text',
    },
  }
  let line = 'T-9 Fix the bar · task — Find the *bar* before it closes'
  assertEquals(said(found), line)
  let lines: string[] = []
  await show(
    { tui: false, out: (text) => lines.push(text) },
    views,
    vocab,
    [found] as never,
    {},
    {
      lookup: () => [],
      query: () => {
        throw new Error('unexpected query')
      },
    },
  )
  assertEquals(lines, [line])
})

test('a session search hit lists the entries that matched under it', () => {
  let session = {
    entity: {
      eid: '44444444-4444-4444-8444-444444444444',
      num: 12,
      prefix: 'S',
    },
    hit: {
      kind: 'session',
      title: 'Voice calls',
      snippet: '',
      source: 'text',
      parts: [{
        id: '33333333-3333-4333-8333-333333333333',
        speaker: 'input',
        snippet: '\x01agreed\x02',
      }],
    },
  }
  assertEquals(
    said(session),
    'S-12 Voice calls · session\n    #3333333333 input — *agreed*',
  )
})

test('search excerpts strip raw controls and compact multiple kinds', () => {
  let a = {
    entity: t9.entity,
    hit: {
      kind: 'task',
      title: 'Fix the bar',
      snippet: '\x1b[31m\x01bar\x02 and \x01baz\x02',
      source: 'both',
    },
  }
  let b = {
    entity: {
      eid: '33333333-3333-4333-8333-333333333333',
      num: 10,
      prefix: 'C',
    },
    hit: { kind: 'comment', snippet: 'Near\nthis idea', source: 'meaning' },
  }
  let lines = said(a, b)
  assertEquals(
    lines,
    'T-9 Fix the bar · task — [31m*bar* and *baz*\n' +
      'C-10 · comment (meaning) — Near this idea',
  )
  // deno-lint-ignore no-control-regex -- the line separator is the sole control.
  assert(!/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(lines))
})

test('an entity that moved prints the id it has where it went', () => {
  let moved = { host: 'yaks.app', space: 'jeff', app: 'recipes', num: 45 }
  assertStringIncludes(
    said({ entity: t9.entity, moved }),
    'T-45@yaks.app (jeff/recipes)',
  )
})

test('a lone entity is a line, and a page tool’s is shown whole', () => {
  assertEquals(said(t10), 'T-10 Ship it done')
  assertEquals(
    printed(views, vocab, [t10] as never, [], { links: [], comments: [] }),
    'task T-10 done\n\nShip it\n\nDetails\n\ntask: ✓\ncompleted: ✓',
  )
})

test('a reference prints as the id of the entity looked up for it', () => {
  let t11 = {
    entity: {
      eid: '33333333-3333-4333-8333-333333333333',
      num: 11,
      prefix: 'T',
    },
    task: {},
  }
  let done = { ...t10, completed: { by: t11.entity.eid } }
  assertEquals(referenced(vocab, [done as never]), [t11.entity.eid])
  let facts = (named: unknown[]) =>
    printed(views, vocab, [done as never], named as never, {
      links: [],
      comments: [],
    }).split('\n').pop()
  // Not looked up: its handle, which a shell reads as a comment from the `#`.
  assertEquals(facts([]), 'completed: by #3333333333')
  assertEquals(facts([t11]), 'completed: by T-11')
  let far = { _stores: { entity: 'yaks.app' } }
  assertEquals(facts([{ ...t11, ...far }]), 'completed: by T-11@yaks.app')
})

test('a number another host gave is shown with that host', () => {
  let far = {
    _stores: { doc: 'yaks.app', task: 'yaks.app', entity: 'yaks.app' },
  }
  assertEquals(
    said({ ...t9, ...far }, t10),
    'T-9@yaks.app Fix the bar open\nT-10 Ship it done',
  )
})

test('a held answer is drawn by a plugin’s terminal views first', async () => {
  let app = { view: 'Page', match: true as const, Render: () => null }
  let held = await terminal(
    ['@yaks/task'],
    (p) => Promise.resolve(modules[p] ?? null),
    (p) => Promise.resolve(p == '@yaks/task' ? { views: define([app]) } : null),
  )
  assertEquals(resolve(held, t9, 'Page', vocab), {
    ...app,
    namespace: { label: '@yaks/task' },
  })
  // A printed answer never reaches a component: it is not text.
  assertEquals(said(t9).includes('Fix the bar'), true)
})

// `from relation to`, as a stored link: the relation is the component beside
// `edge`.
let link = (from: string, relation: string, to: string) => ({
  entity: { eid: `${from.slice(0, 8)}-${relation}` },
  edge: { from, to },
  [relation]: {},
})

test('a lone entity’s page asks for its links and comments, and leaves bookkeeping out', async () => {
  let t9eid = t9.entity.eid, t10eid = t10.entity.eid
  let g = graph({ storage: ram(vocab), vocab })
  let edge = (from: string, relation: string, to: string) => ({
    entity: { eid: `$${relation}` },
    edge: { from, to },
    [relation]: {},
  })
  await g.apply([
    { entity: { eid: t9eid }, doc: t9.doc, task: {} },
    { entity: { eid: t10eid }, doc: t10.doc, task: {}, completed: {} },
    edge(t10eid, 'contains', t9eid),
    edge(t9eid, 'requires', t10eid),
    edge(t10eid, 'references', t9eid),
    {
      entity: { eid: '$c' },
      doc: { body: 'looks good' },
      comment: { target: t9eid },
    },
  ] as never)
  let lines: string[] = []
  await show(
    { tui: false, out: (line) => lines.push(line) },
    views,
    vocab,
    [t9] as never,
    {},
    { lookup: () => [t10] as never, query: (q) => g.read(whole(q)) },
    { readOnly: true, page: true },
  )
  let page = lines.join('\n').split('\n\nDetails')[0]
  let parts = page.split('\n\n')
  assertEquals(parts.slice(0, 2), ['task T-9 open', 'Fix the bar'])
  for (let group of ['contained by', 'requires']) {
    assertEquals(parts[parts.indexOf(group) + 1], '- T-10 Ship it done')
  }
  assert(!page.includes('references'), page)
  assertStringIncludes(page, '1 comment')
  assertStringIncludes(page, 'looks good')
})

test('a write’s answer is a line per entity as it now stands', async () => {
  let shown = async (answer: unknown[], readOnly: boolean) => {
    let lines: string[] = []
    await show(
      { tui: false, out: (line) => lines.push(line) },
      views,
      vocab,
      answer as never,
      {},
      { lookup: () => [t10] as never, query: () => [] },
      { readOnly },
    )
    return lines.join('\n')
  }
  let moved = { entity: { eid: t10.entity.eid }, completed: {} }
  assertEquals(await shown([moved], false), 'T-10 Ship it done')
  // Nothing stands under a tombstone's eid: the answer is drawn as it came.
  let gone = { entity: { eid: t9.entity.eid }, tombstone: {} }
  assertEquals(await shown([gone], false), await shown([gone], true))
})

test('a write’s words are drawn as said, never looked up as a row', async () => {
  let asked: string[][] = []
  let words = (b: unknown) =>
    show(
      { tui: false, out: () => {} },
      views,
      vocab,
      [b] as never,
      {},
      { lookup: (ids) => (asked.push(ids), []), query: () => [] },
      { readOnly: false },
    )
  let content = { body: 'wrote NOTES.md' }
  await words({ entity: { eid: '$said' }, content })
  // A host mints the words an eid of its own, and says they are `$said`.
  await words({
    entity: { eid: '3d3c54be-86a9-4f38-bde7-46193376ece5' },
    $alias: '$said',
    content,
    output: { source: '97ddfd2b-74f7-4ec2-b7b3-e961906787b7' },
  })
  assertEquals(asked, [])
})

test('a page tool’s own words are said, and nothing is asked about what links to them', async () => {
  let asked: unknown[] = []
  let out: string[] = []
  let content = { body: 'These references name nothing.' }
  for (
    let b of [
      { entity: { eid: '$said' }, content },
      {
        entity: { eid: '3d3c54be-86a9-4f38-bde7-46193376ece5' },
        $alias: '$said',
        content,
      },
    ]
  ) {
    await show(
      { tui: false, out: (line) => void out.push(line) },
      views,
      vocab,
      [b] as never,
      {},
      { lookup: () => [], query: (q) => (asked.push(q), []) },
      { readOnly: true, page: true },
    )
  }
  assertEquals(asked, [])
  assertEquals(out.map((line) => line.includes(content.body)), [true, true])
})

test('a new entity is a line, and what it was found near a line apiece', async () => {
  let made = { entity: { eid: t9.entity.eid }, doc: t9.doc, task: {} }
  let near = {
    entity: t10.entity,
    hit: {
      kind: 'task',
      title: 'Ship it',
      snippet: '',
      source: 'meaning',
      near: t9.entity.eid,
      status: 'done',
    },
  }
  let lines: string[] = []
  let stand: Record<string, unknown> = {
    [t9.entity.eid]: t9,
    [t10.entity.eid]: t10,
  }
  await show(
    { tui: false, out: (line) => lines.push(line) },
    views,
    vocab,
    [made, near] as never,
    {},
    { lookup: (eids) => eids.map((e) => stand[e]) as never, query: () => [] },
    { readOnly: false },
  )
  let [line, found] = lines.join('\n').split('\n\nnear ')
  assertEquals(line, 'T-9 Fix the bar open')
  assertEquals(found, 'T-9: T-10 Ship it · task done (meaning)')
})

test('a link in a list reads as the sentence it states', () => {
  assertEquals(
    printed(views, vocab, [
      link(t10.entity.eid, 'contains', t9.entity.eid),
      link(t9.entity.eid, 'requires', t10.entity.eid),
    ] as never, [t9, t10] as never).split('\n')
      .map((line) => line.replace(/^#\S+ /, '').trimEnd()),
    ['Ship it contains Fix the bar', 'Fix the bar requires Ship it'],
  )
})

test('answer registries report loaded metadata without drawing a renderer', async () => {
  let seen: import('@yaks/code/anatomy').AnatomyObservation[] = []
  let loads = 0, ran = 0
  let part: Renderer = {
    view: 'Tile',
    match: true as const,
    render: (_bundle, h) => {
      ran++
      return h('span', {})
    },
  }
  let held = {
    view: 'Page',
    match: true as const,
    Render: () => {
      ran++
      return null
    },
  }
  let face = { ...held, view: 'Thread.Note' }
  let views = await terminal(
    ['shop'],
    (name) => {
      loads++
      return Promise.resolve(
        name == 'shop'
          ? {
            views: define([part]),
            inspectViews: [],
            componentViews: () => Promise.resolve(define([face])),
          }
          : null,
      )
    },
    (name) =>
      Promise.resolve(name == 'shop' ? { views: define([held]) } : null),
    (o) => seen.push(o),
  )
  assertEquals(loads, 2)
  assertEquals(ran, 0)
  assertEquals(seen.filter((o) => o.package == 'shop').map((o) => o.facet), [
    'tui',
    'views',
  ])
  assertEquals(seen.find((o) => o.package == '@yaks/tools')?.loaded, false)
  assert(views.renderers.some((r) =>
    r.view == 'Tile' && 'render' in r &&
    r.render === part.render && r.namespace?.label == 'shop'
  ))
  assert(views.renderers.some((r) =>
    r.view == 'Page' && 'Render' in r &&
    r.Render === held.Render && r.namespace?.label == 'shop'
  ))
  assertEquals(resolve(views, t9, 'Thread.Note', vocab), {
    ...face,
    namespace: { label: 'shop' },
  })
})

test('printed tiles leave undisplayed provenance references unread', async () => {
  let lines: string[] = []
  let answer = [t9, t10].map((b) => ({
    ...b,
    created: { by: 'unseen', via: 'also-unseen' },
  }))
  await show(
    { tui: false, out: (s) => lines.push(s) },
    views,
    vocab,
    answer,
    {},
    {
      lookup: () => {
        throw new Error('tiles never read provenance')
      },
      query: () => [],
    },
  )
  assertEquals(lines, [said(t9, t10)])
})

test('a contributed drawing batches its used and declared references, including missing and cyclic ones', async () => {
  let a = '33333333-3333-4333-8333-333333333333'
  let b = '44444444-4444-4444-8444-444444444444'
  let missing = '55555555-5555-4555-8555-555555555555'
  let first = {
    entity: { eid: a, num: 20, prefix: 'D' },
    doc: { title: 'Alpha' },
    peer: { target: b },
  }
  let second = {
    entity: { eid: b, num: 21, prefix: 'D' },
    doc: { title: 'Beta' },
    peer: { target: a },
  }
  let remote = await registry(
    ['another-package'],
    (p) =>
      Promise.resolve(
        p == 'another-package'
          ? {
            views: define([{
              view: 'Tile',
              match: parse('.task'),
              needs: () => [missing],
              render: (_e, h, ctx) => {
                let s = ctx as import('@yaks/render/views').Shown<
                  ReturnType<typeof h>
                >
                let row = s.get?.(a)
                let peer = row?.peer as { target?: string } | undefined
                let next = peer?.target ? s.get?.(peer.target) : undefined
                let back = next?.peer as { target?: string } | undefined
                return h(
                  'span',
                  {},
                  s.name(a),
                  ' ',
                  String((row?.doc as { title?: string })?.title ?? 'absent'),
                  peer?.target ? ` → ${s.name(peer.target)}` : '',
                  back?.target ? ` → ${s.name(back.target)}` : '',
                )
              },
            }]),
          }
          : null,
      ),
  )
  let reads: string[][] = [], lines: string[] = []
  await show(
    { tui: false, out: (s) => lines.push(s) },
    remote,
    vocab,
    [t9, t10],
    {},
    {
      lookup: (ids) => {
        reads.push(ids)
        return [first, second].filter((e) => ids.includes(e.entity.eid))
      },
      query: () => [],
    },
  )
  assertEquals(reads, [[missing, a], [b]])
  assertEquals(lines, ['D-20 Alpha → D-21 → D-20\nD-20 Alpha → D-21 → D-20'])
})

test('a printout reads the queries its views ask once each, and draws with their rows', async () => {
  let counted = await registry(
    ['another-package'],
    () =>
      Promise.resolve({
        views: define([{
          view: 'Tile',
          match: parse('.task'),
          render: (b, h, ctx) => {
            let s = ctx as Shown<ReturnType<typeof h>>
            let rows = s.query?.(`.near=${b.entity.eid}`)
            return h('span', {}, s.id(b), ' ', String(rows?.length ?? '…'))
          },
        }]),
      }),
  )
  let asked: string[] = [], lines: string[] = []
  await show(
    { tui: false, out: (s) => lines.push(s) },
    counted,
    vocab,
    [t9, t9],
    {},
    {
      lookup: () => [],
      query: (q) => (asked.push(q), [t9, t10]),
    },
  )
  assertEquals(asked, [`.near=${t9.entity.eid}`])
  assertEquals(lines, ['T-9 2\nT-9 2'])
})

test('portable preparation follows selected and nested views, preserving required references and failures', async () => {
  let loads = 0, lines: string[] = [], reads: string[][] = []
  let dependency = '33333333-3333-4333-8333-333333333333'
  let body: Renderer = {
    view: 'Body',
    match: true,
    needs: () => [dependency],
    load: async () => {
      loads++
      await Promise.resolve()
      return (_b, h, ctx) =>
        h(
          'span',
          {},
          ((ctx as Shown<unknown>).get!(dependency)!.doc as { title: string })
            .title,
        )
    },
  }
  let unused: Renderer = {
    view: 'Unused',
    match: true,
    load: () => Promise.reject(new Error('unavailable view')),
  }
  let tile: Renderer = {
    view: 'Tile',
    match: true,
    render: (_b, h) => h('span', {}, 'Title'),
  }
  let base = define([tile, body, unused])
  let c = { tui: false, out: (s: string) => lines.push(s) }
  await show(c, base, vocab, [t9, t10])
  assertEquals(loads, 0)
  assertEquals(lines.splice(0), ['Title\nTitle'])
  let nested = define([
    { ...tile, render: (_b, _h, ctx) => ctx.render!('Body')! },
    ...base.renderers,
  ])
  await show(c, nested, vocab, [t9, t10], {}, {
    query: () => [],
    lookup: (ids) => {
      reads.push(ids)
      return [{ entity: { eid: dependency }, doc: { title: 'Prepared body' } }]
    },
  })
  assertEquals(loads, 1)
  assertEquals(reads, [[dependency]])
  assertEquals(lines.splice(0), ['Prepared body\nPrepared body'])
  assertEquals(resolve(base, t9, 'Body', vocab), body)
  await assertRejects(
    () =>
      show(
        c,
        define([
          { ...tile, render: (_b, _h, ctx) => ctx.render!('Unused')! },
          unused,
        ]),
        vocab,
        [t9, t10],
      ),
    Error,
    'unavailable view',
  )
  await assertRejects(
    () =>
      show(
        c,
        define([
          {
            ...tile,
            load: () =>
              Promise.resolve(() => {
                throw new Error('drawing failed')
              }),
            render: undefined,
          },
        ]),
        vocab,
        [t9, t10],
      ),
    Error,
    'drawing failed',
  )
})

test('a shown body carries the token a replacement can pass back', () => {
  let body = 'Draft with **emphasis**'
  let was = token(body)
  let paged = (b: unknown) =>
    printed(views, vocab, [b] as never, [], { links: [], comments: [] })
  let kept = { ...t9, doc: { body }, $was: { doc: { body: was } } }
  assertStringIncludes(paged(kept), `was: ${was}`)
  assertEquals(paged({ ...t9, doc: { body } }).includes('was:'), false)
  // A line shows no body, so it carries no token for one.
  assertEquals(said(kept).includes('was:'), false)
})

test('a read that found nothing says none, and a write that changed nothing says nothing', async () => {
  let drawn = async (tool: { readOnly?: boolean }) => {
    let lines: string[] = [], painted: string[] = []
    await show(
      { tui: false, out: (s) => lines.push(s) },
      views,
      vocab,
      [],
      {},
      undefined,
      tool,
    )
    await show(
      {
        tui: false,
        tty: { columns: 80, write: (s) => painted.push(s) },
        out: () => {},
      },
      views,
      vocab,
      [],
      {},
      undefined,
      tool,
    )
    return [lines, painted]
  }
  assertEquals(await drawn({ readOnly: true }), [[NONE], [NONE]])
  assertEquals(await drawn({}), [[], []])
})

test('a write keeps its own words where the lookup finds nothing and says so', async () => {
  let said = (body: string) => ({
    entity: { eid: '$said' },
    content: { body },
    output: { source: 'call' },
  })
  let answer = [
    { entity: { eid: 'elsewhere' }, cancelled: {} },
    said('Checked: nothing was written.'),
  ]
  assertEquals(
    await standing(answer, {
      lookup: () => [said('These references name nothing.')],
      query: () => [],
    }),
    answer,
  )
})
