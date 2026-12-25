import { equal, test } from '@yaks/testing'
import { insert, scan } from '@yaks/sql'
import { statements } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { SPINE, TOMBSTONE } from '../sqlite/testing.ts'
import { compact } from './compact.ts'
import { complete } from './coded.ts'
import { OWED, schema, TABLE } from './ddl.ts'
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
