import {
  BROWSE_ID,
  frames,
  header,
  packet,
  readAsk,
  streamed,
  WIRE,
} from '@yaks/browser/visit-wire'
import { account } from './account.ts'
import { equal, test } from '@yaks/testing'
import { forward, FORWARDED, forwarded } from './forward.ts'
import { NEWS } from '@yaks/mail/platform-news'

let bearer = 'private-bearer', session = 'private-session'
let renewed: string[] = []
let sent: Request[] = []
let handler = forward({
  credential: () => Promise.resolve({ bearer, session }),
  renewed: (value) => {
    renewed.push(value)
    return Promise.resolve()
  },
  fetch: (input, init) => {
    sent.push(new Request(input, init))
    return Promise.resolve(Response.json({ bearer, session }, {
      headers: {
        'set-cookie': 'yak_session=renewed-session; Secure',
        authorization: bearer,
      },
    }))
  },
})
let request = (target: string, credential = 'bearer') =>
  new Request(
    `http://localhost/?${new URLSearchParams({ url: target })}`,
    { headers: { 'x-yak-credential': credential } },
  )

await handler(request('https://yaks.app/api/fee')).then((r) => r.text())

test('forwarding adds credentials only in its private process and keeps renewal there', async () => {
  let before = sent.length
  let result = await handler(request('https://yaks.app/api/fee', 'session'))
  equal(sent.length, before + 1)
  equal(
    sent.at(-1)?.headers.get('cookie'),
    `yak_session=${session}; __Host-yak_session=${session}`,
  )
  equal(sent.at(-1)?.redirect, 'manual')
  equal(result.headers.get('set-cookie'), null)
  equal(result.headers.get('authorization'), null)
  equal(await result.json(), { bearer: '[redacted]', session: '[redacted]' })
  equal(renewed.at(-1), 'renewed-session')
})

for (
  let url of [
    'https://example.com/api/fee',
    'http://yaks.app/api/fee',
    'https://yaks.app:444/api/fee',
    'https://ann.yaks.app/code',
    'https://ann.yaks.app/api/fetch',
    'https://yaks.app/oauth/token',
    'https://yaks.app/login/code',
    'https://yaks.app/../oauth/allow',
    'https://yaks.app/api/fee@evil.com',
  ]
) {
  let asked = request(url)
  test(`forwarding refuses ${url}`, async () => {
    let before = sent.length
    equal((await handler(asked)).status, 403)
    equal(sent.length, before)
  })
}
test('forwarding passes the house and the calls doors, which set what the whole platform does', async () => {
  for (
    let door of [
      '/api/house?space=ann',
      '/api/operator-calls',
      '/api/speech-setup',
      '/api/support-contracts?space=ann',
      NEWS,
    ]
  ) {
    equal((await handler(request(`https://yaks.app${door}`))).status, 200)
    equal(sent.at(-1)?.url, `https://yaks.app${door}`)
  }
})
let missing = request('https://yaks.app/api/fee', '')
test('forwarding requires an explicit credential selector', async () => {
  equal((await handler(missing)).status, 403)
})

test('forwarding limits Connections inspection to a read with the admin bearer', async () => {
  let url = 'https://yaks.app/admin/connections?space=checks'
  let asked = request(url)
  equal((await handler(request(url, 'session'))).status, 403)
  equal((await handler(new Request(asked, { method: 'POST' }))).status, 403)
  let res = await handler(asked)
  equal(res.status, 200)
  equal(sent.at(-1)?.url, url)
  equal(sent.at(-1)?.headers.get('authorization'), `Bearer ${bearer}`)
  equal(sent.at(-1)?.headers.get('cookie'), null)
})

