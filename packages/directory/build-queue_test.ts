import { bookBuild, buildPosition } from './build-queue.ts'
import { equal, test } from '@yaks/testing'
import { type Bundle, mint } from '@yaks/graph'

test('bookings share a burst, then keep their order across replays', async () => {
  let rows = new Map<string, Bundle>()
  let get = (ids: string[]) => ids.flatMap((id) => rows.get(id) ?? [])
  let now = 120_000
  let interval = 20_000
  let book = async (space: string, at = now) => {
    let booked = await bookBuild({ get }, space, at, interval)
    for (let b of booked) rows.set(b.entity.eid, b)
    let slot = rows.get(space)!.build_slot as { at: number; interval: number }
    return { at: slot.at, position: buildPosition(slot, at) }
  }
  let spaces = Array.from({ length: 6 }, () => mint())
  let slots = []
  for (let space of spaces) slots.push(await book(space))
  equal(slots.map((slot) => slot.position), [0, 0, 0, 0, 1, 2])
  equal(await book(spaces[5], now + interval), {
    at: now + 2 * interval,
    position: 1,
  })
  equal(await book(mint(), now + interval), {
    at: now + 3 * interval,
    position: 2,
  })
  equal(await book(mint(), now + 10 * interval), {
    at: now + 10 * interval,
    position: 0,
  })
})
