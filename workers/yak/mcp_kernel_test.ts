import { KIND } from '@yaks/durable-object/kind'
import { meta as speaks } from './speaks.ts'
import { platformVocab } from './vocab.ts'
import { Store } from './graph.ts'
import { directoryRelay } from './directory-relay.ts'
import { bells } from './config.ts'
import { KERNEL } from '@yaks/store/meta'
import { token } from '@yaks/graph/guard'
import { effectsIn } from '@yaks/vocab'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Event } from '@yaks/effects'
import { headings } from '@yaks/ui/contents'
// The connector's doors reach the functions behind them, one case each. What
// those functions decide is tested in their packages. One kernel serves them
// all.
import { cleanup, test, until } from '@yaks/testing'
import { rpcClient } from '@yaks/mcp-client/rpc'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { COOKIE, cookieValue, HOST_COOKIE } from '@yaks/platform/cookie'
import { draftEid } from '@yaks/draft'
import { sign } from '@yaks/identity/token'
import { chatPath, dashboardPath, managePath } from '@yaks/platform/routes'
import { placeOf } from '@yaks/serving/edit-mode'
import {
  bearerFor,
  client,
  connector,
  kernel,
  meta,
  reach,
  seed,
  signIn,
  txt,
  unique,
  vocabFile,
  wrote,
} from './probe.ts'
import { letters } from '../../packages/cloudflare-mail/testing.ts'
import { hearing, HELLO, minted } from '../../packages/mcp/testing.ts'
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { storeName } from './directory.ts'
import { mint } from '@yaks/graph'
import { GRANT } from '@yaks/platform/routes'
import { owning } from '@yaks/release/app-worker-grant'
import { exports as loopback } from 'cloudflare:workers'
import type { Bundle } from '@yaks/graph'
import { parseHTML } from 'linkedom'
import { INVITE_PANE, INVITE_TAB } from '@yaks/dashboard/site-nav'
import {
  INVITE_PAGE,
  inviteOf,
  SIGNED_IN,
  signedInOf,
} from '@yaks/dashboard/account-rows'
import { paneAddress } from '@yaks/friends/friends-pane'
import { personRows } from './side.ts'
import { seal } from '@yaks/platform/seal'
import { line } from '@yaks/query'
import { evaluate } from '../../packages/code-mode/testing.ts'
import { compiler } from '../../packages/esbuild/testing.ts'
import { Builder } from './build.ts'
import type { Env } from './env.ts'
import { SpaceSteps } from './index.ts'
import modelWorker, { Room as ModelRoom } from './model/index.ts'
import { GRAPH } from '@yaks/operator/operator-graph'
import { letterRows } from './channels-host.ts'
import type { spaceDoor } from './relay-door.ts'
import { roomsOf } from '../../packages/durable-object/host_testing.ts'
import { ai, state } from './testing.ts'

