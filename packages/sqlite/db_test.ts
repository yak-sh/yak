// The one door to an embedded database: what `open()` sets on a connection,
// and what its driver does once the connection is closed.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import {
  as,
  col,
  insert,
  isNull,
  lit,
  scan,
  select,
  table,
  val,
} from '@yaks/sql'
import { open as checkpointing } from './checkpoint_worker.ts'
import { due, filled, held, open } from './db.ts'

let value = (v: number) => select({ cols: [as(val(v), 'value')] })

test('a closed database refuses cached and new statements', () => {
  let sql = open(':memory:')
  assertEquals(sql.query(value(1)), [{ value: 1 }])
  sql.close()
  for (
    let operation of [
      () => sql.query(value(2)),
      () => sql.query(select({ cols: [as(lit(3), 'value')] })),
      () =>
        sql.query({ t: 'create table', name: 'stale', cols: [{ name: 'id' }] }),
    ]
  ) assertThrows(operation, Error, 'the database is closed')
})

test('text comes back as it was kept, a leading byte-order mark included', () => {
  let sql = open(':memory:')
  let text = '\ufeffname,group'
  assertEquals(sql.query(select({ cols: [as(val(text), 'value')] })), [{
    value: text,
  }])
  sql.close()
})

let dir = Deno.makeTempDirSync()
let file = open(`${dir}/nested/graph.db`)

