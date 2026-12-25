import { meta as speaks } from './speaks.ts'
import { directoryRelay } from './directory-relay.ts'
import { KERNEL } from '@yaks/store/meta'
import { token } from '@yaks/graph/guard'
import type { Event } from '@yaks/effects'
// The connector's doors reach the functions behind them, one case each. What
// those functions decide is tested in their packages. One kernel serves them
// all.
import { test } from '@yaks/testing'
import { rpcClient } from '@yaks/mcp-client/rpc'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { COOKIE, HOST_COOKIE } from '@yaks/platform/cookie'
import { sign } from '@yaks/identity/token'
import { chatPath, dashboardPath, managePath } from '@yaks/platform/routes'
import {
  client,
  connector,
  kernel,
  meta,
  seed,
  signIn,
  unique,
} from './probe.ts'
import { HELLO } from './mcp-probe.ts'
import { PLATFORM_OBJECT } from './machine.ts'
import { storeName } from './directory.ts'
import { mint } from '@yaks/graph'
import { GRANT } from '@yaks/platform/routes'
import { owning } from '@yaks/release/app-worker-grant'
import { seal } from '@yaks/platform/seal'
import { line } from '@yaks/query'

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
  let named = (name: string) =>
    listed.tools.find((t: { name: string }) => t.name == name)
  assertEquals(named('app_publish').inputSchema.properties.price, undefined)
  assertEquals(named('app_upload')._meta['openai/fileParams'], ['file'])
  let { instructions } = await restricted.call('initialize', HELLO)
  assert(!/space_sell|docs\/selling|sell\s+a monthly plan/.test(instructions))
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
  await assertRejects(
    () => cli.tool('space_new', { slug: unique('more'), title: 'More' }),
    Error,
    'acts on the whole account',
  )
  await assertRejects(
    () => cli.tool('app_list', { space: other }),
    Error,
    `no space ${other}`,
  )
  await agent.tool('grant', { revoke: id })
  await assertRejects(() => cli.call('tools/list'), Error, 'mcp 401')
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

test('every command group has a one-line description the server sends', async () => {
  let listed = await agent.call('tools/list') as {
    tools: { name: string }[]
    nouns?: Record<string, string>
  }
  let said = listed.nouns ?? {}
  // A group is the word before the first `_`, as the CLI reads it
  // (packages/cli/tool.ts pairOf). A single-word command has none.
  let groups = listed.tools.map((t) => t.name)
    .filter((n) => n.indexOf('_') > 0 && !n.endsWith('_'))
    .map((n) => n.slice(0, n.indexOf('_')))
  assertEquals(groups.filter((g) => !said[g]), [])
})

test('an app\u2019s pages, its api and the connector read the same store', async () => {
  let host = `${space}.yaks.app`
  let eid = crypto.randomUUID()
  let wrote = await k.at(host, '/notes/api/apply', {
    method: 'POST',
    headers: { cookie: them.cookie },
    body: JSON.stringify([{ entity: { eid }, doc: { title: 'Cake' } }]),
  })
  assertEquals(wrote.status, 200, await wrote.text())
  // The query string as a page writes it, or escaped as `q=`, which is how an
  // app worker reads through `env.STORE` and `env.APP`.
  for (
    let q of [`id=${eid}&?doc`, `q=${encodeURIComponent(`id=${eid}&?doc`)}`]
  ) {
    let read = await k.at(host, `/notes/api/query?${q}`)
    assertEquals((await read.json())[0]?.doc?.title, 'Cake', q)
  }
  let vocab = await k.at(host, '/notes/api/vocab.json')
  assert(Array.isArray(await vocab.json()))
  let answer = await agent.answer('graph_query', {
    app: 'notes',
    space,
    q: '.doc',
  })
  assertStringIncludes(JSON.stringify(answer), 'Cake')
})

// What a look may read is look_test.ts's: here the gateway asks it, and a
// look's cookie is never slid into a session.
test('a look\u2019s request is held to the look at the gateway', async () => {
  let token = await sign({
    person: k.owner.person,
    space: null,
    exp: Math.floor(Date.now() / 1000) + 600,
    render: true,
    look: crypto.randomUUID(),
  }, k.secret)
  let at = (init: RequestInit = {}) =>
    k.at(k.host, dashboardPath(k.owner.email.split('@')[0]), {
      redirect: 'manual',
      headers: { cookie: `${HOST_COOKIE}=${token}` },
      ...init,
    })
  let read = await at()
  await read.body?.cancel()
  assertEquals(read.status, 200)
  assert(!read.headers.getSetCookie().some((c) => c.includes(COOKIE)))
  let wrote = await at({ method: 'POST', body: 'x=1' })
  await wrote.body?.cancel()
  assertEquals(wrote.status, 403)
})

