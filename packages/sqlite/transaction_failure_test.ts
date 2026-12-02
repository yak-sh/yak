import { assertRejects, assertThrows } from '@std/assert'
import { type Driver, select, table, val } from '@yaks/sql'
import { equal, test } from '@yaks/testing'
import { open } from './db.ts'
import { storage } from './mod.ts'
import { statements } from './statements.ts'
import { shop } from './testing.ts'

let children = (driver: Driver) => {
  let store = storage(driver, shop)
  store.install()
  let sql = statements(driver)
  sql.query({
    t: 'create table',
    name: 'parent',
    cols: [{ name: 'id', type: 'integer', pk: true }],
  })
  sql.query({
    t: 'create table',
    name: 'child',
    cols: [{ name: 'parent', ref: { table: 'parent', cols: ['id'] } }],
  })
  return {
    tx: store.tx,
    defer: () =>
      sql.query({ t: 'pragma', name: 'defer_foreign_keys', value: 'on' }),
    write: (into: string, id: number) =>
      sql.query({ t: 'insert', into, rows: [[val(id)]] }),
    read: () => sql.query(select({ from: table('child') })),
  }
}

test('an asynchronous failed commit rolls back and lets the next file writer in', async () => {
  let dir = Deno.makeTempDirSync()
  let db = open(`${dir}/commit.db`)
  try {
    let p = children(db)
    await assertRejects(
      () =>
        Promise.resolve(p.tx(async () => {
          p.defer()
          p.write('child', 1)
          await Promise.resolve()
        })),
      Error,
      'FOREIGN KEY constraint failed',
    )
    await p.tx(() => {
      p.write('parent', 2)
      p.write('child', 2)
    })
    equal(p.read(), [{ parent: 2 }])
  } finally {
    db.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a synchronous failed commit keeps the next file write subject to the write lock', async () => {
  let dir = Deno.makeTempDirSync()
  let path = `${dir}/commit.db`
  let db = open(path)
  let peer = open(path)
  try {
    let p = children(db)
    assertThrows(
      () =>
        p.tx(() => {
          p.defer()
          p.write('child', 1)
        }),
      Error,
      'FOREIGN KEY constraint failed',
    )
    peer.query({ t: 'begin', mode: 'immediate' })
    try {
      assertThrows(
        () => p.tx(() => {}, { wait: false }),
        Error,
        'database is locked',
      )
    } finally {
      peer.query({ t: 'rollback' })
    }
    await p.tx(async () => {
      p.write('parent', 2)
      p.write('child', 2)
      await assertRejects(
        () =>
          Promise.resolve(p.tx(async () => {
            p.write('child', 2)
            await Promise.resolve()
            throw new Error('undo the inner write')
          })),
        Error,
        'undo the inner write',
      )
    })
    equal(p.read(), [{ parent: 2 }])
  } finally {
    peer.close()
    db.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a full database preserves the write error when SQLite already rolled back', () => {
  let db = open(':memory:')
  try {
    let sql = statements(db)
    sql.query({ t: 'create table', name: 'notes', cols: [{ name: 'body' }] })
    let [size] = sql.query({ t: 'pragma', name: 'page_count' })
    sql.query({
      t: 'pragma',
      name: 'max_page_count',
      value: Number(size.page_count),
    })
    let write = (body: string) =>
      sql.query({ t: 'insert', into: 'notes', rows: [[val(body)]] })
    assertThrows(
      () =>
        sql.atomic(() => {
          write('partial')
          write('x'.repeat(16_384))
        }),
      Error,
      'database or disk is full',
    )
    sql.atomic(() => write('saved'))
    equal(sql.query(select({ from: table('notes') })), [{ body: 'saved' }])
  } finally {
    db.close()
  }
})
