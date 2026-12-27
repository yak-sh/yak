import { assertEquals, assertRejects } from '@std/assert'
import type { Load } from '@yaks/host'
import { test } from '@yaks/testing'
import { type PlanKind, storePlans } from './store-plans.ts'
import type { StoreKind } from './store-words.ts'

let made = (kind: StoreKind, load?: Load) => {
  let asked: PlanKind[] = []
  let config = { plugins: load ? ['@yaks/none'] : [] }
  let plans = storePlans({
    kind: () => kind,
    config: (kind) => (asked.push(kind), config),
    load: () => load ?? (() => Promise.resolve({})) as unknown as Load,
  })
  return { plans, asked }
}

test('a store composes the config of its kind, and of its versions', () => {
  let { plans, asked } = made('app')
  plans.of(false)
  plans.of(true)
  assertEquals(asked, ['app', 'versions'])
})

test('a prepared plan is kept', async () => {
  let { plans, asked } = made('git')
  await plans.prepare(false)
  await plans.prepare(true)
  assertEquals(asked, ['git'])
})

test('a facet that fails to import fails the prepare', async () => {
  let broken = (() => Promise.reject(new Error('gone'))) as unknown as Load
  await assertRejects(() => made('app', broken).plans.prepare(false))
})
