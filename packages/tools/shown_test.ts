// A tool result that answers rows records what it showed: each entity with the
// components and properties it was read with, hashed per property. The
// components the vocabulary keeps out of the journal (`updated`) are left out.
import { test } from '@yaks/testing'
import { assertEquals, assertMatch } from '@std/assert'
import { graph, mint } from '@yaks/graph'
import { tier } from '@yaks/graph/tools'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { runner, toolEid, toolsDoc } from './mod.ts'

let demo = {
  $defs: {
    doc: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' }, body: { type: 'string' } },
    },
    task: {
      component: true,
      type: 'object',
      properties: { status: { type: 'string' } },
    },
  },
}
let vocab = loadVocab([toolsDoc, kernelDoc, provenanceDoc, demo])

test('graph_show records what it showed on its result, hashed per property, not updated', async () => {
  let g = graph({ vocab, storage: ram(vocab) })
  let task = mint()
  await g.apply([{
    entity: { eid: task },
    doc: { title: 'A tool result', body: 'D-552' },
    task: { status: 'wip' },
  }])
  let r = runner(g, { tools: tier().filter((t) => t.name == 'graph_show') })
  let answer = await r.call({
    entity: { eid: mint() },
    call: { to: toolEid('graph_show'), args: { id: task } },
  })
  let result = answer.find((b) => b.result) as unknown as {
    shown: {
      rows: { eid: string; comps: Record<string, Record<string, string>> }[]
    }
  }
  let [row] = result.shown.rows
  assertEquals(row.eid, task)
  assertEquals(Object.keys(row.comps).sort(), ['doc', 'task'])
  assertEquals(Object.keys(row.comps.doc).sort(), ['body', 'title'])
  assertEquals(row.comps.updated, undefined)
  assertMatch(row.comps.doc.title, /^[0-9a-f]{64}$/)
})
