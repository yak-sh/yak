import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStrictEquals,
} from '@std/assert'
import { BrokerError, nango } from './brokers.ts'

let timeout = () => new DOMException('The operation timed out', 'TimeoutError')

for (let part of ['headers', 'body']) {
  test(`Nango sign-in lookup recovers after a timeout reading ${part}`, async () => {
    let asked: string[] = []
    let signals: (AbortSignal | null | undefined)[] = []
    let n = nango('nk', (url, init) => {
      asked.push(String(url))
      signals.push(init?.signal)
      if (asked.length == 1) {
        if (part == 'headers') return Promise.reject(timeout())
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start: (c) => c.error(timeout()),
            }),
          ),
        )
      }
      return Promise.resolve(Response.json({
        connections: [{
          connection_id: 'signed-in',
          provider_config_key: 'google-mail',
          tags: { end_user_id: 'our-connection', end_user_email: 'Ada@x.io' },
        }],
      }))
    })
    assertEquals(await n.found('google-mail', 'our-connection'), {
      id: 'signed-in',
      began: 'ada@x.io',
    })
    assertEquals(asked.length, 2)
    assertStrictEquals(asked[0], asked[1])
    assert(signals[0] && signals[1] && signals[0] !== signals[1])
  })
}

test('a Nango sign-in lookup that times out twice still fails', async () => {
  let asked = 0
  let n = nango('nk', () => {
    asked++
    return Promise.reject(timeout())
  })
  await assertRejects(
    () => n.found('google-mail', 'our-connection'),
    DOMException,
  )
  assertEquals(asked, 2)
})

test('a refusal is not retried and a timed-out sign-in creation is not replayed', async () => {
  let asked: string[] = []
  let n = nango('nk', (_url, init) => {
    asked.push(init?.method ?? 'GET')
    if (init?.method == 'POST') return Promise.reject(timeout())
    return Promise.resolve(Response.json({}, { status: 403 }))
  })
  await assertRejects(
    () => n.found('google-mail', 'our-connection'),
    BrokerError,
  )
  await assertRejects(
    () => n.begin('google-mail', 'our-connection'),
    DOMException,
  )
  assertEquals(asked, ['GET', 'POST'])
})
