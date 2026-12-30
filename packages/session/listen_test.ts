import { equal, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { line, parse } from '@yaks/query'
import { type Bundle, type Comp, type Graph, graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { mailDoc } from '@yaks/mail/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { ram } from '@yaks/ram'
import { effectDoc } from '@yaks/effects/vocab'
import { take } from '@yaks/effects/lease'
import { processDoc } from '@yaks/process/vocab'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeEid } from '@yaks/edge'
import { sessionDoc } from './comp.ts'
import {
  ended,
  hear,
  heirs,
  listen,
  operatorOf,
  OVERDUE,
  pending,
  said,
} from './listen.ts'
import { LEASE, operate } from './operating.ts'
import { statusComputed } from './state.ts'

let vocab = loadVocab([docDoc, sessionDoc])
let named = (eid: string) => eid.toUpperCase()

test('an item is one line, whitespace folded, naming what it points at', () => {
  let b: Bundle = {
    entity: { eid: 'c1', num: 7 },
    comment: { target: 't1' },
    created: { via: 's2' },
    doc: { title: '', body: 'two\n\nlines\tand a tab' },
  }
  assertEquals(
    said(vocab, b, named).split(' on ')[1],
    'T1 from S2: two lines and a tab',
  )
})

test('a knock carried in content{body} says its body', () => {
  let b: Bundle = {
    entity: { eid: 'k1' },
    knock: { target: 's1' },
    created: { via: 's2' },
    content: { body: 'A dependency cannot progress.\nT-9 is missing' },
  }
  assertEquals(
    said(vocab, b, named).split(' at ')[1],
    'S1 from S2: A dependency cannot progress. T-9 is missing',
  )
})

// A graph that answers every query with the rows `rows` holds at the time, and
// whose apply keeps what it was handed.
let ears = loadVocab([docDoc, sessionDoc, {
  $defs: {
    comment: {
      component: true,
      type: 'object',
      properties: { target: { type: 'string' } },
    },
    notified: { component: true, type: 'object', properties: {} },
  },
}])
let stub = (rows: () => Bundle[]) => {
  let applied: Bundle[] = []
  let graph = {
    vocab: ears,
    get: () => [],
    apply: (bundles: Bundle[]) => (applied.push(...bundles), bundles),
    read: (q: unknown) => typeof q == 'string' ? [] : rows(),
  } as unknown as Graph
  return { graph, marked: () => applied.map((b) => b.entity.eid) }
}
let heard = async (rows: Bundle[], session: string) => {
  let lines: string[] = []
  let { graph, marked } = stub(() => rows)
  await hear(graph, null, session, (line) => lines.push(line))
  return { lines, marked: marked() }
}

test('what the session wrote itself is never said, and what is said is marked', async () => {
  let rows: Bundle[] = [
    {
      entity: { eid: 'c1' },
      comment: { target: 't' },
      created: { via: 'other' },
      doc: { title: '', body: 'hi' },
    },
    {
      entity: { eid: 'c2' },
      comment: { target: 't' },
      created: { via: 'me' },
      doc: { title: '', body: 'mine' },
    },
  ]
  let { lines, marked } = await heard(rows, 'me')
  assertEquals(lines.length, 1)
  assertEquals(marked, ['c1'])
})

// The store keeps the id a person wrote as the eid it names; it is said as
// that id again, read by number and letter, or as its handle when unnumbered.
test("an eid an item's words hold is said as the id it names", async () => {
  let t = '711bade7-5f16-468f-a176-0db6c616ff65'
  let u = '0e513227-de00-4000-8000-000000000001'
  let rows: Bundle[] = [{
    entity: { eid: 'c1' },
    comment: { target: 't' },
    created: { via: 'other' },
    doc: { title: '', body: `${t} is done, ${u} is not` },
  }]
  let { graph } = stub(() => rows)
  let read = graph.read
  graph.read =
    ((q: unknown) =>
      typeof q == 'string' && q.endsWith('.fields=entity.num,entity.prefix')
        ? [{ entity: { eid: t, num: 453, prefix: 'T' } }]
        : read(q as never)) as typeof graph.read
  let lines: string[] = []
  await hear(graph, null, 'me', (line) => lines.push(line))
  assertEquals(lines, [
    'comment #c1 on t from other: T-453 is done, #0e513227de is not',
  ])
})

let words = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  mailDoc,
  notifyDoc,
  sessionDoc,
  toolsDoc,
  personaDoc,
  projectDoc,
  edgeDoc,
])
let wrote = (by: string, to: string, n = 1): Bundle[] => [
  {
    entity: { eid: `letter-${by}-${n}` },
    mail: { from: 'p@example.com' },
    $actor: { by, via: by },
  },
  {
    entity: { eid: `reply-${by}-${n}` },
    mail: {
      from: 'owner@example.com',
      target: to,
      reply_to: `letter-${by}-${n}`,
    },
    doc: { title: 'Re: a question', body: 'yes' },
  },
]
// A native transcript wearing a persona: settled between turns, or mid-turn.
let transcript = (
  id: string,
  persona: string,
  turn: 'settled' | 'working',
): Bundle[] => [
  { entity: { eid: id }, session: { id, persona } },
  {
    entity: { eid: `${id}-asked` },
    entry: { session: id, seq: 1 },
    content: { body: 'look into it' },
    using: {},
  },
  ...turn == 'settled'
    ? [{
      entity: { eid: `${id}-done` },
      entry: { session: id, seq: 2 },
      output: { source: `${id}-asked` },
      content: { body: 'done' },
    }]
    : [],
]
let office = () =>
  graph({ storage: ram(words, { computed: statusComputed }), vocab: words })