test('a file opens in WAL with NORMAL sync, a bounded journal and incremental auto-vacuum', () => {
  let sql = file
  try {
    let pragma = (name: string) => sql.query({ t: 'pragma', name })[0]
    assertEquals(pragma('auto_vacuum'), { auto_vacuum: 2 })
    assertEquals(pragma('journal_mode'), { journal_mode: 'wal' })
    assertEquals(pragma('synchronous'), { synchronous: 1 })
    let limit = pragma('journal_size_limit')?.journal_size_limit
    assert(typeof limit == 'number' && Number.isFinite(limit) && limit >= 0)
  } finally {
    sql.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a file grows a whole MiB at a time', () => {
  let dir = Deno.makeTempDirSync()
  let sql = open(`${dir}/graph.db`)
  try {
    sql.query({ t: 'create table', name: 't', cols: [{ name: 'x' }] })
    sql.query(insert('t', { x: 1 }))
    sql.query({ t: 'pragma', name: 'wal_checkpoint' })
    assertEquals(Deno.statSync(`${dir}/graph.db`).size, 2 ** 20)
  } finally {
    sql.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a WAL that starts over is cut back, so its frames are appended, never written over', () => {
  let dir = Deno.makeTempDirSync()
  let sql = open(`${dir}/graph.db`)
  let wal = () => Deno.statSync(`${dir}/graph.db-wal`).size
  try {
    sql.query({ t: 'create table', name: 't', cols: [{ name: 'x' }] })
    for (let i = 0; i < 50; i++) sql.query(insert('t', { x: 'x'.repeat(3000) }))
    let full = wal()
    sql.query({ t: 'pragma', name: 'wal_checkpoint' })
    sql.query(insert('t', { x: 1 }))
    assert(wal() < full / 10, `the WAL kept ${wal()} of ${full} bytes`)
  } finally {
    sql.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a checkpoint starts the emptied WAL over itself, leaving the next commit no sync', () => {
  let dir = Deno.makeTempDirSync()
  let sql = open(`${dir}/graph.db`)
  let wal = () => Deno.statSync(`${dir}/graph.db-wal`).size
  let checked = checkpointing(`${dir}/graph.db`)
  try {
    sql.query({ t: 'create table', name: 't', cols: [{ name: 'x' }] })
    sql.query({ t: 'pragma', name: 'user_version', value: 7 })
    for (let i = 0; i < 50; i++) sql.query(insert('t', { x: 'x'.repeat(3000) }))
    let full = wal()

    // A writer holding the lock is left alone, not waited for.
    sql.query({ t: 'begin', mode: 'immediate' })
    sql.query(insert('t', { x: 1 }))
    checked.checkpoint()
    sql.query({ t: 'commit' })
    assert(wal() >= full, 'the open writer appended')

    checked.checkpoint()
    let started = wal()
    assert(started < full / 10, `the WAL kept ${started} of ${full} bytes`)
    sql.query(insert('t', { x: 2 }))
    assert(wal() > started, 'the next commit appends')
    assertEquals(sql.query({ t: 'pragma', name: 'user_version' }), [{
      user_version: 7,
    }])
    assertEquals(scan(sql, 't').length, 52)
  } finally {
    checked.close()
    sql.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a file opened without WAL keeps its writes in the one file', () => {
  let dir = Deno.makeTempDirSync()
  let sql = open(`${dir}/copy.db`, { wal: false })
  try {
    sql.query({ t: 'create table', name: 't', cols: [{ name: 'x' }] })
    sql.query(insert('t', { x: 1 }))
    assertEquals(sql.query({ t: 'pragma', name: 'journal_mode' }), [{
      journal_mode: 'delete',
    }])
    sql.close()
    assertEquals([...Deno.readDirSync(dir)].map((f) => f.name), ['copy.db'])
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a database named without a directory makes none', () => {
  let name = `file:${crypto.randomUUID()}?mode=memory&cache=shared`
  open(name).close()
  for (let made of [name, name.slice(0, -1)]) {
    assertThrows(() => Deno.statSync(made), Deno.errors.NotFound)
  }
})

test('an in-memory database leaves the journal size unlimited', () => {
  using sql = scratch()
  assertEquals(sql.query({ t: 'pragma', name: 'journal_size_limit' }), [{
    journal_size_limit: -1,
  }])
})

test('a kept statement answers with the columns the schema now has', () => {
  using sql = scratch()
  sql.query({ t: 'create table', name: 't', cols: [{ name: 'x' }] })
  sql.query(insert('t', { x: 1 }))
  assertEquals(scan(sql, 't'), [{ x: 1 }])
  sql.query({
    t: 'alter table',
    table: 't',
    add: { name: 'y', default: lit(5) },
  })
  assertEquals(scan(sql, 't'), [{ x: 1, y: 5 }])
})

let transaction = open(':memory:')
transaction.query({ t: 'create table', name: 't', cols: [{ name: 'x' }] })
transaction.query(insert('t', { x: 1 }))

test('a kept statement answers with the columns a transaction gave the table', () => {
  using sql = Object.assign(transaction, {
    [Symbol.dispose]: transaction.close,
  })
  let add = (name: string) =>
    sql.query({ t: 'alter table', table: 't', add: { name, default: lit(5) } })
  sql.query({ t: 'begin' })
  assertEquals(scan(sql, 't'), [{ x: 1 }])
  assertEquals(scan(sql, 't'), [{ x: 1 }])
  add('y')
  assertEquals(scan(sql, 't'), [{ x: 1, y: 5 }])
  sql.query({ t: 'savepoint', name: 'inner' })
  add('z')
  assertEquals(scan(sql, 't'), [{ x: 1, y: 5, z: 5 }])
  sql.query({ t: 'rollback', to: 'inner' })
  assertEquals(scan(sql, 't'), [{ x: 1, y: 5 }])
  sql.query({ t: 'commit' })
})

test('an index cannot name a column the table has not gained', () => {
  using sql = scratch()
  sql.query({ t: 'create table', name: 't', cols: [{ name: 'x' }] })
  assertThrows(
    () =>
      sql.query({
        t: 'create index',
        name: 't_y',
        on: 't',
        cols: [col('y')],
      }),
    Error,
    'no such column',
  )
  assertThrows(
    () =>
      sql.query({
        t: 'create index',
        name: 't_x_y',
        on: 't',
        cols: [col('x')],
        where: isNull(col('y')),
      }),
    Error,
    'no such column',
  )
  sql.query({ t: 'alter table', table: 't', add: { name: 'y' } })
  sql.query({ t: 'create index', name: 't_y', on: 't', cols: [col('y')] })
})

let scratch = () => {
  let sql = open(':memory:')
  return { ...sql, [Symbol.dispose]: sql.close }
}

test('the WAL is looked at once a write ends, and not after a read', () => {
  let looks = 0, size = false
  let asks = due(() => (looks++, size))
  let ran = (...said: Parameters<typeof asks>[0][]) => {
    looks = 0
    let asked = said.map((s, i) => asks(s, i < said.length - 1))
    return [looks, asked.at(-1)]
  }
  let read = select({ cols: [col('x')], from: table('t') })
  let write = insert('t', { x: 1 })
  // What the connection opened on is looked at once.
  assertEquals(ran({ t: 'begin' }, read, { t: 'commit' }), [1, false])
  assertEquals(ran({ t: 'begin' }, read, { t: 'commit' }), [0, false])
  assertEquals(ran({ t: 'begin' }, write, read, { t: 'commit' }), [1, false])
  assertEquals(ran(write), [1, false])
  assertEquals(
    ran({ t: 'begin' }, { t: 'drop', kind: 'table', name: 't' }, {
      t: 'commit',
    }),
    [1, false],
  )
  // Giving free pages back writes, though it sets no value.
  assertEquals(
    ran({ t: 'begin' }, { t: 'pragma', name: 'incremental_vacuum', arg: 9 }, {
      t: 'commit',
    }),
    [1, false],
  )
  // A full one is asked about until it is cut back.
  size = true
  assertEquals(ran(write), [1, true])
  assertEquals(ran({ t: 'begin' }, read, { t: 'commit' }), [1, true])
  size = false
  assertEquals(ran({ t: 'begin' }, read, { t: 'commit' }), [1, false])
  assertEquals(ran({ t: 'begin' }, read, { t: 'commit' }), [0, false])
})

test('a WAL another connection filled is cut back when this one asks whether it is full', async () => {
  let dir = Deno.makeTempDirSync()
  let sql = open(`${dir}/graph.db`, { wal: 40_000 })
  let other = open(`${dir}/graph.db`)
  try {
    sql.query({ t: 'create table', name: 't', cols: [{ name: 'x' }] })
    assert(!sql.full!())
    for (let i = 0; i < 50; i++) {
      other.query(insert('t', { x: 'x'.repeat(3000) }))
    }
    assert(sql.full!())
    let until = performance.now() + 5000
    while (sql.full!() && performance.now() < until) {
      await new Promise((r) => setTimeout(r, 5))
    }
    assert(!sql.full!(), 'the WAL was never checkpointed')
  } finally {
    other.close()
    sql.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a WAL past its mark, and a hold on upkeep, are seen through a symlink to the file', () => {
  let dir = Deno.makeTempDirSync()
  Deno.mkdirSync(`${dir}/disk`)
  Deno.writeFileSync(`${dir}/disk/graph.db`, new Uint8Array())
  Deno.symlinkSync(`${dir}/disk/graph.db`, `${dir}/link.db`)
  let sql = open(`${dir}/link.db`)
  try {
    sql.query({ t: 'create table', name: 't', cols: [{ name: 'x' }] })
    let size = Deno.statSync(`${dir}/disk/graph.db-wal`).size
    assert(filled(sql, size)())
    assert(!filled(sql, size + 1)())
    // So is the file that holds its upkeep, as it comes and goes.
    let holding = held(sql),
      hold = `${Deno.realPathSync(dir)}/disk/graph.db-hold`
    assert(!holding())
    Deno.writeFileSync(hold, new Uint8Array())
    assert(holding())
    Deno.removeSync(hold)
    assert(!holding())
  } finally {
    sql.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a hold file says whether it holds all', () => {
  let dir = Deno.makeTempDirSync()
  let sql = open(`${dir}/graph.db`)
  try {
    let holding = held(sql), hold = `${dir}/graph.db-hold`
    let said = [holding()]
    for (let text of ['', 'all\n']) {
      Deno.writeTextFileSync(hold, text)
      said.push(holding())
    }
    assertEquals(said, [false, true, 'all'])
  } finally {
    sql.close()
    Deno.removeSync(dir, { recursive: true })
  }
})
