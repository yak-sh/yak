// The memory tools, over a graph small enough to read: what a save writes or
// marks, what a patch leaves alone, the token that stands between a merge and a
// clobber, and the four reads around a memory.
import { whole } from '@yaks/query'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import {
  type Actor,
  type Bundle,
  type Comp,
  graph,
  Refused,
  signed,
  token,
} from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { loadVocab, type PropSchema, type VocabDoc } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { docDoc } from '@yaks/doc'
import { memoryDoc } from './comp.ts'
import { type Asked, heard, line } from './recall.ts'
import { saved } from './save.ts'
import { runs, unread, witnessed } from './tools.ts'
import { quotes } from './quote.ts'

// What a memory lives among: the portfolio it is scoped to, the people and
// sessions that write, transcripts, comments and tasks that hold words, and
// what a session worked on. Written out here rather than composed, so the test
// says its whole world in one place.
let ref: PropSchema = { type: 'string', ref: 'entity', death: 'keep' }
let stamp = { stamped: true }
let comp = (
  properties: Record<string, PropSchema> = {},
  kind = false,
): PropSchema => ({
  component: true,
  type: 'object',
  ...(kind ? { kind: true, before: ['doc'] } : {}),
  properties,
})
let around: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    created: comp({
      at: { type: 'string', format: 'date-time', ...stamp },
      by: { ...ref, ...stamp },
      via: { ...ref, ...stamp },
    }),
    project: comp({}, true),
    person: comp({ name: { type: 'string' } }, true),
    session: comp({}, true),
    task: comp({}, true),
    comment: comp({ target: { ...ref, death: 'cascade' } }, true),
    entry: comp({
      session: { ...ref, death: 'cascade' },
      seq: { type: 'number' },
    }, true),
    intake: comp({ item: { type: 'string' } }),
    content: comp({ body: { type: 'string' } }),
    edge: comp({
      from: { ...ref, death: 'cascade' },
      to: { ...ref, death: 'cascade' },
    }, true),
    worked: comp(),
    answers: comp(),
    output: comp({ source: ref }),
    call: comp({ to: ref, name: { type: 'string' }, args: { type: 'object' } }),
    ask: comp({}),
    notice: comp({}),
    result: comp({ call: ref }),
    cites: comp({ hash: { type: 'string' } }),
    claim: comp({ session: ref }),
    quarantined: comp({
      at: { type: 'string', format: 'date-time', ...stamp },
      by: { ...ref, ...stamp },
    }),
  },
}

let vocab = loadVocab([docDoc, memoryDoc, around])
let tools = runs()

type G = ReturnType<typeof fresh>
let fresh = () => graph({ storage: ram(vocab), vocab, plugins: [] })

// Writes as somebody, at a moment, so who said what, and in which order, is
// the test's to state.
let tick = 0
let write = (g: G, bundles: Bundle[], who: Actor = {}) =>
  g.apply(signed(bundles, who), {
    now: new Date(Date.UTC(2026, 8, 1, 0, 0, tick++)).toISOString(),
  })

let call = (args: Record<string, unknown>): Bundle => ({
  entity: { eid: 'c1' },
  call: { args },
})

let ask = async (name: string, args: Record<string, unknown>, g: G) =>
  await tools[name]!(call(args), g) as Bundle[]

let save = async (args: Record<string, unknown>, g: G, who: Actor = {}) =>
  await write(g, await ask('memory_save', args, g), who)

let part = (b: Bundle | undefined, name: string) => b?.[name] as Comp
let eids = (bs: Bundle[]) => bs.map((b) => b.entity.eid)
let read = async (g: G, eid: string) => (await g.get([eid]))[0]
let marks = async (g: G) => eids(await g.read('.memory'))

// A transcript: entries in one session, each what somebody typed or replied.
let said = (session: string, seq: number, body: string): Bundle => ({
  entity: { eid: `${session}.${seq}` },
  entry: { session, seq },
  content: { body },
})

let jeff = { by: 'jeff', via: 's1' }
let agent = { by: 'agent', via: 's1' }

