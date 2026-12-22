// Snoozing through the graph: the tick brings back what ran out.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { soonest } from './due.ts'
import { snooze, snoozeUntil, unsnooze } from './snooze.ts'
import { HOUR, store, T0, woken } from './testing.ts'
import { tick } from './tick.ts'

let iso = (t: number) => new Date(t).toISOString()

test('a snooze lasts until its time, then resurfaces', async () => {
  let s = store()
  let g = woken(s)
  await g.apply([
    { entity: { eid: 'soon' }, plant: {} },
    { entity: { eid: 'late' }, plant: {} },
  ])
  await g.apply([
    snooze('soon', iso(T0 + HOUR)),
    snooze('late', iso(T0 + 5 * HOUR)),
  ])
  assertEquals(await soonest(g, T0), T0 + HOUR)
  await tick(g, T0 + 2 * HOUR)
  let rows = await g.read('.plant&*')
  let [soon, late] = ['soon', 'late'].map((id) =>
    rows.find((b) => b.entity.eid == id)!
  )
  assertEquals([!!soon.snoozed, !!soon.resurfaced], [false, true])
  assertEquals([!!late.snoozed, !!late.resurfaced], [true, false])
  assertEquals(await soonest(g, T0 + 2 * HOUR), T0 + 5 * HOUR)
  await g.apply([unsnooze('late')])
  assertEquals(await soonest(g, T0 + 2 * HOUR), null)
})

test("a day ends at nine on the zone's clock, across a clock change", () => {
  let zone = 'America/Detroit'
  let now = Date.parse('2026-03-06T20:00:00Z')
  assertEquals(
    snoozeUntil('week', now, zone),
    '2026-03-09T13:00:00.000Z',
  )
  assertEquals(
    snoozeUntil('date', now, zone, '2026-04-01'),
    '2026-04-01T13:00:00.000Z',
  )
  assertEquals(snoozeUntil('date', now, zone, '2026-03-01'), null)
  assertEquals(snoozeUntil('date', now, zone, 'soon'), null)
})
