// The door in front of a server whose callers sign in: what each kind of caller
// is answered, by what the tools declare.
import { equal, test } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import { door, type DoorOptions, type Open } from './door.ts'

let CHALLENGE = 'Bearer realm="shop"'

let open: Open = {
  security: ({ name }) =>
    name == 'browse'
      ? [{ type: 'noauth' }, { type: 'oauth2' }]
      : [{ type: 'oauth2' }],
  answer: ({ method }) => method == 'initialize' ? { hello: true } : null,
  serve: (rpc) => Promise.resolve(Response.json({ stranger: rpc.method })),
}

let shop = (more: Partial<DoorOptions<string>> = {}) =>
  door<string>({
    authenticate: (request) => {
      let said = request.headers.get('authorization')
      return Promise.resolve({
        who: said == 'ada' ? said : null,
        tried: !!said,
      })
    },
    unauthorized: () =>
      new Response(null, {
        status: 401,
        headers: { 'www-authenticate': CHALLENGE },
      }),
    says: 'sign in',
    serve: (who, rpc) => Promise.resolve(Response.json({ who, rpc })),
    stream: (who) => new Response(`stream of ${who}`),
    open,
    ...more,
  })

let ask = (
  body: unknown,
  { as, method = 'POST' }: { as?: string; method?: string } = {},
) =>
  new Request('http://shop.test/mcp', {
    method,
    headers: as ? { authorization: as } : {},
    ...method == 'POST'
      ? { body: typeof body == 'string' ? body : JSON.stringify(body) }
      : {},
  })

let rpc = (method: string, params?: unknown) => ({
  jsonrpc: '2.0',
  id: 1,
  method,
  ...params ? { params } : {},
})
let call = (name: string, args?: unknown) =>
  rpc('tools/call', { name, arguments: args })

test('signed out, the list and the open tools are served, and nothing else', async () => {
  let handler = shop()
  let status = async (body: unknown) => (await handler(ask(body))).status
  equal(await (await handler(ask(rpc('initialize')))).json(), {
    jsonrpc: '2.0',
    id: 1,
    result: { hello: true },
  })
  equal(await status(rpc('tools/list')), 200)
  equal(await status(call('browse')), 200)
  for (
    let body of [
      call('shelve'),
      call('nowhere'),
      rpc('tools/call'),
      rpc('resources/read', { uri: 'ui://a' }),
      [rpc('tools/list')],
      'not json',
      { id: 1 },
    ]
  ) equal(await status(body), 401)
})

test('a refused call carries the challenge in its header and its result', async () => {
  let r = await shop()(ask(call('shelve')))
  equal(r.headers.get('www-authenticate'), CHALLENGE)
  equal((await r.json()).result, {
    content: [{ type: 'text', text: 'sign in' }],
    _meta: {
      'mcp/www_authenticate': [
        `${CHALLENGE}, error="invalid_token", error_description="sign in"`,
      ],
    },
    isError: true,
  })
})

test('a credential that does not verify is never served as nobody', async () => {
  let handler = shop()
  for (let body of [rpc('initialize'), rpc('tools/list'), call('browse')]) {
    equal((await handler(ask(body, { as: 'old' }))).status, 401)
  }
})

test('discovery needs sign-in where a request is not mixed, or nothing is open', async () => {
  let closed = [
    shop({ open: undefined }),
    shop({ open: { ...open, mixed: () => false } }),
  ]
  for (let handler of closed) {
    equal((await handler(ask(rpc('initialize')))).status, 401)
    equal((await handler(ask(rpc('ping'), { as: 'ada' }))).status, 200)
  }
})

test('a limit on callers it cannot name answers as the tool, and spares the list', async () => {
  let handler = shop({
    open: {
      ...open,
      admit: () => {
        throw new CallError('limit', 'too many')
      },
    },
  })
  let { result } = await (await handler(ask(call('browse')))).json()
  equal([result.isError, result.content[0].text], [true, 'too many'])
  equal((await handler(ask(rpc('tools/list')))).status, 200)
})

test('arguments that are no object are refused in words', async () => {
  let { result } = await (await shop()(ask(call('browse', 'x')))).json()
  equal(result.isError, true)
  equal(result.content[0].text.includes('not a string'), true)
})

test('a signed-in caller hears what is wrong with a message', async () => {
  let handler = shop()
  let said = async (body: unknown) => {
    let r = await handler(ask(body, { as: 'ada' }))
    return [r.status, (await r.json()).error.code]
  }
  equal(await said('not json'), [200, -32700])
  equal(await said([rpc('ping')]), [400, 'no_batches'])
  equal(await said({ id: 1 }), [400, -32600])
  let note = { jsonrpc: '2.0', method: 'notifications/initialized' }
  for (let as of ['ada', undefined]) {
    equal((await handler(ask(note, { as }))).status, 202)
  }
})

test("a stream is its own caller's, and other methods are refused", async () => {
  let handler = shop()
  let get = (as?: string, method = 'GET') => handler(ask(null, { as, method }))
  equal(await (await get('ada')).text(), 'stream of ada')
  equal((await get()).status, 401)
  equal((await get('ada', 'DELETE')).status, 405)
  let streamless = shop({ stream: undefined })
  equal((await streamless(ask(null, { as: 'ada', method: 'GET' }))).status, 405)
})

test('the outer door rejects an oversized message before serving it', async () => {
  let handler = shop({
    serve: () => {
      throw new Error('oversized body was served')
    },
  })
  let request = () =>
    new Request('http://shop.test/mcp', {
      method: 'POST',
      headers: { 'content-length': '4194305', authorization: 'ada' },
    })
  equal((await handler(request())).status, 413)
})