let writers = (g: G) =>
  write(g, [
    { entity: { eid: 'jeff' }, person: { name: 'Jeff' } },
    { entity: { eid: 'agent' }, session: {} },
    { entity: { eid: 's1' }, session: {} },
  ])

test('every memory tool is declared and implemented', () => {
  let declared = loadTools(memoryDoc, tools).map((t) => t.name)
  assertEquals(declared.filter((name) => !tools[name]), [])
  assertEquals(
    Object.keys(tools).filter((name) => !declared.includes(name)),
    [],
  )
})

test('words the graph already holds are marked where they are', async () => {
  let g = fresh()
  await writers(g)
  await write(g, [
    said('s1', 1, 'ok so the persona.\nuse grams,   never cups. and commit'),
  ], jeff)
  await save(
    {
      said: 'use grams, never cups',
      context: 'the recipe app',
      feedback: 'jeff',
    },
    g,
    agent,
  )
  // The entry itself is the memory: no copy of the words anywhere.
  assertEquals(await marks(g), ['s1.1'])
  let e = await read(g, 's1.1')
  assertEquals(part(e, 'doc'), undefined)
  assertEquals(part(e, 'memory').context, 'the recipe app')
  // Who marked it is the mark's; who said it stays the entry's.
  assertEquals(part(e, 'memory').by, 'agent')
  assert(part(e, 'memory').at)
  assertEquals(part(e, 'created').by, 'jeff')
  // And a recall answers it with the words it holds.
  let [back] = await ask('memory_recall', { said: 'grams' }, g)
  assertEquals(heard(back).said, part(e, 'content').body)
})

test('the words are marked where their speaker first said them', async () => {
  let g = fresh()
  await writers(g)
  await write(g, [{
    entity: { eid: 'quote' },
    doc: { body: 'Jeff says: "always commit your changes"' },
  }], agent)
  await write(g, [said('s1', 1, 'always commit your changes')], jeff)
  await write(g, [said('s1', 2, 'always commit your changes')], jeff)
  await save(
    { said: 'always commit your changes', feedback: 'jeff' },
    g,
    agent,
  )
  assertEquals(await marks(g), ['s1.1'])
  // Words nobody says whose they are cannot be placed, so they are kept as
  // their own.
  await save({ said: 'always commit your changes' }, g, agent)
  let [kept] = (await marks(g)).filter((e) => e != 's1.1')
  assertEquals(
    part(await read(g, kept), 'doc').body,
    'always commit your changes',
  )
})

test('words said a moment ago are read in from the session, then marked', async () => {
  let g = fresh()
  await writers(g)
  // The transcript holds the words; the graph has them once the host reads
  // that session in.
  let asked: string[] = []
  let hearing = runs({
    hear: async (session, input) => {
      asked.push(session)
      assertEquals(input.by, 'jeff')
      assertEquals(input.matches('Please drop the goals page.'), true)
      let [source] = await write(
        g,
        [said('s1', 1, 'drop the goals page')],
        jeff,
      )
      return source
    },
  })
  let saving = { ...call({ said: 'drop the goals page', feedback: 'jeff' }) }
  saving.$actor = agent
  await write(g, await hearing.memory_save!(saving, g) as Bundle[], agent)
  assertEquals(asked, ['s1'])
  assertEquals(await marks(g), ['s1.1'])
})

test("cited words of a person's are handed after what they answer", async () => {
  let g = fresh()
  await writers(g)
  await write(g, [{ entity: { eid: 'jeff' }, doc: { title: 'Jeff' } }])
  await write(g, [{
    ...said('s1', 1, 'I propose four goals\n\n- ten paying'),
    output: {},
  }], agent)
  await write(g, [said('s1', 2, 'those sound good')], jeff)
  await write(g, [
    { entity: { eid: 'v1' }, task: {} },
    { entity: { eid: 'l1' }, edge: { from: 'v1', to: 's1.2' }, cites: {} },
    { entity: { eid: 'l2' }, edge: { from: 's1.2', to: 's1.1' }, answers: {} },
  ], agent)
  // Cited without a memory's mark: a person's entry is their words still.
  let [, , head, answered, ...rest] = (await quotes(g, ['v1'])).get('v1')!
    .split('\n')
  assert(/ · Jeff · .* · in /.test(head), head)
  assert(
    /^In answer to .* · 2026-09-01 \d\d:\d\d UTC:$/.test(answered),
    answered,
  )
  assertEquals(rest, [
    '> > I propose four goals',
    '> >',
    '> > - ten paying',
    '> those sound good',
  ])
})

