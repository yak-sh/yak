// What points at any of the entities a batch deletes is read before they go
// (@yaks/effects `before`). The hourly sweep forgets 500 refusals at once, and
// asking every reference for every one of them read over 100,000 rows of the
// platform's directory to find nothing (bug 1e89a330): the read costs what the
// references hold of the targets, not the references times the targets.
import { and, eq, list, or } from '@yaks/query'
import { storage } from '@yaks/sqlite'
import { equal, ok, test } from '@yaks/testing'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'

let vocab = platformVocab()
let { driver, steps } = stepping()
// A Durable Object keeps statements by their text and takes few terms in a
// compound.
let store = storage({ ...driver, stable: true, arms: undefined }, vocab)
store.install()
store.raise()
let id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
let refusals = Array.from({ length: 500 }, (_, i) => id(i))
await store.tx((tx) =>
  tx.patch([
    ...refusals.map((eid) => ({ entity: { eid }, refusal: { code: 'x' } })),
    { entity: { eid: id(900) }, comment: { target: id(321) } },
  ])
)
let props = vocab.refProps()
let read = (eids: string[], of = props) =>
  store.rows(and(or(...of.map(([c, p]) => eq(`${c}.${p}`, list(...eids))))))
    .map((r) => r.eid)
// Asked once for its plan, then for its cost with the targets in another
// order, which no kept answer serves.
let cost = (n: number) => {
  let eids = refusals.slice(-n)
  read(eids)
  let before = steps(), found = read([...eids].reverse())
  return { found, steps: steps() - before }
}
let few = cost(50), many = cost(500)

test('a further target costs a reverse read less than a step a reference', () => {
  equal(few.found, [])
  equal(many.found, [id(900)])
  let each = (many.steps - few.steps) / 450
  ok(
    each < props.length / 4,
    `${each} steps a target over ${props.length} references: ` +
      `${few.steps} for 50, ${many.steps} for 500`,
  )
})
