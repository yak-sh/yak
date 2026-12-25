import { equal, test } from '@yaks/testing'
import { insert, scan } from '@yaks/sql'
import { statements } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { SPINE, TOMBSTONE } from '../sqlite/testing.ts'
import { compact } from './compact.ts'
import { complete, heal } from './coded.ts'
import { JOURNAL, OWED, schema, TABLE } from './ddl.ts'
import { hold } from './held.ts'
import { nearest, vectorOf } from './near.ts'
import { triggers } from './owed.ts'
import { pack, packCodes } from './vector.ts'

let db = statements(open(':memory:'))
for (let s of [SPINE, TOMBSTONE, ...schema('shared')]) db.query(s)
let gone = triggers([{ comp: 'doc', prop: 'body' }]).find((t) => t.on == TABLE)!
db.query(gone)
let v = Float32Array.of(1, 0)
for (let id of [1, 2, 3]) {
  db.query(insert('entity', { id, eid: `v-${id}` }))
  db.query(
    insert(TABLE, {
      owner: id,
      model: 'm',
      hash: `h${id}`,
      vec: pack(v),
      at: 'then',
    }),
  )
}
db.query(insert(OWED, { owner: 1, n: 7 }))

test('compaction preserves identities, source stamps and owed work', async () => {
  equal(await compact(db, 0, 2), 2)
  equal(scan(db, TABLE).map((r) => r.vec), [
    packCodes(v),
    packCodes(v),
    pack(v),
  ])
  equal(await compact(db, 0, 2), 2)
  equal(await compact(db, 2, 2), 3)
  equal(await compact(db, 3, 2), null)
  equal(
    scan(db, TABLE),
    [1, 2, 3].map((owner) => ({
      owner,
      model: 'm',
      hash: `h${owner}`,
      vec: packCodes(v),
      at: 'then',
    })),
  )
  equal(scan(db, OWED), [{ owner: 1, n: 7 }])
  equal(complete(db), true)
  let reader = { ...db, ownership: 'shared' as const }
  equal(nearest(reader, v, { model: 'm' }).map((hit) => hit.owner), [1, 2, 3])
  equal(vectorOf(reader, 'v-1', 'm'), v)
})

let shared = statements(open(':memory:'))
for (let s of [SPINE, TOMBSTONE, ...schema('shared')]) shared.query(s)
let add = async (id: number) => {
  shared.query(insert('entity', { id, eid: `v-${id}` }))
  shared.query(insert(TABLE, { owner: id, model: 'm', hash: '', vec: pack(v) }))
  await heal(shared)
}
for (let id of [1, 2, 3]) await add(id)
let reader = { ...shared, ownership: 'shared' as const }
let held = hold(reader, 'm')!

test('a copy in memory does not see the move, and follows the next write', async () => {
  let before = scan(shared, JOURNAL)
  equal(await compact(shared), 3)
  equal(scan(shared, JOURNAL), before)
  await add(4)
  equal(hold(reader, 'm') === held, true)
  equal([held.n, held.slot.has(4)], [4, true])
})
