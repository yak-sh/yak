import { clock, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Wait, waiting, watching } from './waits.ts'

test('a stalled request names its pending waits and the time its finished ones took', async () => {
  let time = clock()
  let seen: Wait[][] = []
  let [read, stuck] = [Promise.withResolvers(), Promise.withResolvers()]
  let answer = watching(
    async () => {
      await waiting('directory_wait', () => read.promise)
      await waiting('preview_target', () => stuck.promise)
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
    [{ name: 'preview_target', ms: 3_000 }],
    [{ name: 'directory_wait', ms: 7_000 }],
  ])
  stuck.resolve(null)
})
