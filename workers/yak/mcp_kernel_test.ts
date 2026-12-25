// The connector's doors reach the functions behind them, one case each. What
// those functions decide is tested in their packages. One kernel serves them
// all.
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { cookieValue, HOST_COOKIE } from '@yaks/platform/cookie'
import { connector, kernel, meta, seed, signIn, unique } from './probe.ts'

let k = await kernel()
let space = unique('door'), other = unique('other')
let them = await seed(k, [
  { slug: space, apps: ['notes'] },
  { slug: other, apps: [] },
])
let agent = connector(k, them.cookie)

let rpc = (
  method: string,
  params: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) => ({
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...headers,
  },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
})

test('a signed-in caller writes and lists an app file', async () => {
  let at = { space, app: 'notes' }
  await agent.tool('app_files', {
    ...at,
    files: [{ path: 'index.html', content: '<h1>Notes</h1>' }],
  })
  assertStringIncludes(
    await agent.tool('app_files', { ...at, op: 'list' }),
    'index.html',
  )
})

test('a store tool runs as the caller in the space the call names', async () => {
  let shared = crypto.randomUUID()
  await meta(k).apply([{
    entity: { eid: shared },
    connection: { integration: 'openai', owner: them.eids[space] },
  }])
  let { rows } = await agent.answer('store_connection_list', { space })
  assertEquals(
    rows.filter((row) => row.connection).map((row) => row.entity.eid),
    [shared],
  )
  let refused = await assertRejects(
    () =>
      agent.tool('store_connection_list', { space, owner: them.eids[other] }),
    Error,
  )
  assertStringIncludes(refused.message, 'slug or entity ID')
})

test('signed out, only a mixed address answers, and only its open tools', async () => {
  let plain = await k.at(k.host, '/mcp', rpc('initialize'))
  await plain.body?.cancel()
  assertEquals(plain.status, 401)
  let call = (name: string) =>
    k.at(
      k.host,
      '/mcp?auth=mixed',
      rpc('tools/call', { name, arguments: {} }),
    )
  let open = await call('about')
  await open.body?.cancel()
  assertEquals(open.status, 200)
  let shut = await call('app_list')
  await shut.body?.cancel()
  assertEquals(shut.status, 401)
  assertStringIncludes(
    shut.headers.get('www-authenticate')!,
    '/.well-known/oauth-protected-resource/mcp',
  )
})

test('a directory address neither lists nor runs what it omits', async () => {
  let restricted = connector(k, them.cookie, undefined, '/mcp/chatgpt')
  let listed = await restricted.call('tools/list')
  assert(
    !listed.tools.some((t: { name: string }) => t.name == 'space_sell'),
  )
  await assertRejects(
    () => restricted.tool('space_sell', {}),
    Error,
    'Tool space_sell not found',
  )
})

test('a granted token works until revoked, and one space opens no stream', async () => {
  let said = await agent.tool('grant', { space, hours: 6 })
  let token = /^yak login (\S+)$/m.exec(said)![1]
  let id = /revoke (\w+)\./.exec(said)![1]
  let cli = connector(k, undefined, token)
  assertStringIncludes(await cli.tool('app_list'), 'notes')
  let stream = await k.at(k.host, '/mcp', {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'text/event-stream',
    },
  })
  await stream.body?.cancel()
  assertEquals(stream.status, 403)
  await agent.tool('grant', { revoke: id })
  await assertRejects(() => cli.call('tools/list'), Error, 'mcp 401')
})

test("a signed-in client's session opens its event stream", async () => {
  let init = await k.at(
    k.host,
    '/mcp',
    rpc('initialize', {}, { cookie: them.cookie }),
  )
  await init.body?.cancel()
  let stream = await k.at(k.host, '/mcp', {
    headers: {
      cookie: them.cookie,
      accept: 'text/event-stream',
      'mcp-session-id': init.headers.get('mcp-session-id')!,
    },
  })
  await stream.body?.cancel()
  assertEquals(stream.status, 200)
})

test('/repl is for the signed in, and no page may frame it', async () => {
  let page = (headers: Record<string, string> = {}) =>
    k.at(k.host, '/repl', { headers, redirect: 'manual' })
  let asked = await page()
  await asked.body?.cancel()
  assertEquals(asked.status, 303)
  assertEquals(asked.headers.get('location'), '/login?return=%2Frepl')
  let shown = await page({ cookie: them.cookie })
  assertStringIncludes(await shown.text(), `data-mcp-repl="${them.person}"`)
  assertStringIncludes(
    shown.headers.get('content-security-policy')!,
    "frame-ancestors 'none'",
  )
})

test('a planted shared cookie cannot change the account the connector and Profile see', async () => {
  let planted = await signIn(k)
  let mine = `${HOST_COOKIE}=${cookieValue(them.cookie)}`
  let mixed = `${planted.cookie}; ${mine}; ${them.cookie}`
  let about = await connector(k, mixed).tool('about')
  assertStringIncludes(about, them.email)
  assertEquals(about.includes(planted.email), false)
  let profile = await k.at(k.host, '/manage/account/profile', {
    headers: { cookie: mixed },
  })
  assertStringIncludes(await profile.text(), them.email)
  let who = (cookie: string) =>
    k.at(k.host, '/login/who', { headers: { cookie } })
  let junk = await who(`${HOST_COOKIE}=junk; ${them.cookie}`)
  assertEquals((await junk.json()).signedIn, false)
  let shared = await who(them.cookie)
  assert((await shared.json()).signedIn)
  assert(
    shared.headers.getSetCookie().some((s) => s.startsWith(`${HOST_COOKIE}=`)),
  )
})

test('a domain with nothing ready gets the setup page, not the apex', async () => {
  let res = await k.at('nothing-here-yet.com', '/')
  assertEquals(res.status, 503)
  assert(res.headers.get('retry-after'))
  let body = await res.text()
  assertStringIncludes(body, 'nothing-here-yet.com')
  assertStringIncludes(body, 'Domain setup in progress')
})

test('/api/app resolves an app for its owner and challenges anyone else', async () => {
  let ask = (headers: Record<string, string> = {}) =>
    k.at(k.host, '/api/app?app=notes', { headers })
  let found = await ask({ cookie: them.cookie })
  assertEquals((await found.json()).url, `https://${space}.${k.host}/notes/api`)
  let denied = await ask()
  await denied.body?.cancel()
  assertEquals(denied.status, 401)
  assertStringIncludes(
    denied.headers.get('www-authenticate')!,
    'oauth-protected-resource',
  )
})
