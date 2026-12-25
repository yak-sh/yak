// A vector's row may hold floats or int8 codes. Every reader answers the same
// neighbours whichever form each row is in.
import { equal, ok, test } from '@yaks/testing'
import { col, eq, insert, type Statements, val } from '@yaks/sql'
import { statements } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { SPINE, TOMBSTONE } from '../sqlite/testing.ts'
import { complete, heal } from './coded.ts'
import { schema, TABLE } from './ddl.ts'
import { hold } from './held.ts'
import { install, prepare } from './native.ts'
import { nearest, vectorOf } from './near.ts'
import { unjournaled } from './testing.ts'
import { cosine, pack, packCodes, vectorIn, widthOf } from './vector.ts'

let model = 'forms', DIM = 32
// Directions a twentieth of a radian apart, far wider than a code's step.
let point = (turn: number) => {
  let v = new Float32Array(DIM)
  v[0] = Math.cos(turn / 20)
  v[1] = Math.sin(turn / 20)
  return v
}
let ids = Array.from({ length: 30 }, (_, i) => i + 1)

// Odd rows hold codes, the first among them; even rows hold floats.
let mixed = (tables: ReturnType<typeof schema>) => {
  let db = statements(open(':memory:'))
  for (let s of [SPINE, TOMBSTONE, ...tables]) db.query(s)
  db.query(insert('entity', ...ids.map((id) => ({ id, eid: `v-${id}` }))))
  db.query(insert(
    TABLE,
    ...ids.map((id) => ({
      owner: id,
      model,
      hash: '',
      vec: (id % 2 ? packCodes : pack)(point(id)),
    })),
  ))
  return db
}
let near = (db: Statements) =>
  nearest(db, point(10.2), { model, limit: 4 }).map((n) => n.entity)
let expected = ['v-10', 'v-11', 'v-9', 'v-12']

let exclusive = mixed(schema())
test('a copy held in memory ranks floats and codes together', () => {
  ok(hold(exclusive, model))
  equal(near(exclusive), expected)
})

let changed = mixed(schema())
hold(changed, model)
changed.query({
  t: 'update',
  table: TABLE,
  set: { vec: val(packCodes(point(10.2))) },
  where: eq(col('owner'), val(20)),
})
test('a row rewritten as codes is read by a copy already held', () => {
  equal(near(changed), ['v-20', ...expected.slice(0, 3)])
})

let shared: Statements = { ...mixed(unjournaled()), ownership: 'shared' }
test('the row reader ranks floats and codes together', () => {
  equal(near({ ...shared, facilities: undefined }), expected)
})

let native: Statements = { ...mixed(unjournaled()), ownership: 'shared' }
while (heal(native));
install(native)
test('a native scan takes its width and its codes from either form', () => {
  ok(complete(native))
  ok(prepare(native))
  equal(near(native), expected)
})

test('an anchor stored as codes reads back as a unit vector', () => {
  let v = vectorOf(exclusive, 'v-7', model)!
  ok(Math.abs(Math.hypot(...v) - 1) < 1e-6)
  ok(cosine(v, point(7)) > 0.9999)
})

test('a blob says its form and width at every dimension', () => {
  for (let dim of [1, 2, 3, 4, 5, 384, 1024]) {
    let v = new Float32Array(dim).fill(1)
    equal([widthOf(pack(v)), widthOf(packCodes(v))], [dim, dim])
    ok(vectorIn(pack(v)) instanceof Float32Array)
    ok(vectorIn(packCodes(v)) instanceof Int8Array)
    equal(vectorIn(packCodes(v)).length, dim)
  }
})

test('coding codes again changes nothing', () => {
  let once = packCodes(point(7))
  equal(packCodes(vectorIn(once)), once)
})
