// How many times each of OpenRouter's doors sends when the connection drops.
import { system } from '@yaks/fp'
import { equal, test } from '@yaks/testing'
import { chat } from './chat.ts'
import { catalogue, speechModels } from './list.ts'
import { speech } from './speech.ts'

let sends = async (
  door: (options: {
    key: () => string
    fetch: typeof fetch
    clock: typeof system
    observe: () => void
  }) => Promise<unknown>,
) => {
  let sent = 0, counted = 0
  await door({
    key: () => 'k',
    fetch: () => (sent++, Promise.reject(new TypeError('reset'))),
    clock: { ...system, pause: () => Promise.resolve() },
    observe: () => void counted++,
  }).catch(() => {})
  equal(counted, sent)
  return sent
}
let ask = {
  model: 'm',
  items: [{ kind: 'user' as const, text: 'hi' }],
  tools: [],
}
let media = {
  store: () => Promise.reject(new Error('nothing was made to store')),
}

test('a chat and a speech are sent once', async () => {
  equal([
    await sends((options) => chat(ask, options)),
    await sends((options) => speech(ask, { ...options, media })),
  ], [1, 1])
})

test('a model listing is sent once more', async () => {
  equal([
    await sends((options) => catalogue(options.fetch, options)),
    await sends((options) => speechModels(options.fetch, options)),
  ], [2, 2])
})
