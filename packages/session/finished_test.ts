// A native run a spawn started tells whoever started it when its turn ends,
// as an outside run's exit does; a harness child is told to its parent by the
// runner instead.

import { line } from '@yaks/query'
import { type Bundle, graph } from '@yaks/graph'
import { signed } from '@yaks/graph/provenance'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { idDoc } from '@yaks/id'
import { ids } from '@yaks/id/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { modelDoc } from '@yaks/model/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { processDoc } from '@yaks/process/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { clock, equal, test } from '@yaks/testing'
import { sessionDoc } from './comp.ts'
import { statusComputed } from './state.ts'
import { sessions } from './plugin.ts'
import { finished } from './finished.ts'
import { closings } from './closings.ts'
import { deliverChild, sessionTools } from './children.ts'
import { briefTask } from './opening.ts'

let vocab = loadVocab([
  kernelDoc,
  idDoc,
  provenanceDoc,
  docDoc,
  modelDoc,
  notifyDoc,
  sessionDoc,
  toolsDoc,
  personaDoc,
  projectDoc,
  processDoc,
  taskDoc,
  edgeDoc,
], [kernelKeywords, edgeKeywords])

// A locus that spawned a native run on a task, the run's turn settled with
// its report, and what that end published.
let ended = async (run: Bundle, ...after: Bundle[]) => {
  let g = graph({
    storage: ram(vocab, { computed: statusComputed, number: true }),
    vocab,
    plugins: [ids(vocab), sessions()],
  })
  let s = run.entity.eid
  await g.apply([
    { entity: { eid: 'locus' }, session: { id: 'locus' } },
    { entity: { eid: 'gate' }, task: {}, doc: { title: 'Fix the gate' } },
    ...signed([
      { entity: { eid: 'call' }, call: { args: { task: 'gate' } } },
      run,
      { entity: { eid: 'gate' }, claim: { session: s } },
    ], { via: 'locus' }),
    { entity: { eid: 'in' }, entry: { session: s }, content: { body: 'Go' } },
    { entity: { eid: 'ask' }, entry: { session: s }, ask: { through: 'in' } },
    {
      entity: { eid: 'out' },
      entry: { session: s },
      content: { body: 'Fixed the gate.' },
      output: { source: 'ask' },
    },
  ], { trusted: true })
  await finished(g, s)
  // A checkpoint written after its report tells the same turn no second time.
  await g.apply([{
    entity: { eid: 'after' },
    entry: { session: s },
    content: { body: 'Checkpoint' },
    notice: {},
  }], { trusted: true })
  await finished(g, s)
  for (let row of after) {
    await g.apply([row], { trusted: true })
    await finished(g, s)
  }
  return await g.read(line`.knock *`)
}

test('a native run a spawn started reports its turn on its task and to its starter, once', async () => {
  let [told, ...more] = await ended({
    entity: { eid: 'run' },
    session: { source: 'call' },
    native: {},
  })
  equal(more, [])
  equal(told.comment, { target: 'gate' })
  equal(told.knock, { target: 'locus', outcome: 'open', about: 'gate' })
  equal(
    String((told.doc as { body?: string }).body).endsWith('Fixed the gate.'),
    true,
  )
})

test('a result that lands after a stop or a failure reports it no second time', async () => {
  let run = {
    entity: { eid: 'run' },
    session: { source: 'call' },
    native: {},
  }
  let entry = (eid: string, rest: Record<string, unknown>) => ({
    entity: { eid },
    entry: { session: 'run' },
    ...rest,
  })
  let late = entry('late', {
    result: { call: 'shell' },
    content: { body: 'exit 0' },
  })
  let outcomes = async (...end: Bundle[]) =>
    (await ended(
      run,
      entry('shell', { call: { args: {} } }),
      ...end,
      late,
    )).map((b) => (b.knock as { outcome: string }).outcome)
  equal(await outcomes(entry('stop', { stop: {} })), ['open', 'stopped'])
  equal(
    await outcomes(
      entry('lost', {
        exception: { type: 'Error', value: 'lost' },
        content: { body: 'lost' },
      }),
    ),
    ['open', 'failed'],
  )
})