test('what cites a memory is handed its words whole, with who, when and why', async () => {
  let g = fresh()
  await writers(g)
  await write(g, [{ entity: { eid: 'jeff' }, doc: { title: 'Jeff' } }])
  await write(g, [said('s1', 1, 'drop the goals page\n\nfor now')], jeff)
  await save({ on: 's1.1', context: 'after the standup' }, g, agent)
  await write(g, [
    { entity: { eid: 't1' }, task: {} },
    { entity: { eid: 't2' }, task: {} },
    { entity: { eid: 'l1' }, edge: { from: 't1', to: 's1.1' }, cites: {} },
  ], agent)
  let handed = await quotes(g, ['t1', 't2'])
  assertEquals([...handed.keys()], ['t1'])
  let [heading, , head, ...rest] = handed.get('t1')!.split('\n')
  assert(heading.startsWith('The words this comes from, verbatim'))
  assert(/ · Jeff · 2026-09-01 \d\d:\d\d UTC · in /.test(head), head)
  assertEquals(rest, [
    'after the standup',
    '> drop the goals page',
    '>',
    '> for now',
  ])
})

// A quote of Jeff's words, older than the entry where he said them, written
// once at load: a source only reads.
let quoted = await (async () => {
  let g = fresh()
  await writers(g)
  await write(g, [{
    entity: { eid: 'quote' },
    doc: { body: 'Jeff says: "always commit your changes"' },
  }], agent)
  await write(g, [said('s1', 1, 'ok. always commit\nyour  changes')], jeff)
  return g
})()

test('source is where a person said the words, never a quote of them', async () => {
  let g = quoted
  let source = (said: string) => ask('memory_source', { said, by: 'jeff' }, g)
  assertEquals(eids(await source('always commit your changes')), ['s1.1'])
  await assertRejects(() => source('Jeff says'), Refused, 'nothing jeff wrote')
})

test('on marks the entity named, only for words it holds', async () => {
  let g = fresh()
  await writers(g)
  await write(g, [
    { entity: { eid: 't1' }, task: {}, doc: { title: 'a task' } },
    { entity: { eid: 'b1' }, task: {} },
    {
      entity: { eid: 'k1' },
      comment: { target: 't1' },
      doc: { body: 'stop building gates' },
    },
  ], jeff)
  await save({ on: 'k1', feedback: 'jeff' }, g, agent)
  assertEquals(await marks(g), ['k1'])
  assertEquals(part(await read(g, 'k1'), 'feedback'), { by: 'jeff' })
  assertEquals(part(await read(g, 'k1'), 'doc').body, 'stop building gates')
  // It is still a comment: a mark says what happened to it, not what it is.
  assertEquals(vocab.kindOf(await read(g, 'k1')), 'comment')
  await assertRejects(
    () => ask('memory_save', { on: 'k1', said: 'build more gates' }, g),
    Refused,
    'does not hold those words',
  )
  await assertRejects(
    () => ask('memory_save', { on: 'b1' }, g),
    Refused,
    'b1 holds no words',
  )
  // A task filed as one line holds that line.
  await save({ on: 't1', said: 'a task' }, g, agent)
  assertEquals((await marks(g)).sort(), ['k1', 't1'])
  // The words of a mark are what happened there, and a save never replaces
  // them.
  let was = witnessed(await read(g, 'k1')).$was!.doc.body
  await assertRejects(
    () => ask('memory_save', { id: 'k1', said: 'x', was }, g),
    Refused,
    'never replaces those words',
  )
})

