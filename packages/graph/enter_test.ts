// A waiting writer retries entry, never a transaction body or an uncertain
// commit. The pause is controlled so the checks need no clock delay.

import { clock, equal, test } from '@yaks/testing'
import { assertRejects, assertThrows } from '@std/assert'
import { ram } from '@yaks/ram'
import { asking } from './asker.ts'
import { enter, PATIENCE } from './enter.ts'
import { graph } from './graph.ts'
import { books } from './testing.ts'

let busy = Object.assign(new Error('database is locked'), { retryable: true })
let pause = () => Promise.resolve()

test('a refused entry waits and runs the body only once', async () => {
  let entries = 0
  let bodies = 0
  let waits = 0
  let out = await enter((begun) => {
    if (++entries < 3) throw busy
    begun()
    return ++bodies
  }, () => {
    waits++
    return Promise.resolve()
  })
  equal([out, entries, bodies, waits], [1, 3, 1, 2])
})

test('an async refused entry can recover before its body starts', async () => {
  let entries = 0
  equal(
    await enter(async (begun) => {
      await Promise.resolve()
      if (++entries == 1) throw busy
      begun()
      return 42
    }, pause),
    42,
  )
})

test('an entered body is never repeated even if it throws a retryable error', () => {
  let bodies = 0
  assertThrows(() =>
    enter((begun) => {
      begun()
      bodies++
      throw busy
    }, pause)
  )
  equal(bodies, 1)
})

test('an async entered body is never repeated', async () => {
  let bodies = 0
  await assertRejects(async () =>
    await enter(async (begun) => {
      await Promise.resolve()
      begun()
      bodies++
      throw busy
    }, pause)
  )
  equal(bodies, 1)
})

test('an uncertain failure is not retried', () => {
  let entries = 0
  assertThrows(() =>
    enter(() => {
      entries++
      throw new Error('commit failed')
    }, pause)
  )
  equal(entries, 1)
})

test('a permanently held lock stops retrying once a minute is spent', async () => {
  let waited = 0
  await assertRejects(async () =>
    await enter(() => {
      throw busy
    }, (ms) => {
      waited += ms
      return Promise.resolve()
    })
  )
  equal(waited <= PATIENCE && waited > PATIENCE - 250, true)
})

test('an uncontended synchronous write stays synchronous', () => {
  equal(
    enter((begun) => {
      begun()
      return 42
    }),
    42,
  )
})

test('a write tells its asker how long it waited for its turn', async () => {
  let time = clock()
  let base = ram(books)
  let tries = 0
  let g = graph({
    vocab: books,
    clock: time,
    storage: {
      ...base,
      tx: (body) => {
        if (++tries == 1) throw busy
        return base.tx(body)
      },
    },
  })
  let waits: number[] = []
  let wrote = asking(
    { door: 'test', locked: (ms) => void waits.push(ms) },
    () => g.apply([{ entity: { eid: 'b1' }, book: { pages: 7 } }]),
  )
  await time.advance(5)
  await wrote
  equal([tries, waits], [2, [5]])
})
