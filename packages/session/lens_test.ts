// A session row from before `sending` stays one entity, whichever shape reads it.
import { equal, test } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { plugins } from '@yaks/lens/graph'
import { ram } from '@yaks/ram'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { docs as lensDocs } from '@yaks/lens/vocab'
import { sessionDoc } from './comp.ts'
import { sessionLens, sessionPackage, sessionSource } from './lens.ts'

let vocab = loadVocab([metaDoc, ...lensDocs, sessionDoc, sessionSource])
let storage = ram(vocab)
let bare = graph({ vocab, storage })
bare.apply([{
  entity: { eid: 'source' },
  using: { instructions: 'base', tools: [] },
}])
let g = graph({
  vocab,
  storage,
  plugins: plugins({ vocab }, { pending: [sessionLens] }),
})
test('a pending row reads as sending and no empty model choice on the same eid', () => {
  let [row] = g.get(['source']) as Bundle[]
  equal(row.entity.eid, 'source')
  equal(row.sending, { instructions: 'base', tools: [] })
  equal(row.using, undefined)
  let [stored] = bare.get(['source']) as Bundle[]
  equal(stored.using, { instructions: 'base', tools: [] })
})
let old = { [sessionPackage]: 0 }
g.apply([{
  entity: { eid: 'oldpage' },
  using: { effort: 'low', instructions: 'kept', tools: [] },
  $speaks: old,
}], { trusted: true })
test('a kept page writes old fields while a current consumer reads sending', () => {
  let [row] = g.get(['oldpage']) as Bundle[]
  equal(row.using, { effort: 'low' })
  equal(row.sending, { instructions: 'kept', tools: [] })
  let [kept] = g.get(['oldpage'], undefined, { speaks: old }) as Bundle[]
  equal((kept.using as Comp).instructions, 'kept')
})