test('a new memory is the sentence, and where it belongs', async () => {
  let g = fresh()
  await write(g, [{ entity: { eid: 'p19' }, project: {} }])
  let [kept] = await ask('memory_save', {
    said: '  always commit your changes  ',
    title: 'commit as you go',
    scope: 'p19',
    context: 'we were talking about\nlanding work',
  }, g)
  assertEquals(part(kept, 'doc'), {
    title: 'commit as you go',
    body: 'always commit your changes',
  })
  assertEquals(part(kept, 'memory'), {
    scope: 'p19',
    context: 'we were talking about\nlanding work',
  })
  // Nobody said it was feedback, so it wears none.
  assert(!kept.feedback)
  await assertRejects(() => ask('memory_save', { said: ' ' }, g), Refused)
})

test('feedback names who gave it, or says only that somebody did', async () => {
  let by = async (feedback: string) =>
    part(
      (await ask('memory_save', { said: 'use grams', feedback }, fresh()))[0],
      'feedback',
    )
  assertEquals(await by('jeff'), { by: 'jeff' })
  assertEquals(await by(''), {})
})

// One memory in a graph of its own beside a project, saved at load, so each
// case below times only the save it is about.
let kept = async (args: Record<string, unknown> = {}) => {
  let g = fresh()
  await write(g, [{ entity: { eid: 'p19' }, project: {} }])
  let [m] = eids(await save({ said: 'use grams, never cups', ...args }, g))
  return { g, m }
}
let titled = await kept({ title: 'measurements' })
let [unknowing, knowing, moved] = [await kept(), await kept(), await kept()]
// The words `moved` held when they were read, and then replaced by a save
// that passed their token.
let stale = witnessed(await read(moved.g, moved.m)).$was!.doc.body
await save({ id: moved.m, said: 'use cups', was: stale }, moved.g)

test('a patch leaves alone what the line left out', async () => {
  let { g, m } = titled
  await save({ id: m, scope: 'p19', context: 'the recipe app' }, g)
  assertEquals(part(await read(g, m), 'doc'), {
    title: 'measurements',
    body: 'use grams, never cups',
  })
  let memory = part(await read(g, m), 'memory')
  assertEquals([memory.scope, memory.context], ['p19', 'the recipe app'])
})

test('the words are not replaced by somebody who never read them', async () => {
  let { g, m } = unknowing
  await assertRejects(
    () => ask('memory_save', { id: m, said: 'use cups' }, g),
    Refused,
    unread(m),
  )
})

test('with the token that came back on a read, new words land', async () => {
  let { g, m } = knowing
  let was = witnessed(await read(g, m)).$was!.doc.body
  await save({ id: m, said: 'use cups', was }, g)
  assertEquals(part(await read(g, m), 'doc').body, 'use cups')
})

test('a token for words that have since moved is refused, whole', async () => {
  let { g, m } = moved
  await assertRejects(
    () => save({ id: m, said: 'use spoons', was: stale }, g),
    Error,
    'has moved since it was read',
  )
  assertEquals(part(await read(g, m), 'doc').body, 'use cups')
})

test('a memory this graph does not hold is said so', async () => {
  await assertRejects(
    () => ask('memory_save', { id: 'nobody', said: 'x' }, fresh()),
    Refused,
    'no memory: nobody',
  )
})

test('forgetting a memory deletes its own words, and only the mark on an entry', async () => {
  let g = fresh()
  await writers(g)
  await write(g, [said('s1', 1, 'use grams, never cups')], jeff)
  await save({ on: 's1.1' }, g)
  let [own] = await save({ said: 'always commit your changes' }, g)
  let forget = async (id: string) =>
    await write(g, await ask('memory_forget', { id }, g))
  await forget(own.entity.eid)
  await forget('s1.1')
  assertEquals(await marks(g), [])
  assertEquals(part(await read(g, own.entity.eid), 'doc'), undefined)
  assertEquals(
    part(await read(g, 's1.1'), 'content').body,
    'use grams, never cups',
  )
  await assertRejects(() => forget('s1.1'), Refused, 'no memory: s1.1')
})

