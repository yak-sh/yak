// Waiting on a session and reading its end, as `session_wait` and
// `session_peek` answer them.
import { whole } from '@yaks/query'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { graph, identityEid, mint } from '@yaks/graph'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { loadTools } from '@yaks/graph/tools'
import { loadVocab } from '@yaks/vocab'
import { human, idDoc } from '@yaks/id'
import { nameKeywords } from '@yaks/names'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { ids } from '@yaks/id/graph'
import { ram } from '@yaks/ram'
import { docDoc } from '@yaks/doc'
import { taskDoc } from '@yaks/task'
import { notifyDoc } from '@yaks/notify'
import { provenanceDoc } from '@yaks/provenance'
import { modelDoc } from '@yaks/model'
import { personaDoc } from '@yaks/persona'
import { sessionDoc, sessions } from './mod.ts'
import { toolsDoc } from '@yaks/tools/vocab'
import { wakeDoc } from '@yaks/wake/vocab'
import { fileDoc } from '@yaks/file/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import {
  answerOf,
  CallError,
  faulted,
  runner,
  toolEid,
  worded,
} from '@yaks/tools'
import { processDoc, processes } from '@yaks/process'
import { every } from './outcome.ts'
import { runs } from './tools.ts'
import { counting, filler } from './testing.ts'

let comp = (b: Bundle | undefined, name: string) =>
  (b?.[name] ?? undefined) as Comp | undefined

// A host with every word a managed session touches, composed the way `yak
// serve` composes one: the transcript's rules, the process's, and the human
// ids every door takes.
let host = () => {
  let vocab = loadVocab(
    [
      kernelDoc,
      idDoc,
      sessionDoc,
      toolsDoc,
      modelDoc,
      fileDoc,
      machineDoc,
      personaDoc,
      processDoc,
      docDoc,
      taskDoc,
      edgeDoc,
      notifyDoc,
      provenanceDoc,
      wakeDoc,
    ],
    [kernelKeywords, nameKeywords, edgeKeywords],
  )
  let g: Graph = graph({
    storage: ram(vocab, { number: true }),
    vocab,
    plugins: [ids(vocab), sessions(), processes()],
  })
  return { g }
}

let P = identityEid('provider', ['fake'])
let M = identityEid('model', ['fake-1'])

// The shelf a request names: who runs it, what it serves, and the work.
let shelf = [
  { entity: { eid: P }, provider: { name: 'fake', transport: 'process' } },
  { entity: { eid: M }, model: { name: 'fake-1' } },
  {
    entity: { eid: 'the-task' },
    task: {},
    doc: { title: 'ship it', body: 'Keep the owner’s exact requirement.' },
  },
  { ...link(P, 'serves', M), serves: { name: 'fake-1' } },
]

let asked = (g: Graph, args: Record<string, unknown>): [Bundle, Graph] => [
  { entity: { eid: mint() }, call: { args } },
  g,
]

let vocab = loadVocab([docDoc, taskDoc, sessionDoc])
let tools = runs({ vocab }, { poll: 5 })

// A call the way a host makes one: through the runner, which resolves every
// argument the declaration marks a reference before the tool is handed it.
let through = async (
  g: Graph,
  name: string,
  args: Record<string, unknown>,
): Promise<Bundle[]> => {
  let r = runner(g, { tools: loadTools(sessionDoc, tools) })
  await r.ensure()
  let id = mint()
  let records = await r.call({
    entity: { eid: id },
    call: { to: toolEid(name), args },
  })
  if (faulted(records, id)) throw new Error(worded(answerOf(records, id)))
  return answerOf(records, id)
}

let body = (bundles: Bundle[]) =>
  String(comp(bundles[0], 'content')?.body ?? '')

test('a duration is what a person says', () => {
  assertEquals(every('45m', 0), 45 * 60_000)
  assertEquals(every('2h', 0), 2 * 3600_000)
  assertEquals(every('90', 0), 90_000)
  assertEquals(every('', 1234), 1234)
  assertEquals(every(undefined, 7), 7)
})

