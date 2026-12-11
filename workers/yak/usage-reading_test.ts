import { test } from '@yaks/testing'
import { assertAlmostEquals, assertEquals } from '@std/assert'
import { FILE_PRICE } from '@yaks/platform/plans'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Meter } from '@yaks/platform/meter'
import { measured } from './usage.ts'

let NOW = new Date('2026-09-15T12:00:00Z')

let held = (slug: string, files: number | null) => ({
  space: {
    eid: `$${slug}`,
    slug,
    meter: files == null ? null : { month: '2026-09', files },
  } as Space,
  apps: [] as App[],
})

let refusedList = new Error('list: refused')
let files = new Map([['jeff/a/photo', 20]])

let reading: Parameters<typeof measured>[1] = {
  sizesOf: ({ slug }) =>
    slug == 'ada' ? Promise.reject(refusedList) : Promise.resolve(files),
  counts: null,
  month: '2026-09',
  now: NOW,
}

// The stored figure came from the prior sweep; its next listing fails.
let previous = await measured([held('ada', null)], {
  ...reading,
  sizesOf: () => Promise.resolve(new Map([['ada/a/photo', 70]])),
})
let failed = held('ada', (previous.entities[0].meter as Meter).files ?? null)
let next = held('jeff', null)
let spaces = [failed, next]

// A figure kept is a figure not written over.
test('a space whose files cannot be listed keeps its figure, and the rest are read', async () => {
  let { entities, refused } = await measured([failed], reading)
  assertEquals(entities, [])
  assertEquals(refused.map((e) => (e as Error).message), ['list: refused'])
})

test('a space after a failed file listing is still measured', async () => {
  let { entities, refused } = await measured(spaces, reading)
  assertEquals(
    entities.map((e) => [e.entity.eid, (e.meter as Meter).files]),
    [['$jeff', 20]],
  )
  assertEquals(refused, [refusedList])
})

// Photos and files past the plan's allowance cost an hour of their monthly
// price at each reading, only up to what the owner chose to hold.
test('each reading charges an hour of what is held past the allowance', async () => {
  let GB = 1024 ** 3
  let charged = async (tier: Space['tier'], extraFiles: number | null) =>
    (await measured([{
      space: {
        eid: '$ada',
        slug: 'ada',
        tier,
        extraFiles,
        meter: null,
      } as Space,
      apps: [],
    }], {
      ...reading,
      sizesOf: () => Promise.resolve(new Map([['ada/a/photos', 150 * GB]])),
    })).charged.map((b) => b.spend)
  let hour = 100 * FILE_PRICE / (30 * 24)
  let [spend] = await charged('plus', 500) as { stored: number }[]
  assertAlmostEquals(spend.stored, hour)
  assertEquals({ ...spend, stored: 0 }, {
    month: '2026-09',
    stored: 0,
    source: 'files',
  })
  assertEquals(await charged('plus', null), [])
  assertEquals(await charged('free', 500), [])
})
