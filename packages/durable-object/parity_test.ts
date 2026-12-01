/// <reference lib="deno.ns" />
// The defining test: the same script of batches through a graph over a Durable
// Object's SQLite and through a graph over the reference adapter, with no
// disagreement anywhere — same bundles returned, same batches refused, same
// entities read back. The script lives beside the reference adapter
// (@yaks/sqlite's parity.ts) because agreeing with it is what it means to be a
// storage adapter.

import { equal, test } from '@yaks/testing'
import { answers, parity, rig } from '../sqlite/parity.ts'
import { store as reference } from '../sqlite/testing.ts'
import { store } from './testing.ts'

test('a durable-object graph and a sqlite graph agree, batch for batch', () => {
  parity(rig(store()), rig(reference()))
})

test('a durable-object graph selects what each query means', () =>
  answers(rig(store())))

let titles = store()
let searches = [
  {
    name: 'a long title',
    needle: 'Error: LIKE or GLOB pattern too complex: SQLITE_ERROR',
    decoy: 'Error: LIKE or GLOB pattern too complex: SQLITE ERROR',
  },
  {
    name: 'escaped wildcards',
    needle: '50%_off '.repeat(5),
    decoy: '500Xoff '.repeat(5),
  },
  {
    name: 'multibyte letters',
    needle: 'Ångström'.repeat(6),
    decoy: 'Angstrom'.repeat(6),
  },
]

titles.tx((tx) =>
  tx.patch(searches.flatMap(({ name, needle, decoy }) => [
    { entity: { eid: name }, doc: { title: `Before ${needle} after` } },
    { entity: { eid: `${name} decoy` }, doc: { title: decoy } },
  ]))
)

for (let { name, needle } of searches) {
  test(`a durable-object graph matches ${name} as a literal substring`, () => {
    let query = `.doc.title~=${JSON.stringify(needle.toLowerCase())}`
    equal(titles.read(query).map((row) => row.entity.eid), [name])
  })
}
