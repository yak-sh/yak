// What the delegation tools write and what a child's report brings back, over a
// graph in memory: no model turns, each tool and delivery called as a function.
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import {
  deliverChild,
  INHERITED,
  sessionTools,
  statusOf,
  textOf,
  transcript,
} from '@yaks/session'
import { pages, transcriptGraph } from '../session/testing.ts'
import { agent } from './agent.ts'

/** A parent session whose latest ask made the call a tool answers. */
let parent = async () => {
  let g = transcriptGraph(pages)
  let entries: Bundle[] = [
    {
      entity: { eid: 'rules' },
      entry: { session: 'p', seq: 1 },
      prompt: { scope: 'shared' },
      content: { body: 'shared snapshot' },
    },
    {
      entity: { eid: 'input' },
      entry: { session: 'p', seq: 2 },
      content: { body: 'parent context' },
      using: { effort: 'low' },
    },
    {
      entity: { eid: 'ask' },
      entry: { session: 'p', seq: 3 },
      ask: { through: 'input' },
    },
    {
      entity: { eid: 'call' },
      entry: { session: 'p', seq: 4 },
      call: { source: 'ask' },
    },
  ]
  await g.apply([{ entity: { eid: 'p' }, session: {} }, ...entries])
  let tools = sessionTools(g)
  let ctx = {
    session: 'p',
    call: entries[3],
    entries: () => Promise.resolve(entries),
  }
  return {
    g,
    ctx,
    tool: (name: string) => tools.find((t) => t.name == name)!,
  }
}
let entriesOf = (g: Graph, session: string) =>
  g.read(line`.entry.session=${session}&.order=entry.seq&*`)

let unset = await parent()
test('a child given no settings asks with its parent’s', async () => {
  let { g, ctx, tool } = unset
  let child = String(await tool('spawn').run({ prompt: 'child work' }, ctx))
  let using = (await entriesOf(g, child)).find((b) => b.using)!.using as Comp
  assertEquals(using.effort, 'low')
})

for (let kind of ['fork', 'spawn']) {
  let { g, ctx, tool } = await parent()
  test(`${kind} records its parent and hands the child its words, context and settings`, async () => {
    let child = String(
      await tool(kind).run({
        prompt: 'child work',
        instructions: 'child instructions',
        model: 'alternate',
        effort: 'high',
      }, ctx),
    )
    let [row] = await g.get([child])
    assertEquals((row.spawned as Comp).parent, 'p')
    assertEquals('fork' in row, kind == 'fork')
    let entries = await entriesOf(g, child)
    let using = entries.find((b) => b.using)!.using as Comp
    let [model] = await g.read('.model.name=alternate&*')
    assertEquals([using.model, using.effort], [model.entity.eid, 'high'])
    let said = entries.map(textOf).join('\n')
    assert(said.includes('child work'))
    assert(said.includes('child instructions'))
    // A fork reads the conversation up to the ask that called it, never the
    // call still open, and is told it is a fork; a spawn starts clean.
    let read = await transcript(g, child)
    assertEquals(
      read.some((b) => textOf(b) == 'parent context'),
      kind == 'fork',
    )
    assert(!read.some((b) => b.call))
    assertEquals(
      read.some((b) => textOf(b).startsWith('You are a fork')),
      kind == 'fork',
    )
    // It is told whose the replies above it are, after the inherited prefix.
    assertEquals(
      entries.some((b) => textOf(b).includes(INHERITED)),
      kind == 'fork',
    )
    assert(read.some((b) => textOf(b) == 'shared snapshot'))
  })
}

// A parent whose spawn was answered at once, waiting on a second ask (`busy`)
// or on the `wait` call that ask made, and its child settled.
let busy = async (waiting: boolean) => {
  let { g, ctx, tool } = await parent()
  await g.apply([
    {
      entity: { eid: 'input' },
      using: {},
    },
    {
      entity: { eid: 'started' },
      entry: { session: 'p', seq: 5 },
      result: { call: 'call' },
      content: { body: 'c' },
    },
    {
      entity: { eid: 'again' },
      entry: { session: 'p', seq: 6 },
      ask: { through: 'started' },
    },
    ...waiting
      ? [{
        entity: { eid: 'waiting' },
        entry: { session: 'p', seq: 7 },
        call: { source: 'again' },
      }]
      : [],
    {
      entity: { eid: 'c' },
      session: {},
      spawned: { parent: 'p', call: 'call' },
    },
    {
      entity: { eid: 'c:input' },
      entry: { session: 'c', seq: 1 },
      content: { body: 'go' },
      using: {},
    },
    {
      entity: { eid: 'out' },
      entry: { session: 'c', seq: 2 },
      content: { body: 'child final' },
      output: { source: 'ask' },
    },
  ])
  return { g, ctx, tool }
}
let asking = await busy(false)

