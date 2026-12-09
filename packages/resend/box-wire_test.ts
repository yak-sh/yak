import { assertEquals, assertRejects } from '@std/assert'
import { clock, test } from '@yaks/testing'
import { acknowledgeCompletion, completionReply } from './box-wire.ts'

test('a slow completion opens the reply before it can confirm success', async () => {
  let time = clock()
  let saved = Promise.withResolvers<void>()
  let reply = completionReply(saved.promise, true, 3_000, time)
  await time.advance(3_000)
  let response = await reply
  let acknowledged = false
  let confirmation = acknowledgeCompletion(response).then(() => {
    acknowledged = true
  })
  await time.advance(59_625 - 3_000)
  assertEquals(acknowledged, false)
  saved.resolve()
  await confirmation
  assertEquals(acknowledged, true)
})

test('a storage failure after the reply opens is not an acknowledgement', async () => {
  let time = clock()
  let saved = Promise.withResolvers<void>()
  let reply = completionReply(saved.promise, true, 3_000, time)
  await time.advance(3_000)
  let response = await reply
  let confirmation = assertRejects(() => acknowledgeCompletion(response))
  saved.reject(new Error('storage failed'))
  await confirmation
  // A closed HTTP 200 with no final JSON value must also be retried.
  await assertRejects(() => acknowledgeCompletion(new Response('\n')))
  await assertRejects(() => acknowledgeCompletion(Response.json({ ok: false })))
})

test('a box that did not opt in only gets HTTP 200 after completion', async () => {
  let time = clock()
  let saved = Promise.withResolvers<void>()
  let opened = false
  let reply = completionReply(saved.promise, false, 3_000, time).then((res) => {
    opened = true
    return res
  })
  await time.advance(59_625)
  assertEquals(opened, false)
  await assertRejects(() =>
    completionReply(Promise.reject(Error('failed')), false)
  )
  saved.resolve()
  await acknowledgeCompletion(await reply)
})
