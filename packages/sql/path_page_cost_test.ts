// A page beside a path a few rows hold reads those rows, not the order's walk.
import '../sqlite/sqlitepath.ts'
import { Database } from '@yaks/sqlite/testing'
import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parse } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { driver } from '../sqlite/ffi/driver.ts'
import { sqlitePath } from '../sqlite/sqlitepath.ts'
import { type BindOpts, col, compile, insert, type Row } from './mod.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true, properties: {} },
    tool: {
      component: true,
      properties: { name: { type: 'string', index: true } },
    },
    call: {
      component: true,
      properties: { to: { type: 'string', ref: 'tool' } },
    },
    created: {
      component: true,
      properties: {
        at: { type: 'string', format: 'date-time', index: true },
      },
    },
  },
})
let db = new Database(':memory:'), sql = driver(db)
let tables: Record<string, [string, 'integer' | 'text'][]> = {
  entity: [['eid', 'text']],
  tool: [['name', 'text']],
  call: [['to', 'integer']],
  created: [['at', 'text']],
  tombstone: [],
}
for (let [name, cols] of Object.entries(tables)) {
  sql.query({
    t: 'create table',
    name,
    cols: [
      { name: name == 'entity' ? 'id' : 'entity', type: 'integer', pk: true },
      ...cols.map(([name, type]) => ({ name, type })),
    ],
  })
}
for (let [on, prop] of [['created', 'at'], ['tool', 'name'], ['call', 'to']]) {
  sql.query({ t: 'create index', name: `${on}_${prop}`, on, cols: [col(prop)] })
}
sql.query({
  t: 'create index',
  name: 'entity_eid',
  on: 'entity',
  cols: [col('eid')],
})
// Two tools: every call but three names `busy`; `rare` was called three times,
// long ago, and `idle` never.
let tools = { busy: 1, rare: 2, idle: 3 }
let N = 8192
let at = (id: number) =>
  new Date(Date.UTC(2026, 0, 1) + id * 60_000).toISOString()
for (let id = 1; id <= N; id++) {
  sql.query(insert('entity', { id, eid: `row-${id}` }))
  sql.query(insert('created', { entity: id, at: at(id) }))
  if (id <= 3) {
    sql.query(insert('tool', { entity: id, name: Object.keys(tools)[id - 1] }))
  } else {
    let to = [40, 50, 60].includes(id) ? tools.rare : tools.busy
    sql.query(insert('call', { entity: id, to }))
  }
}
let status = Deno.dlopen(sqlitePath, {
  sqlite3_stmt_status: {
    parameters: ['pointer', 'i32', 'i32'],
    result: 'i32',
  },
})
let census: BindOpts = {
  census: {
    held: (c) =>
      ({ call: N - 3, tool: 3, created: N } as Record<string, number>)[c],
    largest: () => N,
  },
}
let read = (line: string) => {
  let q = compile(parse(line), vocab, census)
  let stmt = db.prepare(q.sql)
  try {
    let rows = stmt.all<Row>(...q.params)
    let steps = status.symbols.sqlite3_stmt_status(stmt.unsafeHandle, 4, 0)
    return { eids: rows.map((r) => r.eid), steps, sql: q.sql }
  } finally {
    stmt.finalize()
  }
}

let page = (tool: string) =>
  `.call.to.tool.name=${tool} .order=-created.at .limit=2`

test('a page beside a path few rows hold reads them, not every moment', () => {
  let pages: [string, string[]][] = [['rare', ['row-60', 'row-50']], [
    'idle',
    [],
  ]]
  for (let [tool, eids] of pages) {
    let { eids: got, steps } = read(page(tool))
    assertEquals(got, eids)
    assert(steps < 1_000, `${steps} VM instructions for ${tool}`)
  }
})

// Telling it from a path few rows hold counts its rows to a cap, whatever the
// store holds beyond it.
test('a page beside a path many rows hold walks the order', () => {
  let { eids, steps } = read(page('busy'))
  assertEquals(eids, [`row-${N}`, `row-${N - 1}`])
  assert(steps < 30_000, `${steps} VM instructions for busy`)
})
