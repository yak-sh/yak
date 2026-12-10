import { clock, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { standing, type Wait, waiting, watching } from './waits.ts'

test('a stalled request names its pending waits, what they asked, and the time its finished ones took', async () => {
  let time = clock()
  let seen: Wait[][] = []
  let [read, stuck] = [Promise.withResolvers(), Promise.withResolvers()]
  let answer = watching(
    async () => {
      await waiting('directory_wait', () => read.promise)
      await waiting('store_wait', () => stuck.promise, 'a/b.1 /query')
      return new Response('late')
    },
    10_000,
    (_, waits, waited) => {
      seen.push(waits, waited)
      return new Response('waiting', { status: 503 })
    },
    time,
  )
  await time.advance(7_000)
  read.resolve(null)
  await time.advance(3_000)
  assertEquals((await answer).status, 503)
  assertEquals(seen, [
    [{ name: 'store_wait', ms: 3_000, what: 'a/b.1 /query' }],
    [{ name: 'directory_wait', ms: 7_000 }],
  ])
  stuck.resolve(null)
})

test('a handler reads what it stands on when it learns late that it stalled', async () => {
  let time = clock()
  let read = Promise.withResolvers()
  let stands: ReturnType<typeof standing> | undefined
  let answer = watching(
    async () => {
      stands = standing()
      await waiting('admission_wait', () => read.promise)
      return new Response('done')
    },
    60_000,
    () => new Response('late'),
    time,
  )
  await time.advance(4_000)
  assertEquals(stands!(), {
    waits: [{ name: 'admission_wait', ms: 4_000 }],
    waited: [],
  })
  read.resolve(null)
  await answer
  assertEquals(stands!().waited, [{ name: 'admission_wait', ms: 4_000 }])
  assertEquals(standing()(), { waits: [], waited: [] })
})