test('a run is reached by its graph id or its provider id', async () => {
  let { g } = host()
  await g.apply([
    { entity: { eid: 's' }, session: { id: 'provider-run' } },
    { entity: { eid: 'e1' }, entry: { session: 's' }, content: { body: 'go' } },
    {
      entity: { eid: 'e2' },
      entry: { session: 's' },
      content: { body: 'done' },
      output: { source: 's' },
    },
    { entity: { eid: 'e3' }, entry: { session: 's' }, stop: {} },
    { entity: { eid: 's' }, brief: { text: 'shipped it' } },
  ])
  let seen = body(
    await tools.session_peek!(...asked(g, { session: 'provider-run' })),
  )
  assertStringIncludes(seen, 'stopped')
  assertStringIncludes(seen, 'done')
  assertEquals(seen.split('\n').length, 4) // the head, and one line per entry

  let ended = body(await tools.session_wait!(...asked(g, { session: 's' })))
  assertStringIncludes(ended, 'stopped')
  assertStringIncludes(ended, 'shipped it')
})

// A managed run asked to work `y`, which requires the decision `x`: over and
// parked there, as a run that asked a question ends.
let parkedRun = async () => {
  let { g } = host()
  await g.apply([
    ...shelf,
    { entity: { eid: 'x' }, task: {}, doc: { title: 'which?' } },
    { entity: { eid: 'y' }, task: {}, doc: { title: 'do it' } },
    link('y', 'requires', 'x'),
    { entity: { eid: 'run' }, session: { id: 'run' }, process: { pid: 1 } },
    {
      entity: { eid: 'in' },
      entry: { session: 'run' },
      content: { body: 'work y' },
      using: { provider: P, model: M },
    },
    { entity: { eid: 'y' }, claim: { session: 'run' } },
    {
      entity: { eid: 'end' },
      entry: { session: 'run' },
      ask: { through: 'in' },
      stop: {},
    },
    { entity: { eid: 'run' }, exit: { code: 0 } },
  ])
  return { g }
}

test('a peek and a wait say a parked run is parked, and on what', async () => {
  let { g } = await parkedRun()
  let id = human(g.vocab)
  let [y, x] = await g.get(['y', 'x'])
  let line = `parked on ${id(y)}, waiting on ${id(x)}`
  assertStringIncludes(
    body(await tools.session_peek!(...asked(g, { session: 'run' }))),
    line,
  )
  assertStringIncludes(
    body(await tools.session_wait!(...asked(g, { session: 'run' }))),
    line,
  )
})

test('a peek shows the last lines, and refuses what is not a session', async () => {
  let { g } = host()
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    ...[1, 2, 3, 4].map((n) => ({
      entity: { eid: `e${n}` },
      entry: { session: 's' },
      content: { body: `line ${n}` },
      output: { source: 's' },
    })),
    { entity: { eid: 't' }, task: {}, doc: { title: 'not a session' } },
  ])
  let seen = body(
    await tools.session_peek!(...asked(g, { session: 's', lines: 2 })),
  )
  assertEquals(seen.split('\n').length, 3)
  assertStringIncludes(seen, 'line 4')
  assert(!seen.includes('line 1'))

  await assertRejects(
    () => Promise.resolve(tools.session_wait!(...asked(g, { session: 't' }))),
    CallError,
    'not a session',
  )
})

test('a peek says a shown part by its title, never the raw block', async () => {
  let { g } = host()
  let shown = mint()
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    { entity: { eid: shown }, task: {}, doc: { title: 'Pack the tent' } },
    {
      entity: { eid: 'e1' },
      entry: { session: 's' },
      content: {
        body:
          `Here:\n\`\`\`show\n${shown}\n\`\`\`\nand\n\`\`\`show\nT-404\n\`\`\``,
      },
      output: { source: 's' },
    },
  ])
  let seen = body(await tools.session_peek!(...asked(g, { session: 's' })))
  assertStringIncludes(seen, 'Pack the tent')
  assertStringIncludes(seen, '[shows T-404]')
  assert(!seen.includes('```'), seen)
})

