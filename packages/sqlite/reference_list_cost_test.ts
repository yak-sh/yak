// A list of reference targets is looked up once for the whole read, not once
// in every alternative that names it. The read of what points at the
// deleted (@yaks/graph `pointing`) names the deleted entities in an alternative for
// each reference property: 500 deleted at once read 102,519 rows of the
// platform's directory to find nothing (bug 1e89a330).
import { and, eq, list, or } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { spines } from './write.ts'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let names = Array.from({ length: 24 }, (_, i) => `link${i}`)
let vocab = loadVocab({
  $defs: {
    doc: { component: true, properties: { title: { type: 'string' } } },
    ...Object.fromEntries(names.map((name) => [name, {
      component: true,
      properties: { to: { type: 'string', ref: 'entity' } },
    }])),
  },
})
let { driver, steps } = stepping()
// A host that keeps statements by their text binds its lists, as a Durable
// Object does.
let held = { ...driver, stable: true }
let store = storage(held, vocab)
store.install()
store.raise()
let targets = Array.from({ length: 200 }, (_, i) => `target-${i}`)
await store.tx((tx) =>
  tx.patch([
    ...targets.map((eid) => ({ entity: { eid }, doc: { title: eid } })),
    { entity: { eid: 'holder' }, link7: { to: 'target-3' } },
  ])
)
let pointing = and(
  or(...names.map((name) => eq(`${name}.to`, list(...targets)))),
)
let references = Object.fromEntries(
  [...spines(held, targets)].map(([eid, row]) => [eid, row.id]),
)
let cost = (opts?: Parameters<typeof store.rows>[1]) => {
  let before = steps()
  let eids = store.rows(pointing, opts).map((r) => r.eid)
  return { eids, steps: steps() - before }
}
cost()
let named = cost(), known = cost({ references })

test('a reverse read of many targets looks them up once', () => {
  equal(named.eids, ['holder'])
  equal(known.eids, ['holder'])
  ok(
    named.steps < known.steps * 1.15,
    `${named.steps} steps, ${known.steps} with the targets' ids in hand`,
  )
})