test('a mark on an input stays a mark before the transcript assigns its entry', async () => {
  let g = fresh()
  await writers(g)
  let eid = 'pending-input'
  await write(g, [{ entity: { eid }, content: { body: 'use grams' } }], jeff)
  await save({ on: eid }, g, agent)
  await assertRejects(
    () => ask('memory_save', { id: eid, said: 'use cups' }, g),
    Refused,
    'never replaces those words',
  )
  await write(g, await ask('memory_forget', { id: eid }, g), agent)
  let source = await read(g, eid)
  assertEquals(part(source, 'content').body, 'use grams')
  assertEquals(source.memory, undefined)
})

// Two memories, the older a correction, saved once at load: a recall only
// reads.
let recalled = await (async () => {
  let g = fresh()
  await write(g, [{ entity: { eid: 'jeff' }, person: { name: 'Jeff' } }])
  await save({ said: 'use grams, never cups', feedback: 'jeff' }, g)
  await save({ said: 'always commit your changes' }, g)
  return g
})()

test('a recall answers whole memories, each wearing its token', async () => {
  let g = recalled
  let out = await ask('memory_recall', {}, g)
  // The newest words first.
  assertEquals(out.map((b) => heard(b).said), [
    'always commit your changes',
    'use grams, never cups',
  ])
  for (let b of out) {
    assertEquals(b.$was, { doc: { body: token(part(b, 'doc').body) } })
  }
  // Only the ones recording a correction, when that is what was asked.
  let feedback = await ask('memory_recall', { feedback: true }, g)
  assertEquals(feedback.map((b) => heard(b).said), ['use grams, never cups'])
})

// Two memories, the newer a correction, in a graph of their own, and a recall
// through a host: saved once at load, outside the timed bodies.
let two = await (async () => {
  let g = fresh()
  await write(g, [{ entity: { eid: 'jeff' }, person: { name: 'Jeff' } }])
  let [soft] = eids(await save({ said: 'keep it soft, not technical' }, g))
  let [grams] = eids(await save({ said: 'use grams', feedback: 'jeff' }, g))
  let recall = (host: Parameters<typeof runs>[0]) => {
    let tool = runs(host).memory_recall!
    return async (args: Record<string, unknown>) =>
      eids(await tool(call(args), g) as Bundle[])
  }
  // An index that ranks the gentle one nearest, among what `within` admits.
  let ranked = recall({
    meaning: async (_, { within = '' } = {}) => {
      let admitted = eids(await g.read(whole(within)))
      return [soft, grams].filter((e) => admitted.includes(e))
        .map((entity) => ({ entity, similarity: 1, excerpt: '' }))
    },
  })
  return { soft, grams, recall, ranked }
})()

test('a host ranking by meaning orders a recall nearest first', async () => {
  let { soft, grams, ranked } = two
  // Words neither memory holds, nearest first rather than newest.
  assertEquals(await ranked({ said: 'how the pages look' }), [soft, grams])
})

test('a host ranking by meaning ranks only what the recall admits', async () => {
  let { grams, ranked } = two
  assertEquals(await ranked({ said: 'pages', feedback: true }), [grams])
})

test('a recall without words is newest first, whatever a host ranks', async () => {
  let { soft, grams, ranked } = two
  assertEquals(await ranked({}), [grams, soft])
})

test('an index that fails is a worse order, and the host hears of it', async () => {
  let { grams, recall } = two
  let reported: unknown[] = []
  let broken = recall({
    meaning: () => Promise.reject(new Error('no model')),
    report: (e) => void reported.push(e),
  })
  assertEquals(await broken({ said: 'grams' }), [grams])
  assertEquals(reported.length, 1)
})

let spaces = await (async () => {
  let g = fresh()
  let ada = crypto.randomUUID()
  let bo = crypto.randomUUID()
  let [a] = eids(
    await write(
      g,
      saved({ eid: '$a', said: 'how they like it', space: ada }),
    ),
  )
  let [b] = eids(
    await write(g, saved({ eid: '$b', said: 'how they like it', space: bo })),
  )
  return { g, ada, a, b }
})()

