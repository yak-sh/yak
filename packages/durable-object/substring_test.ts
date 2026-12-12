// Workerd limits the length of native LIKE patterns.
import { equal, test } from '@yaks/testing'
import { store } from './testing.ts'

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
