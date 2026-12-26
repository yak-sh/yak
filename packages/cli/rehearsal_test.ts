import { equal, test, throws } from '@yaks/testing'
import type { Engine } from '@yaks/sql/engine'
import { fn, render, type Row, select, val } from '@yaks/sql'
import { packedScalar } from '@yaks/blob/packs'
import { PACKED_TEXT } from '@yaks/blob/sqlite'
import { type Answers, recorded, replayed } from './rehearsal.ts'

// Counts up each time it is asked anything.
let counting = (): Engine => {
  let n = 0
  return {
    open: () => ({
      isOpen: () => true,
      inTransaction: () => false,
      prepare: () => ({
        several: false,
        all: (_params, each) => {
          let rows: Row[] = [{ n: ++n }]
          if (each) rows.forEach(each)
          return rows
        },
        finalize: () => {},
      }),
      exec: () => {},
      changes: () => 0,
      serialize: () => new Uint8Array(),
      restore: () => {},
      close: () => {},
    }),
  }
}

test('a replayed engine answers a statement as it was answered', async () => {
  let answers: Answers = new Map()
  let live = recorded(counting(), answers).open('a.db').prepare('select ?')
  live.all(['a'])
  live.all(['b'])

  let db = replayed(answers).open('a.db')
  let statement = db.prepare('select ?')
  let seen: Row[] = []
  equal(statement.all(['a'], (row) => seen.push(row)), [{ n: 1 }])
  equal(seen, [{ n: 1 }])
  equal(statement.all(['b']), [{ n: 2 }])
  equal(statement.all(['a']), [{ n: 1 }])
  equal(statement.all(['new']), [{ n: 2 }])
  await throws(() => db.prepare('select m'), 'no answer was recorded')
})

test('a replayed engine knows when it is in a transaction', () => {
  let db = replayed(new Map()).open('a.db')
  db.exec('begin deferred')
  equal(db.inTransaction(), true)
  db.exec('rollback to a')
  equal(db.inTransaction(), true)
  db.prepare('commit').all([])
  equal(db.inTransaction(), false)
})

test('replay accepts SQLite scalar registration without running the callback', () => {
  let answers: Answers = new Map()
  let { sql, params } = render(select({ cols: [fn(PACKED_TEXT, val('sha'))] }))
  let live = recorded(counting(), answers).open('a.db')
  let rows = live.prepare(sql).all(params)

  let db = replayed(answers).open('a.db')
  equal(
    packedScalar({
      ...db,
      query: () => {
        throw new Error('the replay must not look up a live pack')
      },
    }, () => {
      throw new Error('the replay must not read a live pack')
    }),
    true,
  )
  equal(db.prepare(sql).all(params), rows)
})
