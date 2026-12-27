import { clock, equal, test } from '@yaks/testing'
import { NOTES, notes, PAGES, SETTLE, SPACING } from './notes.ts'

// An object whose bookmark is how many rows it holds.
let object = (time = clock(10_000), kv = new Map<string, unknown>()) => {
  let rows = 0, errors: unknown[] = [], broken = false
  let make = () =>
    notes({
      kv: { get: (k) => kv.get(k), put: (k, v) => void kv.set(k, v) },
      getCurrentBookmark: () =>
        broken
          ? Promise.reject(new Error('lost'))
          : Promise.resolve(`${rows} rows`),
    }, { clock: time, report: (e) => errors.push(e) })
  let held = make()
  return {
    get time() {
      return time
    },
    errors,
    write: () => {
      rows++
      held.wrote()
    },
    break: (is: boolean) => broken = is,
    flush: () => held.flush(),
    before: (at: number) => held.before(at),
    // The timers of the instance that ended go with it.
    restart: () => {
      time = clock(time.now())
      held = make()
    },
  }
}

test('a moment between two writes gets the first and not the second', async () => {
  let o = object()
  o.write()
  await o.time.advance(7_800)
  o.write()
  await o.flush()
  equal(o.before(9_999), undefined)
  equal(o.before(10_000), { bookmark: '1 rows', last: 10_000, next: 17_800 })
  equal(o.before(17_799), { bookmark: '1 rows', last: 10_000, next: 17_800 })
  equal(o.before(17_800), { bookmark: '2 rows', last: 17_800 })
})

test('a busy object is noted once a spacing, and a moment in a burst says what it lacks', async () => {
  let o = object()
  o.write()
  await o.time.advance(SETTLE)
  o.write()
  await o.time.advance(SPACING - SETTLE - 1)
  o.write()
  equal(o.before(1e9)?.bookmark, '1 rows')
  await o.time.advance(SPACING)
  equal(o.before(1e9)?.bookmark, '3 rows')
  equal(o.before(12_000), {
    bookmark: '1 rows',
    last: 10_000,
    next: 10_000 + SETTLE,
  })
})

test('writes a reset left without a note are known to be missing', async () => {
  let o = object()
  o.write()
  await o.time.advance(SETTLE)
  o.write()
  await Promise.resolve()
  // Reset before the note was due: only the owed mark is left.
  o.restart()
  await o.time.advance(20_000)
  await o.flush()
  equal(o.before(15_000)?.next, 10_000 + SETTLE)
  equal(o.before(1e9)?.bookmark, '2 rows')
})

test('a bookmark that could not be read is reported and noted by the next', async () => {
  let o = object()
  o.break(true)
  o.write()
  await o.flush()
  equal(o.errors.length, 1)
  o.break(false)
  await o.flush()
  equal(o.before(10_000), { bookmark: '1 rows', last: 10_000 })
})

test('the oldest notes are written over', async () => {
  let kv = new Map<string, unknown>()
  let o = object(clock(10_000), kv)
  for (let i = 0; i < NOTES * PAGES + 1; i++) {
    o.write()
    await o.flush()
    await o.time.advance(10)
  }
  equal(o.before(10_000), undefined)
  equal(o.before(10_000 + NOTES * 10)?.bookmark, `${NOTES + 1} rows`)
  equal(kv.size, PAGES + 1 + 1)
})
