import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { bookmarks } from './bookmarks.ts'

let beforeDatabase = () =>
  new Error('Requested time is before this database existed.')
let at = '2026-12-24T09:30:18Z'
let noRecoveryPoint =
  `No recovery point is available for ${at}. Try a later time.`

test('a requested time before the database existed is a refusal, not a failure', async () => {
  for (
    let getBookmarkForTime of [
      () => Promise.reject(beforeDatabase()),
      () => {
        throw beforeDatabase()
      },
    ]
  ) {
    let reported: unknown[] = []
    let response = await bookmarks(
      {
        getCurrentBookmark: () => Promise.resolve('from'),
        getBookmarkForTime,
      },
      new Request(`https://store/restore?at=${encodeURIComponent(at)}`),
      (error) => reported.push(error),
    )

    assertEquals(response.status, 400)
    assertEquals(await response.json(), {
      error: 'Refused',
      message: noRecoveryPoint,
    })
    assertEquals(reported, [])
  }
})

test("a moment asked for is answered with the object's own note of it", async () => {
  let kept = {
    wrote: () => {},
    flush: () => Promise.resolve(),
    before: () => ({ bookmark: 'noted', last: 1 }),
  }
  for (
    let [getBookmarkForTime, to] of [
      [() => Promise.resolve('early'), 'early'],
      [() => Promise.reject(beforeDatabase()), ''],
    ] as const
  ) {
    let response = await bookmarks(
      { getCurrentBookmark: () => Promise.resolve('from'), getBookmarkForTime },
      new Request(`https://store/restore?at=${encodeURIComponent(at)}`),
      () => {},
      undefined,
      kept,
    )
    assertEquals(await response.json(), {
      from: 'from',
      to,
      noted: { bookmark: 'noted', last: 1 },
    })
  }
})
