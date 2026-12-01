import { assert, assertEquals } from '@std/assert'
import { clock, test } from '@yaks/testing'
import { retry } from './retry.ts'

test('a D1 retry spends only the time left at its caller', async () => {
  let time = clock()
  let lost = new Error('D1_ERROR: Network connection lost.')
  let sent = 0
  let read = async () => {
    if (++sent == 1) throw lost
    return await new Promise<never>(() => {})
  }

  assert(await retry(read, 20, time).catch((e) => e) === lost)
  assertEquals(sent, 1)

  sent = 0
  let answer = retry(read, 100, time).catch((e) => e)
  await time.advance(100)
  assert(await answer === lost)
  assertEquals(sent, 2)
  assertEquals(time.pending(), 0)
})

test('a D1 caller deadline also bounds the first attempt', async () => {
  let time = clock()
  let sent = 0
  let read = () => {
    sent++
    return new Promise<never>(() => {})
  }
  let answer = retry(read, 100, time).catch((e) => e)
  await time.advance(100)
  assertEquals((await answer).message, 'D1 operation exceeded its deadline')
  assertEquals(sent, 1)
})

test('a late first D1 failure gets a recovery window without a caller deadline', async () => {
  let time = clock()
  let first = Promise.withResolvers<string>()
  let sent = 0
  let answer = retry(
    () => ++sent == 1 ? first.promise : Promise.resolve('recovered'),
    undefined,
    time,
  )
  await time.advance(2_500)
  first.reject(new Error('D1_ERROR: network connection lost.'))
  await time.advance(50)
  assertEquals(await answer, 'recovered')
  assertEquals(sent, 2)
})
