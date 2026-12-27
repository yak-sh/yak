// The sweep asks for float rows each time its queue empties, nearly always to
// find none. Once ANALYZE had counted the vectors, SQLite read every one of
// them to look each up in the empty set, holding the box's worker for seconds
// (bug bace8585).
import { col, eq, insert, val } from '@yaks/sql'
import { statements } from '@yaks/sqlite'
import { equal, ok, test } from '@yaks/testing'
import { SPINE, stepping, TOMBSTONE } from '../sqlite/testing.ts'
import { complete, heal } from './coded.ts'
import { schema, TABLE } from './ddl.ts'
import { pack, packCodes } from './vector.ts'

let { driver, steps } = stepping()
let db = statements(driver)
for (let s of [SPINE, TOMBSTONE, ...schema('shared')]) db.query(s)
let size = 2000
let vec = new Float32Array([1, 0, -1, 0])
let ids = Array.from({ length: size }, (_, i) => i + 1)
db.query(insert('entity', ...ids.map((id) => ({ id, eid: `v-${id}` }))))
db.query(
  insert(
    TABLE,
    ...ids.map((owner) => ({
      owner,
      model: 'coded',
      hash: '',
      vec: packCodes(vec),
    })),
  ),
)
driver.query({ t: 'analyze' })

let cost = async () => {
  let start = steps()
  let healed = await heal(db)
  return { healed, steps: steps() - start }
}

test('finding no float rows reads no vectors, however many are stored', async () => {
  let idle = await cost()
  equal(idle.healed, 0)
  ok(idle.steps < size, `${idle.steps} VM steps over ${size} vectors`)
})

test('healing one float row reads that row alone', async () => {
  db.query({
    t: 'update',
    table: TABLE,
    set: { vec: val(pack(vec)) },
    where: eq(col('owner'), val(size)),
  })
  let one = await cost()
  equal(one.healed, 1)
  ok(one.steps < size, `${one.steps} VM steps over ${size} vectors`)
  ok(complete(db))
})
