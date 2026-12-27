// Claiming a proposed task accepts it, as whoever claimed it.

import { equal, test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { graph } from '@yaks/graph'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task/vocab'
import { loadVocab } from '@yaks/vocab'
import { sessionDoc } from './vocab.ts'

let vocab = loadVocab([kernelDoc, docDoc, edgeDoc, taskDoc, sessionDoc], [
  kernelKeywords,
  edgeKeywords,
])
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([
  { entity: { eid: 'shep' }, doc: { title: 'Shep' } },
  { entity: { eid: 's1' }, session: {} },
  { entity: { eid: 'idea' }, task: {}, proposed: {} },
  { entity: { eid: 'work' }, task: {} },
] as Bundle[], { trusted: true })

test('claiming a proposal accepts it as the claimer, and other work is left alone', async () => {
  await g.apply(
    ['idea', 'work'].map((eid) => ({
      entity: { eid },
      claim: { session: 's1' },
      $actor: { by: 'shep' },
    })),
    { trusted: true },
  )
  let [idea, work] = await g.get(['idea', 'work'])
  let decided = idea.decided as Comp
  equal([decided.verdict, decided.by], ['approved', 'shep'])
  equal(work.decided, undefined)
})