test("a child's report is queued behind the parent's ask in flight and owes it a turn", async () => {
  let { g } = asking
  await deliverChild(g, 'c')
  await g.apply([{
    entity: { eid: 'interim' },
    entry: { session: 'p' },
    content: { body: 'interim' },
    output: { source: 'again' },
  }])
  let entries = await entriesOf(g, 'p')
  let seqs = entries.map((b) => (b.entry as Comp).seq)
  assertEquals(new Set(seqs).size, entries.length)
  let reports = entries.filter((b) => b.delivery)
  assertEquals(reports.map((b) => 'using' in b), [true])
  assertEquals(statusOf(entries), 'pending')
})

let waiting = await busy(true)

test("a wait open while the child's report queues behind it answers with the child's words", async () => {
  let { g, ctx, tool } = waiting
  await deliverChild(g, 'c')
  assertEquals(await g.read('.result.call=waiting&*'), [])
  let [got] = JSON.parse(String(
    await tool('wait').run({ children: ['c'], timeout: 0 }, {
      ...ctx,
      call: { entity: { eid: 'waiting' } },
    }),
  ))
  assertEquals([got.status, got.output], ['settled', 'child final'])
})

let capped = await parent()

test('a host starts no root session past its cap', async () => {
  let a = agent({
    h: {
      g: capped.g,
      vocab: capped.g.vocab,
      me: 'host',
      // No effects are worked: nothing here takes a turn.
      fx: {
        handle: () => {},
        work: () => Promise.resolve(),
        stop: () => Promise.resolve(),
      } as never,
    },
    model: () => Promise.reject(new Error('no turn is taken here')),
    maxSessions: 0,
  })
  await assertRejects(() => a.start('one'), Error, 'live session cap (0)')
  await a.close()
})

let foreign = await parent()
await foreign.g.apply([
  {
    entity: { eid: 'c' },
    session: {},
    spawned: { parent: 'p', call: 'call' },
  },
  // A child's request, as children.ts writes it: the prompt and its `using`.
  {
    entity: { eid: 'c:input' },
    entry: { session: 'c', seq: 1 },
    content: { body: 'go' },
    using: {},
  },
  {
    entity: { eid: 'out' },
    entry: { session: 'c', seq: 2 },
    content: { body: 'final' },
    output: { source: 'ask' },
  },
])

test('completion answers an open delegation call; wait rejects foreign children', async () => {
  let { g, ctx, tool } = foreign
  await deliverChild(g, 'c')
  let [receipt] = await g.read('.result.call=call&*')
  assertEquals(textOf(receipt), 'child c settled\nfinal')
  await assertRejects(() =>
    Promise.resolve(
      tool('wait').run({ children: ['c'] }, { ...ctx, session: 'foreign' }),
    )
  )
})

let quiet = await parent()
await quiet.g.apply(['', '(listening)'].flatMap((body, i): Bundle[] => {
  let child = 'quiet' + i
  return [
    { entity: { eid: child }, session: {}, spawned: { parent: 'p' } },
    {
      entity: { eid: child + ':input' },
      entry: { session: child, seq: 1 },
      content: { body: 'go' },
      using: {},
    },
    ...['Findings.', body].map((body, n) => ({
      entity: { eid: child + ':said' + n },
      entry: { session: child, seq: n + 2 },
      content: { body },
      output: { source: 'ask' },
    })),
  ]
}))

test('a child whose last reply says nothing reports what it said before', async () => {
  let { g } = quiet
  for (let child of ['quiet0', 'quiet1']) await deliverChild(g, child)
  assertEquals(
    (await entriesOf(g, 'p')).filter((b) => b.delivery).map(textOf),
    ['child quiet0 settled\nFindings.', 'child quiet1 settled\nFindings.'],
  )
})