let peekGraph = host().g
let [holder, sender, task, knock, notice, unclaimed] = Array.from(
  { length: 6 },
  mint,
)
await peekGraph.apply([
  { entity: { eid: holder }, session: { id: 'task-holder' } },
  { entity: { eid: sender }, session: {} },
  {
    entity: { eid: task },
    task: {},
    doc: { title: 'Claimed work' },
    claim: { session: holder },
  },
  { entity: { eid: knock }, knock: { target: task, from: sender } },
  {
    entity: { eid: notice },
    entry: { session: holder },
    content: { body: 'go' },
  },
  { entity: { eid: unclaimed }, task: {}, doc: { title: 'Unclaimed work' } },
])
let [holderId, senderId, taskId, knockId, noticeId, unclaimedId] =
  (await peekGraph.get([holder, sender, task, knock, notice, unclaimed])).map(
    human(peekGraph.vocab),
  )
let peek = (session: string) => through(peekGraph, 'session_peek', { session })

test('a peek accepts the human id, eid and runner name of a session', async () => {
  for (let id of [holderId, holder, 'task-holder']) {
    assertStringIncludes(body(await peek(id)), holderId)
  }
})

test('a peek names a task and its claiming session', async () => {
  let error = await assertRejects(
    () => peek(taskId),
    Error,
    `${taskId} is a task`,
  )
  assertStringIncludes(error.message, `Related sessions: ${holderId}.`)
  await assertRejects(() => peek(unclaimedId), Error, 'Pass an S- session id.')
})

test('a peek names both sessions related to a knock and the session of an entry', async () => {
  let error = await assertRejects(
    () => peek(knock),
    Error,
    `${knockId} is a knock`,
  )
  assertStringIncludes(
    error.message,
    `Related sessions: ${holderId}, ${senderId}.`,
  )
  await assertRejects(
    () => peek(notice),
    Error,
    `${noticeId} is an entry. Related sessions: ${holderId}.`,
  )
})

test('a peek keeps the entire last multiline output within its entry limit', async () => {
  let { g } = host()
  let final =
    'A final report longer than seventy characters is still entirely readable.\nSecond line of the report\nThird line'
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    {
      entity: { eid: 'e1' },
      entry: { session: 's' },
      content: { body: 'earlier' },
    },
    {
      entity: { eid: 'e2' },
      entry: { session: 's' },
      content: { body: final },
      output: { source: 's' },
    },
  ])
  let seen = body(await through(g, 'session_peek', { session: 's', lines: 1 }))
  assertStringIncludes(seen, final)
  assert(!seen.includes('earlier'))
})

test('a peek bounds transcript reads and previews a large entry', async () => {
  let { g } = host()
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    {
      entity: { eid: 'e1' },
      entry: { session: 's' },
      content: { body: 'earlier' },
    },
    {
      entity: { eid: 'e2' },
      entry: { session: 's' },
      content: { body: 'A'.repeat(100_000) },
      output: { source: 's' },
    },
  ])
  let read = g.read.bind(g), get = g.get.bind(g)
  g.read = ((q: string, ...rest: unknown[]) => {
    if (q.includes('.entry.session=') && !q.includes('.limit=')) {
      throw new Error('unbounded transcript read')
    }
    return read(whole(q), ...rest as [])
  }) as typeof g.read
  g.get =
    (async (ids, comps) =>
      (await get(ids, comps)).map((b) =>
        b.session
          ? { ...b, session: { ...(b.session as Comp), status: 'settled' } }
          : b
      )) as typeof g.get

  let seen = body(
    await tools.session_peek!(...asked(g, {
      session: 's',
      lines: 1,
    })),
  )
  assertStringIncludes(seen, 'settled')
  assertStringIncludes(seen, '[100000 characters total; e2]')
  assert(seen.length < 17_000)
  assert(!seen.includes('earlier'))
})

