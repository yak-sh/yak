// The facet a stack composes: its manifest's renames are read for old callers,
// a pending package's old rows as current, and neither lent, the graph's own
// `_lens` rows.
import { equal, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { lensesIn, packageEid } from './described.ts'
import { plugins } from './graph.ts'
import { docs } from './vocab.ts'

let text = { type: 'string' }
let kitchen = {
  label: 'kitchen',
  $defs: {
    recipe: { component: true, properties: { title: text } },
    doc: { component: true, properties: { title: text } },
    titles: {
      lens: true,
      step: 20261003140000,
      ops: [{ rename: { from: 'recipe.title', to: 'doc.title' } }],
    },
  },
}
let vocab = loadVocab([metaDoc, ...docs, kitchen])
let cake = { entity: { eid: 'cake' }, recipe: { title: 'Cake' } }
let host = { vocab }

let lent = graph({
  vocab,
  storage: ram(vocab),
  plugins: plugins(host, { store: { name: 'cook', manifest: () => kitchen } }),
})
test('a stack lends its manifest, and an old caller is read by its renames', () => {
  let speaks = { [packageEid('@app/cook')]: 0 }
  lent.apply([{ ...cake, $speaks: speaks }])
  equal((lent.get(['cake']) as Bundle[])[0].doc, { title: 'Cake' })
  let [old] = lent.read('.recipe', { speaks }) as Bundle[]
  equal(old.recipe, { title: 'Cake' })
})

let storage = ram(vocab)
graph({ vocab, storage }).apply([cake])
let owed = graph({
  vocab,
  storage,
  plugins: plugins(host, { pending: [kitchen] }),
})
test('a row a pending step has not moved is read in its current shape', () => {
  equal((owed.get(['cake']) as Bundle[])[0].doc, { title: 'Cake' })
})

let kept = graph({ vocab, storage: ram(vocab), plugins: plugins(host) })
kept.apply([
  { entity: { eid: packageEid('kitchen') }, _namespace: { name: 'kitchen' } },
  ...lensesIn([kitchen]),
], { trusted: true })
test('lent nothing, it reads the steps its graph keeps', () => {
  kept.apply([{ ...cake, $speaks: { [packageEid('kitchen')]: 0 } }])
  equal((kept.get(['cake']) as Bundle[])[0].doc, { title: 'Cake' })
})