let k = await kernel()
let space = unique('door'), other = unique('other')
let them = await seed(k, [
  { slug: space, apps: ['notes', 'garden'] },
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

test("a signed-in client's event stream hears a release move views", async () => {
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
  assertEquals(stream.status, 200)
  let ear = hearing(stream)
  let at = { space, app: 'notes' }
  await agent.tool('app_files', {
    ...at,
    files: [
      { path: 'walk.html', content: '<!doctype html><h1>walks</h1>' },
      {
        path: 'vocab.json',
        content: vocabFile({ note: { text: txt } }, {
          log_walk: {
            description: 'Write a walk',
            input: { text: txt },
            apply: { note: { text: '$text' } },
            view: 'walk.html',
          },
        }),
      },
    ],
  })
  await agent.tool('app_deploy', at)
  await k.settled()
  await until(() => ear.said().includes('notifications/resources/list_changed'))
  await ear.stop()
  assertStringIncludes(await agent.tool('commands', at), 'log_walk')
  // A directory's address has no `command` to draw in a view, so offers none.
  let uri = `ui://${space}/notes/walk.html`
  let offered = async (path: string) => {
    let at = connector(k, them.cookie, undefined, path)
    let { resources } = await at.call('resources/list')
    let read = await at.call('resources/read', { uri }).then(
      () => true,
      () => false,
    )
    return [
      resources.some((r: { uri: string }) => r.uri.endsWith('/docs.md')),
      resources.some((r: { uri: string }) => r.uri.startsWith('ui:')),
      read,
    ]
  }
  assertEquals(await offered('/mcp'), [true, true, true])
  assertEquals(await offered('/mcp/claude'), [true, false, false])
  assertEquals(await offered('/mcp/chatgpt'), [true, false, false])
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

test('a writer\u2019s page wears the pencil, and its app keeps the draft', async () => {
  let at = { space, app: 'notes' }
  await agent.tool('app_files', {
    ...at,
    files: [{ path: 'index.html', content: '<h1 data-copy="hero">Hi</h1>' }],
  })
  await agent.tool('app_deploy', at)
  let host = `${space}.yaks.app`
  let page = async (headers: Record<string, string> = {}) =>
    await (await k.at(host, '/notes/', { headers })).text()
  let owned = await page({ cookie: them.cookie })
  assertStringIncludes(owned, 'data-yak-edit="')
  assertStringIncludes(owned, `${chatPath(space)}?app=notes`)
  assert(!(await page()).includes('data-yak-edit'))

  // The app has no vocabulary of its own.
  let kept = await k.at(host, '/notes/api/apply', {
    method: 'POST',
    headers: { cookie: them.cookie, 'content-type': 'application/json' },
    body: JSON.stringify([{
      entity: { eid: draftEid(them.person, placeOf('hero')) },
      draft: { by: them.person, place: placeOf('hero'), text: 'Hello' },
      typed: { over: '' },
    }]),
  })
  assertEquals(kept.status, 200, await kept.text())
  let read = await k.at(host, `/notes/api/query?.draft.by=${them.person}`, {
    headers: { cookie: them.cookie },
  })
  assertStringIncludes(JSON.stringify(await read.json()), '"Hello"')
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

// A space's Operator's store, asked as the kernel asks it.
let operator = (
  object: { fetch: (request: Request) => Promise<Response> },
  eid: string,
) =>
async (asked: unknown) => {
  let r = await object.fetch(
    new Request(`https://builder${GRAPH}`, {
      method: 'POST',
      headers: { 'x-yak-kernel': '1', 'x-space-eid': eid },
      body: JSON.stringify(asked),
    }),
  )
  let said = await r.text()
  assertEquals(r.status, 200, said)
  return JSON.parse(said) as Bundle[]
}

test("an Operator's letter is sent by yak-letters from its space, once", async () => {
  let at = (await k.dir.space(space))!
  // Counted on the binding itself: a store already open keeps the one it was
  // given.
  let { BUILDER } = k.env, bell = k.env.LETTERS!, ring = bell.fetch
  let rings = 0
  bell.fetch = (...said) => (rings++, ring.apply(bell, said))
  cleanup(() => void (bell.fetch = ring))
  let graph = operator(BUILDER!.get(BUILDER!.idFromName(at.eid)), at.eid)
  let eid = crypto.randomUUID(), to = `${unique('bea')}@example.com`
  await graph({
    by: them.person,
    bundles: await letterRows(k.env, at, {
      eid,
      to,
      title: 'Potluck',
      body: 'Friday at six.',
    }),
  })
  let row: Bundle | undefined
  await until(async () => {
    ;[row] = await graph({ q: line`.entity.eid=${eid}&*` })
    return row?.delivered || row?.bounced
  }, { label: 'the letter settled' })
  await k.settled()
  assertEquals(row?.bounced, undefined)
  assertEquals([letters(k, to).length, rings > 0], [1, true])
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

// The space is switched between two incarnations of its object, as a deploy
// switches it. The object is this case's own, over the kernel's bindings.
test('a conversation begun in the object goes on in yak-model once its space is switched', async () => {
  let eid = them.eids[other]
  let env: Env = {
    ...k.env,
    AI: ai([
      { text: 'One.' },
      { calls: [{ name: 'code_mode', arguments: { script: 'return 6 * 7' } }] },
      { text: 'Two.' },
    ]) as Env['AI'],
    ESBUILD: compiler(),
    // The kernel's own bindings run a script: its loader, and the entrypoints a
    // script's Worker is lent.
    LOADER: {
      load: ({ modules }) => ({
        getDurableObjectClass: () => undefined,
        getEntrypoint: () => ({
          run: (bridge) =>
            Object.assign(
              evaluate(
                modules,
                bridge as Parameters<typeof evaluate>[1],
                new AbortController().signal,
              ),
              { [Symbol.dispose]: () => {} },
            ),
        }),
      }),
    },
  }
  Object.assign(loopback, {
    ScriptOutbound: () => ({}),
    ScriptTail: () => ({}),
  })
  let ctx = Object.assign(state(), { id: { name: eid } })
  let object = new Builder(ctx, env)
  env.BUILDER = {
    idFromName: (name) => name,
    get: () => ({ fetch: (req: Request) => object.fetch(req) }),
  }
  let relay = new SpaceSteps(
    {} as never,
    env as never,
  ) as unknown as ReturnType<typeof spaceDoor>
  let relayed: string[] = []
  let bound = {
    STORE: env.STORE,
    BUILDER: env.BUILDER,
    ERRORS: env.ERRORS,
    STEPS: {
      effectFor: (...said: Parameters<typeof relay.effectFor>) => {
        relayed.push(said[1])
        return relay.effectFor(...said)
      },
    },
  } as unknown as Parameters<typeof modelWorker.fetch>[1]
  let { ROOMS, worked } = roomsOf((room) => new ModelRoom(room, bound))
  Object.assign(bound, { ROOMS })
  env.SPACE_STEPS = {
    fetch: (request: Request) =>
      modelWorker.fetch(request, bound, { waitUntil: () => {} }),
  } as unknown as Env['SPACE_STEPS']
  let read = (q: string) =>
    operator({ fetch: (r) => object.fetch(r) }, eid)({ q })
  let replies = () => read('.output&.content&.entry&*&.order=entry.seq')
  let say = async (words: string, count: number) => {
    let r = await object.fetch(
      new Request('https://builder/operator/receive', {
        method: 'POST',
        headers: {
          'x-space-eid': eid,
          'x-yak-kernel': '1',
          'x-yak-person': them.person,
        },
        body: JSON.stringify({ say: words, request: { channel: 'web' } }),
      }),
    )
    await r.body?.cancel()
    assertEquals(r.status, 202)
    await object.alarm()
    do while (ctx.pending.size) await Promise.all(ctx.pending)
    while (await worked())
    assertEquals((await replies()).length, count)
  }
  // Left only what nobody waits on, the object keeps the conversation, though
  // yak-model asks for its steps too.
  await say('first words', 1)
  assertEquals([...new Set(relayed)].sort(), ['operator_named', 'tally_days'])
  env.OPERATOR_STEPS_SPACES = eid
  object = new Builder(ctx, env)
  await say('second words', 2)
  let said = await replies()
  assertEquals(
    said.map((b) => (b.content as { body: string }).body),
    ['One.', 'Two.'],
  )
  let sessions = said.map((b) => (b.entry as { session: string }).session)
  assertEquals(new Set(sessions).size, 1)
  assert(relayed.includes('operator_arrive'), relayed.join())
  assert(relayed.includes('session_run'), relayed.join())
  let ran = await read('.result&*')
  assertEquals(
    ran.map((b) => {
      let { value } = b.result as {
        value: { structuredContent: { value: unknown; error?: string } }
      }
      let { value: answer, error } = value.structuredContent
      return error ?? answer
    }),
    [42],
  )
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
  let tokens = [
    /^yak login (\S+)$/m.exec(said)![1],
    await bearerFor(k, them.cookie),
  ]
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
  for (let token of tokens) {
    for (
      let [path, method] of [
        [profile, 'GET'],
        [managePath('agents'), 'GET'],
        [profile, 'POST'],
        [managePath('space'), 'POST'],
        [`${profile}?browser=1`, 'GET'],
        [`${operator}?browser=1`, 'POST'],
        [`${operator}/query?browser=1`, 'GET'],
        [`${chatPath(space)}?browser=1`, 'GET'],
        [`${operator}?browser=1&settings-draft=1`, 'GET'],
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
  }
  assertEquals(await named(), before)
})

test('an injected space admits no stranger to an app', async () => {
  let stranger = await signIn(k)
  let injected = `${space})|(.member.person=${stranger.person}`
  for (
    let [name, args] of [
      ['graph_apply', {
        entities: [{
          entity: { eid: '$intrusion' },
          doc: { title: 'intrusion' },
        }],
      }],
      ['app_files', { op: 'list' }],
      ['app_delete', {}],
      ['app_restore', {}],
      ['app_rollback', { version: 1 }],
    ] as const
  ) {
    let out = await connector(k, stranger.cookie).call('tools/call', {
      name,
      arguments: { ...args, space: injected, app: 'notes' },
    })
    assertEquals(out.isError, true, name)
    await k.settled()
    let rows = await meta(k).query(`.tool_refusal.tool=${name} .refusal`)
    assertEquals(
      rows.map((r) => (r.refusal as { code: string }).code),
      ['arguments'],
      name,
    )
  }
  assertStringIncludes(await agent.tool('app_list'), 'notes')
  let app = await k.dir.app((await k.dir.space(space))!, 'notes')
  assertEquals(app?.trashed, null)
  await agent.tool('app_files', { space, app: 'notes', op: 'list' })
})

test('a grant follows its space through a rename, at every door', async () => {
  let slug = unique('grant-rename')
  let moved = `${slug}-moved`, spare = `${slug}-other`
  let owner = await seed(k, [{ slug, apps: [] }, { slug: spare, apps: [] }])
  let person = connector(k, owner.cookie)
  for (let space of [slug, spare]) {
    await person.tool('app_new', {
      space,
      slug: 'private',
      title: space,
      access: 'private',
    })
  }
  let said = await person.tool('grant', { space: slug })
  let token = /^yak login (\S+)$/m.exec(said)![1]
  let cli = connector(k, undefined, token)
  await person.tool('space_set', { space: slug, slug: moved })
  await person.tool('space_set', { space: spare, slug })

  assertStringIncludes(await cli.tool('app_list', { space: moved }), moved)
  await assertRejects(
    () => cli.tool('app_list', { space: slug }),
    Error,
    `no space ${slug}`,
  )
  let own = await cli.tool('app_list')
  assertStringIncludes(own, moved)
  assertEquals(own.includes(`${slug}.yaks.app`), false)

  let status = async (
    host: string,
    path: string,
    headers: Record<string, string> = {},
  ) => {
    let res = await k.at(host, path, {
      headers: { authorization: `Bearer ${token}`, ...headers },
    })
    await res.body?.cancel()
    return res.status
  }
  let git = '/private.git/info/refs?service=git-upload-pack'
  let clone = {
    authorization: `Basic ${btoa(`x:${token}`)}`,
    'git-protocol': 'version=2',
  }
  assertEquals(
    [
      await status(`${moved}.yaks.app`, '/private/api/query?.doc'),
      await status(`${slug}.yaks.app`, '/private/api/query?.doc'),
      await status('yaks.app', `/manage/${slug}/operator?browser=1`, {
        upgrade: 'websocket',
      }),
      await status(`${moved}.yaks.app`, git, clone),
      await status(`${slug}.yaks.app`, git, clone),
    ],
    [200, 401, 403, 200, 403],
  )
  let app = await k.at('yaks.app', '/api/app?app=private', {
    headers: { authorization: `Bearer ${token}` },
  })
  assertEquals((await app.json()).app, `${moved}/private`)
})

test('the invite address opens the gift pane, with one invite link', async () => {
  let person = await signIn(k)
  let open = (path: string) =>
    k.at('yaks.app', path, { headers: { cookie: person.cookie } })
  let invite = managePath('invite')
  let own = (await k.dir.own(person.person))!
  let address = new URL(
    dashboardPath(own.slug) + paneAddress(INVITE_TAB),
    'https://yaks.app',
  )
  let answer = await open(invite)
  assertEquals(answer.status, 302)
  assertEquals(answer.headers.get('location'), address.href)
  let page = parseHTML(await (await open(address.pathname)).text()).document
  let action = page.querySelector(`.Dash_Invite a.Button[href="${invite}"]`)
  assertEquals(action?.textContent, 'Invite a friend')
  assertEquals(action?.getAttribute('aria-controls'), INVITE_PANE)
  assert(page.getElementById(INVITE_PANE))
  let link = async () =>
    inviteOf(await personRows(k.dir, person.person, INVITE_PAGE, k.env))?.link
  let first = await link()
  assert(first?.startsWith('https://yaks.app/i/'))
  assertEquals(await link(), first)
})

// Which request is refused and which goes as nobody is `admitted`'s
// (@yaks/platform/routes): here the gateway asks it, before the address moves.
test('a page at another address writes nothing and reads as nobody', async () => {
  let host = `${space}.yaks.app`
  let from = (origin: string, path: string, init: RequestInit = {}) =>
    k.at(host, path, { ...init, headers: { cookie: them.cookie, origin } })
  let forged = await from('https://evil.yaks.app', '/notes/api/apply', {
    method: 'POST',
    body: JSON.stringify([{ doc: { title: 'Forged' } }]),
  })
  assertEquals(forged.status, 403)
  assertEquals((await forged.json()).error.code, 'foreign_origin')
  let read = await from(`https://${host}`, '/notes/api/query?.doc')
  assert(!(await read.text()).includes('Forged'))
  let open = await from('https://elsewhere.example', '/notes/api/query?.doc')
  await open.body?.cancel()
  assertEquals(open.status, 200)
  assertEquals(open.headers.get('access-control-allow-origin'), '*')
  assertEquals(open.headers.get('access-control-allow-credentials'), null)
  // A custom domain's own page is judged by the address the browser asked,
  // before the router rewrites it to the space's.
  let domain = `${unique('hers')}.com`
  await meta(k).apply([{
    hostname: {
      name: domain,
      serves: them.eids[`${space}/notes`],
      stage: 'active',
    },
  }])
  let hers = await k.at(domain, '/api/apply', {
    method: 'POST',
    headers: { cookie: them.cookie, origin: `https://${domain}` },
    body: JSON.stringify([{ doc: { title: 'A cake' } }]),
  })
  assertEquals(hers.status, 200, await hers.text())
  // The owner's own cookie opens a private app to no other page.
  await agent.tool('app_new', {
    space,
    slug: 'diary',
    title: 'Diary',
    access: 'private',
    blank: true,
  })
  let away = await from('https://elsewhere.example', '/diary/api/query?.doc')
  assertEquals(away.status, 401)
  assertEquals((await away.json()).error.code, 'not_a_reader')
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

test('an app-only editor writes and restores the same rows from MCP and the app page', async () => {
  let at = { space, app: 'notes' }
  let guest = await k.account()
  await meta(k).apply([{
    entity: { eid: crypto.randomUUID() },
    grant: {
      app: them.eids[`${space}/notes`],
      person: guest.person,
      access: 'editor',
    },
  }])
  let theirs = connector(k, guest.cookie)
  let eid = minted(
    await theirs.tool('graph_apply', {
      ...at,
      bundles: [{ entity: { eid: '$note' }, doc: { title: 'MCP' } }],
    }),
    '$note',
  )
  let page = await k.at(`${space}.yaks.app`, '/notes/api/apply', {
    method: 'POST',
    headers: { cookie: guest.cookie, 'content-type': 'application/json' },
    body: JSON.stringify([{ entity: { eid }, doc: { title: 'page' } }]),
  })
  await page.body?.cancel()
  assertEquals(page.status, 200)
  let titles = async () =>
    (await theirs.answer('graph_query', { ...at, q: `.eid=${eid} .doc` })).rows
      .map((row) => (row.doc as { title: string }).title)
  assertEquals(await titles(), ['page'])
  await theirs.tool('graph_apply', {
    ...at,
    bundles: [{ entity: { eid }, $delete: true }],
  })
  assertEquals(await titles(), [])
  let [trashed] = (await theirs.answer('graph_trash', { ids: [eid] }))
    .value as unknown as { id: string }[]
  await theirs.tool('graph_restore', { id: trashed.id })
  assertEquals(await titles(), ['page'])
  // The grant is the app's rows, never its releases.
  await assertRejects(() => theirs.tool('app_deploy', at), Error, space)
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

test('Profile lists this browser, and it and logout end only the sessions chosen', async () => {
  let one = await signIn(k), two = await signIn(k, one.email)
  let three = await signIn(k, one.email), other = await signIn(k)
  let profile = managePath('profile')
  let post = (path: string, cookie: string, fields = {}) =>
    k.at(k.host, path, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    })
  let signed = async (cookie: string) =>
    (await (await k.at(k.host, '/login/who', { headers: { cookie } })).json())
      .signedIn

  {
    let page = await k.at(k.host, profile, {
      headers: { cookie: other.cookie },
    })
    let { document } = parseHTML(await page.text())
    let nav = document.querySelector('.Contents') as HTMLElement
    let root = nav.closest('[data-contents-root]')!
    assertEquals(
      headings(root, nav.dataset.contents!).map((e) => e.label),
      ['Profile', 'Sign-in addresses', 'Passkeys', 'Signed-in browsers'],
    )
    let rows = [...document.querySelectorAll('.Rows_Item')].filter((r) =>
      r.querySelector('[data-sign-out]')
    )
    assertEquals(rows.length, 1)
    assertEquals(rows[0].querySelector('.Rows_Name')!.textContent, 'Browser')
    assert(
      rows[0].querySelector('.Rows_Meta')!.textContent.includes('this browser'),
    )
  }

  // Profile signing a browser out, as its page writes it through the page graph.
  let signOut = (cookie: string, session: string) =>
    wrote(k, { person: one.person, cookie }, [{
      entity: { eid: crypto.randomUUID() },
      signOut: { session },
    }])

  {
    let logout = await post('/logout', one.cookie)
    assertEquals(logout.status, 303)
    assertEquals(await signed(one.cookie), false)
    assertEquals(await signed(two.cookie), true)

    let page = await k.at(k.host, profile, { headers: { cookie: two.cookie } })
    let { document } = parseHTML(await page.text())
    assert(document.body.textContent.includes('Signed-in browsers'))
    let sessions = await k.dir.browserSessions(one.person)
    assertEquals(sessions.length, 2)
    let foreign = (await k.dir.browserSessions(other.person))[0]
    assertEquals((await signOut(two.cookie, foreign.eid)).status, 200)
    assertEquals(await signed(other.cookie), true)
    let third = sessions.find((s) => s.eid != sessions[0].eid)!
    // The browser chooses a row from the rendered list, regardless of its order.
    assert(document.querySelector(`[data-sign-out="${third.eid}"]`))
    let current = sessions[0]
    await signOut(two.cookie, third.eid)
    let live = [await signed(two.cookie), await signed(three.cookie)]
    assertEquals(live.filter(Boolean).length, 1)
    let survivor = live[0] ? two.cookie : three.cookie
    assertEquals((await k.dir.browserSessions(one.person))[0].eid, current.eid)
    let held = await (await reach(
      k,
      { person: one.person, cookie: survivor },
      `/query?q=${SIGNED_IN}`,
    )).json()
    assertEquals(signedInOf(held).map((b) => b.eid), [current.eid])
    await signOut(survivor, 'all')
    assertEquals(await signed(two.cookie), false)
    assertEquals(await signed(three.cookie), false)
    assertEquals(await signed(other.cookie), true)
  }
})

test("an app is erased by its owner's press on the letter app_erase sends", async () => {
  let slug = unique('erase')
  let owner = await seed(k, [{ slug, apps: ['shop'] }])
  let agent = connector(k, owner.cookie)
  let eid = owner.eids[`${slug}/shop`]
  await agent.tool('app_delete', { space: slug, app: 'shop' })
  await agent.tool('app_erase', { space: slug, app: eid })
  await k.settled()
  let body =
    letters(k, owner.email).findLast((l) => l.subject.includes('Erase'))!.body
  let page = `/space/${slug}/confirm/app/${eid}`
  let ticket = body.split(`${page}?t=`)[1].split(/\s/)[0]
  let press = (headers: Record<string, string>) =>
    k.at('yaks.app', page, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...headers,
      },
      body: new URLSearchParams({ t: decodeURIComponent(ticket) }).toString(),
    })
  let shut = await press({ authorization: 'Bearer whatever-an-agent-holds' })
  await shut.body?.cancel()
  assertEquals(shut.status, 302)
  assertStringIncludes(
    await (await press({ cookie: owner.cookie })).text(),
    'is erased',
  )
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

test('a bearer reads what its person may, and never becomes a session', async () => {
  let slug = unique('bearer'), elsewhere = unique('bearer-other')
  let owner = await seed(k, [{ slug, apps: [] }, { slug: elsewhere, apps: [] }])
  let agent = connector(k, owner.cookie)
  for (let space of [slug, elsewhere]) {
    await agent.tool('app_new', {
      space,
      slug: 'private',
      title: 'Private',
      access: 'private',
    })
  }
  let token = await bearerFor(k, owner.cookie)
  let stranger = await bearerFor(k, (await signIn(k)).cookie)
  let grant = await agent.tool('grant', { space: slug, hours: 1 })
  let narrow = /yak login (\S+)/.exec(grant)![1]
  let status = async (space: string, headers: Record<string, string>) => {
    let res = await k.at(`${space}.${k.host}`, '/private/api/query?.doc', {
      headers,
    })
    await res.body?.cancel()
    return res.status
  }
  let bearing = (t: string) => ({ authorization: `Bearer ${t}` })
  assertEquals([
    await status(slug, bearing(token)),
    await status(slug, bearing(narrow)),
    await status(slug, bearing(stranger)),
    await status(slug, { ...bearing('invalid'), cookie: owner.cookie }),
    await status(elsewhere, bearing(narrow)),
  ], [200, 200, 403, 401, 401])
  // A grant loads a dataset from outside the page, as the person it names.
  let load = await k.at(`${slug}.${k.host}`, '/private/api/apply', {
    method: 'POST',
    headers: {
      ...bearing(narrow),
      'content-type': 'application/x-ndjson',
    },
    body: JSON.stringify({ entity: { eid: '$row' }, doc: { title: 'Loaded' } }),
  })
  assertStringIncludes(await load.text(), 'Loaded')
  // The sign-in door answers a bearer as it would a stranger.
  let login = await k.at(k.host, '/login', {
    redirect: 'manual',
    headers: bearing(narrow),
  })
  await login.body?.cancel()
  assertEquals([login.status, login.headers.get('set-cookie')], [200, null])
})

test('OAuth names the account and opens admin doors without a website cookie', async () => {
  let ownerToken = await bearerFor(k, k.owner.cookie)
  let them = await seed(k, [{ slug: 'oauth-doors', apps: ['files'] }])
  let token = await bearerFor(k, them.cookie)
  let other = await signIn(k)
  let otherToken = await bearerFor(k, other.cookie)
  let bearer = (token: string) => ({ authorization: `Bearer ${token}` })
  let get = (path: string, headers: Record<string, string> = {}) =>
    k.at(k.host, path, { headers })
  let status = async (
    path: string,
    headers: Record<string, string>,
    want: number,
  ) => {
    let res = await get(path, headers)
    assertEquals(res.status, want)
    await res.body?.cancel()
  }
  let metadata = await (await get('/.well-known/oauth-authorization-server'))
    .json()
  assertEquals(metadata.userinfo_endpoint, `https://${k.host}/oauth/userinfo`)
  for (
    let [credential, person] of [[ownerToken, k.owner], [
      token,
      them,
    ]] as const
  ) {
    let res = await get('/oauth/userinfo', bearer(credential))
    assertEquals(res.status, 200)
    assertEquals(res.headers.get('cache-control'), 'private, no-store')
    assertEquals(await res.json(), { sub: person.person, email: person.email })
  }
  await status('/oauth/userinfo', {}, 401)
  await status('/oauth/userinfo', { cookie: k.owner.cookie }, 401)
  await status('/oauth/userinfo', {
    ...bearer('invalid'),
    cookie: k.owner.cookie,
  }, 401)
  let challenge = await get('/oauth/userinfo', bearer('invalid'))
  assert(challenge.headers.get('www-authenticate')?.includes('Bearer'))
  await challenge.body?.cancel()
  let post = await k.at(k.host, '/oauth/userinfo', {
    method: 'POST',
    headers: bearer(token),
  })
  assertEquals(post.status, 405)
  await post.body?.cancel()

  for (let path of ['/api/fee', '/api/move', '/api/idle-spaces']) {
    await status(path, bearer(ownerToken), 200)
    await status(path, { cookie: k.owner.cookie }, 200)
    await status(path, bearer(token), 403)
    await status(path, {}, 403)
    await status(path, { ...bearer('invalid'), cookie: k.owner.cookie }, 403)
    await status(path, {
      authorization: 'Basic invalid',
      cookie: k.owner.cookie,
    }, 403)
  }
  // The funnel's door lets in whom the fee's does (@yaks/visits/admin-funnel):
  // the owner gets as far as the window asked.
  await status('/api/funnel', bearer(token), 403)
  await status('/api/funnel', {}, 403)
  let funnel = await get('/api/funnel?since=nope', bearer(ownerToken))
  assertEquals((await funnel.json()).error.code, 'bad_since')
  let census = await get('/api/idle-spaces', bearer(ownerToken))
  assertEquals(await census.json(), [])
  let destructive = await k.at(k.host, '/api/idle-spaces', {
    method: 'POST',
    headers: bearer(ownerToken),
  })
  assertEquals(destructive.status, 405)
  await destructive.body?.cancel()
  let fee = await k.at(k.host, '/api/fee', {
    method: 'POST',
    headers: {
      ...bearer(ownerToken),
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'bps=321',
  })
  assertEquals(fee.status, 200)
  assertEquals((await fee.json()).bps, 321)
  let readFee = await get('/api/fee', { cookie: k.owner.cookie })
  assertEquals((await readFee.json()).bps, 321)
  let move = await k.at(k.host, '/api/move?store=yak%2Fplatform&rehearse=1', {
    method: 'POST',
    headers: bearer(ownerToken),
  })
  assertEquals(move.status, 200)
  await move.body?.cancel()

  let tunnel = '/api/tunnel?space=oauth-doors'
  await status(tunnel, bearer(token), 200)
  await status(tunnel, bearer(ownerToken), 200)
  await status(tunnel, { cookie: them.cookie }, 200)
  await status(tunnel, bearer(otherToken), 403)
  await status(tunnel, { ...bearer('invalid'), cookie: them.cookie }, 403)
  let change = await k.at(k.host, '/api/tunnel', {
    method: 'POST',
    headers: {
      ...bearer(token),
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'space=oauth-doors&do=disconnect',
  })
  assertEquals(change.status, 404)
  assertEquals((await change.json()).error.code, 'no_tunnel')

  // A pasted grant remains a connector/app credential, not an admin door.
  let grant = await connector(k, k.owner.cookie).answer('grant', {})
  let held = /^yak login (\S+)/.exec(grant.text)![1]
  for (let path of ['/api/fee', '/api/move', '/api/idle-spaces', tunnel]) {
    await status(path, { ...bearer(held), cookie: k.owner.cookie }, 403)
  }
  await status('/oauth/userinfo', bearer(held), 401)

  let agent = connector(k, them.cookie)
  await agent.answer('app_set', {
    space: 'oauth-doors',
    app: 'files',
    access: 'private',
  })
  let bytes = new TextEncoder().encode('OAuth-uploaded bytes')
  let upload = await k.at('oauth-doors.yaks.app', '/files/api/blob', {
    method: 'POST',
    headers: { ...bearer(token), 'content-type': 'text/plain' },
    body: bytes,
  })
  assertEquals(upload.status, 200)
  let file = await upload.json()
  let download = await k.at('oauth-doors.yaks.app', file.url, {
    headers: bearer(token),
  })
  assertEquals(download.status, 200)
  assertEquals(new Uint8Array(await download.arrayBuffer()), bytes)
  for (let credential of [otherToken, 'invalid']) {
    let res = await k.at('oauth-doors.yaks.app', '/files/api/blob', {
      method: 'POST',
      headers: {
        ...bearer(credential),
        cookie: them.cookie,
        'content-type': 'text/plain',
      },
      body: bytes,
    })
    assertEquals(res.status, credential == 'invalid' ? 401 : 403)
    await res.body?.cancel()
  }
})

test('a pass link lets a guest into one album of a private app', async () => {
  let slug = unique('pass')
  let owner = await seed(k, [{ slug, apps: [] }])
  let agent = connector(k, owner.cookie)
  let at = { space: slug, app: 'album' }
  await agent.tool('app_new', {
    space: slug,
    slug: 'album',
    title: 'Album',
    access: 'private',
  })
  await agent.tool('app_files', {
    ...at,
    files: [
      { path: 'index.html', content: '<h1>Album</h1>' },
      { path: 'vocab.json', content: vocabFile({ photo: { album: txt } }) },
    ],
  })
  await agent.tool('app_deploy', at)
  let host = `${slug}.${k.host}`
  let [ours, theirs, pass, over] = [mint(), mint(), mint(), mint()]
  await client(k, host, 'album', owner.cookie).applied([
    { entity: { eid: ours }, photo: { album: 'here' } },
    { entity: { eid: theirs }, photo: { album: 'there' } },
    {
      entity: { eid: pass },
      pass: { read: '.photo.album=here', uploads: 1 },
    },
    {
      entity: { eid: over },
      pass: { read: '.photo', until: '2000-01-01T00:00:00Z' },
    },
  ])
  let open = async (eid: string) => {
    let res = await k.at(host, `/album/api/pass/${eid}`, {
      headers: { cookie: owner.cookie },
    })
    let { link } = await res.json() as { link: string }
    return k.at(host, new URL(link).pathname, { redirect: 'manual' })
  }
  let ended = await open(over)
  await ended.body?.cancel()
  assertEquals(ended.status, 410)
  let opened = await open(pass)
  await opened.body?.cancel()
  let cookie = opened.headers.getSetCookie()
    .map((c) => c.split(';')[0]).join('; ')
  let seen = await k.at(host, '/album/api/query?.photo', {
    headers: { cookie },
  })
  assertEquals(
    (await seen.json() as Bundle[]).map((b) => b.entity.eid),
    [ours],
  )
  let upload = async (byte: number) => {
    let res = await k.at(host, '/album/api/blob', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/octet-stream' },
      body: new Uint8Array([byte]),
    })
    await res.body?.cancel()
    return res.status
  }
  // The count is the browser's, kept in the cookie the first upload sets.
  assertEquals([await upload(1), await upload(2)], [200, 403])
})

test('an absent person’s cookies, grants and connector tokens cannot authenticate or recreate them', async () => {
  let gone = await signIn(k), live = await signIn(k)
  let grant =
    /yak login (\S+)/.exec(await connector(k, gone.cookie).tool('grant'))![1]
  let oauth = await bearerFor(k, gone.cookie)
  let old = `yak_session=${await sign({
    person: gone.person,
    space: null,
    exp: Math.floor(Date.now() / 1000) + 3600,
  }, k.secret)}`
  let spaces = await k.dir.spaces(gone.person, 'owner')
  await k.dir.stamp({
    entities: [
      ...spaces.map(({ eid }) => ({
        entity: { eid: crypto.randomUUID() },
        member: { space: eid, person: live.person, role: 'owner' },
      })),
      { entity: { eid: gone.person }, $delete: true },
    ],
  })
  for (let cookie of [gone.cookie, old]) {
    let r = await k.at(k.host, '/login/who', { headers: { cookie } })
    assertEquals((await r.json()).signedIn, false)
  }
  let credentials: Record<string, string>[] = [{ cookie: gone.cookie }, {
    cookie: old,
  }, {
    authorization: `Bearer ${grant}`,
  }, { authorization: `Bearer ${oauth}` }]
  for (let headers of credentials) {
    let r = await k.at(k.host, '/mcp', {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'space_new', arguments: { slug: 'ghost-account' } },
      }),
    })
    assertEquals(r.status, 401)
    await r.body?.cancel()
  }
  assertEquals(await k.dir.hasPerson(gone.person), false)
  assertEquals(
    (await k.dir.read(line`.entity.eid=${gone.person}&.person`)).length,
    0,
  )
  let r = await k.at(k.host, '/login/who', { headers: { cookie: live.cookie } })
  assertEquals((await r.json()).signedIn, true)
})

test('a directory registers no handler of its own', async () => {
  // The declared effects a directory over `bound` has the code of. What arms its
  // own alarm observes its commits and is no effect.
  let declared = new Set(effectsIn(platformVocab().docs).map((e) => e.name))
  let handled = async (bound: object) => {
    let store = new Store(state(PLATFORM_STORE), { ...k.env, ...bound } as Env)
    let answer = await store.fetch(
      new Request('http://store/query?q=.space%26.limit=1', {
        headers: {
          'x-store': PLATFORM_STORE,
          [KIND]: 'directory',
          'x-yak-kernel': '1',
        },
      }),
    )
    await answer.body?.cancel()
    return store.anatomy().effects.filter((e) => e.bound && e.handler)
      .map((e) => e.name).filter((name) => declared.has(name)).sort()
  }
  let bell = {
    fetch: () => Promise.resolve(new Response(null, { status: 202 })),
  }
  assertEquals(
    await handled(
      Object.fromEntries(Object.values(bells).map((name) => [name, undefined])),
    ),
    [],
  )
  assertEquals(
    await handled(
      Object.fromEntries(Object.values(bells).map((name) => [name, bell])),
    ),
    [],
  )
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
      'remind_gallery',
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
