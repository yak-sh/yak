// A seek is no equality's few: `.deploy .created.by.person` names every row
// the people ever created, and drives only while that is no more than the
// releases. The platform's store read its people's 296,187 `created` rows to
// answer 1,979 releases. Where the people made few, the seek still drives
// (./worn_leaf_cost_test.ts).
import { equal, ok, test } from '@yaks/testing'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let vocab = loadVocab([provenanceDoc, {
  $defs: {
    person: { component: true, type: 'object' },
    deploy: { component: true, type: 'object' },
    doc: { component: true, type: 'object' },
  },
}])

// A person's 300 releases beside `n` documents they wrote, and what reading
// their releases costs, alone and as one arm of several.
let graph = (n: number, q: string) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab)
  s.install()
  let made = (kind: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      entity: { eid: `${kind}-${i}` },
      [kind]: {},
      created: { by: 'ada' },
    }))
  s.tx((tx) =>
    tx.patch([
      { entity: { eid: 'ada' }, person: {} },
      ...made('deploy', 300),
      ...made('doc', n),
    ])
  )
  s.rows(q)
  let before = steps()
  let count = s.rows(q).length
  return { count, steps: steps() - before }
}

for (
  let q of [
    '.deploy .created.by.person',
    '(.deploy .created.by.person)|(.doc .created.by=elsewhere) .limit=500',
  ]
) {
  test(`${q} costs the releases, not everything their people wrote`, () => {
    let small = graph(200, q), large = graph(8000, q)
    equal([small.count, large.count], [300, 300])
    ok(large.steps < small.steps * 2, `${small.steps} -> ${large.steps} steps`)
  })
}
