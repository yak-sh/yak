// A server's own doors: a sign-in begun in the browser finishes at its return
// address with nothing pasted, and a webhook is kept once its signature holds.
import { compose } from '@yaks/cli/host'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { sealed } from '@yaks/secrets'
import { assertRejects } from '@std/assert'
import { equal, ok, test } from '@yaks/testing'
import { CONNECTION, integrationEid, need, pick } from './mod.ts'
import { CALLBACK, HOOKS, routes } from './routes.ts'

let SITE = 'https://box.test'

let setup = async () => {
  let host = await compose({
    db: ':memory:',
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/id',
      '@yaks/doc',
      '@yaks/edge',
      '@yaks/effects',
      '@yaks/secrets',
      '@yaks/hook',
      '@yaks/connections',
    ],
  }, ['graph'])
  let owner = mint()
  let exchanged: URLSearchParams[] = []
  await host.graph.apply([
    { entity: { eid: owner }, doc: { title: 'Ada' } },
    {
      entity: { eid: integrationEid('probe') },
      integration: {
        name: 'probe',
        hosts: ['example.org'],
        authorize: 'https://example.org/authorize',
        token: 'https://example.org/token',
        client: 'probe',
      },
    },
    {
      entity: { eid: integrationEid('carried') },
      integration: {
        name: 'carried',
        hosts: ['example.org'],
        authorize: 'https://example.org/authorize',
        token: 'https://example.org/token',
        client_id: 'public',
      },
    },
    {
      entity: { eid: integrationEid('hub') },
      integration: { name: 'hub', hosts: ['hub.test'], signature: 'github' },
    },
    sealed(
      'oauth_client probe',
      JSON.stringify({
        id: 'ours',
        redirect: `${SITE}${CALLBACK}`,
      }),
    ),
    {
      entity: { eid: integrationEid('looped') },
      integration: {
        name: 'looped',
        hosts: ['example.org'],
        authorize: 'https://example.org/authorize',
        token: 'https://example.org/token',
        client: 'looped',
      },
    },
    sealed('oauth_client looped', JSON.stringify({ id: 'looped' })),
  ], { trusted: true })
  let doors = routes({
    graph: host.graph,
    vocab: host.vocab,
    vault: host.vault,
    config: { db: ':memory:', plugins: [], person: owner },
    fetch: ((_url: string, init: RequestInit) => {
      exchanged.push(new URLSearchParams(String(init.body)))
      return Promise.resolve(Response.json({ access_token: 'token' }))
    }) as typeof fetch,
  })
  let at = (path: string) => doors.find((d) => d.path == path)!.handle
  return {
    host,
    owner,
    exchanged,
    // The server reads its own address as http behind a proxy that ends TLS.
    ask: async (body: unknown, origin = SITE) =>
      await at('/connections/authorize')(
        new Request('http://box.test/connections/authorize', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin },
          body: JSON.stringify(body),
        }),
      ),
    back: async (query: string) =>
      await at(CALLBACK)(new Request(`http://box.test${CALLBACK}?${query}`)),
    hook: async (eid: string, headers: Record<string, string>, body = '{}') =>
      await at(`${HOOKS}*`)(
        new Request(`http://box.test${HOOKS}${eid}`, {
          method: 'POST',
          headers,
          body,
        }),
      ),
  }
}

test('a sign-in begun in the browser finishes at the return door, once', async () => {
  let s = await setup()
  try {
    let begun = await (await s.ask({ action: 'begin', name: 'probe' })).json()
    equal(begun.returns, true)
    let to = new URL(begun.url)
    equal(to.searchParams.get('redirect_uri'), `${SITE}${CALLBACK}`)
    equal((await s.back('state=other&code=C')).status, 400)
    equal(s.exchanged.length, 0)

    let query = `state=${to.searchParams.get('state')}&code=C`
    let done = await s.back(query)
    equal([done.status, done.headers.get('location')], [303, '/config'])
    equal(s.exchanged[0].get('redirect_uri'), `${SITE}${CALLBACK}`)
    ok(await pick(s.host.graph.read, s.owner, 'probe'))
    equal((await s.back(query)).status, 400)
  } finally {
    await s.host.close()
  }
})

test('a client registered for the loopback return keeps it, pasted by hand', async () => {
  let s = await setup()
  try {
    for (let name of ['carried', 'looped']) {
      let begun = await (await s.ask({ action: 'begin', name })).json()
      equal(begun.returns, undefined)
      ok(begun.redirectUrl.startsWith('http://localhost:'))
    }
  } finally {
    await s.host.close()
  }
})

test('another site cannot begin a sign-in', async () => {
  let s = await setup()
  try {
    await assertRejects(
      () => s.ask({ action: 'begin', name: 'probe' }, 'https://other.test'),
      Error,
      'Sign in from this site',
    )
    equal(await s.host.graph.read('.connection'), [])
  } finally {
    await s.host.close()
  }
})

let signed = async (secret: string, body: string) => {
  let bytes = (s: string) => new TextEncoder().encode(s)
  let key = await crypto.subtle.importKey(
    'raw',
    bytes(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  let mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes(body)))
  return 'sha256=' +
    [...mac].map((b) => b.toString(16).padStart(2, '0')).join('')
}

test('a webhook is kept in this graph when it is signed with the connection’s key', async () => {
  let s = await setup()
  try {
    let { graph } = s.host
    let made = await graph.apply(
      await need(graph.read, { owner: s.owner, integration: 'hub' }),
      { trusted: true },
    )
    let { entity, secret } = made.find((b) => b[CONNECTION]) as Bundle
    await graph.apply([{
      entity: { eid: entity.eid },
      secret: { name: (secret as Comp).name, value: 'whsec' },
    }], { trusted: true })
    let body = '{"action":"opened"}'
    let bad = await s.hook(
      entity.eid,
      { 'x-hub-signature-256': 'sha256=00' },
      body,
    )
    equal(bad.status, 401)
    equal((await s.hook(mint(), {}, body)).status, 404)
    equal(await graph.read('.hook'), [])
    let good = await s.hook(entity.eid, {
      'x-hub-signature-256': await signed('whsec', body),
      'x-github-delivery': 'd1',
    }, body)
    equal(good.status, 204)
    let [kept] = await graph.read('.hook&*')
    let { source, event, verified } = kept.hook as Comp
    equal([source, event, verified], ['hub', 'opened', true])
  } finally {
    await s.host.close()
  }
})