// A project with a sub-project, the personas its sessions wear and one from
// elsewhere. Three sessions wrote to the owner from the project: one still
// running, one its harness ended and one whose transcript stopped. The owner
// answered each, and answered the ended one's second letter at the
// sub-project's address. Outside sessions and native transcripts work for
// each project, the native ones mid-turn or at rest.
let desk = office()
await desk.apply([
  { entity: { eid: 'p' }, project: {} },
  { entity: { eid: 'sub' }, project: {}, filed: { project: 'p' } },
  { entity: { eid: 'elsewhere' }, project: {} },
  { entity: { eid: 'operator' }, persona: { home: 'p' } },
  { entity: { eid: 'specialist' }, persona: { home: 'sub' } },
  { entity: { eid: 'stranger' }, persona: { home: 'elsewhere' } },
  { entity: { eid: 'running' }, session: { id: 'running' } },
  { entity: { eid: 'ended' }, session: { id: 'ended', ended: true } },
  { entity: { eid: 'stopped' }, session: { id: 'stopped' } },
  {
    entity: { eid: 'halt' },
    entry: { session: 'stopped', seq: 1 },
    stop: {},
  },
  { entity: { eid: 'next' }, session: { id: 'next', persona: 'operator' } },
  {
    entity: { eid: 'nearby' },
    session: { id: 'nearby', persona: 'specialist' },
  },
  { entity: { eid: 'other' }, session: { id: 'other', persona: 'stranger' } },
  ...transcript('busy', 'operator', 'working'),
  ...transcript('idle', 'operator', 'settled'),
  ...transcript('busy-sub', 'specialist', 'working'),
])
let terminal = await desk.get(
  ['running', 'ended', 'stopped', 'busy', 'idle'],
  ['session'],
)
test('a batch of sessions distinguishes harness end and stop from live and settled turns', async () =>
  equal([...await ended(desk, terminal)].sort(), ['ended', 'stopped']))

for (
  let bundle of [
    wrote('running', 'p'),
    wrote('ended', 'p'),
    wrote('ended', 'sub', 2),
    wrote('stopped', 'p'),
  ].flat()
) await desk.apply([bundle])
// Letters no session wrote to: an alert that arrived at the project, the
// owner's answer to it, his answer to a letter another graph sent (this one
// never kept it), and an answer going out, which is nobody's to hear.
let re = { from: 'owner@example.com', target: 'p' }
await desk.apply([
  {
    entity: { eid: 'alert' },
    mail: { from: 'alerts@example.com', target: 'p' },
  },
  { entity: { eid: 're-alert' }, mail: { ...re, reply_to: 'alert' } },
  { entity: { eid: 'stray' }, mail: { ...re, in_reply_to: 'b1@tracker' } },
  { entity: { eid: 'out' }, mail: { ...re, in_reply_to: 'b2' }, deliver: {} },
  // A letter to an address filed under the project, as hello@yaks.app is,
  // and one to an address filed nowhere, which nobody hears.
  { entity: { eid: 'hello' }, email: { address: 'hello@example.app' } },
  { entity: { eid: 'hello' }, filed: { project: 'p' } },
  { entity: { eid: 'loose' }, email: { address: 'loose@example.app' } },
  {
    entity: { eid: 'to-hello' },
    mail: { from: 'a@example.com', target: 'hello' },
  },
  {
    entity: { eid: 'to-loose' },
    mail: { from: 'a@example.com', target: 'loose' },
  },
  // The graph's own news for the project: a bug the tracker opened.
  {
    entity: { eid: 'knock-p' },
    knock: { target: 'p' },
    doc: { title: '', body: 'BuildFailed: the build of yak failed' },
  },
])

