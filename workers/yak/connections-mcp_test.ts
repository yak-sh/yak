// A person's MCP servers on their connections page: added with a key, their
// tools chosen, turned off, removed to the trash and restored, through the
// page's own forms against a server that takes a key in a header.
import { listConnectedCommands, runConnectedCommand } from './connected-mcp.ts'
import { pageRow } from '@yaks/connections/connections-page'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import type { D1Like } from '@yaks/d1'
import { registration } from '@yaks/connections'
import { parseHTML } from 'linkedom'
import { d1 } from '../../packages/d1/testing.ts'
import { fixture } from '../../packages/mcp-client/testing.ts'
import { connecting } from './connections.ts'
import { mcpPage } from './connected-mcp.ts'
import { directory, over } from './directory.ts'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { desk } from './desk-pages.ts'
import { platform } from './testing.ts'
import type { Who } from '@yaks/platform/caller'

let KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
let p = platform('a probe secret', {
  VAULT: d1() as unknown as D1Like,
  VAULT_KEY: KEY,
})
let at = meta(p.env)
let dir = directory({ fetch: over(at) })
let person = crypto.randomUUID()
await at.apply([
  { entity: { eid: person }, person: {} },
  {
    entity: { eid: '$space' },
    doc: { title: 'ada' },
    space: { slug: 'ada', store: 'ada' },
  },
  {
    entity: { eid: '$seat' },
    member: { space: '$space', person, role: 'owner' },
  },
], { 'x-yak-person': person, 'x-yak-role': 'owner' })
await at.apply([
  {
    entity: { eid: '$space' },
    doc: { title: 'Club' },
    space: { slug: 'club', store: 'club' },
  },
  {
    entity: { eid: '$seat' },
    member: { space: '$space', person, role: 'owner' },
  },
], { 'x-yak-person': person, 'x-yak-role': 'owner' })
let space = (await dir.space('ada'))!
let club = (await dir.space('club'))!
let who: Who = { person, role: 'owner' }

// The server, on the public internet as far as the page knows.
let box = fixture()
let real = globalThis.fetch
let reached = (fn: () => Promise<unknown>) => {
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    let req = new Request(input, init)
    if (new URL(req.url).pathname.startsWith('/.well-known/')) {
      return Promise.resolve(new Response(null, { status: 404 }))
    }
    if (req.method == 'POST' && req.headers.get('x-api-key') != 'k-1') {
      return Promise.resolve(new Response(null, { status: 401 }))
    }
    return box.fetcher(req)
  }) as typeof fetch
  return fn().finally(() => globalThis.fetch = real)
}
let post = (fields: Record<string, string | string[]>, on = space) => {
  let form = new FormData()
  for (let [k, v] of Object.entries(fields)) {
    for (let one of [v].flat()) form.append(k, one)
  }
  return reached(() =>
    connecting(
      new Request('https://yaks.app/manage/connections?space=ada'),
      p.env,
      on,
      who,
      form,
    )
  )
}
let page = (open?: string, on = space) =>
  reached(() => mcpPage(p.env, dir, who, on.eid, { open })) as ReturnType<
    typeof mcpPage
  >

test('a person adds an MCP server with its key, chooses its tools, and removes and restores it', async () => {
  assertEquals(
    await post({
      do: 'mcp-add',
      name: 'Keys',
      url: 'https://keys.test/mcp',
      header: 'X-API-Key',
      key: 'k-1',
    }),
    { say: 'Keys is connected.', no: false },
  )
  let [one] = (await page()).servers
  assertEquals(
    [one.name, one.status, one.keyed, one.header, one.enabled, one.trashed],
    ['Keys', 'connected', true, 'X-API-Key', true, false],
  )
  let tools = (await page(one.id)).tools!.list!
  assertEquals(tools.map((t) => [t.name, t.allowed]), [[
    'publish_mockup',
    true,
  ]])
  await post({ do: 'mcp-tools', server: one.id })
  assertEquals((await page()).servers[0].allow, [])
  await post({ do: 'mcp-tools', server: one.id, tool: 'publish_mockup' })
  assertEquals((await page()).servers[0].allow, undefined)
  await post({ do: 'mcp-off', server: one.id })
  assertEquals((await page()).servers[0].enabled, false)
  await post({ do: 'mcp-on', server: one.id })
  await post({ do: 'mcp-remove', server: one.id })
  assertEquals((await page()).servers[0].trashed, true)
  // Removing it again is done: it stays in the trash.
  assertEquals(
    await post({ do: 'mcp-remove', server: one.id }),
    { say: 'Moved to the trash. Restore it from the trash below.', no: false },
  )
  assertEquals((await page()).servers[0].trashed, true)
  let drawn = await (await desk({
    space: 'ada',
    apps: [],
    view: 'connections',
    drawn: [pageRow('space', '', {
      on: true,
      list: [],
      services: [],
      built: [],
      borrowed: [],
      mcp: await page(),
    })],
  })).text()
  assertStringIncludes(drawn, 'MCP servers in the trash')
  assertStringIncludes(drawn, 'value="mcp-restore"')
  await post({ do: 'mcp-restore', server: one.id })
  assertEquals((await page()).servers[0].trashed, false)
})

