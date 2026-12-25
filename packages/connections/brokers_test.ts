import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStrictEquals,
} from '@std/assert'
import type { Observation } from '@yaks/outside'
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

test('a Nango server error is observed with its status and its own request id, and nothing else', async () => {
  let id = crypto.randomUUID()
  for (
    let [headers, request] of [
      [{ 'x-request-id': id }, { request: id }],
      [{ 'x-request-id': 'ada@example.com' }, {}],
    ] as const
  ) {
    let heard: Observation[] = []
    let n = nango(
      'private-broker-key',
      () =>
        Promise.resolve(Response.json({ error: 'server_error' }, {
          status: 500,
          headers: { ...headers, 'set-cookie': 'private-cookie' },
        })),
      (event) => void heard.push(event),
    )
    let error = await assertRejects(
      () => n.found('google-drive', 'private-connection'),
      BrokerError,
    )
    assertEquals(
      error.message,
      'Nango refused GET /connections: 500 server_error',
    )
    let [{ at: _at, reportAfter: _after, ...first }] = heard
    assertEquals(first, {
      kind: 'attempt-failed',
      service: 'nango',
      operation: first.operation,
      attempt: 1,
      transient: true,
      status: 500,
      ...request,
    })
    assert(!JSON.stringify(heard).includes('private'))
  }
})

test('Nango failing a read is asked once more, and renewing a grant is asked once', async () => {
  let asked: string[] = [], heard: string[] = []
  let n = nango(
    'private-broker-key',
    (url) => {
      asked.push(new URL(String(url)).pathname)
      return Promise.resolve(Response.json({}, { status: 503 }))
    },
    (e) => void heard.push(`${e.operation} ${e.kind}`),
  )
  let looked = await assertRejects(() => n.found('gmail', 'c1'), BrokerError)
  let renewed = await assertRejects(
    () => n.grant('gmail', 'g1', true),
    BrokerError,
  )
  assertEquals(asked, ['/connections', '/connections', '/connections/g1'])
  assertEquals(heard, [
    'sign-ins attempt-failed',
    'sign-ins attempt-failed',
    'grant attempt-failed',
  ])
  assertEquals(
    [looked, renewed].map((e) => 'counted' in e && e.counted),
    [true, true],
  )
})