test('a harness child, or a run no spawn started, publishes nothing', async () => {
  equal(
    await ended({
      entity: { eid: 'run' },
      session: { source: 'call' },
      native: {},
      spawned: { parent: 'locus' },
    }),
    [],
  )
  equal(
    await ended({ entity: { eid: 'run' }, session: {}, native: {} }),
    [],
  )
})

// A locus's helper `run` on task `gate`, which cancelled eleven tasks, and
// whose own helper finished one and the task made from the words it was sent;
// another session finished `else`.
let swept = async () => {
  let g = graph({
    storage: ram(vocab, { computed: statusComputed, number: true }),
    vocab,
    plugins: [ids(vocab), sessions()],
  })
  let twins = Array.from({ length: 11 }, (_, n) => `twin${n}`)
  await g.apply([
    { entity: { eid: 'locus' }, session: { id: 'locus' } },
    {
      entity: { eid: 'run' },
      session: { task: 'gate' },
      native: {},
      spawned: { parent: 'locus' },
    },
    {
      entity: { eid: 'hand' },
      session: {},
      native: {},
      spawned: { parent: 'run' },
    },
    ...['gate', 'one', 'else', briefTask('hand'), ...twins].map((eid) => ({
      entity: { eid },
      task: {},
      doc: { title: eid },
    })),
  ], { trusted: true })
  let mark = (eids: string[], name: string, via: string) =>
    g.apply(
      signed(eids.map((eid) => ({ entity: { eid }, [name]: {} })), { via }),
      { trusted: true },
    )
  await mark(['gate'], 'completed', 'run')
  await mark(twins, 'cancelled', 'run')
  await mark(['one', briefTask('hand')], 'completed', 'hand')
  await mark(['else'], 'completed', 'locus')
  return g
}

test('what a run and its helpers closed is one line, counted, the first ten named', async () => {
  let said = await closings(await swept(), 'run', ['gate'])
  equal(
    said.startsWith(
      'This run also closed 12 other tasks (1 done, 11 cancelled): T-',
    ),
    true,
  )
  equal(said.match(/T-\d+/g)?.length, 10)
  equal(said.endsWith(' and 2 more.'), true)
})

test('a run that closed only its own task says nothing of others', async () => {
  equal(await closings(await swept(), 'hand', ['one']), '')
})

test("a helper's report to its parent carries the count", async () => {
  let g = await swept()
  await g.apply([
    { entity: { eid: 'h1' }, entry: { session: 'hand' }, stop: {} },
    { entity: { eid: 'r1' }, entry: { session: 'run' }, stop: {} },
  ], { trusted: true })
  await deliverChild(g, 'run')
  let told = await g.read(line`.delivery&.entry.session=locus&*`)
  equal(
    told.map((b) =>
      String((b.content as { body?: string }).body)
        .includes('This run also closed 12 other tasks')
    ),
    [true],
  )
})

// A helper that answered, was reminded it still holds its task, and closed it.
let reminded = async (last: string) => {
  let g = graph({
    storage: ram(vocab, { computed: statusComputed, number: true }),
    vocab,
    plugins: [ids(vocab), sessions()],
  })
  let entry = (eid: string, rest: Record<string, unknown>) => ({
    entity: { eid },
    entry: { session: 'run' },
    ...rest,
  })
  await g.apply([
    { entity: { eid: 'locus' }, session: { id: 'locus' }, native: {} },
    { entity: { eid: 'gate' }, task: {}, doc: { title: 'Say pong' } },
    {
      entity: { eid: 'run' },
      session: { task: 'gate' },
      native: {},
      spawned: { parent: 'locus' },
    },
    entry('in', { content: { body: 'Reply pong' } }),
    entry('ask', { ask: { through: 'in' } }),
    entry('out', { content: { body: 'pong' }, output: { source: 'ask' } }),
    entry('nag', { system: {}, content: { body: 'You still hold it.' } }),
    entry('again', { ask: { through: 'nag' } }),
    entry('end', { content: { body: last }, output: { source: 'again' } }),
  ], { trusted: true })
  await finished(g, 'run')
  await deliverChild(g, 'run')
  let [kept] = await g.read(line`.comment.target=gate&*`)
  let [told] = await g.read(line`.delivery&.entry.session=locus&*`)
  let waited = await sessionTools(g).find((t) => t.name == 'wait')!.run(
    { children: ['run'], timeout: 0 },
    {
      session: 'locus',
      call: { entity: { eid: 'wait' } },
      entries: () => Promise.resolve([]),
    },
  )
  return [
    JSON.parse(String(waited))[0].output,
    String((kept.doc as { body?: string }).body),
    String((told.content as { body?: string }).body).split('\n').at(-1),
  ]
}