test('a server is connected in the space whose page added it, and one kept from before spaces moves to the space connecting it again', async () => {
  let names = async (on: typeof space) =>
    (await page(undefined, on)).servers.filter((s) => !s.trashed).map((s) =>
      s.name
    ).sort()
  let before = await names(space)
  await post(
    { do: 'mcp-add', name: 'Slides', url: 'https://slides.test/mcp' },
    club,
  )
  assertEquals(await names(club), ['Slides'])
  assertEquals(await names(space), before)
  let legacy = crypto.randomUUID()
  await at.apply([{
    entity: { eid: legacy },
    mcp_server: { owner: person, name: 'Old', url: 'https://old.test/mcp' },
  }], { 'x-yak-person': person, 'x-yak-role': 'owner' })
  assertEquals(await names(club), ['Old', 'Slides'])
  assertEquals(await names(space), [...before, 'Old'].sort())
  await post({ do: 'mcp-add', name: 'Old', url: 'https://old.test/mcp' }, club)
  assertEquals(await names(club), ['Old', 'Slides'])
  assertEquals(await names(space), before)
})

test('a server that asks for a key, added without one, says so', async () => {
  assertEquals(
    await post({ do: 'mcp-add', name: 'Lin', url: 'https://lin.test/mcp' }),
    { say: 'Lin is added. Paste its key to connect it.', no: false },
  )
})

test('a page form for a server the person does not keep says so', async () => {
  assertEquals(
    await post({ do: 'mcp-remove', server: crypto.randomUUID() }),
    { say: 'This MCP server is not connected for you.', no: true },
  )
})

// The page as the dialog asks for it with `?detail=<open>`, beside a server
// waiting on its sign-in.
let detail = async (open: string) => {
  let html = await (await desk({
    space: 'ada',
    apps: [],
    view: 'connections',
    drawn: [pageRow('space', '', {
      on: true,
      list: [],
      services: [],
      built: [],
      borrowed: [],
      open,
      mcp: {
        servers: [{
          id: 's-1',
          name: 'Linear',
          url: 'https://mcp.linear.app/mcp',
          enabled: true,
          everyone: false,
          trashed: false,
          status: 'needed',
          connection: 'c-1',
          keyed: false,
          apps: [],
        }],
      },
    })],
  })).text()
  return parseHTML(html).document
}

test('a server waiting on its sign-in opens as a dialog that starts it', async () => {
  let dialog = (await detail('mcp:s-1'))
    .querySelector('dialog[open][data-modal-key="mcp:s-1"]')
  assert(dialog)
  assert(dialog.querySelector('input[name="connection"][value="c-1"]'))
  assert(dialog.querySelector('button[value="signin"]'))
})

test('a missing detail says why beside the list and leaves the page usable', async () => {
  let drawn = await detail('gone')
  assertEquals(
    drawn.querySelector('dialog[open], [data-connections][inert]'),
    null,
  )
  assertStringIncludes(
    drawn.querySelector('[data-connections] [role=alert]:not(:empty)')
      ?.textContent ??
      '',
    'Choose a connection below.',
  )
})

// A server that takes a sign-in, its login answering `login` at /authorize.
let signsIn = (status: number) => {
  let login = 'https://login.test'
  return async (req: Request) => {
    let path = new URL(req.url).pathname
    if (path.includes('oauth-protected-resource')) {
      return Response.json({
        resource: 'https://mcp.canva.test/mcp',
        authorization_servers: [login],
      })
    }
    if (path.startsWith('/.well-known/')) {
      return Response.json({
        issuer: login,
        authorization_endpoint: `${login}/authorize`,
        token_endpoint: `${login}/token`,
        registration_endpoint: `${login}/register`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
      })
    }
    if (path == '/register') {
      return Response.json({ ...await req.json(), client_id: 'c-1' }, {
        status: 201,
      })
    }
    if (path == '/authorize') return new Response(null, { status })
    return new Response(null, {
      status: 401,
      headers: {
        'www-authenticate':
          'Bearer resource_metadata="https://mcp.canva.test/.well-known/oauth-protected-resource"',
      },
    })
  }
}

// The connections page adding a server by its address, its fetches answered
// by `said`.
let adding = (said: (req: Request) => Promise<Response>) => {
  let form = new FormData()
  form.append('do', 'mcp-add')
  form.append('url', 'https://mcp.canva.test/mcp')
  globalThis.fetch =
    ((input: RequestInfo | URL, init?: RequestInit) =>
      said(new Request(input, init))) as typeof fetch
  return connecting(
    new Request('https://yaks.app/manage/connections?space=ada'),
    p.env,
    space,
    who,
    form,
  ).finally(() => globalThis.fetch = real)
}