let hears = async (session: string) =>
  (await pending(desk, session)).map(({ item }) => item.entity.eid).sort()
for (
  let [session, heard, what] of [
    [
      'running',
      ['reply-running-1'],
      'a running session hears the reply to its own letter',
    ],
    [
      'ended',
      [],
      'a session that ended hears nothing of its project’s',
    ],
    [
      'next',
      ['knock-p'],
      'a session of the project hears its knock, and leaves its letters to the lock holder',
    ],
    [
      'nearby',
      [],
      'a sub-project’s session hears nothing that reached its parent',
    ],
    ['other', [], 'another project’s session hears none of it'],
  ] as const
) {
  test(what, async () => equal(await hears(session), [...heard]))
}

for (
  let [item, may, what] of [
    ['knock-p', ['busy'], 'a knock at a project'],
  ] as const
) {
  test(`${what} may reach only native transcripts at work of its project or of one above it`, async () =>
    equal((await heirs(desk, await desk.get([item]))).sort(), [...may]))
}

// A project whose persona two native transcripts wear, one at rest and one
// mid-turn, news and a letter held for it, and a knock at the one at rest.
let rest = office()
await rest.apply([
  { entity: { eid: 'p' }, project: {} },
  { entity: { eid: 'operator' }, persona: { home: 'p' } },
  ...transcript('resting', 'operator', 'settled'),
  ...transcript('working', 'operator', 'working'),
  { entity: { eid: 'news' }, knock: { target: 'p' }, doc: { body: 'bug' } },
  { entity: { eid: 'alert' }, mail: { from: 'a@example.com', target: 'p' } },
  {
    entity: { eid: 'nudge' },
    knock: { target: 'resting' },
    doc: { body: 'you' },
  },
])

let resting = async (s: string) =>
  (await pending(rest, s)).map(({ item }) => item.entity.eid).sort()
test('a native transcript at rest hears only what is addressed to it, never what is held for its project', async () =>
  equal(await resting('resting'), ['nudge']))
test('a native transcript at work hears what is held for its project', async () =>
  equal(await resting('working'), ['news']))

