import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { ceilingLine } from './ceiling-line.ts'
import { monthOf } from './meter.ts'

let space = (requests: number, told = false) =>
  ({
    eid: 's1',
    slug: 'brim',
    store: 'brim',
    title: 'Brim',
    tier: null,
    plan: null,
    seller: null,
    fee: 0,
    budget: null,
    starter: 0,
    told,
    trashed: null,
    slugs: [],
    meter: {
      month: monthOf(new Date()),
      requests,
      rows_read: 0,
      rows_written: 0,
      bytes: 0,
      files: 0,
      at: new Date().toISOString(),
    },
  }) as unknown as Space

let app = { eid: 'a1', slug: 'one', store: 'brim/one' } as unknown as App
let stamped: Bundle[] = []
let dir = {
  live: () => Promise.resolve([app]),
  apps: () => Promise.resolve([app]),
  withBudget: (s: Space) => Promise.resolve(s),
  read: () => Promise.resolve([]),
}
let line = ceilingLine<Host>({
  directory: () => dir as never,
  budgets: () => dir as never,
  stamp: (_, body) => Promise.resolve(void stamped.push(...body.entities)),
})
await line({}, space(40_500))
stamped.length = 0

test('a space near a ceiling is told which, and marked as told', async () => {
  let said = await line({}, space(40_500))
  for (
    let part of [
      '## ceiling\nbrim: ',
      '40,500 of 50,000 request units',
      'near the limit for request units',
    ]
  ) equal(said.includes(part), true, part)
  equal(stamped, [{ entity: { eid: 's1' }, notified: {} }])
})

test('a space already told, or under every ceiling, hears nothing', async () => {
  stamped.length = 0
  equal(await line({}, space(40_500, true)), '')
  equal(await line({}, space(100)), '')
  equal(stamped, [])
})
