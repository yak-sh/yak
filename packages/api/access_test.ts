import { equal, test } from '@yaks/testing'
import { secured } from './access.ts'
import type { Peer } from './deno.ts'

let peer = (hostname: string): Peer => ({
  remoteAddr: { hostname, port: 1234 },
})
let request = (headers: HeadersInit = {}) =>
  new Request('http://127.0.0.1/mcp', { headers })

test('only transport loopback addresses bypass a bearer credential', async () => {
  let door = secured(() => new Response('ok'), () => undefined)
  for (let ip of ['127.0.0.1', '127.0.2.3', '::1', '::ffff:127.0.0.1']) {
    equal((await door(request(), peer(ip))).status, 200)
  }
  for (let ip of ['10.10.10.42', '100.64.0.2', '::ffff:10.10.10.42', '::2']) {
    equal(
      (await door(
        request({
          host: 'localhost',
          'x-forwarded-for': '127.0.0.1',
          forwarded: 'for=127.0.0.1',
          'x-via': 'a-session',
        }),
        peer(ip),
      )).status,
      401,
    )
  }
  equal((await door(request(), undefined as unknown as Peer)).status, 401)
})

test('remote access requires the current nonempty bearer credential', async () => {
  let token: unknown
  let door = secured(() => new Response('ok'), () => token)
  let remote = peer('10.10.10.42')
  let ask = (authorization?: string) =>
    door(request(authorization ? { authorization } : {}), remote)
  for (token of [undefined, '', { secret: 'unresolved' }]) {
    equal((await ask('Bearer first')).status, 401)
  }
  token = 'first'
  for (
    let authorization of [
      undefined,
      'Basic first',
      'Bearer wrong',
      'Bearer firs',
    ]
  ) {
    let refused = await ask(authorization)
    equal(refused.status, 401)
    equal(refused.headers.get('www-authenticate'), 'Bearer')
  }
  equal((await ask('Bearer first')).status, 200)
  token = 'second'
  equal((await ask('Bearer first')).status, 401)
  equal((await ask('bearer second')).status, 200)
})

test('a caller on a Unix socket is admitted by its file, with no token', async () => {
  let door = secured(() => new Response('ok'), () => undefined)
  let answer = await door(new Request('http://ada.test/'), {
    remoteAddr: { transport: 'unix' },
  })
  equal(answer.status, 200)
})

let local = (url: string, init: RequestInit = {}, hosts?: string[]) =>
  secured(() => new Response('ok'), () => 'key', () => hosts)(
    new Request(url, init),
    peer('127.0.0.1'),
  )
let BOX = 'http://127.0.0.1:5173'

test('a page of another site cannot write or open a socket through a local browser', async () => {
  for (
    let origin of ['https://evil.example', 'http://127.0.0.1:3000', 'null']
  ) {
    let post = { method: 'POST', headers: { origin } }
    let socket = { headers: { origin, upgrade: 'websocket' } }
    equal((await local(`${BOX}/mcp`, post)).status, 403)
    equal((await local(`${BOX}/ws`, socket)).status, 403)
    equal((await local(`${BOX}/`, { headers: { origin } })).status, 200)
  }
})

test("the server's own pages and programs write, behind a proxy or not", async () => {
  let post = (headers: HeadersInit = {}) => ({ method: 'POST', headers })
  let proxied = 'http://box.example/mcp'
  let answers = await Promise.all([
    local(`${BOX}/mcp`, post()),
    local(`${BOX}/mcp`, post({ origin: BOX })),
    local(
      `${BOX}/mcp`,
      post({ origin: 'null', 'sec-fetch-site': 'same-origin' }),
    ),
    local(proxied, post({ origin: 'https://box.example' }), ['box.example']),
    local('http://evil.example/mcp', post({ authorization: 'Bearer key' })),
  ])
  equal(answers.map((r) => r.status), [200, 200, 200, 200, 200])
})

test('a public name the server was not given is refused, even for a read', async () => {
  let at = async (host: string) =>
    (await local(`http://${host}/query`, {}, ['box.example'])).status
  equal(await at('evil.example:5173'), 403)
  for (
    let host of [
      'localhost:5173',
      '[::1]:5173',
      '10.0.0.7',
      'machine',
      'a.localhost',
      'box.example',
    ]
  ) equal(await at(host), 200)
})
