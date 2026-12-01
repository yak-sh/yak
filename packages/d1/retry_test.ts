import { assert, assertEquals } from '@std/assert'
import { clock, test } from '@yaks/testing'
import { retryOnce } from './retry.ts'

test('a D1 retry spends only the time left at its caller', async () => {
  let time = clock()
  let lost = new Error('D1_ERROR: Network connection lost.')
  let sent = 0
  let read = async () => {
    if (++sent == 1) throw lost
    return await new Promise<never>(() => {})
  }

  assert(await retryOnce(read, 20, time).catch((e) => e) === lost)
  assertEquals(sent, 1)

  sent = 0
  let answer = retryOnce(read, 100, time).catch((e) => e)
  await time.advance(100)
  assert(await answer === lost)
  assertEquals(sent, 2)
})