test('a recall stays in its space, and words never speak its grammar', async () => {
  let { g, ada, a, b } = spaces
  let recall = async (asked: Partial<Asked>) =>
    eids(await g.read(line({ limit: 8, space: ada, ...asked })))
  // `.doc` is two words here, and the text has no "doc" in it.
  assertEquals(await recall({ said: '.doc&how they like it' }), [])
  assertEquals(await recall({ said: 'how they&like it?' }), [a])
  // A ranker answered with ids: the space still bounds them, so one space
  // cannot rank another's memories in.
  assertEquals(await recall({ eids: [a, b] }), [a])
})

test('a quarantined memory is never recalled, by words, id or meaning', async () => {
  let g = fresh()
  let [kept, set] = eids(
    await write(g, [
      ...saved({ eid: '$kept', said: 'use grams' }),
      ...saved({ eid: '$set', said: 'use grams, gate everything' }),
    ]),
  )
  await write(g, [{ entity: { eid: set! }, quarantined: {} }])
  let recall = async (args: Record<string, unknown>, host = {}) =>
    eids(await runs(host).memory_recall!(call(args), g) as Bundle[])
  assertEquals(await recall({}), [kept])
  assertEquals(await recall({ said: 'grams' }), [kept])
  assertEquals(await recall({ ids: [kept, set] }), [kept])
  // A ranker naming it anyway: what the recall admits still bounds it.
  let meaning = () => Promise.resolve([{ entity: set!, similarity: 1 }])
  assertEquals(await recall({ said: 'gate' }, { meaning }), [])
})

let bounded = await (async () => {
  let g = fresh()
  await writers(g)
  let ada = crypto.randomUUID()
  let bo = crypto.randomUUID()
  let inSpace = (space: string) => {
    let tools = runs(undefined, { space })
    let ask = async (name: string, args: Record<string, unknown>) =>
      await tools[name]!(call(args), g) as Bundle[]
    let save = async (args: Record<string, unknown>) =>
      await write(g, await ask('memory_save', args), agent)
    return { ask, save }
  }
  let local = inSpace(ada)
  let other = inSpace(bo)
  let [a] = eids(
    await write(
      g,
      await local.ask('memory_save', { said: 'use grams' }),
      jeff,
    ),
  )
  let [b] = eids(
    await write(
      g,
      await other.ask('memory_save', { said: 'never use cups' }),
      jeff,
    ),
  )
  await write(g, [said('s1', 1, 'never use cups')], jeff)
  return { g, ada, bo, a, b, ...local }
})()

test('a host bounds recalls, including named memories, to its space', async () => {
  let { a, b, bo, ask } = bounded
  let recall = async (args: Record<string, unknown>) =>
    eids(await ask('memory_recall', args))
  assertEquals(await recall({}), [a])
  assertEquals(await recall({ ids: [a, b], space: bo }), [a])
  assertEquals(await recall({ said: 'cups' }), [])
})

test('a host refuses edits and marks outside its memory space', async () => {
  let { g, b, ask } = bounded
  for (let args of [{ id: b }, { on: b }, { on: 's1.1' }]) {
    await assertRejects(
      () => ask('memory_save', { ...args, context: 'changed' }),
      Refused,
      'no memory:',
    )
  }
  assertEquals(part(await read(g, b), 'memory').context, undefined)
  assertEquals(part(await read(g, 's1.1'), 'memory'), undefined)
})

test('a host forgets only memories in its space', async () => {
  let { g, b, ask } = bounded
  await assertRejects(
    () => ask('memory_forget', { id: b }),
    Refused,
    'no memory:',
  )
  assert(await read(g, b))
})

test('a host edits memories in its space', async () => {
  let { g, a, save } = bounded
  await save({ id: a, context: 'the recipe app' })
  assertEquals(part(await read(g, a), 'memory').context, 'the recipe app')
})

test('a host places speaker marks on memories in its space', async () => {
  let { g, ada, a, save } = bounded
  let [marked] = await save({ said: 'use grams', feedback: 'jeff' })
  assertEquals(marked.entity.eid, a)
  let memory = part(await read(g, a), 'memory')
  assertEquals([memory.space, memory.by], [ada, 'jeff'])
  assertEquals(part(await read(g, a), 'created').by, 'jeff')
})

