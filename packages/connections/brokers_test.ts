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

test('a Nango server error keeps only valid upstream correlation IDs', async () => {
  let ray = '0123456789abcdef-IAD'
  let request = crypto.randomUUID()
  for (
    let [headers, expected] of [
      [{ 'cf-ray': ray, 'x-request-id': request }, {
        upstreamRay: ray,
        upstreamRequest: request,
      }],
      [{ 'cf-ray': 'not-a-ray', 'x-request-id': 'ada@example.com' }, {}],
    ] as const
  ) {
    let n = nango(
      'private-broker-key',
      () =>
        Promise.resolve(Response.json({ error: 'server_error' }, {
          status: 500,
          headers: { ...headers, 'set-cookie': 'private-cookie' },
        })),
    )
    let error = await assertRejects(
      () => n.found('google-drive', 'private-connection'),
      BrokerError,
    )
    assertEquals(
      error.message,
      'Nango refused GET /connections: 500 server_error',
    )
    assertEquals({ ...error }, {
      name: 'BrokerError',
      answered: 500,
      refused: false,
      ...expected,
    })
  }
})

test("Nango's catalog reads its managed apps from the snippet its guide imports them from", async () => {
  let asked: string[] = []
  let n = nango('nk', (url) => {
    let at = String(url)
    asked.push(at.replace(/^https:\/\/[^/]+/, ''))
    if (at.endsWith('/providers')) {
      return Promise.resolve(Response.json({
        data: [
          { name: 'hubspot', display_name: 'HubSpot', auth_mode: 'OAUTH2' },
          { name: 'other', display_name: 'Other', auth_mode: 'OAUTH2' },
        ],
      }))
    }
    if (at.endsWith('/guides/auth/overview.mdx')) {
      return Promise.resolve(
        new Response(
          '<a id="apis-with-a-nango-managed-oauth-app"></a>\n\n' +
            'import ManagedOAuthApps from "/snippets/generated/managed-oauth-apps.mdx"\n\n' +
            '<ManagedOAuthApps />\n',
        ),
      )
    }
    return Promise.resolve(
      new Response(
        '<Accordion title="List of APIs with a Nango-managed OAuth app (1)">\n' +
          '- [HubSpot](/api-integrations/hubspot)\n</Accordion>\n',
      ),
    )
  })
  assertEquals((await n.catalog()).map((l) => l.name), ['hubspot'])
  assertEquals(asked.sort(), [
    '/NangoHQ/nango/master/docs/guides/auth/overview.mdx',
    '/NangoHQ/nango/master/docs/snippets/generated/managed-oauth-apps.mdx',
    '/providers',
  ])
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