// The box as Shep runs it: the platform's project filed under the
// graph's, hello@yaks.app filed under the platform, and one persona worn by
// the session a person opened (Shep) and by the agents it started, one
// outside and one native at work. Feedback arrives at hello, a bug knocks the
// platform, and a worker is knocked itself.
let platform = async (...more: Bundle[]) => {
  let g = office()
  await g.apply([
    { entity: { eid: 'graph' }, project: {} },
    { entity: { eid: 'app' }, project: {}, filed: { project: 'graph' } },
    { entity: { eid: 'common' }, persona: { home: 'graph' } },
    { entity: { eid: 'hello' }, email: { address: 'hello@example.app' } },
    { entity: { eid: 'hello' }, filed: { project: 'app' } },
    {
      entity: { eid: 'master' },
      session: { id: 'master', persona: 'common', operator: true },
    },
    {
      entity: { eid: 'worker' },
      session: { id: 'worker', persona: 'common', operator: false },
    },
    ...transcript('busy-worker', 'common', 'working'),
    {
      entity: { eid: 'feedback' },
      mail: { from: 'bot@example.app', target: 'hello' },
      doc: { title: 'feedback: a space has no icon' },
    },
    { entity: { eid: 'bug' }, knock: { target: 'app' }, doc: { body: 'bug' } },
    {
      entity: { eid: 'nudge' },
      knock: { target: 'worker' },
      doc: { body: 'you' },
    },
    ...more,
  ])
  // A session a person opened listens, holding the lock of what it operates.
  let runs = more.filter((b) => b.runs).map((b) => String((b.edge as Comp).to))
  return async (session: string) => {
    if (['master', 'returned'].includes(session)) {
      await operate(g, null, session, ['graph', ...runs])
    }
    return (await pending(g, session)).map(({ item }) => item.entity.eid).sort()
  }
}
let live = await platform()
let away = await platform(
  { entity: { eid: 'master' }, session: { ended: true } },
  {
    entity: { eid: 'returned' },
    session: { id: 'returned', persona: 'common', operator: true },
  },
)
let gone = await platform(
  { entity: { eid: 'master' }, session: { ended: true } },
)
// A venture beside the graph's project, which the operator's persona runs:
// a customer writes to the venture's address, and a bug knocks the venture.
let venture: Bundle[] = [
  { entity: { eid: 'shop' }, project: {} },
  { entity: { eid: 'till' }, email: { address: 'hello@shop.example' } },
  { entity: { eid: 'till' }, filed: { project: 'shop' } },
  {
    entity: { eid: 'letter' },
    mail: { from: 'customer@example.com', target: 'till' },
    doc: { title: 'my book' },
  },
  {
    entity: { eid: 'shop-bug' },
    knock: { target: 'shop' },
    doc: { body: 'x' },
  },
]
let runs = (to: string): Bundle => ({
  entity: { eid: edgeEid('common', 'runs', to) },
  edge: { from: 'common', to },
  runs: {},
})
let running = await platform(...venture, runs('shop'))
let unrun = await platform(...venture)
for (
  let [hears, session, heard, what] of [
    [
      live,
      'master',
      ['bug', 'feedback'],
      'the operator hears what is held for the project it operates',
    ],
    [
      live,
      'worker',
      ['nudge'],
      'an agent wearing the operator’s persona hears only what is addressed to it',
    ],
    [
      live,
      'busy-worker',
      [],
      'a native agent at work hears nothing held for an operated project',
    ],
    [
      gone,
      'worker',
      ['nudge'],
      'while no operator can hear, what is held stays owed rather than going to an agent',
    ],
    [
      away,
      'returned',
      ['bug', 'feedback'],
      'the next session a person opens hears what was owed meanwhile',
    ],
    [
      running,
      'master',
      ['bug', 'feedback', 'letter', 'shop-bug'],
      'the operator hears what is held for a project its persona runs beside its home',
    ],
    [
      running,
      'worker',
      ['nudge'],
      'an agent wearing that persona does not take the run project’s letters',
    ],
    [
      unrun,
      'master',
      ['bug', 'feedback'],
      'a project the persona neither is homed at nor runs is not the operator’s',
    ],
  ] as const
) {
  test(what, async () => equal(await hears(session), [...heard]))
}

test('a listener told once waits for something to say, says it and ends', async () => {
  let reply: Bundle = {
    entity: { eid: 'c1' },
    comment: { target: 't' },
    doc: { title: '', body: 'a reply' },
  }
  let rows: Bundle[] = []
  let { graph, marked } = stub(() => rows)
  let lines: string[] = []
  let waits = 0
  await listen(graph, null, 'me', {
    out: (line) => lines.push(line),
    // the first wait ends with the reply there to read; a second is a fault
    every: () =>
      waits++
        ? Promise.reject(new Error('it said something and kept listening'))
        : Promise.resolve(void (rows = [reply])),
    once: true,
  })
  equal([waits, lines.length, marked()], [1, 1, ['c1']])
})

test('a listener outlasts a store too busy to mark what it said', async () => {
  let { graph, marked } = stub(() => [{
    entity: { eid: 'c1' },
    comment: { target: 't' },
    doc: { title: '', body: 'a reply' },
  }])
  let busy = 1
  let apply: typeof graph.apply = (...args) =>
    busy-- > 0
      ? Promise.reject(Object.assign(new Error('locked'), { retryable: true }))
      : graph.apply(...args)
  let clock = 0
  await listen({ ...graph, apply } as typeof graph, null, 'me', {
    out: () => {},
    every: () => Promise.resolve(void (clock += 1000)),
    once: true,
    quiet: 1000,
    now: () => clock,
  })
  equal(marked().includes('c1'), true)
})

