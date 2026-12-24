// `/api/machine` through the kernel's own parts: an owner links their machine
// and gives it a connection, and the machine sends with its token alone.
import { test } from '@yaks/testing'
import { assertEquals, assertMatch } from '@std/assert'
import type { D1Like } from '@yaks/d1'
import { mint } from '@yaks/graph'
import { KERNEL } from '@yaks/platform/meta'
import { sign } from '@yaks/platform/token'
import { within } from '@yaks/workerd/defects'
import { d1 } from '../../packages/d1/testing.ts'
import { connecting, connectionsOf } from './connections.ts'
import { directory, over, stamp } from './directory.ts'
import { fetch as door } from './machine-link.ts'
import { meta } from './speaks.ts'
import { kernel } from './probe.ts'
import { preparedPlatform } from './testing.ts'

let SECRET = 'a probe secret'
let KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
let URL_ = 'https://yaks.app/api/machine'

let setup = async () => {
  let p = preparedPlatform(SECRET, {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let at = meta(p.env)
  let dir = directory({ fetch: over(at) })
  let [ada, bob] = [mint(), mint()]
  await at.apply([
    { entity: { eid: ada }, person: {} },
    { entity: { eid: bob }, person: {} },
    {
      entity: { eid: '$space' },
      doc: { title: 'ada' },
      space: { slug: 'ada', store: 'ada' },
    },
    {
      entity: { eid: '$a' },
      member: { space: '$space', person: ada, role: 'owner' },
    },
    {
      entity: { eid: '$b' },
      member: { space: '$space', person: bob, role: 'editor' },
    },
  ], { 'x-yak-person': ada, 'x-yak-role': 'owner' })
  let space = (await dir.space('ada'))!
  let tunnel = (id: string | null) =>
    stamp(p.env, {
      entities: [{
        entity: { eid: space.eid },
        tunnel: id && { id, service: mint(), adopted: true },
      }],
    })
  await tunnel(mint())
  let form = new FormData()
  for (
    let [k, v] of Object.entries({
      do: 'add',
      integration: 'Weather',
      hosts: 'api.weather.test',
      key: 'sk-live-0123456789',
    })
  ) form.set(k, v)
  await connecting(
    new Request('https://yaks.app/manage/connections?space=ada'),
    p.env,
    space,
    { person: ada, role: 'owner' },
    form,
  )
  let connection = async () =>
    (await connectionsOf(p.env, space, ada, {})).list[0]
  let owner = async (fields: Record<string, string>, who = ada) => {
    let session = await sign(
      { person: who, space: null, exp: Date.now() + 60_000 },
      SECRET,
    )
    let r = await door(
      new Request(URL_, {
        method: 'POST',
        headers: { cookie: `yak_session=${session}` },
        body: new URLSearchParams({ space: 'ada', ...fields }),
      }),
      p.env,
    )
    return { status: r.status, body: await r.json() }
  }
  let ask = (token: string, path = '', init: RequestInit = {}) =>
    door(
      new Request(URL_ + path, {
        ...init,
        headers: { ...init.headers, 'x-yak-link': token },
      }),
      p.env,
    )
  // The outside world, and the work the kernel keeps alive past its answer.
  let wired = async <T>(
    answer: (r: Request) => Response,
    fn: (sent: Request[]) => Promise<T>,
  ) => {
    let sent: Request[] = []
    let kept: Promise<void>[] = []
    let was = globalThis.fetch
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      let r = new Request(input, init)
      sent.push(r)
      return Promise.resolve(answer(r))
    }
    try {
      return await within(p.env, {}, () => fn(sent), undefined, {
        retain: (work) => kept.push(work),
      })
    } finally {
      for (let i = 0; i < kept.length; i++) await kept[i]
      globalThis.fetch = was
    }
  }
  let linked = async () => {
    let { token } = (await owner({ do: 'link' })).body
    await owner({ do: 'give', connection: (await connection()).eid })
    return token as string
  }
  return { p, at, space, bob, tunnel, connection, owner, ask, wired, linked }
}

let to = (url: string) => `/fetch?url=${encodeURIComponent(url)}`

test('a linked machine sends with its token, holds only sentinels, and each send is a row', async () => {
  let s = await setup()
  let token = await s.linked()
  let { eid } = await s.connection()
  let { connections } = await (await s.ask(token)).json()
  assertEquals(Object.keys(connections), ['WEATHER'])
  assertMatch(connections.WEATHER, /^yak_sentinel_/)
  await s.wired(
    () =>
      new Response('you sent sk-live-0123456789', {
        status: 302,
        headers: {
          location: '/next?key=sk-live-0123456789',
          'set-cookie': 'a=b',
        },
      }),
    async (sent) => {
      let res = await s.ask(token, to('https://api.weather.test/v1?q=1'), {
        method: 'POST',
        headers: { authorization: `Bearer ${connections.WEATHER}` },
        body: 'hi',
      })
      assertEquals(
        [
          sent[0].url,
          sent[0].headers.get('authorization'),
          sent[0].headers.get('x-yak-link'),
        ],
        ['https://api.weather.test/v1?q=1', 'Bearer sk-live-0123456789', null],
      )
      assertEquals(await res.text(), `you sent ${connections.WEATHER}`)
      assertEquals(
        ['location', 'set-cookie', 'x-yak-location'].map((k) =>
          res.headers.get(k)
        ),
        [
          null,
          null,
          `https://api.weather.test/next?key=${connections.WEATHER}`,
        ],
      )
      let other = await s.ask(token, to('https://evil.test/'), {
        headers: { authorization: connections.WEATHER },
      })
      assertEquals([other.status, sent.length], [403, 1])
    },
  )
  let rows = await s.at.query('.sent&*', { trusted: true })
  assertEquals(
    rows.map((b) => {
      let { connection, method, url, status } = b.sent as Record<
        string,
        unknown
      >
      return { connection, method, url, status }
    }),
    [{
      connection: eid,
      method: 'POST',
      url: 'https://api.weather.test/v1',
      status: 302,
    }],
  )
})

test('only an owner links a machine or gives it a connection', async () => {
  let s = await setup()
  assertEquals((await s.owner({ do: 'link' }, s.bob)).status, 403)
  await s.tunnel(null)
  assertEquals((await s.owner({ do: 'link' })).body.error.code, 'no_tunnel')
})

test('a machine sends through nothing it was not given, and no longer once it is taken', async () => {
  let s = await setup()
  let { token } = (await s.owner({ do: 'link' })).body
  let given = async () => (await (await s.ask(token)).json()).connections
  assertEquals(await given(), {})
  let { eid } = await s.connection()
  await s.owner({ do: 'give', connection: eid, binding: 'SKY' })
  assertEquals(Object.keys(await given()), ['SKY'])
  await s.owner({ do: 'take', connection: eid })
  assertEquals(await given(), {})
})

type Scene = Awaited<ReturnType<typeof setup>>
let endings: [string, (s: Scene) => Promise<unknown>][] = [
  ['unlinking', (s) => s.owner({ do: 'unlink' })],
  ['a new token', (s) => s.owner({ do: 'link' })],
  ['another tunnel', (s) => s.tunnel(mint())],
  [
    'disconnecting the tunnel',
    (s) =>
      stamp(s.p.env, {
        entities: [{
          entity: { eid: s.space.eid },
          tunnel_trashed: { at: new Date().toISOString() },
        }],
      }),
  ],
  [
    'trashing the space',
    (s) =>
      s.at.apply(
        [{ entity: { eid: s.space.eid }, trashed: {} }],
        KERNEL,
      ),
  ],
]
for (let [why, end] of endings) {
  test(`${why} stops the machine at its next request`, async () => {
    let s = await setup()
    let token = await s.linked()
    let { WEATHER } = (await (await s.ask(token)).json()).connections
    await end(s)
    await s.wired(() => new Response('ok'), async (sent) => {
      let res = await s.ask(token, to('https://api.weather.test/'), {
        headers: { authorization: WEATHER },
      })
      assertEquals([res.status, sent.length], [401, 0])
    })
  })
}

test('the connections page names the machine apart from the apps', async () => {
  let s = await setup()
  await s.linked()
  let one = await s.connection()
  assertEquals([one.machine, one.apps], [true, []])
})

test('the kernel routes a machine’s requests to the door, whatever its method', async () => {
  let k = await kernel()
  for (let [path, method] of [['', 'GET'], ['/fetch?url=x', 'PUT']]) {
    let r = await k.at(k.host, `/api/machine${path}`, {
      method,
      headers: { 'x-yak-link': 'yak_link_forged' },
    })
    assertEquals([r.status, (await r.json()).error.code], [401, 'no_link'])
  }
})
