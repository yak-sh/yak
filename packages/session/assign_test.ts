// Starting an agent: one write holds its task, claim, session and request, and
// a start that is refused leaves nothing behind, here or where it would run.

import { assertEquals, assertRejects } from '@std/assert'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { contextDoc } from '@yaks/context'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model'
import { processDoc } from '@yaks/process'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { assign, type Start } from './assign.ts'
import { Bounced } from './bounce.ts'
import { briefTask } from './opening.ts'
import { sessionDoc } from './comp.ts'
import { sessions } from './plugin.ts'
import { statusComputed } from './state.ts'

let vocab = loadVocab([
  kernelDoc,
  contextDoc,
  docDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  processDoc,
  edgeDoc,
  taskDoc,
], [kernelKeywords, edgeKeywords])

let work: Bundle = {
  entity: { eid: 'work' },
  task: {},
  doc: { title: 'Fix it', body: 'The parser drops a line.' },
}

let setup = async (...rows: Bundle[]) => {
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: statusComputed }),
    plugins: [sessions()],
  })
  await g.apply(rows, { trusted: true })
  let chosen = 0
  let start = (more: Partial<Start> = {}) =>
    assign(g, {
      session: 'next',
      input: 'next-in',
      task: work,
      choose: () => {
        chosen++
        return { using: {}, session: { native: {} } }
      },
      ...more,
    })
  return { g, start, chosen: () => chosen }
}

// A session started for `work` with a request it has yet to answer.
let busy: Bundle[] = [
  work,
  { entity: { eid: 'busy' }, session: { task: 'work' }, native: {} },
  {
    entity: { eid: 'busy-in' },
    entry: { session: 'busy' },
    content: { body: 'work it' },
    using: {},
  },
]

let part = (b: Bundle | undefined, name: string) => b?.[name] as Comp

test('a start writes the claim, the session and a request that is the task', async () => {
  let { g, start } = await setup(work)
  assertEquals(await start({ apart: true, words: 'Check tabs too.' }), {
    session: 'next',
    carried: false,
  })
  let [task, session, input] = await g.get(['work', 'next', 'next-in'])
  assertEquals(part(task, 'claim').session, 'next')
  assertEquals(part(session, 'session').task, 'work')
  let body = 'The parser drops a line.\n\nCheck tabs too.'
  assertEquals(part(input, 'content').body, `Fix it\n\n${body}`)
  // The words are kept on the task, where its next run reads them.
  assertEquals(part(task, 'doc').body, body)
})

test('a task somebody works on is refused before anything is chosen', async () => {
  let { g, start, chosen } = await setup(...busy)
  await assertRejects(() => start(), Bounced)
  assertEquals(chosen(), 0)
  assertEquals((await g.read('.session')).length, 1)
})

test('a caller that carries on hands its words to the run at work', async () => {
  let { g, start, chosen } = await setup(...busy)
  assertEquals(await start({ carry: true, words: 'Check tabs too.' }), {
    session: 'busy',
    carried: true,
  })
  assertEquals(chosen(), 0)
  let said = await g.read('.entry.session=busy .order=entry.seq *')
  assertEquals(part(said.at(-1), 'content').body, 'Check tabs too.')
  let [task] = await g.get(['work'])
  assertEquals(part(task, 'claim').session, 'busy')
})

test('a start that finds no model files no task', async () => {
  let { g, start } = await setup()
  await assertRejects(
    () =>
      start({
        files: true,
        choose: () => {
          throw new Error('no plan has room')
        },
      }),
    Error,
    'no plan has room',
  )
  assertEquals(await g.read('.task'), [])
  await start({ files: true })
  assertEquals((await g.read('.task')).length, 1)
})

// A session waiting on other work, handed `work` as a dependency of it.
let waiting: Bundle[] = [
  work,
  { entity: { eid: 'plan' }, task: {}, doc: { title: 'The plan' } },
  { entity: { eid: 'work' }, claim: { session: 'waiter' } },
  { entity: { eid: 'waiter' }, session: { task: 'plan' }, native: {} },
  {
    entity: { eid: 'waiter-in' },
    entry: { session: 'waiter' },
    content: { body: 'work the plan' },
    using: {},
  },
  // Its turn is under way, so no next one is waiting to hear the words.
  {
    entity: { eid: 'waiter-ask' },
    entry: { session: 'waiter' },
    ask: { through: 'waiter-in' },
  },
]

let refused = await setup(...waiting)
test('a refusal names a holder that was started for other work', async () => {
  await assertRejects(
    () => refused.start({ carry: true }),
    Bounced,
    'work is already claimed by waiter, a session started for plan',
  )
  assertEquals(refused.chosen(), 0)
})

let passed = await setup(...waiting)
test('a starter passes the claim it holds to the run it starts', async () => {
  assertEquals(await passed.start({ carry: true, parent: 'waiter' }), {
    session: 'next',
    carried: false,
  })
  let [task] = await passed.g.get(['work'])
  assertEquals(part(task, 'claim').session, 'next')
})

let own = await setup(...waiting, {
  entity: { eid: 'waiter' },
  session: { task: 'work' },
  native: null,
  process: {},
})
test('a session started for a task keeps it from a run it starts', async () => {
  await assertRejects(
    () => own.start({ carry: true, parent: 'waiter' }),
    Bounced,
    'work is already claimed by waiter',
  )
})

test('only a run on a task somebody named is told to close it', async () => {
  let told = async (task: Bundle) => {
    let { g, start } = await setup()
    await start({ task, files: true, apart: true })
    let [held] = await g.read('.prompt.source="harness:task" *')
    return String(part(held, 'content').body).includes('graph_apply')
  }
  assertEquals(await told(work), true)
  let brief = { ...work, entity: { eid: briefTask('next') } }
  assertEquals(await told(brief), false)
})
