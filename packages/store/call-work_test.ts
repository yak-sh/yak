import { assertEquals, assertRejects } from '@std/assert'
import type { Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { test } from '@yaks/testing'
import { callWork } from './call-work.ts'

let made = (app: string | null, expiry = 0) => {
  let graph = {
    read: () =>
      Promise.resolve(
        expiry
          ? [{ effect: { lease_expiry: new Date(expiry).toISOString() } }]
          : [],
      ),
  } as unknown as Graph
  return callWork({
    host: () => ({ registry: { get: () => undefined }, graph }),
    commands: () => ({}),
    app: () => app,
    records: (g) => g,
    caller: () => Promise.resolve({ person: 'ann', level: 'editor' }),
    kernel: () => graph,
    incarnation: () => 'me',
    now: () => 1_000,
  })
}

test('a claim stands while this object or an unexpired lease holds it', async () => {
  assertEquals(await made('app').live('me'), true)
  assertEquals(await made('app').live('other'), false)
  assertEquals(await made('app', 2_000).live('other'), true)
  assertEquals(await made('app', 500).live('other'), false)
})

test('a caller stands in the app, and a store with none refuses', async () => {
  assertEquals(await made('app').caller(undefined), {
    person: 'ann',
    level: 'editor',
  })
  await assertRejects(async () => await made(null).caller(undefined), Refused)
})

test('an inherited name is no command', () => {
  assertEquals(made('app').command('toString'), undefined)
})
