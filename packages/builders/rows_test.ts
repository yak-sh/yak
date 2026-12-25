// Count physical effect writes, not just the runs left after a worker drains.
import { whole } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import { effects } from '@yaks/effects'
import { effectDoc } from '@yaks/effects/vocab'
import { storage } from '@yaks/sqlite'
import { ram } from '@yaks/ram'
import { open } from '@yaks/sqlite/db'
import { as, type Driver, fn, select } from '@yaks/sql'
import { durable } from '../durable-object/testing.ts'
import { driver } from '../durable-object/sql.ts'
import { isPromise } from '@yaks/fp'
import { ids, workshop } from './testing.ts'
import { plugins } from './graph.ts'
import { watches } from './effects.ts'
import { reconcile } from './build.ts'
import { code } from './code.ts'
import { changing } from './change.ts'
import type { And } from '@yaks/query'

let changes = (sql: Driver): number =>
  Number(
    sql.query(select({
      cols: [as(fn('total_changes'), 'n')],
    }))[0].n,
  )

test('ordinary player writes with an immediate builder write zero effect rows', async () => {
  let vocab = workshop([effectDoc])
  let sql = open(':memory:')
  let effectWrites = 0
  let counted: Driver = {
    ...sql,
    query: (s) => {
      let before = changes(sql)
      let rows = sql.query(s)
      if (
        s.t == 'insert' && s.into == 'effect' ||
        s.t == 'update' && s.table == 'effect'
      ) effectWrites += changes(sql) - before
      return rows
    },
  }
  let db = storage(counted, vocab)
  db.install()
  let fx = effects(vocab, { write: (b) => g.apply(b, { trusted: true }) })
  let g = graph({ storage: db, vocab, plugins: [...plugins(), fx] })
  fx.handle(watches({ vocab }))
  try {
    await g.apply([
      { entity: { eid: toolEid('code') }, tool: { name: 'code' } },
      {
        entity: { eid: 'builder' },
        builder: {
          query: '.doc.title=Source',
          to: toolEid('code'),
          immediate: true,
        },
      },
    ])
    // Establish dependencies without starting a worker; all future owed runs stay
    // visible, and there are no asynchronous settling writes to hide the cost.
    let [builder] = await g.get(['builder'])
    let planned = await db.tx((tx) => reconcile(tx, builder, { vocab }))
    await g.apply(planned.writes, { trusted: true })
    effectWrites = 0
    for (let i = 0; i < 20; i++) {
      await g.apply([{
        entity: { eid: 'player' },
        doc: { title: 'Player', body: `step ${i}` },
      }])
    }
    equal(effectWrites, 0)
  } finally {
    sql.close()
  }
})

// A graph with one build a model session answers, and one session nobody's
// build asked for. No worker runs, so every run a write owes stays to be read.
let owing = async () => {
  let vocab = workshop([effectDoc])
  let tool = toolEid('code')
  let fx = effects(vocab)
  let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
  fx.handle(watches({ vocab }))
  await g.apply([
    { entity: { eid: ids.model }, model: { name: 'builder-test' } },
    { entity: { eid: tool }, tool: { name: 'code' } },
    {
      entity: { eid: 'builder' },
      builder: { query: '.doc', to: tool },
      content: { body: 'Draw' },
    },
    { entity: { eid: 'build' }, build: { builder: 'builder', call: 'asked' } },
    { entity: { eid: 'asked' }, call: { to: tool, source: 'build' } },
    { entity: { eid: 'made' }, session: { source: 'asked' } },
    { entity: { eid: 'plain' }, session: {} },
    {
      entity: { eid: 'words' },
      entry: { session: 'plain', seq: 1 },
      content: { body: 'Hel' },
    },
    { entity: { eid: 'shell' }, call: { to: tool } },
  ], { trusted: true })
  let runs = async () => await g.read(whole('.effect&*'))
  let before = new Set((await runs()).map((b) => b.entity.eid))
  return async (rows: Bundle[]) => {
    await g.apply(rows, { trusted: true })
    return (await runs()).filter((b) => !before.has(b.entity.eid))
      .map((b) => b.effect as Comp)
      .map((e) => `${e.handler} ${e.target}`).sort()
  }
}
let line = (eid: string, session: string, seq: number, more: Comp): Bundle => ({
  entity: { eid },
  entry: { session, seq },
  ...more,
})
let ordinary = await owing()
let built = await owing()

