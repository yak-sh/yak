import { equal, test } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { expire, type Expiring } from './expire.ts'
import { expiredNote } from './expired.ts'
import { toolsDoc } from './vocab.ts'

let vocab = loadVocab([toolsDoc, {
  $defs: {
    created: {
      component: true,
      type: 'object',
      properties: { at: { type: 'string', format: 'date-time' } },
    },
    ask: { component: true, type: 'object', properties: {} },
    feedback: { component: true, type: 'object', properties: {} },
  },
}])

let now = Date.parse('2026-12-26T00:00:00.000Z')
let old = { at: '2026-11-01T00:00:00.000Z' }
let young = { at: '2026-12-20T00:00:00.000Z' }

let make = async () => {
  let g = graph({ storage: ram(vocab), vocab })
  await g.apply([
    { entity: { eid: 'ask' }, created: old, ask: {} },
    {
      entity: { eid: 'call' },
      created: old,
      call: { name: 'shell', args: { command: 'ls' }, source: 'ask' },
    },
    {
      entity: { eid: 'result' },
      created: old,
      result: { call: 'call', ms: 5, value: { n: 1 } },
      content: { body: 'a long listing' },
    },
    {
      entity: { eid: 'words' },
      created: old,
      output: { source: 'call' },
      content: { body: 'printed' },
    },
    {
      entity: { eid: 'reply' },
      created: old,
      output: { source: 'ask' },
      content: { body: 'the model said' },
    },
    {
      entity: { eid: 'person' },
      created: old,
      result: { call: 'call' },
      feedback: {},
      content: { body: 'a person said' },
    },
    {
      entity: { eid: 'recent' },
      created: young,
      result: { call: 'call' },
      content: { body: 'new' },
    },
  ], { trusted: true })
  let o: Expiring = {
    graph: g,
    days: 30,
    now: () => now,
    erase: async (patches) => {
      await g.apply(patches, { trusted: true })
      return 0
    },
  }
  let body = async (eid: string) =>
    ((await g.get([eid]))[0].content as Comp | undefined)?.body
  return { g, o, body }
}

let one = await make()
let counted = await expire(one.o, { check: true })
let untouched = await one.body('result')
let did = await expire(one.o, { page: 1 })

test('a check counts what would go and writes nothing', () => {
  equal(counted, { read: 2, rows: 2, size: 21 })
  equal(untouched, 'a long listing')
})

test('old output goes, and what ran and how long it took stay', async () => {
  equal(did, counted)
  let [call, result] = await one.g.get(['call', 'result']) as Bundle[]
  equal((call.call as Comp).args, { command: 'ls' })
  equal((result.result as Comp).ms, 5)
  equal((result.result as Comp).value ?? null, null)
  equal(await one.body('result') ?? null, null)
  equal(
    expiredNote(result),
    '[This output was deleted after 30 days. It was 14 characters long.]',
  )
})

test('what the model or a person said stays, and so does newer output', async () => {
  equal(await Promise.all(['reply', 'person', 'recent'].map(one.body)), [
    'the model said',
    'a person said',
    'new',
  ])
})

test('a second pass finds nothing left to do', async () => {
  equal(await expire(one.o), { read: 0, rows: 0, size: 0 })
})

let paced = graph({ storage: ram(vocab), vocab })
await paced.apply([
  { entity: { eid: 'call' }, created: old, call: { name: 'shell', args: {} } },
], { trusted: true })
await paced.apply(
  Array.from({ length: 14 }, (_, i) => ({
    entity: { eid: `r${i}` },
    created: old,
    result: { call: 'call' },
    content: { body: 'a long listing' },
  })),
  { trusted: true },
)
let batches: number[] = []
await expire({
  graph: paced,
  days: 30,
  now: () => now,
  hold: 20,
  erase: async (patches) => {
    batches.push(patches.length)
    await paced.apply(patches, { trusted: true })
    return 10 * patches.length
  },
})

let long: number[] = []
let wide = await make()
await expire({
  ...wide.o,
  most: 20,
  erase: async (patches) => {
    long.push(patches.length)
    await wide.g.apply(patches, { trusted: true })
    return 0
  },
})

test('texts too long to share a transaction go in their own', () => {
  equal(long, [1, 1])
})

test('a slow transaction makes the next ones small enough to fit the hold', () => {
  equal(batches, [10, 2, 2])
})
