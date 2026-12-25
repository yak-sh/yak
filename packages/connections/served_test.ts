// The Connections page of a server with one person: read, pressed and signed in
// through its own routes, over a graph that declares none of yaks.app's words.
import { compose } from '@yaks/cli/host'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { sealed } from '@yaks/secrets'
import { assertRejects } from '@std/assert'
import { equal, ok, test } from '@yaks/testing'
import { type Acted, pageOf } from './connections-page.ts'
import { CONNECTION, integrationEid } from './mod.ts'
import { CALLBACK, CONNECTIONS, routes } from './routes.ts'
import { answerable } from './served.ts'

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
      '@yaks/connections',
    ],
  }, ['graph'])
  let owner = mint()
  let service = (name: string) => ({
    entity: { eid: integrationEid(name) },
    integration: {
      name,
      hosts: ['example.org'],
      authorize: 'https://example.org/authorize',
      token: 'https://example.org/token',
      client: name,
    },
  })
  await host.graph.apply([
    { entity: { eid: owner }, doc: { title: 'Ada' } },
    service('probe'),
    service('looped'),
    sealed(
      'oauth_client probe',
      JSON.stringify({ id: 'ours', redirect: `${SITE}${CALLBACK}` }),
    ),
    sealed('oauth_client looped', JSON.stringify({ id: 'looped' })),
  ], { trusted: true })
  let reported: unknown[] = []
  let doors = routes({
    graph: host.graph,
    vocab: host.vocab,
    vault: host.vault,
    config: { db: ':memory:', plugins: [], person: owner },
    report: (error) => reported.push(error),
    fetch: (() =>
      Promise.resolve(
        Response.json({ access_token: 'token' }),
      )) as typeof fetch,
  })
  let at = (path: string) => doors.find((d) => d.path == path)!.handle
  let send = async (body: unknown, origin = SITE) => {
    // The server reads its own address as http behind a proxy that ends TLS.
    let answer = await at('/connections/page')(
      new Request('http://box.test/connections/page', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify(body),
      }),
    )
    return await answer.json() as { rows: Bundle[]; acted?: Acted }
  }
  return {
    host,
    owner,
    reported,
    send,
    press: (form: Record<string, string>) =>
      send({ act: { page: CONNECTIONS, form } }),
    back: async (query: string) =>
      await at(CALLBACK)(new Request(`http://box.test${CALLBACK}?${query}`)),
  }
}

test('a component the graph does not declare is held by nothing', async () => {
  let { host } = await setup()
  try {
    let ask = (line: string) => answerable(host.vocab, line)
    equal(ask('.gmail_mailbox'), null)
    equal(ask('.connection&.gmail_mailbox'), null)
    equal(ask('.connection&?gmail_cursor'), '.connection')
    equal(ask('.connection&!gmail_mailbox'), '.connection')
    equal(ask('.connection|.gmail_mailbox'), '.connection')
    equal(ask('.connection&?secret'), '.connection&?secret')
    equal(
      ask('.connection&.fields=connection.owner,featured'),
      '.connection&.fields=connection.owner',
    )
    equal(ask('.connection&.order=-featured.at'), '.connection')
  } finally {
    await host.close()
  }
})

test('a key saved on the page is kept in the vault and shown as held, never sent back', async () => {
  let s = await setup()
  try {
    let first = pageOf((await s.send({ ask: '' })).rows)!
    equal([first.on, first.list, first.unavailable ?? []], [true, [], []])
    let { rows, acted } = await s.press({
      do: 'add',
      integration: 'texts',
      hosts: 'api.texts.example',
      key: 'k-123',
    })
    equal(acted?.no, undefined)
    let [one] = pageOf(rows)!.list
    equal([one.integration, one.held], ['texts', true])
    equal((await s.host.vault.read(one.eid))?.value, 'k-123')
    equal(JSON.stringify(rows).includes('k-123'), false)
    let [kept] = await s.host.graph.read('.connection&*')
    equal((kept[CONNECTION] as Comp).owner, s.owner)

    let gone = await s.press({ do: 'disconnect', connection: one.eid })
    equal(gone.acted?.say, 'Disconnected.')
    equal(pageOf(gone.rows)!.list, [])
    equal(s.reported, [])
  } finally {
    await s.host.close()
  }
})

test('a sign-in begun on the page finishes at the return door, once', async () => {
  let s = await setup()
  try {
    let { acted } = await s.press({ do: 'add', integration: 'probe' })
    let to = new URL(acted!.go!)
    equal(to.searchParams.get('redirect_uri'), `${SITE}${CALLBACK}`)
    let query = `state=${to.searchParams.get('state')}&code=C`
    let done = await s.back(query)
    equal([done.status, done.headers.get('location')], [303, CONNECTIONS])
    let [one] = pageOf((await s.send({ ask: '' })).rows)!.list
    equal([one.integration, one.held], ['probe', true])
    equal((await s.back(query)).status, 400)
    equal(s.reported, [])
  } finally {
    await s.host.close()
  }
})

test('a service that cannot send the person back here is refused before they leave', async () => {
  let s = await setup()
  try {
    let { acted } = await s.press({ do: 'add', integration: 'looped' })
    ok(acted?.no)
    equal(acted?.go, undefined)
    ok(acted?.say?.includes("can't send you back to this page"))
  } finally {
    await s.host.close()
  }
})

test('another site cannot read or press the page', async () => {
  let s = await setup()
  try {
    await assertRejects(
      () => s.send({ ask: '' }, 'https://other.test'),
      Error,
      'Change connections from this site',
    )
  } finally {
    await s.host.close()
  }
})
