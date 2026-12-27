import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { storeDraftMove, type StoreDraftMoveHost } from './store-draft-move.ts'

let made = (stamp: string | null, lent: Partial<StoreDraftMoveHost> = {}) =>
  storeDraftMove({
    directory: () => true,
    env: () => ({}),
    graph: () => {
      throw new Error('no graph')
    },
    sql: () => {
      throw new Error('no file')
    },
    read: () => stamp,
    write: () => {},
    now: () => 0,
    soon: () => 1,
    ...lent,
  })

test('a store with no vault moves no draft and says where it stands', async () => {
  let at = '2026-01-01T00:00:00.000Z'
  let move = made(JSON.stringify({ moved: 3, done: true, at }))
  assertEquals(move.owed(), false)
  assertEquals(await move.work(), null)
  let [{ live, moved, done }] = move.standings()
  assertEquals({ live, moved, done }, { live: false, moved: 3, done: at })
  assertEquals(made('{"moved":1}').standings()[0].done, undefined)
})

test("an app's store has no draft move to stand", () => {
  assertEquals(made(null, { directory: () => false }).standings(), [])
})
