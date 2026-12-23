// A disjunction of reference lists narrowed by what the indexes hold answers
// as the whole one does, whatever its targets' ids, and on an engine allowing
// five terms in a compound.
import { and, eq, list, or, present } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { bounded } from './testing.ts'

let names = Array.from({ length: 40 }, (_, i) => `link${i}`)
let vocab = loadVocab({
  $defs: {
    doc: { component: true, properties: { title: { type: 'string' } } },
    ...Object.fromEntries(names.map((name) => [name, {
      component: true,
      properties: { to: { type: 'string', ref: 'entity' } },
    }])),
  },
})
let driver = bounded({ compoundSelect: 5 })
let store = storage({ ...driver, stable: true, arms: undefined }, vocab)
store.install()
store.raise()
let some = (kind: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${kind}-${i}`)
let docs = (eids: string[]) =>
  eids.map((eid) => ({ entity: { eid }, doc: { title: eid } }))
let targets = some('target', 100)
await store.tx((tx) =>
  tx.patch([
    ...docs(['before']),
    ...docs(targets.slice(0, 50)),
    ...docs(['between']),
    ...docs(targets.slice(50)),
    ...docs(['after']),
    { entity: { eid: 'one' }, link3: { to: 'target-7' } },
    { entity: { eid: 'two' }, link3: { to: 'target-99' } },
    {
      entity: { eid: 'both' },
      link3: { to: 'before' },
      link9: { to: 'target-0' },
    },
    {
      entity: { eid: 'none' },
      link4: { to: 'between' },
      link5: { to: 'after' },
    },
    // More owners between the targets than there are targets.
    ...some('crowd', 150).map((eid) => ({
      entity: { eid },
      link20: { to: 'between' },
    })),
    { entity: { eid: 'crowded' }, link20: { to: 'target-60' } },
  ])
)
let arms = (eids: string[], of = names) =>
  or(...of.map((name) => eq(`${name}.to`, list(...eids))))
let read = (q: ReturnType<typeof and>) =>
  store.rows(q).map((r) => String(r.eid)).sort()

test('a wide reverse read finds every owner and nothing beside', () => {
  equal(read(and(arms(targets))), ['both', 'crowded', 'one', 'two'])
})

test('a wide reverse read of what nothing names finds nothing', () => {
  equal(read(and(arms(targets, names.slice(25)))), [])
})

test('a target with no entity leaves the others found', () => {
  equal(read(and(arms([...targets, 'missing']))), [
    'both',
    'crowded',
    'one',
    'two',
  ])
})

test('a clause beside the alternatives still holds', () => {
  equal(read(and(arms(targets), present('link9'))), ['both'])
  equal(read(and(or(arms(targets), eq('doc.title', 'after')))), [
    'after',
    'both',
    'crowded',
    'one',
    'two',
  ])
})

test('a write is seen by the same read asked again', async () => {
  let q = and(arms(targets.slice(1), names.slice(25)))
  equal(read(q), [])
  await store.tx((tx) => {
    tx.patch([{ entity: { eid: 'late' }, link30: { to: 'target-5' } }])
    equal(tx.read(q).map((b) => b.entity.eid), ['late'])
  })
  equal(read(q), ['late'])
})