test('a listener told once stays up through the quiet window and ends with all that came', async () => {
  let note = (eid: string): Bundle => ({
    entity: { eid },
    comment: { target: 't' },
    doc: { title: '', body: eid },
  })
  // Each wait is a second. Something arrives after the first and the third,
  // and the listener ends five quiet seconds after the last of them.
  let rows: Bundle[] = [], clock = 0
  let { graph, marked } = stub(() => rows.filter((b) => !said.has(b)))
  let said = new Set<Bundle>()
  let lines: string[] = []
  await listen(graph, null, 'me', {
    out: (line) => (lines.push(line), rows.forEach((b) => said.add(b))),
    every: () => {
      clock += 1000
      if (clock == 1000) rows = [note('c1')]
      if (clock == 3000) rows = [note('c2')]
      return Promise.resolve()
    },
    once: true,
    quiet: 5000,
    now: () => clock,
  })
  equal([clock, marked()], [8000, ['c1', 'c2']])
})

test('a listener told once ends six quiet windows after its first line, however much comes', async () => {
  let clock = 0, n = 0
  let { graph } = stub(() => [{
    entity: { eid: `c${n++}` },
    comment: { target: 't' },
    doc: { title: '', body: 'more' },
  }])
  await listen(graph, null, 'me', {
    out: () => {},
    every: () => Promise.resolve(void (clock += 1000)),
    once: true,
    quiet: 2000,
    now: () => clock,
  })
  equal(clock, 12000)
})

// A session with a knock waiting for it.
let waiting = office()
await waiting.apply([
  { entity: { eid: 'me' }, session: { id: 'me' } },
  {
    entity: { eid: 'mail' },
    knock: { target: 'me' },
    doc: { body: 'a reply' },
  },
])

test('a listener told once says what waits for it, marks it said and ends', async () => {
  let lines: string[] = []
  await listen(waiting, null, 'me', {
    out: (line) => lines.push(line),
    every: () => Promise.reject(new Error('it waited with something to say')),
    once: true,
  })
  equal(lines.length, 1)
  equal((await waiting.get(['mail']))[0].notified != null, true)
})

test('a knock left at two addresses a session hears is one line, and both are marked said', async () => {
  let g = office()
  let knock = (eid: string, target: string, body: string): Bundle => ({
    entity: { eid },
    knock: { target },
    doc: { body },
    $actor: { via: 'watcher' },
  })
  await g.apply([
    { entity: { eid: 'p' }, project: {} },
    { entity: { eid: 'operator' }, persona: { home: 'p' } },
    { entity: { eid: 'me' }, session: { id: 'me', persona: 'operator' } },
    { entity: { eid: 'watcher' }, session: { id: 'watcher' } },
  ], { trusted: true })
  await g.apply([
    knock('k1', 'me', 'T-7 completed'),
    knock('k2', 'p', 'T-7 completed'),
    knock('k3', 'p', 'T-8 completed'),
  ], { trusted: true })
  let lines: string[] = []
  await hear(g, null, 'me', (line) => lines.push(line))
  equal(lines.map((line) => line.split(': ')[1]), [
    'T-7 completed',
    'T-8 completed',
  ])
  equal((await g.read('.knock&!notified')).length, 0)
})

// With no project, status cannot change what is heard. Keep status unavailable
// to prove addressed correspondence does not depend on reading a transcript.
let withoutProject = graph({
  vocab: words,
  storage: ram(words, { computed: statusComputed }),
})
let projectlessRead = withoutProject.read
withoutProject.read = (query, options) => {
  if (JSON.stringify(query).includes('"status"')) {
    throw new Error('a session without a project needs no transcript status')
  }
  return projectlessRead(query, options)
}
await withoutProject.apply([
  { entity: { eid: 'unhomed' }, session: { id: 'unhomed' } },
  {
    entity: { eid: 'start-unhomed' },
    entry: { session: 'unhomed' },
    using: {},
  },
  {
    entity: { eid: 'direct-unhomed' },
    knock: { target: 'unhomed' },
    doc: { body: 'your reply' },
  },
])
let unhomedReply = await pending(withoutProject, 'unhomed').then(
  (items) => () => items.map(({ item }) => item.entity.eid),
  (error) => () => {
    throw error
  },
)
test('a native session without a project hears its addressed reply without transcript status', () => {
  equal(unhomedReply(), ['direct-unhomed'])
})