test("a helper's report stands when its turn after it only passes", async () => {
  equal(await reminded('(listening)'), ['pong', 'pong', 'pong'])
  equal(await reminded('pong, and closed'), [
    'pong, and closed',
    'pong, and closed',
    'pong, and closed',
  ])
})

// A run that reported on its task and let it go, then took another turn on
// `given`, having written `did` through itself. What it reported in all.
let again = async (given: Bundle[], did: Bundle[] = []) => {
  let time = clock()
  let g = graph({
    clock: time,
    storage: ram(vocab, { computed: statusComputed, number: true }),
    vocab,
    plugins: [ids(vocab), sessions()],
  })
  let turn = (n: number) => [
    {
      entity: { eid: `ask${n}` },
      entry: { session: 'run' },
      ask: { through: `in${n}` },
    },
    {
      entity: { eid: `out${n}` },
      entry: { session: 'run' },
      content: { body: `Reply ${n}` },
      output: { source: `ask${n}` },
    },
  ]
  await g.apply([
    { entity: { eid: 'locus' }, session: { id: 'locus' } },
    { entity: { eid: 'peer' }, session: { id: 'peer' } },
    { entity: { eid: 'gate' }, task: {}, doc: { title: 'Fix the gate' } },
    { entity: { eid: 'other' }, task: {}, doc: { title: 'Another' } },
    ...signed([
      { entity: { eid: 'call' }, call: { args: { task: 'gate' } } },
      { entity: { eid: 'run' }, session: { source: 'call' }, native: {} },
    ], { via: 'locus' }),
    {
      entity: { eid: 'in1' },
      entry: { session: 'run' },
      using: {},
      content: { body: 'Go' },
    },
    ...turn(1),
  ], { trusted: true })
  await finished(g, 'run')
  await time.advance(1000)
  await g.apply(given, { trusted: true })
  await time.advance(1000)
  await g.apply([...signed(did, { via: 'run' }), ...turn(2)], { trusted: true })
  await finished(g, 'run')
  return (await g.read(line`.knock.outcome *`)).length
}
let words = (more: Record<string, unknown>): Bundle => ({
  entity: { eid: 'in2' },
  entry: { session: 'run' },
  using: {},
  content: { body: 'Hello' },
  ...more,
})
let knock = (via: string): Bundle[] => [
  ...signed([{
    entity: { eid: 'k' },
    knock: { target: 'run' },
    doc: { body: 'Hello' },
  }], { via }),
  words({ intake: { item: 'k', source: '' } }),
]
let note = (via: string): Bundle[] => [
  ...signed([{
    entity: { eid: 'n' },
    comment: { target: 'gate' },
    knock: { target: 'run' },
    doc: { body: 'Hello' },
  }], { via }),
  words({}),
]
for (
  let [name, reports, given, did] of [
    ['news its bus said', 1, knock('peer')],
    ["another agent's note", 1, note('peer')],
    ["its starter's knock", 2, knock('locus')],
    ["its starter's note", 2, note('locus')],
    ['words of its own transcript', 2, [words({})]],
    ['news it closed a task over', 2, knock('peer'), [
      { entity: { eid: 'other' }, completed: {} },
    ]],
    ['news it wrote its own task over', 2, knock('peer'), [
      { entity: { eid: 'gate' }, doc: { body: 'Found it' } },
    ]],
    ['news it commented on its task over', 2, knock('peer'), [{
      entity: { eid: 'c' },
      comment: { target: 'gate' },
      doc: { body: 'Found it' },
    }]],
  ] as [string, number, Bundle[], Bundle[]?][]
) {
  test(`a finished run given ${name} has reported ${reports == 1 ? 'once' : 'twice'}`, async () => {
    equal(await again(given, did), reports)
  })
}
