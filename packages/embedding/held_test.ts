// The copy held in memory answers what reading every vector answers: as it
// loads, after any write behind its back, after another driver clears the
// dirty set it reads, and on shared storage through the journal it follows.
// The corpus is ten times what a search re-scores, so the int8 scan decides
// which vectors reach the float rows.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import {
  among,
  col,
  eq,
  gt,
  insert,
  render,
  scan,
  select,
  type Statements,
  type Stmt,
  table,
  val,
} from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { statements } from '@yaks/sqlite'
import { bury, SPINE, TOMBSTONE } from '../sqlite/testing.ts'
import { BUILD, DIRTY, JOURNAL, schema, TABLE } from './ddl.ts'
import { absorb, FOLLOW, hold, RESCORE } from './held.ts'
import { heal } from './coded.ts'
import { install, prepare } from './native.ts'
import { nearest, type NearOpts } from './near.ts'
import { pack, packCodes, unit, unpack, vectorIn } from './vector.ts'

let model = 'clusters'
let DIM = 32

// A repeatable stream of numbers in [0, 1).
let random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
let next = random(3)
let centres = Array.from(
  { length: 12 },
  () => Float32Array.from({ length: DIM }, () => next() - 0.5),
)
let point = (i: number, draw = next) =>
  unit(centres[i % 12].map((x) => x + (draw() - 0.5) * 0.6))

// Entities `v-<id>`, each with a vector around one of twelve centres, of
// length 1, 4 or 16: its direction is what ranks.
let N = 5 * RESCORE
let corpus = (ownership: Statements['ownership'] = 'exclusive') => {
  let db = statements(open(':memory:'))
  let draw = random(5)
  for (let s of [SPINE, TOMBSTONE, ...schema(ownership)]) db.query(s)
  let ids = Array.from({ length: N }, (_, i) => i + 1)
  db.query(insert('entity', ...ids.map((id) => ({ id, eid: `v-${id}` }))))
  db.query(insert(
    TABLE,
    ...ids.map((id) => ({
      owner: id,
      model,
      hash: '',
      vec: pack(point(id, draw).map((x) => x * 4 ** (id % 3))),
    })),
  ))
  return db
}

// The same database as a file other processes may have open: read row by row.
let read = (db: Statements): Statements => ({ ...db, ownership: 'shared' })

let queries = Array.from({ length: 4 }, (_, i) => point(i))
let screens = [
  undefined,
  // a few, among them vectors written after the copy loaded
  render(select({
    cols: [col('id')],
    from: table('entity'),
    where: among(
      col('id'),
      [3, 12, 50, 97, 131, 188, N, N + 1].map((n) => val(n)),
    ),
  })),
  // most
  render(select({
    cols: [col('id')],
    from: table('entity'),
    where: gt(col('id'), val(40)),
  })),
]

// Every query, under every screen, answered alike by the copy and the rows.
let alike = (
  db: Statements,
  opts: Partial<NearOpts> = {},
  rows = read(db),
) => {
  for (let q of queries) {
    for (let within of screens) {
      let o = { model, limit: 8, within, ...opts }
      assertEquals(nearest(db, q, o), nearest(rows, q, o))
    }
  }
}

// A copy as each owner's scale and codes, whichever slot holds them.
let copy = (db: Statements) => {
  let h = hold(db, model)!
  return new Map(
    [...h.slot].map(([owner, i]) => [
      owner,
      [h.scales[i], ...h.codes.subarray(i * h.dim, (i + 1) * h.dim)],
    ]),
  )
}

let top = (db: Statements, q: Float32Array) =>
  nearest(db, q, { model, limit: 3 }).map((n) => n.entity)

test('the copy answers what reading every vector answers', () => {
  let db = corpus()
  alike(db)
  alike(db, { limit: 30, floor: 0.5 })
  alike(db, { without: 'v-12' })
})