test('a waiting listener skips unchanged revisions and hears the next commit', async () => {
  let rows: Bundle[] = [], revision = 1, reads = 0, waits = 0
  let { graph: g } = stub(() => (reads++, rows))
  let before = 0
  let stop = new AbortController()
  let lines: string[] = []
  let source = {
    ...g,
    storage: { revision: () => revision },
  } as unknown as Graph
  await listen(source, null, 'me', {
    out: (line) => lines.push(line),
    once: true,
    stop: stop.signal,
    every: () => {
      waits++
      if (waits == 1) before = reads
      if (waits == 3) {
        equal(reads, before)
        rows = [{
          entity: { eid: 'news' },
          comment: { target: 't' },
          doc: { body: 'arrived' },
        }]
        revision++
      }
      if (waits > 3) stop.abort()
      return Promise.resolve()
    },
  })
  equal([waits, lines.length, reads > before], [3, 1, true])
})

test('a listener does not miss a commit during its read', async () => {
  let revision = 1,
    waits = 0,
    stop = new AbortController(),
    lines: string[] = []
  let rows: Bundle[] = []
  let { graph: g } = stub(() => {
    if (!rows.length) {
      revision++
      rows = [{
        entity: { eid: 'during' },
        comment: { target: 't' },
        doc: { body: 'during read' },
      }]
      return []
    }
    return rows
  })
  await listen(
    { ...g, storage: { revision: () => revision } } as unknown as Graph,
    null,
    'me',
    {
      out: (line) => lines.push(line),
      once: true,
      stop: stop.signal,
      every: () => {
        if (++waits > 1) stop.abort()
        return Promise.resolve()
      },
    },
  )
  equal(lines.length, 1)
})

await desk.apply([
  {
    entity: { eid: 'heir-record-p' },
    doc: { title: 'Parent record' },
    filed: { project: 'p' },
  },
  {
    entity: { eid: 'heir-record-sub' },
    doc: { title: 'Child record' },
    filed: { project: 'sub' },
  },
])
let mixedHeirItems: Bundle[] = [
  { entity: { eid: 'heir-mail' }, mail: { target: 'p' } },
  {
    entity: { eid: 'heir-comment-sub' },
    comment: { target: 'heir-record-sub' },
  },
  { entity: { eid: 'heir-comment-p' }, comment: { target: 'heir-record-p' } },
  {
    entity: { eid: 'heir-comment-again' },
    comment: { target: 'heir-record-sub' },
  },
  {
    entity: { eid: 'heir-comment-missing' },
    comment: { target: 'heir-record-missing' },
  },
]
let mixedHeirs = await heirs(desk, mixedHeirItems)
test('mixed project mail and repeated comment targets retain their native heirs', () =>
  equal([...mixedHeirs].sort(), ['busy', 'busy-sub']))
let scopedHeirs = await heirs({
  vocab: desk.vocab,
  read: desk.read.bind(desk),
  get: (ids, comps) =>
    desk.get(ids, comps, {
      visibility: { components: { filed: '.entity.eid!=heir-record-sub' } },
    }),
}, mixedHeirItems)
test('hidden comment target filings cannot add project heirs', () =>
  equal(scopedHeirs, ['busy']))

// The native standing operator, settled between turns, is woken for a letter
// to a venture its persona runs, as for one to its home.
let woken = office()
await woken.apply([
  { entity: { eid: 'graph' }, project: {} },
  { entity: { eid: 'common' }, persona: { home: 'graph' } },
  ...transcript('master', 'common', 'settled'),
  { entity: { eid: 'master' }, session: { operator: true, standing: 'TM' } },
  ...venture,
  runs('shop'),
], { trusted: true })
test('a knock at a venture the persona runs wakes its native standing operator', async () =>
  equal(await heirs(woken, await woken.get(['shop-bug'])), [
    'master',
  ]))

// The operator's lock: the operator session whose listener holds a project's
// lock is its operator, ahead of a native standing one, even marked ended.
let locked = office()
await locked.apply([
  { entity: { eid: 'graph' }, project: {} },
  { entity: { eid: 'common' }, persona: { home: 'graph' } },
  { entity: { eid: 'shep' }, persona: { home: 'graph' } },
  ...transcript('master', 'common', 'settled'),
  { entity: { eid: 'master' }, session: { operator: true, standing: 'TM' } },
  {
    entity: { eid: 'outside' },
    session: { id: 'outside', persona: 'shep', operator: true, ended: true },
  },
  {
    entity: { eid: 'rival' },
    session: { id: 'rival', persona: 'shep', operator: true },
  },
  { entity: { eid: 'bug' }, knock: { target: 'graph' }, doc: { body: 'x' } },
], { trusted: true })
let listened = async (session: string) => {
  let stop = new AbortController()
  await listen(locked, null, session, {
    out: () => {},
    every: () => Promise.resolve(stop.abort()),
    stop: stop.signal,
  })
}
let knocksAt = async (session: string) =>
  (await locked.read(line`.knock.target=${session}&.fields=content.body`))
    .length