test('a web page in a browser on the machine cannot have a request signed', async () => {
  let before = sent.length
  let ask = (host: string, init: RequestInit = {}) =>
    handler(
      new Request(
        `http://${host}/?${new URLSearchParams({
          url: 'https://yaks.app/mcp',
        })}`,
        {
          ...init,
          headers: { 'x-yak-credential': 'bearer', ...init.headers },
        },
      ),
    )
  let rebound = 'evil.example:5176'
  let origin = `http://${rebound}`
  let answers = await Promise.all([
    ask(rebound),
    ask(rebound, { method: 'POST', headers: { origin } }),
    ask('127.0.0.1:5176', { method: 'POST', headers: { origin } }),
  ])
  equal(answers.map((r) => r.status), [403, 403, 403])
  equal(sent.length, before)
  let program = await ask('127.0.0.1:5176', { method: 'POST' })
  equal(program.status, 200)
  await program.body?.cancel()
  equal(sent.length, before + 1)
})

let browse = (url: string, credential = 'session') =>
  new Request(request('https://yaks.app/api/browse').url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-yak-credential': credential,
    },
    body: JSON.stringify({ url }),
  })

test('the private admin forwards only visits to admin pages, using the private OAuth grant', async () => {
  let before = sent.length
  for (
    let denied of [
      browse('https://checks.yaks.app/admin/spending'),
      browse('https://yaks.app/manage/checks/operator'),
      browse('https://yaks.app/admin/spending', 'bearer'),
      request('https://yaks.app/api/browse', 'session'),
    ]
  ) equal((await handler(denied)).status, 403)
  equal(sent.length, before)
  let page = 'https://yaks.app/admin/spending'
  let response = await handler(browse(page))
  equal(response.status, 200)
  equal(sent.at(-1)?.url, 'https://yaks.app/api/browse/admin')
  equal(await sent.at(-1)?.json(), { url: page })
  equal(sent.at(-1)?.headers.get('cookie'), null)
  equal(sent.at(-1)?.headers.get('authorization'), `Bearer ${bearer}`)
  equal(await response.json(), { bearer: '[redacted]', session: '[redacted]' })
})

test('the private admin asks for a visit’s kept reply by its id, using the private OAuth grant', async () => {
  let id = crypto.randomUUID()
  let again = (credential: string, headers: Record<string, string> = {}) =>
    new Request(request('https://yaks.app/api/browse').url, {
      headers: { 'x-yak-credential': credential, ...headers },
    })
  let before = sent.length
  for (
    let denied of [
      again('session'),
      again('bearer', { [BROWSE_ID]: id }),
    ]
  ) equal((await handler(denied)).status, 403)
  equal(sent.length, before)
  let response = await handler(again('session', { [BROWSE_ID]: id }))
  equal(response.status, 200)
  await response.body?.cancel()
  equal(sent.at(-1)?.method, 'GET')
  equal(sent.at(-1)?.url, 'https://yaks.app/api/browse/admin')
  equal(sent.at(-1)?.headers.get(BROWSE_ID), id)
  equal(sent.at(-1)?.headers.get('authorization'), `Bearer ${bearer}`)
})

test('the private admin streams a checkout document and PNG bytes, redacting only response headers and diagnostics', async () => {
  let page = 'https://yaks.app/admin/spending'
  let html = new TextEncoder().encode('<p>Draft</p>')
  let png = new Uint8Array([137, 80, 78, 71, 0])
  let visit = forward({
    credential: () => Promise.resolve({ bearer, session }),
    renewed: () => Promise.resolve(),
    fetch: async (input, init) => {
      let req = new Request(input, init)
      equal(req.url, 'https://yaks.app/api/browse/admin')
      equal(req.headers.get('authorization'), `Bearer ${bearer}`)
      let file = await readAsk<{ url: string }>(req.body)
      equal(file.head.url, page)
      equal(new Uint8Array(await new Response(file.body).arrayBuffer()), html)
      return new Response(
        streamed((async function* () {
          yield header({ kind: 'shot', name: 'end' }, png.length)
          yield png
          yield header({ kind: 'result', result: { text: bearer } })
        })()),
        { headers: { 'content-type': WIRE, 'x-test': session } },
      )
    },
  })
  let response = await visit(
    new Request(request('https://yaks.app/api/browse').url, {
      method: 'POST',
      headers: { 'content-type': WIRE, 'x-yak-credential': 'session' },
      body: packet({
        head: { url: page },
        size: html.length,
        body: new Blob([html]).stream(),
      }),
    }),
  )
  equal(response.headers.get('x-test'), '[redacted]')
  let received = []
  for await (
    let { head, body } of frames<Record<string, unknown>>(response.body)
  ) {
    received.push(
      body
        ? new Uint8Array(await new Response(body).arrayBuffer())
        : head.result,
    )
  }
  equal(received, [png, { text: '[redacted]' }])
})