test('a write or delete after the copy loaded counts as it stands', () => {
  let db = corpus()
  let q = queries[0]
  let [first] = top(db, q)
  // the last vector held, which moves into the slot a delete frees
  let last = unpack(
    db.query(select({ from: table(TABLE), where: eq(col('owner'), val(N)) }))[0]
      .vec as Uint8Array,
  )
  db.query(insert('entity', { id: N + 1, eid: `v-${N + 1}` }))
  db.query(insert(TABLE, { owner: N + 1, model, hash: '', vec: pack(q) }))
  db.query({ t: 'delete', from: TABLE, where: eq(col('owner'), val(12)) })
  db.query({
    t: 'update',
    table: TABLE,
    set: { vec: val(pack(point(7))) },
    where: eq(col('owner'), val(Number(first.slice(2)))),
  })
  // one far from q, moved onto it
  let far = nearest(db, q, { model, limit: N }).at(-1)!.owner
  db.query({
    t: 'update',
    table: TABLE,
    set: { vec: val(pack(queries[3])) },
    where: eq(col('owner'), val(far)),
  })
  for (let settled of [false, true]) {
    if (settled) absorb(db)
    assertEquals(top(db, q)[0], `v-${N + 1}`)
    assertEquals(top(db, queries[3])[0], `v-${far}`)
    assertEquals(top(db, last)[0], `v-${N}`)
    alike(db)
  }
  // what the writes left is the copy a load makes now, code for code
  assertEquals(copy(db), copy({ ...db }))
})

test('a copy whose dirty set another driver cleared loads again', () => {
  let db = corpus()
  let other: Statements = { ...db }
  let q = queries[1]
  top(db, q)
  other.query(insert('entity', { id: N + 1, eid: `v-${N + 1}` }))
  other.query(insert(TABLE, { owner: N + 1, model, hash: '', vec: pack(q) }))
  absorb(other)
  assertEquals(top(db, q)[0], `v-${N + 1}`)
  alike(db)
})

// One entity, its vector written while nothing holds a copy, and the dirty
// set naming it.
let fresh = Float32Array.of(1, 0)
let unsettled = () => {
  let db = statements(open(':memory:'))
  for (let s of [SPINE, TOMBSTONE, ...schema()]) db.query(s)
  db.query(insert('entity', { id: 1, eid: 'fresh' }))
  db.query({
    ...insert(TABLE, { owner: 1, model, hash: '', vec: pack(fresh) }),
    or: 'replace',
  })
  return db
}

let settling = unsettled()
test('settling vectors before a search reads no vectors or build metadata', () => {
  let db = settling
  let reads: string[] = []
  let measured: Statements = {
    ...db,
    query: (s) => {
      if (s.t == 'select') reads.push(render(s).sql)
      return db.query(s)
    },
  }
  absorb(measured)
  assertEquals(
    reads.filter((sql) =>
      sql.includes(`\"${TABLE}\"`) || sql.includes(`\"${BUILD}\"`)
    ),
    [],
  )
  let n = Number(db.query(select({ from: table(BUILD) }))[0].n)
  assertEquals(db.query(select({ from: table(DIRTY) })), [])
  absorb(measured)
  assertEquals(Number(db.query(select({ from: table(BUILD) }))[0].n), n)
})

let settled = unsettled()
absorb(settled)
test('a vector settled before any search is near once one asks', () => {
  assertEquals(hold(settled, model)?.size, 1)
  assertEquals(nearest(settled, fresh, { model, limit: 1 })[0].entity, 'fresh')
})

test('a buried entity, or one moved to another model, is no neighbour', () => {
  let db = corpus()
  let q = queries[2]
  let [first, second] = top(db, q)
  bury(db, Number(first.slice(2)))
  db.query({
    t: 'update',
    table: TABLE,
    set: { model: val('next') },
    where: eq(col('owner'), val(Number(second.slice(2)))),
  })
  let now = top(db, q)
  assert(!now.includes(first) && !now.includes(second), now.join())
  absorb(db)
  alike(db)
})

// The corpus on shared storage, coded as the sweep codes it, beside the same
// vectors read row by row; each write goes to both.
let filed = () => {
  let db = corpus('shared')
  heal(db, N)
  let held: Statements = { ...db, ownership: 'shared' }
  let rows = read(corpus())
  for (let r of scan(rows, TABLE)) {
    rows.query({
      t: 'update',
      table: TABLE,
      set: { vec: val(packCodes(vectorIn(r.vec as Uint8Array))) },
      where: eq(col('owner'), val(Number(r.owner))),
    })
  }
  let write = (s: Stmt) => {
    held.query(s)
    rows.query(s)
  }
  let same = () => alike(held, {}, rows)
  return { held, write, same }
}
let changes = (db: Statements) =>
  db.query(select({ cols: [col('seq')], from: table(JOURNAL) })).length