let unlocked = await operatorOf(locked, 'graph')
test('with no listener, the standing operator takes the project', () =>
  equal(unlocked, 'master'))
await listened('outside')
let holding = [
  await operatorOf(locked, 'graph'),
  await heirs(locked, await locked.get(['bug'])),
]
test("the operator session listening holds the project's operator role", () =>
  equal(holding, ['outside', []]))
await listened('rival')
let vying = [
  await operatorOf(locked, 'graph'),
  await knocksAt('rival'),
  await knocksAt('outside'),
]
test('a second operator listening takes nothing, and each is told of the other', () =>
  equal(vying, ['outside', 1, 1]))
test('a lock nobody renewed lapses, and the next listener takes it', async () => {
  equal(
    await operate(locked, null, 'rival', ['graph'], Date.now() + LEASE + 1),
    ['graph'],
  )
  equal(await operate(locked, null, 'outside', ['graph']), [])
})

// A successor starts with the last checkpoint and only the person's later
// inputs, then hears ordinary news. An expired lease alone isn't an ending.
let succession = async (prior: 'ended' | 'live', summary = true) => {
  let g = office()
  let entry = (
    eid: string,
    seq: number,
    marks: object = {},
    by = 'person',
  ) => ({
    entity: { eid },
    entry: { session: 'old', seq },
    content: { body: eid },
    $actor: { by, via: 'old' },
    ...marks,
  })
  await g.apply([
    { entity: { eid: 'person' }, person: {} },
    { entity: { eid: 'lead' }, persona: { home: 'project' } },
    {
      entity: { eid: 'project' },
      project: {},
      operating: { session: 'old', until: new Date(LEASE).toISOString() },
    },
    {
      entity: { eid: 'old' },
      session: { id: 'old', persona: 'lead', ended: prior === 'ended' },
    },
    {
      entity: { eid: 'new' },
      session: { id: 'new', persona: 'lead', operator: true },
    },
    ...summary
      ? [
        entry('older-checkpoint', 1, { checkpoint: {}, notice: {} }),
        entry('latest-checkpoint', 3, { checkpoint: {}, notice: {} }),
      ]
      : [],
    entry('before', 2),
    entry('person-first', 4),
    entry('model', 5, { output: {} }),
    entry('automation', 6, {}, 'lead'),
    entry('notice', 7, { notice: {} }),
    entry('person-second', 8),
    {
      entity: { eid: 'new-knock' },
      knock: { target: 'new' },
      content: { body: 'ordinary news' },
    },
  ], { trusted: true })
  return g
}
let hearTakeover = async (
  g: Graph,
  now = LEASE + 1,
): Promise<string[]> => {
  let lines: string[] = []
  let stop = new AbortController()
  await listen(g, null, 'new', {
    now: () => now,
    once: true,
    out: (line) => lines.push(line),
    every: () => Promise.resolve(stop.abort()),
    stop: stop.signal,
  })
  return lines
}
let takeover = await succession('ended')
test('takeover names the latest checkpoint and a read of the person’s later messages before ordinary news', async () => {
  let [context, news] = await hearTakeover(takeover)
  assertEquals(
    context?.includes('yak graph show latest-checkpoint --json'),
    true,
  )
  assertEquals(context.includes('older-checkpoint'), false)
  let q = context.match(/yak graph query '([^']+)' --json/)?.[1] ?? ''
  equal((await takeover.read(parse(q))).map((b) => b.entity.eid), [
    'person-first',
    'person-second',
  ])
  assertEquals(news?.endsWith('ordinary news'), true)
  equal((await takeover.get(['project'], ['operating']))[0].operating, {
    session: 'new',
    until: new Date(2 * LEASE + 1).toISOString(),
  })
  equal(await hearTakeover(takeover), [])
})

let lapsed = await succession('live')
test('taking an expired lease from a live session does not expose its transcript', async () => {
  let lines = await hearTakeover(lapsed)
  equal(lines.map((line) => line.endsWith('ordinary news')), [true])
})