// A fork, its helper and the helper's own helper, each started by a call of the
// level above; the two upper ones have said a first word, the deepest is at
// work.
let deep = await parent()
let levels = ['fork', 'helper', 'deep']
await deep.g.apply(levels.flatMap((name, i): Bundle[] => {
  let above = levels[i - 1] ?? 'p'
  let call = i ? above + ':call' : 'call'
  return [
    {
      entity: { eid: name },
      session: {},
      spawned: { parent: above, call },
    },
    {
      entity: { eid: name + ':input' },
      entry: { session: name, seq: 1 },
      content: { body: name + ' work' },
      using: {},
    },
    ...i < 2
      ? [
        {
          entity: { eid: name + ':ask' },
          entry: { session: name, seq: 2 },
          ask: { through: name + ':input' },
        },
        {
          entity: { eid: name + ':call' },
          entry: { session: name, seq: 3 },
          call: { source: name + ':ask' },
        },
        {
          entity: { eid: name + ':result' },
          entry: { session: name, seq: 4 },
          result: { call: name + ':call' },
          content: { body: 'started' },
        },
        {
          entity: { eid: name + ':first' },
          entry: { session: name, seq: 5 },
          content: { body: name + ' first' },
          output: { source: name + ':ask' },
        },
      ]
      : [],
  ]
}))

test('a child reports once, after the helpers it started, however deep', async () => {
  let { g } = deep
  let told = async () =>
    (await entriesOf(g, 'p')).filter((b) => b.result || b.delivery)
  // Both have settled on a first word while the deepest works.
  await deliverChild(g, 'fork')
  await deliverChild(g, 'helper')
  assertEquals(await told(), [])
  for (let name of ['deep', 'helper', 'fork']) {
    // It reads what it was told since, and answers for good.
    let heard = (await entriesOf(g, name)).at(-1)!.entity.eid
    await g.apply([{
      entity: { eid: name + ':again' },
      entry: { session: name },
      ask: { through: heard },
    }, {
      entity: { eid: name + ':final' },
      entry: { session: name },
      content: { body: name + ' final' },
      output: { source: name + ':again' },
    }])
    await deliverChild(g, name)
  }
  assertEquals((await told()).map((b) => textOf(b).split('\n').at(-1)), [
    'fork final',
  ])
})

let forked = await parent()
await forked.g.apply([{ entity: { eid: 'p' }, fork: { from: 'input' } }])

test('a fork that forks again is told to do the task itself, and starts no child', async () => {
  let { g, ctx, tool } = forked
  await assertRejects(
    () => Promise.resolve(tool('fork').run({ prompt: 'again' }, ctx)),
    Error,
    'You are a fork already',
  )
  assertEquals(await g.read('.spawned&*'), [])
})

let unknown = await parent()

test('a child naming a model nothing knows asks the provider in force, which serves it only once it answers', async () => {
  let { g, ctx, tool } = unknown
  await tool('spawn').run({ prompt: 'one', model: 'opus' }, ctx)
  let [opus] = await g.read('.model.name=opus&*')
  assertEquals(opus.model, { name: 'opus', offered: false })
  assert(opus.pending)
  assertEquals(await g.read(line`.serves .edge.to=${opus.entity.eid}`), [])
})

let tiered = await parent()
let using = {
  entity: { eid: 'using' },
  entry: { session: 'p', seq: 5 },
  using: { grade: 'strong', work: 'code' },
}
await tiered.g.apply([using, {
  entity: { eid: 'call2' },
  entry: { session: 'p', seq: 6 },
  call: {},
}])

test("a child is asked by the tier or the model its spawn names, not its parent's", async () => {
  let { g, ctx, tool } = tiered
  let asked = async (model: string, call: string) => {
    let child = await tool('spawn').run({ prompt: 'one', model }, {
      ...ctx,
      call: { entity: { eid: call } },
      entries: () => Promise.resolve([using]),
    }) as string
    let [input] = await g.read(line`.entry.session=${child}&.using&*`)
    return input.using as Comp
  }
  assertEquals(await asked('small', 'call'), { grade: 'small', work: 'code' })
  let named = await asked('opus', 'call2')
  assertEquals([named.grade, !!named.model], [undefined, true])
})