test("a call's stream reaches its call with no seat in the space", async () => {
  let ticket = {
    space: them.eids[space],
    person: crypto.randomUUID(),
    call: 'v3:c',
    from: '+15550100',
    to: '+15550199',
    via: 'telnyx',
    at: Date.now(),
  }
  let sealed = await seal('call', ticket, k.env.SESSION_SECRET!)
  let answer = await k.at(
    k.host,
    `/telnyx/stream?call=${encodeURIComponent(sealed)}`,
    { headers: { upgrade: 'websocket' } },
  )
  await answer.body?.cancel()
  // No speech is bound here, so the call itself refuses the stream.
  assertEquals(answer.status, 404)
  await k.settled()
  await k.flushReports()
  assertStringIncludes(JSON.stringify(k.reported), 'speech is off')
})

test('a stranger is refused a space, its store tools and the platform directory', async () => {
  let stranger = connector(k, (await k.account()).cookie)
  for (
    let [tool, args, said] of [
      ['store_connection_list', { space }, space],
      ['memory_recall', { space }, space],
      [
        'store_mail_send',
        { space, app: 'notes', to: 'ana@x.test', subject: 'Hi', body: 'Hi.' },
        space,
      ],
      ['graph_query', { app: 'yak/platform', q: '.space' }, 'yak'],
    ] as const
  ) {
    await assertRejects(
      () => stranger.tool(tool, args),
      Error,
      `not a member of ${said}`,
    )
  }
})

test('manage pages and forms take a browser session, never a bearer token', async () => {
  let said = await agent.tool('grant', { space })
  let token = /^yak login (\S+)$/m.exec(said)![1]
  let visitor = await signIn(k)
  let ask = (token: string, path: string, method = 'GET', cookie = '') =>
    k.at('yaks.app', path, {
      method,
      redirect: 'manual',
      headers: {
        authorization: `Bearer ${token}`,
        upgrade: 'websocket',
        cookie,
        origin: 'https://yaks.app',
        'content-type': 'application/x-www-form-urlencoded',
      },
      ...(method == 'POST'
        ? { body: new URLSearchParams({ name: 'Changed through a bearer' }) }
        : {}),
    })
  let named = () => meta(k).query(`.entity.eid=${them.person}&?doc`)
  let before = await named()
  let profile = managePath('profile')
  let operator = managePath('operator', space)
  for (
    let [path, method] of [
      [profile, 'GET'],
      [profile, 'POST'],
      [`${operator}?browser=1`, 'POST'],
      [`${chatPath(space)}?browser=1`, 'GET'],
    ]
  ) {
    let res = await ask(token, path, method)
    await res.body?.cancel()
    assertEquals(res.status, 303, `${method} ${path}`)
    assertStringIncludes(res.headers.get('location')!, '/login')
  }
  // Beside a cookie, the page is the browser's person's.
  let res = await ask(token, profile, 'GET', visitor.cookie)
  assertEquals(res.status, 200)
  let html = await res.text()
  assertStringIncludes(html, visitor.email)
  assertEquals(html.includes(them.email), false)
  assertEquals(await named(), before)
})

test('an injected space admits no stranger to an app', async () => {
  let stranger = await signIn(k)
  let injected = `${space})|(.member.person=${stranger.person}`
  let out = await connector(k, stranger.cookie).call('tools/call', {
    name: 'app_delete',
    arguments: { space: injected, app: 'notes' },
  })
  assertEquals(out.isError, true)
  await k.settled()
  let rows = await meta(k).query('.tool_refusal.tool=app_delete .refusal')
  assertEquals(
    rows.map((r) => (r.refusal as { code: string }).code),
    ['arguments'],
  )
  assertStringIncludes(await agent.tool('app_list'), 'notes')
  let app = await k.dir.app((await k.dir.space(space))!, 'notes')
  assertEquals(app?.trashed, null)
  await agent.tool('app_files', { space, app: 'notes', op: 'list' })
})

test("/repl's client calls /mcp with the browser's cookie", async () => {
  let client = rpcClient({
    url: '/mcp',
    name: 'yaks.app/repl',
    fetch: ((path: string, init: RequestInit) =>
      k.at(k.host, path, {
        ...init,
        headers: {
          ...init.headers as Record<string, string>,
          cookie: them.cookie,
          origin: `https://${k.host}`,
        },
      })) as typeof fetch,
  })
  let { items } = await client.list<{ name: string }>('tools/list', 'tools')
  assert(items.some((t) => t.name == 'about'))
})

test('store_load writes a file of the app into its store', async () => {
  let at = { space, app: 'notes' }
  await agent.tool('app_files', {
    ...at,
    files: [{
      path: 'data/places.json',
      content: JSON.stringify([
        { entity: { eid: '$city' }, doc: { title: 'Reykjavik' } },
      ]),
    }],
  })
  assertStringIncludes(
    await agent.tool('store_load', { ...at, path: 'data' }),
    'loaded 1 entit',
  )
  assertStringIncludes(
    await agent.tool('graph_query', { ...at, q: '.doc.title=Reykjavik' }),
    'Reykjavik',
  )
})

