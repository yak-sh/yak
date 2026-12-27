import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { storeSelection, type StoreSelectionHost } from './store-selection.ts'

let made = (own: Partial<StoreSelectionHost> = {}) => {
  let slots = new Map([
    ['release', '1'],
    ['vocab', '{"one":{}}'],
    ['vocab:2', '{"two":{}}'],
  ])
  let did: string[] = [], why: string | null = null
  let selection = storeSelection({
    read: (key) => slots.get(key) ?? null,
    write: (key, value) => void slots.set(key, value),
    own: () => false,
    settle: () => {},
    prepare: () => Promise.resolve(),
    learn: () => {},
    refusal: {
      why: () => why,
      answer: () => new Response(why, { status: 503 }),
      clear: () => why = null,
    },
    deployment: {
      once: () => true,
      pass: () => did.push('pass'),
      arm: () => {},
    },
    prepared: (next) => next,
    bind: () => void did.push('bind'),
    providing: () => {},
    graph: () => ({}) as Graph,
    plant: () => {},
    atomic: (run, failed) => {
      let was = [...slots]
      try {
        run()
      } catch (error) {
        slots.clear()
        for (let [key, value] of was) slots.set(key, value)
        failed(error)
      }
    },
    mutate: (_why, body) => body(),
    boot: () => void did.push('boot'),
    failed: (_error, release) => void did.push(`failed ${release}`),
    ...own,
  })
  return { selection, slots, did, refuse: (said: string) => why = said }
}

let asks = (release: string) =>
  new Request('http://store/', { headers: { 'x-yak-release': release } })

test('a request moves the store to the release it names, once', async () => {
  let { selection, slots, did } = made()
  assertEquals(selection.selecting(asks('2')), '2')
  assertEquals(await selection.ready(asks('2')), null)
  assertEquals([slots.get('release'), slots.get('vocab')], ['2', '{"two":{}}'])
  assertEquals(did, ['bind', 'pass'])
  await selection.ready(asks('2'))
  assertEquals(did, ['bind', 'pass'])
})

test('a release that will not build leaves the one before, and is not retried', async () => {
  let { selection, slots, did } = made({
    bind: () => {
      throw new Error('unbuildable')
    },
  })
  assertEquals(await selection.ready(asks('2')), null)
  assertEquals([slots.get('release'), slots.get('vocab')], ['1', '{"one":{}}'])
  await selection.ready(asks('2'))
  assertEquals(did, ['failed 2', 'boot'])
})

test('a store that would not start answers why, and selects nothing', async () => {
  let { selection, slots, refuse } = made()
  refuse('its schema')
  assertEquals((await selection.ready(asks('2')))?.status, 503)
  assertEquals(slots.get('release'), '1')
})

test('restoring after a refused candidate composes the serving release', async () => {
  let { selection, did, refuse } = made()
  refuse('a draft')
  await selection.restore('1')
  assertEquals(did, ['boot'])
  assertEquals(await selection.ready(asks('1')), null)
})