test('a copy of shared storage answers what reading every vector answers, through every write', () => {
  let { held, write, same } = filed()
  same()
  assertEquals(hold(held, model)?.size, N)
  write(insert('entity', { id: N + 1, eid: `v-${N + 1}` }))
  write(insert(TABLE, { owner: N + 1, model, hash: '', vec: pack(queries[0]) }))
  write({ t: 'delete', from: TABLE, where: eq(col('owner'), val(12)) })
  write({
    t: 'update',
    table: TABLE,
    set: { vec: val(pack(queries[3])) },
    where: eq(col('owner'), val(N)),
  })
  same()
  assertEquals(top(held, queries[0])[0], `v-${N + 1}`)
  assertEquals(hold(held, model)?.size, N)
})

test('one search of shared storage scans the codes in place, and a second loads the copy', () => {
  let base = corpus('shared')
  heal(base, N)
  install(base)
  assert(prepare(base))
  let paged = 0
  let db: Statements = {
    ...base,
    ownership: 'shared',
    query: (s) => {
      let rows = base.query(s)
      if (rows.length > 1 && rows[0].vec && rows.length == N) {
        paged += rows.length
      }
      return rows
    },
  }
  let first = top(db, queries[0])
  assertEquals(paged, 0)
  assertEquals(top(db, queries[0]), first)
  assertEquals(paged, N)
})

test('a copy behind changes the journal no longer keeps loads again', () => {
  let { held, write, same } = filed()
  same()
  write({
    t: 'update',
    table: TABLE,
    set: { vec: val(pack(queries[1])) },
    where: eq(col('owner'), val(7)),
  })
  held.query({ t: 'delete', from: JOURNAL })
  write({
    t: 'update',
    table: TABLE,
    set: { vec: val(pack(queries[2])) },
    where: eq(col('owner'), val(9)),
  })
  same()
  assertEquals(top(held, queries[1])[0], 'v-7')
})

test("trimming keeps the journal's newest changes, and a copy past them loads again", () => {
  let { held, write, same } = filed()
  same()
  write({
    t: 'update',
    table: TABLE,
    set: { vec: val(pack(queries[1])) },
    where: eq(col('owner'), val(7)),
  })
  held.query(insert(
    JOURNAL,
    ...Array.from({ length: FOLLOW }, (_, i) => ({ owner: 1 + i % N })),
  ))
  absorb(held)
  assertEquals(changes(held), FOLLOW)
  same()
  assertEquals(top(held, queries[1])[0], 'v-7')
})

test('shared storage holds a copy whichever form its rows are in', () => {
  let db: Statements = { ...corpus('shared'), ownership: 'shared' }
  assertEquals(hold(db, model)?.size, N)
  let before = queries.map((q) => top(db, q))
  heal(db, N)
  assertEquals(queries.map((q) => top(db, q)[0]), before.map((t) => t[0]))
})

test('a screen whose ids its store holds is ranked among them, and not read', () => {
  let db = corpus()
  let ids = new Set([3, 40, 77])
  let within = {
    ...render(select({ cols: [col('no_such_column')], from: table('entity') })),
    held: (most = Infinity) => ids.size > most ? null : ids,
  }
  let hits = nearest(db, queries[0], { model, limit: 5, floor: -1, within })
  assertEquals(new Set(hits.map((h) => h.owner)), ids)
})

test('the first vector written after a load is held without copying the rest', () => {
  let { held, write, same } = filed()
  let codes = hold(held, model)?.codes
  write(insert('entity', { id: N + 1, eid: `v-${N + 1}` }))
  write(insert(TABLE, { owner: N + 1, model, hash: '', vec: pack(queries[0]) }))
  let now = hold(held, model)
  assertEquals(now?.size, N + 1)
  assert(now?.codes === codes)
  same()
})