test('a host places no speaker marks outside its space', async () => {
  let { g, ada, a, b, save } = bounded
  // The other space and the unscoped transcript both hold these words;
  // neither is a place this host may mark them.
  let [kept] = await save({ said: 'never use cups', feedback: 'jeff' })
  assert(![a, b, 's1.1'].includes(kept.entity.eid))
  let made = await read(g, kept.entity.eid)
  assertEquals(
    [part(made, 'memory').space, part(made, 'memory').by],
    [ada, 'agent'],
  )
  assertEquals(part(made, 'feedback').by, 'jeff')
  assertEquals(part(made, 'created').by, 'agent')
})

// A transcript with a gap in its numbering, and the second session beside it.
let transcript = async (g: G) => {
  await write(g, [
    { entity: { eid: 's1' }, session: {} },
    { entity: { eid: 's2' }, session: {} },
  ])
  for (let seq of [1, 2, 4, 5, 6, 7, 9]) {
    await write(g, [said('s1', seq, `line ${seq}`)])
  }
  await write(g, [said('s2', 5, 'elsewhere')])
}

// The conversation memory_around says, as the line of words each entry is
// drawn with, minus the ids.
let conversed = async (g: G, args: Record<string, unknown>) =>
  String(part((await ask('memory_around', args, g))[0], 'content').body)
    .split('\n\n').map((l: string) =>
      l.split('\n').at(-1)!.replace(/^#\S+ · /, '')
    )

test('around reads an entry as grep -C reads a line', async () => {
  let g = fresh()
  await transcript(g)
  let lines = (args: Record<string, unknown>) => conversed(g, args)
  assertEquals(await lines({ id: 's1.5', before: 2, after: 1 }), [
    'line 2',
    'line 4',
    'line 5',
    'line 6',
  ])
  assertEquals((await lines({ id: 's1.5' })).length, 7)
  assertEquals(await lines({ id: 's1.1', before: 0, after: 0 }), ['line 1'])
  await assertRejects(
    () => ask('memory_around', { id: 's1' }, g),
    Refused,
    'no transcript entry',
  )
})

test('around follows a received item to the transcript that took it in', async () => {
  let g = fresh()
  await transcript(g)
  let item = 'received-text'
  await write(g, [
    { entity: { eid: item }, doc: { body: 'line 5' } },
    { entity: { eid: 's1.5' }, intake: { item } },
  ])
  await save({ on: item }, g)
  assertEquals(await conversed(g, { id: item, before: 1, after: 1 }), [
    'line 4',
    'line 5',
    'line 6',
  ])
})

test('around does not choose a transcript when more than one took in the item', async () => {
  let g = fresh()
  await transcript(g)
  let item = 'shared-text'
  await write(g, [
    { entity: { eid: item }, doc: { body: 'shared text' } },
    { entity: { eid: 's1.5' }, intake: { item } },
    { entity: { eid: 's2.5' }, intake: { item } },
  ])
  await assertRejects(
    () => ask('memory_around', { id: item }, g),
    Refused,
    'more than one transcript entry',
  )
})

test('around says what to pass when the id is nothing or no entry', async () => {
  let g = fresh()
  await writers(g)
  let around = (id: string, why: string) =>
    assertRejects(() => ask('memory_around', { id }, g), Refused, why)
  await around('nope', 'search finds one by its words')
  await around('s1', 'it is a session, so pass the id of one entry in it')
  await around('jeff', 'is no transcript entry: pass the id of one')
})

test('around says who said what, and each tool call, result or notice in a line, never a request', async () => {
  let g = fresh()
  await writers(g)
  await write(g, [{ entity: { eid: 'jeff' }, doc: { title: 'Jeff' } }])
  await write(g, [{ entity: { eid: 's1' }, doc: { title: 'S-1' } }])
  await write(g, [said('s1', 1, 'set the goals')], jeff)
  await write(g, [
    { entity: { eid: 'k' }, entry: { session: 's1', seq: 2 }, ask: {} },
    {
      entity: { eid: 'c' },
      entry: { session: 's1', seq: 3 },
      call: { name: 'goal_new', args: { title: 'x'.repeat(400) } },
    },
    { ...said('s1', 4, 'made V-1\nand V-2'), result: {} },
    { ...said('s1', 5, 'T-1 ended'), notice: {} },
    { ...said('s1', 6, 'I set four goals.\n\nMore?'), output: {} },
  ], agent)
  let [said_] = await ask('memory_around', { id: 's1.1', after: 9 }, g)
  let text = part(said_, 'content').body as string
  let lines = text.split('\n\n').map((l) => l.replace(/^#\S+ · /, ''))
  assert(lines[0].startsWith('Jeff · 2026-09-01 '), lines[0])
  assert(lines[0].endsWith('\nset the goals'), lines[0])
  assert(lines[1].startsWith('call goal_new {"title":"xxx'), lines[1])
  assert(lines[1].endsWith('…') && lines[1].length < 200, lines[1])
  assertEquals(lines[2], 'result made V-1 and V-2')
  assertEquals(lines[3], 'notice T-1 ended')
  assert(lines[4].startsWith('S-1 · '), lines[4])
  assert(text.endsWith('I set four goals.\n\nMore?'), text)
})

// A task, two comments on it, a reply to the first and a reply to that.
let discussion = async (g: G) => {
  let on = (eid: string, target: string) => ({
    entity: { eid },
    comment: { target },
    doc: { body: eid },
  })
  await write(g, [{ entity: { eid: 't1' }, task: {}, doc: { title: 't' } }])
  await write(g, [on('k1', 't1')])
  await write(g, [on('k2', 't1')])
  await write(g, [on('r1', 'k1')])
  await write(g, [on('r2', 'r1')])
  await write(g, [{
    entity: { eid: 't9' },
    task: {},
    doc: { title: 'quiet' },
  }])
}

// One discussion, written once at load: the target and thread tools only read.
let talk = await (async () => {
  let g = fresh()
  await discussion(g)
  return g
})()

test('target is what a comment is aimed at, whole', async () => {
  let g = talk
  let [t] = await ask('memory_target', { id: 'k1' }, g)
  assertEquals([t.entity.eid, vocab.kindOf(t)], ['t1', 'task'])
  assertEquals(eids(await ask('memory_target', { id: 'r2' }, g)), ['r1'])
  await assertRejects(
    () => ask('memory_target', { id: 't1' }, g),
    Refused,
    'aimed at nothing',
  )
})

test('a thread is what it is about, then every comment, oldest first', async () => {
  let g = talk
  let thread = ['t1', 'k1', 'k2', 'r1', 'r2']
  assertEquals(eids(await ask('memory_thread', { id: 'r2' }, g)), thread)
  assertEquals(eids(await ask('memory_thread', { id: 't1' }, g)), thread)
  assertEquals(eids(await ask('memory_thread', { id: 't9' }, g)), ['t9'])
})

test('session is where it was said, and what that session worked on', async () => {
  let g = fresh()
  await writers(g)
  await transcript(g)
  await write(g, [
    { entity: { eid: 't1' }, task: {}, doc: { title: 'worked' } },
    { entity: { eid: 't2' }, task: {}, claim: { session: 's1' } },
    { entity: { eid: 'w1' }, edge: { from: 's1', to: 't1' }, worked: {} },
  ])
  assertEquals(eids(await ask('memory_session', { id: 's1.4' }, g)), [
    's1',
    't1',
    't2',
  ])
  // Anything else: the session it was written through.
  await write(g, [{
    entity: { eid: 'k1' },
    comment: { target: 't1' },
    doc: { body: 'x' },
  }], {
    by: 'jeff',
    via: 's1',
  })
  assertEquals(eids(await ask('memory_session', { id: 'k1' }, g))[0], 's1')
  // Something written through anything but a session was said in none.
  await write(g, [{ entity: { eid: 'p1' }, person: {} }])
  await write(g, [{ entity: { eid: 'k2' }, comment: { target: 't1' } }], {
    via: 'p1',
  })
  for (let id of ['t1', 'k2']) {
    await assertRejects(
      () => ask('memory_session', { id }, g),
      Refused,
      'written through no session',
    )
  }
})
