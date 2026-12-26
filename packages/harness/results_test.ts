import { equal, test, throws } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { contextDoc } from '@yaks/context'
import { toolsDoc } from '@yaks/tools/vocab'
import { modelDoc } from '@yaks/model'
import { docDoc } from '@yaks/doc/vocab'
import { sessionDoc } from '@yaks/session'
import { resultTool, valueReaders } from './results.ts'

let vocab = loadVocab(
  [
    kernelDoc,
    provenanceDoc,
    sessionDoc,
    toolsDoc,
    modelDoc,
    contextDoc,
    docDoc,
  ],
  [kernelKeywords],
)
let g = graph({ storage: ram(vocab), vocab })
await g.apply([
  { entity: { eid: 's' }, session: {} },
  { entity: { eid: 'call' }, entry: { session: 's', seq: 1 }, call: {} },
  {
    entity: { eid: 'valued' },
    entry: { session: 's', seq: 2 },
    result: { call: 'call', value: { rows: [1, 2, 3] } },
    content: { body: '3 rows' },
  },
  {
    entity: { eid: 'prose' },
    entry: { session: 's', seq: 3 },
    result: { call: 'call' },
    content: { body: '{"rows": [4]}' },
  },
  {
    entity: { eid: 'kept' },
    context_output: { source: 'valued', revision: 'r', body: '"kept"' },
  },
  {
    entity: { eid: 'words' },
    entry: { session: 's', seq: 4 },
    content: { body: 'hi' },
  },
])
let query = async (id: string, query: string) =>
  JSON.parse(String(await resultTool(g).run({ id, query }))).values

test('a result line is read by its id: its value, else its words', async () => {
  equal(await query('valued', '.rows[1]'), [2])
  equal(await query('prose', '.rows'), [[4]])
  equal(await query('kept', '.'), ['kept'])
  await throws(() => query('words', '.'), 'unavailable')
})

test('a result is read by the id of its call, in the transcript asking', async () => {
  await g.apply([
    { entity: { eid: 'other' }, session: {} },
    { entity: { eid: 'child' }, session: {}, fork: { from: 'words' } },
    {
      entity: { eid: 'shell' },
      entry: { session: 's', seq: 3.5 },
      call: { id: 'toolu_1' },
    },
    {
      entity: { eid: 'shown' },
      entry: { session: 's', seq: 3.6 },
      result: { call: 'shell' },
      content: { body: 'a long log' },
    },
    {
      entity: { eid: 'running' },
      entry: { session: 's', seq: 3.7 },
      call: { id: 'toolu_2' },
    },
  ])
  let as = (session: string) => ({
    session,
    call: { entity: { eid: 'asking' } },
    entries: () => Promise.resolve([]),
  })
  let ask = async (id: string, session: string) =>
    JSON.parse(
      String(await resultTool(g).run({ id, query: '.' }, as(session))),
    ).values
  let [read, search] = valueReaders(g)
  let at = {
    entity: 'toolu_1',
    component: 'context_output',
    property: 'body',
  }
  for (let session of ['s', 'child']) {
    equal(await ask('toolu_1', session), ['a long log'])
    equal(
      String(await read.run(at, as(session))).split('\n')[1],
      'a long log',
    )
    equal(
      String(await search.run({ ...at, query: 'long' }, as(session)))
        .split('\n')[1],
      'at 2: a long log',
    )
  }
  await throws(() => ask('toolu_1', 'other'), 'unavailable')
  await throws(() => ask('toolu_2', 's'), 'no result yet')
})

test('a result deleted for its age says so, by its id or its call', async () => {
  await g.apply([
    {
      entity: { eid: 'ran' },
      entry: { session: 's', seq: 5 },
      call: { id: 'toolu_3' },
    },
    {
      entity: { eid: 'emptied' },
      entry: { session: 's', seq: 6 },
      result: { call: 'ran' },
      expired: { days: 30, size: 9 },
    },
  ], { trusted: true })
  await throws(() => query('emptied', '.'), 'deleted after 30 days')
  await throws(() => query('ran', '.'), 'deleted after 30 days')
})