test('a server added by its address alone, found to take a sign-in, goes straight to it', async () => {
  let res = await adding(signsIn(200)) as Response
  assertEquals(res.status, 303)
  assertStringIncludes(
    res.headers.get('location')!,
    'https://login.test/authorize?',
  )
  let [one] = (await page()).servers.filter((s) => s.name == 'canva.test')
  assertEquals([one.status, one.everyone], ['needed', false])
})

test('a server whose sign-in page fails for its client is said in words, not sent to the error', async () => {
  let said = await adding(signsIn(500)) as { say: string; no: boolean }
  assertEquals(said.no, true)
  assertStringIncludes(said.say, 'Sign-in to canva.test could not start.')
})

test('the legacy Canva MCP address opens Canva without adding an MCP server', async () => {
  await at.apply([registration('canva', { id: 'fixture' })], KERNEL)
  let before = (await page()).servers
  let response = await post({
    do: 'mcp-add',
    url: 'https://mcp.canva.com/mcp',
  }) as Response
  assertEquals(response.status, 303)
  let target = new URL(response.headers.get('location')!)
  assertEquals(target.pathname, '/manage/ada/connections')
  assertEquals(target.searchParams.get('detail'), 'canva')
  assertEquals((await page()).servers, before)
})

test('a saved legacy Canva server offers no sign-in even before it is removed', async () => {
  let eid = crypto.randomUUID()
  await at.apply([{
    entity: { eid },
    mcp_server: {
      owner: person,
      space: club.eid,
      name: 'Canva',
      url: 'https://mcp.canva.com/mcp',
      enabled: true,
    },
  }], KERNEL)
  let mcp = await page(eid, club)
  let server = mcp.servers.find((s) => s.id == eid)!
  assertEquals([server.status, server.alternative?.name], [
    'unavailable',
    'canva',
  ])
  assertEquals(mcp.tools, undefined)
  await at.apply([{ entity: { eid }, trashed: {} }], KERNEL)
})

test('adding a server asks only for its address, with the rest behind Advanced', async () => {
  let html = await (await desk({
    space: 'ada',
    apps: [],
    view: 'connections',
    drawn: [pageRow('space', 'detail=new%3Amcp', {
      on: true,
      list: [],
      services: [],
      built: [],
      borrowed: [],
      mcp: { servers: [] },
      open: 'new:mcp',
    })],
  })).text()
  let form = parseHTML(html).document.querySelector('input[value="mcp-add"]')!
    .closest('form')!
  let advanced = form.querySelector('details')!
  assertEquals(
    [...form.querySelectorAll('input[required]')].map((input) =>
      input.getAttribute('name')
    ),
    ['url'],
  )
  for (let name of ['name', 'client_id', 'key', 'header', 'machine']) {
    assert(advanced.querySelector(`[name="${name}"]`), name)
  }
  assert(!advanced.hasAttribute('open'))
})

test('a person’s connector reaches a server of a space of theirs by naming it, and lists none unnamed', async () => {
  await post({
    do: 'mcp-add',
    name: 'Named',
    url: 'https://named.test/mcp',
    header: 'X-API-Key',
    key: 'k-1',
  })
  let server = (await page()).servers.find((s) => s.name == 'Named')!
  let at = `mcp:${server.id}`
  let as = (person: string, who: { space?: string } = {}) => ({
    env: p.env,
    dir,
    person,
    who,
  })
  let names = (ctx: ReturnType<typeof as>, said = '') =>
    reached(async () =>
      (await listConnectedCommands(ctx, said)).map((c) => c.name)
    )
  assertEquals(await names(as(person), at), ['publish_mockup'])
  assertEquals(await names(as(person)), [])
  assertEquals(await names(as(person, { space: 'ada' }), at), [])
  assertEquals(await names(as(crypto.randomUUID()), at), [])
  let call = (ctx: ReturnType<typeof as>) =>
    reached(() => runConnectedCommand(ctx, at, 'publish_mockup', { html: 'x' }))
  await call(as(person))
  for (let ctx of [as(person, { space: 'ada' }), as(crypto.randomUUID())]) {
    let refused = await call(ctx).then(() => '', String)
    assertStringIncludes(refused, 'not connected for you')
  }
})

test('an agent holding its owner’s sign-in never chooses a server’s tools', async () => {
  let form = new FormData()
  form.set('do', 'mcp-tools')
  form.set('server', crypto.randomUUID())
  for (let held of [{ agent: 'Claude' }, { render: true as const }]) {
    let said = await connecting(
      new Request('https://yaks.app/manage/connections?space=ada'),
      p.env,
      space,
      { ...who, ...held },
      form,
    )
    assertEquals(said, {
      say: 'Only a person signed in to yaks.app can choose these tools.',
      no: true,
    })
  }
})