test('forwarding preserves the platform free-space allowance door', async () => {
  let url = 'https://yaks.app/api/spaces?person=checks%40bot.yak.sh'
  equal((await handler(request(url))).status, 200)
  equal(sent.at(-1)?.url, url)
})

test('forwarding preserves built-in store calls without returning the bearer', async () => {
  for (let door of ['query?q=.doc', 'vocab', 'face/matches?untagged=1']) {
    let response = await handler(
      request(`https://ann.yaks.app/notes/api/${door}`),
    )
    equal(response.status, 200)
    equal(sent.at(-1)?.headers.get('authorization'), `Bearer ${bearer}`)
  }
})

test('admin caller replaces credential placeholders with a local transport', () => {
  let result = forwarded(
    'https://yaks.app/api/fee',
    `${FORWARDED}http://127.0.0.1:5176`,
    false,
    {
      headers: { authorization: `${FORWARDED}http://127.0.0.1:5176` },
    },
  )
  equal(new URL(result.url).searchParams.get('url'), 'https://yaks.app/api/fee')
  equal(new Headers(result.init.headers).get('authorization'), null)
  equal(new Headers(result.init.headers).get('x-yak-credential'), 'bearer')
  equal(result.init.redirect, 'manual')
})

test('selecting the private admin returns its transport without opening graph or vault', async () => {
  let selected = account({
    config: {
      plugins: [{
        use: '@yaks/admin',
        with: { forward: 'http://127.0.0.1:5176' },
      }],
    },
    graph: null!,
    vault: null!,
  })
  for (let as of ['admin', 'admin@bot.yak.sh']) {
    equal(await selected(as), {
      address: 'admin@bot.yak.sh',
      bearer: FORWARDED + 'http://127.0.0.1:5176',
      session: FORWARDED + 'http://127.0.0.1:5176',
    })
  }
})

let accountClose = request(
  'https://yaks.app/api/account?address=probe%40bot.yak.sh',
)
test('forwarding allows the platform account cleanup door', async () => {
  equal((await handler(accountClose)).status, 200)
})

test('forwarding allows the door linking a space’s machine, and not what the machine sends through it', async () => {
  let link = request('https://yaks.app/api/machine?space=yak')
  equal((await handler(link)).status, 200)
  let fetched = request('https://yaks.app/api/machine/fetch?url=x')
  equal((await handler(fetched)).status, 403)
})

test("forwarding allows reading a sandbox's archives", async () => {
  let archives = request('https://yaks.app/api/sandbox-archives?id=ab')
  equal((await handler(archives)).status, 200)
})

test('forwarding allows the directory graves door', async () => {
  let graves = request('https://yaks.app/api/graves?since=2026-10-20')
  equal((await handler(graves)).status, 200)
})

test("forwarding allows the door reading an app's uses", async () => {
  let uses = request('https://yaks.app/api/uses?app=jeff%2Frecipes')
  equal((await handler(uses)).status, 200)
})

test('forwarding allows the page graph’s apply, where a space’s page is pressed', async () => {
  let apply = request('https://yaks.app/manage/account/reach/apply', 'session')
  equal((await handler(apply)).status, 200)
  equal(
    (await handler(
      request('https://yaks.app/manage/account/reach/query', 'session'),
    )).status,
    403,
  )
})
