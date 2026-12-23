import { assertEquals, assertStrictEquals, assertThrows } from '@std/assert'
import { test } from '@yaks/testing'
import type { Lent, Model } from './mod.ts'
import { providerModels } from './providers.ts'

let lent: Lent = {
  fetch: () => Promise.reject(new Error('Not a real transport')),
  key: () => Promise.resolve(undefined),
  refresh: () => Promise.resolve(undefined),
  store: () => Promise.reject(new Error('Not a real store')),
  env: () => undefined,
}
let model: Model = () => Promise.reject(new Error('Not a real model'))
let facet = {
  providers: (given: Lent, options: Record<string, unknown>) => {
    assertStrictEquals(given, lent)
    return { [String(options.name)]: model }
  },
}

test('provider facets receive their own options and the host lending', () => {
  let served = providerModels([
    { plugin: 'one', facet, options: { name: 'first' } },
    { plugin: 'missing', options: {} },
    { plugin: 'two', facet, options: { name: 'second' } },
  ], () => lent)
  assertEquals(Object.keys(served), ['first', 'second'])
  assertStrictEquals(served.first, model)
  assertStrictEquals(served.second, model)
})

test('two configured facets cannot claim the same provider name', () => {
  assertThrows(
    () =>
      providerModels([
        { plugin: 'one', facet, options: { name: 'shared' } },
        { plugin: 'two', facet, options: { name: 'shared' } },
      ], () => lent),
    Error,
    'one and two both serve shared',
  )
})
