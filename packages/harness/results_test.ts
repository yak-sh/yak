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
import { resultTool } from './results.ts'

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
