// The pool beneath a provider's operation adds no sends of its own.
import { transport } from '@yaks/openai'
import { equal, test } from '@yaks/testing'
import { pooledHttp } from './http.ts'

test('a dropped connection is sent as often as the operation says, each on a fresh pool', async () => {
  for (let [submit, expected] of [[undefined, 3], [() => {}, 1]] as const) {
    let clients = 0, sent = 0
    let http = pooledHttp({
      client: () => (clients++, { close: () => {} }),
      fetch: () => (sent++, Promise.reject(new TypeError('reset'))),
    })
    await transport({
      credentials: { get: () => ({ token: 'k' }) },
      fetch: http.fetch,
      pause: () => Promise.resolve(),
    }).run({ model: 'm', input: [] }, { submit }).catch(() => {})
    equal([sent, clients], [expected, expected])
    http.close()
  }
})