test('a session no build asked for owes builders no run', async () => {
  equal(
    await ordinary([
      { entity: { eid: 'words' }, content: { body: 'Hello' } },
      line('ask', 'plain', 2, { ask: { to: ids.model }, attempt: {} }),
      line('cut', 'plain', 3, { failed: { reason: 'cut' } }),
      line('answer', 'plain', 4, { output: { source: 'shell' } }),
    ]),
    [],
  )
})

test("a build's session, its answer and an edited builder each owe their run", async () => {
  equal(
    await built([
      line('ask', 'made', 1, { ask: { to: ids.model }, attempt: {} }),
      { entity: { eid: 'answer' }, output: { source: 'asked', value: {} } },
      { entity: { eid: 'builder' }, content: { body: 'Draw it' } },
    ]),
    [
      'builder_answer answer',
      'builder_edit builder',
      'builder_model_answer ask',
    ],
  )
})

// Workerd commits transactionSync as soon as its callback returns. An async
// plan would commit the player write before the builder's owed call, or
// before the output a code tool answers in place.
test('matching input changes reconcile inside transactionSync', () => {
  let vocab = workshop([effectDoc])
  let held = durable()
  let db = storage(driver(held), vocab)
  db.install()
  let echo = code({
    name: 'echo',
    description: 'Say the body back',
    answer: ({ binding }) => ({
      outputs: [{
        slot: 'main',
        inputs: [binding.entities[0]],
        components: { doc: { body: binding.vars.body } },
      }],
    }),
  })
  let here = { vocab, tools: [echo] }
  let g = graph({ storage: db, vocab, plugins: plugins(null, here) })
  let builder = (eid: string, tool: string): Bundle => ({
    entity: { eid },
    builder: {
      query: '.doc.title=Source, doc.body=$body',
      to: toolEid(tool),
      immediate: true,
    },
  })
  g.apply([
    { entity: { eid: toolEid('code') }, tool: { name: 'code' } },
    builder('builder', 'code'),
    builder('placed', 'echo'),
  ])
  for (let b of g.get(['builder', 'placed']) as Bundle[]) {
    let plan = db.tx((tx) => reconcile(tx, b, here))
    equal(isPromise(plan), false)
    g.apply((plan as { writes: Bundle[] }).writes, { trusted: true })
  }
  let read = (q: string) => g.read(whole(`${q}&*`)) as Bundle[]
  let said = () => read('.built&.chosen').map((b) => (b.doc as Comp).body)
  let wrote = g.apply([{
    entity: { eid: 'source' },
    doc: { title: 'Source', body: 'first' },
  }])
  equal(isPromise(wrote), false)
  // No runner holds either tool: the call waits for one, and the code
  // answered in place left no output or result record beside its take.
  equal([read('.call&!execution').length, said()], [1, ['first']])
  equal(read('.output').length + read('.result').length, 0)
  g.apply([{ entity: { eid: 'source' }, doc: { body: 'second' } }])
  equal([read('.call&!execution').length, said()], [2, ['second']])
  g.apply([{ entity: { eid: 'source' }, $delete: true }])
  equal(read('.build&.build.stale=true').length, 2)
})

let sourceQueries: And[] = []
let sourceTx = {
  read: (q: And) => {
    sourceQueries.push(q)
    return []
  },
} as unknown as Parameters<ReturnType<typeof changing>>[1]
let sourceHook = changing(workshop())

let sourceWrites = Array.from({ length: 65 }, (_, i) => ({
  entity: { eid: `source-${i}` },
  doc: { title: 'Unrelated' },
}))
let sourceNames = [
  'component:*',
  'component:doc',
  ...sourceWrites.map((b) => `entity:${b.entity.eid}`),
]
test('an unrelated large batch bounds dependency probes without reading an arbitrary owner', () => {
  sourceQueries = []
  let writes = [...sourceWrites, sourceWrites[0]]
  equal(sourceHook(writes, sourceTx), writes)
  // Two reusable component selections and two bounded entity selections.
  equal(sourceQueries.length, 4)
  equal(
    sourceQueries.flatMap((q) =>
      q.clauses.flatMap((c) =>
        c.kind == 'pred' && c.path.join('.') == 'builder_dep.source'
          ? c.value?.kind == 'scalar'
            ? [c.value.raw]
            : c.value?.kind == 'list'
            ? c.value.items.map((v) => v.kind == 'scalar' ? v.raw : null)
            : []
          : []
      )
    ),
    sourceNames,
  )
})
