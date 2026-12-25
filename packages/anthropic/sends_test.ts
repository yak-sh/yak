// How many times each of Anthropic's doors sends while the API is down.
import { system } from '@yaks/fp'
import { equal, test } from '@yaks/testing'
import { batches } from './batches.ts'
import { messages } from './mod.ts'

let down = () => {
  let sent = 0, heard = 0
  let options = {
    key: () => 'k',
    fetch: () => (sent++, Promise.resolve(new Response('', { status: 529 }))),
    clock: { ...system, pause: () => Promise.resolve() },
    observe: () => void heard++,
  }
  return { options, counts: () => [sent, heard] }
}

test('a message and a batch are sent once', async () => {
  let api = down()
  let error = await messages(api.options)({ model: 'm', items: [], tools: [] })
    .catch((e) => e)
  equal([error.code, error.counted, api.counts()], ['busy', true, [1, 1]])
  let batch = down()
  await batches(batch.options).submit([]).catch(() => {})
  equal(batch.counts(), [1, 1])
})

test('a read is sent once more', async () => {
  let api = down()
  await messages(api.options).list!().catch(() => {})
  equal(api.counts(), [2, 2])
  let batch = down()
  await batches(batch.options).ended('b').catch(() => {})
  equal(batch.counts(), [2, 2])
})
