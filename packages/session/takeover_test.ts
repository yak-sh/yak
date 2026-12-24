// A new run takes a task from a holder that came to rest, and from no holder
// that is at work or has something to resume it.

import { assertEquals, assertRejects } from '@std/assert'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { effectDoc } from '@yaks/effects'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model'
import { processDoc } from '@yaks/process'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { wakeDoc } from '@yaks/wake/vocab'
import { Bounced } from './bounce.ts'
import { sessionDoc } from './comp.ts'
import { sessions } from './plugin.ts'
import { statusComputed } from './state.ts'
import { atRest, taking } from './takeover.ts'

let vocab = loadVocab([
  kernelDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  effectDoc,
  processDoc,
  edgeDoc,
  taskDoc,
  wakeDoc,
], [kernelKeywords, edgeKeywords])

// A transcript that was asked once and has answered.
let answered = (session: string): Bundle[] => [
  {
    entity: { eid: `${session}:in` },
    entry: { session, seq: 1 },
    content: { body: 'work it' },
    using: {},
  },
  {
    entity: { eid: `${session}:ask` },
    entry: { session, seq: 2 },
    ask: { through: `${session}:in` },
  },
  {
    entity: { eid: `${session}:out` },
    entry: { session, seq: 3 },
    content: { body: 'done for now' },
    output: { source: `${session}:ask` },
  },
]

// `work`, held by `held`, a helper that has answered, with `rows` besides; a
// new run `next` then takes it.
let taken = async (...rows: Bundle[]) => {
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: statusComputed }),
    plugins: [sessions()],
  })
  await g.apply([
    { entity: { eid: 'held' }, session: {}, native: {} },
    { entity: { eid: 'next' }, session: {}, native: {} },
    { entity: { eid: 'work' }, task: {}, claim: { session: 'held' } },
    ...answered('held'),
    ...rows,
  ], { trusted: true })
  let take = async (task = 'work') =>
    await g.apply([await taking(g, task, 'next')], { trusted: true })
  let holder = async (task = 'work') =>
    ((await g.get([task]))[0]?.claim as Comp | undefined)?.session
  return { g, take, holder }
}

let rested = await taken()
test('a new run takes the task of a helper that came to rest', async () => {
  await rested.take()
  assertEquals(await rested.holder(), 'next')
})

let exited = await taken(
  { entity: { eid: 'held' }, native: null, exit: { code: 0 } },
)
test('a new run takes the task of an outside run that exited', async () => {
  await exited.take()
  assertEquals(await exited.holder(), 'next')
})

let kept: [string, Bundle[]][] = [
  ['still at work', [{
    entity: { eid: 'more' },
    entry: { session: 'held', seq: 4 },
    content: { body: 'and this' },
    using: {},
  }]],
  ['parked on a dependency', [
    { entity: { eid: 'first' }, task: {} },
    link('work', 'requires', 'first'),
  ]],
  ['waiting for a wake', [{
    entity: { eid: 'later' },
    wake: { at: '2030-01-01T00:00:00Z', target: 'held' },
  }]],
  ['waiting on its own helper', [
    { entity: { eid: 'sub' }, session: {}, spawned: { parent: 'held' } },
    {
      entity: { eid: 'sub:in' },
      entry: { session: 'sub', seq: 1 },
      content: { body: 'help' },
      using: {},
    },
  ]],
  ['waiting on a run it spawned', [
    { entity: { eid: 'call' }, entry: { session: 'held', seq: 4 }, call: {} },
    {
      entity: { eid: 'run' },
      session: { source: 'call' },
      native: {},
    },
    {
      entity: { eid: 'run:in' },
      entry: { session: 'run', seq: 1 },
      content: { body: 'help' },
      using: {},
    },
    {
      entity: { eid: 'done' },
      entry: { session: 'held', seq: 5 },
      result: { call: 'call' },
    },
    {
      entity: { eid: 'told' },
      entry: { session: 'held', seq: 6 },
      ask: { through: 'done' },
    },
    {
      entity: { eid: 'waits' },
      entry: { session: 'held', seq: 7 },
      content: { body: 'waiting on it' },
      output: { source: 'told' },
    },
  ]],
  ['an outside agent between turns', [
    { entity: { eid: 'held' }, native: null },
  ]],
]
for (let [why, rows] of kept) {
  let one = await taken(...rows)
  test(`a holder ${why} keeps its task`, async () => {
    await assertRejects(one.take, Bounced)
    assertEquals(await one.holder(), 'held')
  })
}

let blockedLeaf = {
  entity: { eid: 'work' },
  blocked: { on: 'Outside approval' },
}
let parkedRoot = [
  { entity: { eid: 'root' }, task: {}, claim: { session: 'held' } },
  link('root', 'requires', 'work'),
]
let leaf = await taken(blockedLeaf, ...parkedRoot)
test('a blocked leaf can be handed off without taking its parked root', async () => {
  assertEquals(await atRest(leaf.g, 'held'), false)
  await assertRejects(() => leaf.take('root'), Bounced)
  await leaf.take()
  assertEquals(await leaf.holder(), 'next')
  assertEquals(await leaf.holder('root'), 'held')
})

let unblocked = await taken(...parkedRoot)
test('a runnable leaf stays with the holder parked on its root', async () => {
  await assertRejects(unblocked.take, Bounced)
  assertEquals(await unblocked.holder(), 'held')
})

let blockedRoot = await taken(blockedLeaf, ...kept[1][1])
test('a blocked task with its own dependency stays parked', async () => {
  await assertRejects(blockedRoot.take, Bounced)
  assertEquals(await blockedRoot.holder(), 'held')
})

let waitingLeaf = await taken(blockedLeaf, ...parkedRoot, ...kept[2][1])
test('a blocked leaf stays with a holder that has a wake due', async () => {
  await assertRejects(waitingLeaf.take, Bounced)
  assertEquals(await waitingLeaf.holder(), 'held')
})

let unheld = await taken(
  { entity: { eid: 'work' }, claim: null },
  { entity: { eid: 'held' }, session: { task: 'work' } },
)
test('a new run takes an unclaimed task its earlier session has finished with', async () => {
  await unheld.take()
  assertEquals(await unheld.holder(), 'next')
})

let lapsed = await taken(
  { entity: { eid: 'work' }, claim: null },
  { entity: { eid: 'held' }, session: { task: 'work' } },
  // News wakes it without a resume, so it is at work and holds nothing.
  {
    entity: { eid: 'news' },
    entry: { session: 'held', seq: 4 },
    intake: { item: 'work' },
    content: { body: 'and this' },
  },
)
test('a new run starts on no unclaimed task whose earlier session is at work', async () => {
  await assertRejects(lapsed.take, Bounced, 'still being worked on by held')
  assertEquals(await lapsed.holder(), undefined)
})