let withoutCheckpoint = await succession('ended', false)
await hear(withoutCheckpoint, null, 'new', () => {})
test('an ended predecessor without a checkpoint still supplies its messages and wakes a once listener', async () => {
  let lines: string[] = []
  await listen(withoutCheckpoint, null, 'new', {
    now: () => LEASE + 1,
    once: true,
    out: (line) => lines.push(line),
    every: () => Promise.reject(new Error('listener waited after the handoff')),
  })
  let [context, ...rest] = lines
  equal(rest, [])
  assertEquals(context?.includes('No compaction summary was recorded'), true)
  let q = context.match(/yak graph query '([^']+)' --json/)?.[1] ?? ''
  equal((await withoutCheckpoint.read(parse(q))).map((b) => b.entity.eid), [
    'before',
    'person-first',
    'person-second',
  ])
})

// One listener to a session: two processes, one of which holds it.
let leasable = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  mailDoc,
  notifyDoc,
  sessionDoc,
  toolsDoc,
  personaDoc,
  projectDoc,
  edgeDoc,
  effectDoc,
  processDoc,
])
let attended = async () => {
  let g = graph({
    storage: ram(leasable, { computed: statusComputed }),
    vocab: leasable,
  })
  await g.apply([
    { entity: { eid: 'me' }, session: { id: 'me' } },
    { entity: { eid: 'first' }, process: { pid: 41 } },
    { entity: { eid: 'second' }, process: { pid: 42 } },
  ], { trusted: true })
  return g
}
let knock = (g: Graph) =>
  g.apply([{
    entity: { eid: 'news' },
    knock: { target: 'me' },
    doc: { body: 'run it' },
  }], { trusted: true })
// Listen as `holder` for one read, answering what it heard.
let once = async (g: Graph, holder: string, gone?: (h: string) => boolean) => {
  let lines: string[] = [], stop = new AbortController()
  await listen(g, null, 'me', {
    holder,
    gone,
    out: (line) => lines.push(line),
    every: () => Promise.resolve(stop.abort()),
    stop: stop.signal,
  })
  return lines
}

let shared = await attended()
test('a second listener on a session is told who holds it and takes nothing', async () => {
  let first: string[] = [], refused = '', reads = 0
  let stop = new AbortController()
  await listen(shared, null, 'me', {
    holder: 'first',
    out: (line) => first.push(line),
    every: async () => {
      if (reads++) return stop.abort()
      await knock(shared)
      await once(shared, 'second').catch((e) => refused = e.message)
    },
    stop: stop.signal,
  })
  equal(first.length, 1)
  assertEquals(
    ['pid 41', 'process first', 'since '].filter((s) => !refused.includes(s)),
    [],
  )
})

let over = await attended()
await once(over, 'first')
await knock(over)
test('a listener that ends lets the next one hear', async () =>
  equal((await once(over, 'second')).length, 1))

let killed = await attended()
await take(killed, 'session listen me', { holder: 'first' })
await knock(killed)
test('a session whose listener is gone is taken at once', async () =>
  equal((await once(killed, 'second', (h) => h == 'first')).length, 1))

let unread = await attended()
await knock(unread)
test('a line whose reader is gone is not marked, and the next listener says it', async () => {
  let failed = ''
  await listen(unread, null, 'me', {
    holder: 'first',
    out: () => {
      throw new Error('Broken pipe')
    },
    every: 1,
  }).catch((e) => failed = e.message)
  equal([failed, (await once(unread, 'second')).length], ['Broken pipe', 1])
})

let behind = await attended()
await behind.apply([
  { entity: { eid: 'p' }, project: {} },
  {
    entity: { eid: 'stuck' },
    knock: { target: 'me' },
    routine: { project: 'p' },
  },
], { trusted: true })
test('a knock left unsaid while a listener runs is one fault', async () => {
  let faults: string[] = [], at = Date.now(), passes = 0
  let stop = new AbortController(), seen: number[] = []
  await listen(behind, null, 'me', {
    out: () => {},
    now: () => at,
    fault: (e) => faults.push(e.message),
    every: () => {
      seen.push(faults.length)
      at += OVERDUE / 2 + 1
      if (++passes == 5) stop.abort()
      return Promise.resolve()
    },
    stop: stop.signal,
  })
  equal(seen, [0, 0, 1, 1, 1])
  equal(faults[0].includes('stuck'), true)
})
