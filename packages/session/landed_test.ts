import { graph } from '@yaks/graph'
import { signed } from '@yaks/graph/provenance'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { keyDoc, keyKeywords } from '@yaks/key'
import { provenanceDoc } from '@yaks/provenance'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { gitDoc } from '@yaks/git/vocab'
import { equal, test } from '@yaks/testing'
import { landedLine } from './landed.ts'

let vocab = loadVocab([kernelDoc, provenanceDoc, edgeDoc, keyDoc, gitDoc], [
  kernelKeywords,
  edgeKeywords,
  keyKeywords,
])
let g = graph({ vocab, storage: ram(vocab) })
let sha = 'd352504dc48e56ac0972537761a818db07994804'
await g.apply([{ entity: { eid: 'lander' } }], { trusted: true })
await g.apply(
  signed([{
    entity: { eid: sha },
    commit: { message: 'T-1 Fix the gate\n\nWhy.' },
  }], { via: 'lander' }),
  { trusted: true },
)

test('a report names what its own session landed, and says when that is nothing', async () => {
  equal(
    await landedLine(g, 'lander'),
    'Landed on main (not a check that it is live): d352504dc4 T-1 Fix the gate.',
  )
  equal(await landedLine(g, 'fixer'), 'This run landed no commit.')
})
