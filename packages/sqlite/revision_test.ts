import { assert, assertEquals, assertThrows } from '@std/assert'
import { test } from '@yaks/testing'
import { insert, render } from '@yaks/sql'
import { open } from './db.ts'
import { mem } from './testing.ts'
import { revision } from '@yaks/sql'
import { unit } from './unit.ts'

let table = (name: string) => ({
  t: 'create table' as const,
  name,
  cols: [{ name: 'entity', type: 'integer', pk: true }],
})

test('snapshot revisions read no SQL on a single-owner connection', () => {
  let d = mem()
  let schema = revision(d, 'schema'), catalog = revision(d, 'catalog')
  let query = d.query, calls = 0
  d.query = (s) => {
    calls++
    return query(s)
  }
  for (let i = 0; i < 100; i++) {
    assertEquals(revision(d, 'schema'), schema)
    assertEquals(revision(d, 'catalog'), catalog)
  }
  assertEquals(calls, 0)
  d.query(table('entity'))
  assert(revision(d, 'schema') > schema)
  schema = revision(d, 'schema')
  catalog = revision(d, 'catalog')
  d.query(insert('entity', { entity: 1 }))
  assertEquals(revision(d, 'schema'), schema)
  assert(revision(d, 'catalog') > catalog)
})

test('drivers sharing a connection move one revision', () => {
  let d = mem()
  let other = { ...d, connection: d }
  let schema = revision(d, 'schema')
  revision(other, 'schema')
  other.query(table('entity'))
  assert(revision(d, 'schema') > schema)
  assertEquals(revision(other, 'schema'), revision(d, 'schema'))
})

test('snapshot revisions invalidate snapshots made inside a rolled back savepoint', () => {
  let d = mem(), inside = 0
  revision(d, 'schema')
  assertThrows(() =>
    unit(d, () => {
      d.query(table('temporary'))
      inside = revision(d, 'schema')
      throw new Error('undo')
    })
  )
  assert(revision(d, 'schema') > inside)
})

test('snapshot revisions observe other file connections without catalog scans', () => {
  let dir = Deno.makeTempDirSync({ prefix: 'T-65691-revision-' })
  let a = open(`${dir}/test.db`), b = open(`${dir}/test.db`)
  try {
    let schema = revision(a, 'schema')
    b.query(table('entity'))
    assert(revision(a, 'schema') > schema)
    schema = revision(a, 'schema')
    let catalog = revision(a, 'catalog')
    b.query(insert('entity', { entity: 1 }))
    assertEquals(revision(a, 'schema'), schema)
    assert(revision(a, 'catalog') > catalog)
  } finally {
    a.close()
    b.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a file connection reads its versions once a transaction, and again after it', () => {
  let dir = Deno.makeTempDirSync({ prefix: 'T-95308-revision-' })
  let a = open(`${dir}/test.db`), b = open(`${dir}/test.db`)
  try {
    a.query(table('entity'))
    let query = a.query, reads = 0
    a.query = (s) => {
      if (render(s).sql.includes('_version')) reads++
      return query(s)
    }
    let catalog = revision(a, 'catalog')
    unit(a, () => {
      reads = 0
      for (let i = 0; i < 10; i++) revision(a, 'catalog')
      // One statement reads both versions.
      assertEquals(reads, 1)
      a.query(insert('entity', { entity: 1 }))
      assert(revision(a, 'catalog') > catalog)
      catalog = revision(a, 'catalog')
    })
    b.query(insert('entity', { entity: 2 }))
    assert(revision(a, 'catalog') > catalog)
    let schema = revision(a, 'schema')
    b.query(table('other'))
    unit(a, () => assert(revision(a, 'schema') > schema), 'read')
  } finally {
    a.close()
    b.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test("a table's data token stands while other tables are made, and moves when one is dropped", () => {
  let d = mem()
  d.query(table('meta'))
  let at = revision(d, 'data', 'meta')
  d.query(table('other'))
  d.query({
    t: 'create index',
    name: 'other_entity',
    on: 'other',
    cols: [{ t: 'col', name: 'entity' }],
  })
  assertEquals(revision(d, 'data', 'meta'), at)
  d.query(insert('meta', { entity: 1 }))
  assert(revision(d, 'data', 'meta') > at)
  at = revision(d, 'data', 'meta')
  d.query({ t: 'drop', kind: 'table', name: 'other' })
  assert(revision(d, 'data', 'meta') > at)
})