test('a memory saved at the connector is recalled, under who saved it', async () => {
  let words = 'use grams, never cups'
  await agent.tool('memory_save', { said: words, space, about: 'notes' })
  assertStringIncludes(
    await agent.tool('memory_recall', { said: 'grams', space }),
    words,
  )
  let rows = await meta(k).query(
    `.memory.space=${them.eids[space]}&?doc&?created`,
  )
  let [row] = rows as unknown as {
    doc: { body: string }
    created: { by: { eid?: string } | string; via?: unknown }
  }[]
  let { by } = row.created
  assert(row.created.via, 'the session that saved it')
  assertEquals(
    [row.doc.body, typeof by == 'string' ? by : by.eid],
    [words, them.person],
  )
})

test('discovery asks no app store, and a named write asks only its own', async () => {
  let real = k.env.STORE, asked: string[] = []
  k.env.STORE = {
    idFromName: (name) => name,
    get: (name) => ({
      fetch: (req) => {
        if (String(name) != PLATFORM_OBJECT) asked.push(String(name))
        return real.get(real.idFromName(String(name))).fetch(req)
      },
    }),
  } as typeof real
  try {
    await agent.call('initialize', HELLO)
    await agent.call('tools/list')
    await agent.tool('commands')
    assertEquals(asked, [])
    await agent.tool('graph_apply', {
      space,
      app: 'notes',
      bundles: [{ entity: { eid: '$own' }, doc: { title: 'Own' } }],
    })
    await k.settled()
    assert(asked.length > 0)
    assertEquals(
      asked.filter((name) => !name.startsWith(`${space}/notes.`)),
      [],
    )
  } finally {
    k.env.STORE = real
  }
})

test("an app's own worker reads its people's private rows", async () => {
  let at = (await k.dir.space(space))!
  let app = (await k.dir.app(at, 'notes'))!
  let host = `${space}.${k.host}`
  await client(k, host, 'notes', them.cookie).applied([
    { entity: { eid: mint() }, draft: { text: 'mine alone' } },
  ])
  let read = await k.at(host, '/notes/api/query?.draft', {
    headers: { [GRANT]: await owning(k.secret, storeName(at, app), app) },
  })
  let rows = await read.json() as { draft: { text: string } }[]
  assert(rows.some((r) => r.draft.text == 'mine alone'))
})

test('a sign-up is credited by hand only by an owner of the platform', async () => {
  let res = await k.at(k.host, '/api/invite-credit', {
    method: 'POST',
    headers: {
      cookie: them.cookie,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ invitee: them.email, inviter: them.email }),
  })
  assertEquals([res.status, (await res.json()).error.code], [403, 'not_owner'])
})

test('a platform owner’s credit is written to the directory', async () => {
  let [inviter, invitee] = await Promise.all([k.account(), k.account()])
  let res = await k.at(k.host, '/api/invite-credit', {
    method: 'POST',
    headers: {
      cookie: k.owner.cookie,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      invitee: invitee.email,
      inviter: inviter.email,
    }),
  })
  assertEquals(await res.json(), {
    credited: true,
    inviter: inviter.person,
    rewarded: false,
  })
  assertEquals(
    (await k.dir.referral(invitee.person))?.inviter,
    inviter.person,
  )
})

test('the kernel has the code of each effect the workers relay', async () => {
  let at = (eid: string): Event => ({
    kind: 'created',
    entity: { eid },
    name: '',
    at: new Date().toISOString(),
  })
  let relay = directoryRelay(k.env)
  let failed: string[] = []
  for (
    let name of [
      'sign_up',
      'operator_funds',
      'issue_plan_invoice',
      'reward_referral',
      'badge_referral_update',
      'app_feedback',
      'support_reply',
      'support_title',
      'chat_dm_arrived',
      'chat_linked',
      'attribute_writes',
      'notify_trash',
      'make_sample',
      'clear_sample',
      'clear_face_templates',
      'sweep_install',
      'member_letter_prove',
      'member_letter_send',
      'outreach_write',
      'outreach_read',
      'report_refusals',
      'push_receipts',
      'forget_replays',
      'embed_texts',
    ]
  ) {
    let { error } = await relay.effect(name, at(crypto.randomUUID()), false)
    if (error) failed.push(`${name}: ${error.message}`)
  }
  assertEquals(failed, [])
})

test("the directory's bookkeeping door clears a value and keeps no copy", async () => {
  let eid = crypto.randomUUID(),
    said = { id: 'm1', text: 'hello', author: { id: 'u' } }
  await speaks(k.env).apply([{
    entity: { eid },
    chat_dm: { via: 'none', account: 'u', said },
  }], KERNEL)
  let [held] = await speaks(k.env).query(line`.entity.eid=${eid}&.chat_dm`, {
    trusted: true,
    live: true,
  })
  await speaks(k.env).book!([{
    entity: { eid },
    chat_dm: { said: null },
    $was: {
      chat_dm: { said: token((held.chat_dm as { said: unknown }).said) },
    },
  }])
  let [now] = await speaks(k.env).query(line`.entity.eid=${eid}&.chat_dm`, {
    trusted: true,
    live: true,
  })
  assertEquals(!!(now.chat_dm as { said?: unknown }).said, false)
  assertEquals(await speaks(k.env).trash!([eid]), [])
  await k.settled()
})