test('a peek previews an input to a few lines that name the entry holding it whole', async () => {
  let { g } = host()
  let persona = Array.from({ length: 900 }, (_, i) => `persona line ${i}`)
    .join('\n')
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    {
      entity: { eid: 'e1' },
      entry: { session: 's' },
      content: { body: persona },
    },
  ])
  let seen = body(await through(g, 'session_peek', { session: 's', lines: 1 }))
  assertStringIncludes(seen, 'persona line 3')
  assert(!seen.includes('persona line 4'))
  assertStringIncludes(seen, `[${persona.length} characters total; e1]`)
})

test('a transcript-only wait returns when its output settles', async () => {
  let { g } = host()
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    {
      entity: { eid: 'e1' },
      entry: { session: 's' },
      content: { body: 'go' },
      ask: {},
    },
    {
      entity: { eid: 'e2' },
      entry: { session: 's' },
      content: { body: 'finished' },
      output: { source: 'e1' },
    },
    { entity: { eid: 's' }, brief: { text: 'all done' } },
  ])
  let said = body(
    await through(g, 'session_wait', { session: 's', timeout: '0' }),
  )
  assertStringIncludes(said, 'settled')
  assertStringIncludes(said, 'all done')
  assert(!said.includes('still running'))
})

// A run asked of a provider, whose transcript holds two hundred lines before
// its request; `ended`, a managed one whose process exited and whose final
// import receipt is in.
let long = async (ended: boolean) => {
  let { g } = host()
  let line = (seq: number, eid: string, comps: object) => ({
    entity: { eid },
    entry: { session: 's', seq },
    ...comps,
  })
  await g.apply([
    ...shelf,
    {
      entity: { eid: 's' },
      session: {},
      ...ended ? { process: { pid: 1 }, exit: { code: 0 } } : {},
    },
    ...filler('s', 200),
    line(201, 'in', { content: { body: 'work' }, using: { provider: P } }),
    line(202, 'said', {
      content: { body: 'Fixed it' },
      output: { source: 's' },
    }),
    ...ended ? [line(203, 'end', { ask: { through: 'in' }, stop: {} })] : [],
  ])
  return g
}

for (
  let [name, ended, tool, says] of [
    ['a wait on an ended run', true, 'session_wait', 'exited 0'],
  ] as const
) {
  test(`${name} with a long transcript reads its newest lines, not all of them`, async () => {
    let g = await long(ended)
    let read = counting(g)
    let said = body(await tools[tool]!(...asked(g, { session: 's' })))
    assertStringIncludes(said, says)
    if (ended) assertStringIncludes(said, 'Fixed it')
    assert(read() < 100, `read ${read()} rows`)
  })
}

test('a wait answers "still running" rather than killing anything', async () => {
  let { g } = host()
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    { entity: { eid: 'e1' }, entry: { session: 's' }, content: { body: 'go' } },
  ])
  let said = body(
    await tools.session_wait!(...asked(g, { session: 's', timeout: '0' })),
  )
  assertStringIncludes(said, 'still running')
})

test('a wait answers when the server answering it starts to stop', async () => {
  let { g } = host()
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    { entity: { eid: 'e1' }, entry: { session: 's' }, content: { body: 'go' } },
  ])
  let stopping = new AbortController()
  let wait = runs({ vocab, stopping: stopping.signal }, { poll: 5 })
    .session_wait!(...asked(g, { session: 's' }))
  stopping.abort()
  let said = body(await wait)
  assertStringIncludes(said, 'still running')
  assertStringIncludes(said, 'wait again')
})

test("a wait where a call can't stay open answers at once, and a peek reads the host's own count", async () => {
  let { g } = host()
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    { entity: { eid: 'e1' }, entry: { session: 's' }, content: { body: 'go' } },
    { entity: { eid: 'e2' }, entry: { session: 's' }, content: { body: 'on' } },
  ])
  let hosted = runs({ vocab }, { holds: false, lines: 1 })
  let said = body(
    await hosted.session_wait!(...asked(g, { session: 's', timeout: '30m' })),
  )
  assertStringIncludes(said, 'still running; ask again later')
  let seen = body(await hosted.session_peek!(...asked(g, { session: 's' })))
  assertEquals(seen.split('\n').length, 2)
})
