// What of the connections only this Worker's wiring shows, over the in-process
// platform: a pasted key sealed in the D1 vault, a running worker bound to it, a
// tool's seat, an Operator turn, the directory's trips and a purge's effects. The
// rest is checked in @yaks/connections, over a directory in memory.
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { brokerKey, envOf, need, USES } from '@yaks/connections'
import { edgeEid, link } from '@yaks/edge'
import { type Bundle } from '@yaks/graph'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { callback, connecting, connectionsOf, ctxOf } from './connections.ts'
import { APPROVE } from '@yaks/connections/connection-settling'
import { comp } from '@yaks/connections/connection-reads'
import { TOOLS } from './tools.ts'
import { operating } from './operator-lent.ts'
import { operatorMemory, operatorModel } from '@yaks/operator/testing'
import { appConnections } from './connection-tools.ts'
import { directory, over } from './directory.ts'
import { db, named, preparedPlatform } from './testing.ts'
import { scan } from '@yaks/sql'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { envDoor, fetchDoor, outbound } from './outbound.ts'
import type { Asked } from './apps.ts'
import type { Who } from '@yaks/platform/caller'
import { vaultOf } from '@yaks/connections/vault'
import {
  retainedCredentials,
  trashedCredential,
} from '@yaks/connections/credential-trash'
import { within } from '@yaks/workerd/defects'
import { tallying } from '@yaks/workerd/hops'
import type { Env } from './env.ts'
import { parseHTML } from 'linkedom'

let KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
let SECRET = 'a probe secret'

let setup = async (vault = true) => {
  // The stand-in binds its own statement type; the env names D1's slice.
  let p = preparedPlatform(
    SECRET,
    vault ? { VAULT: d1() as unknown as D1Like, VAULT_KEY: KEY } : {},
  )
  let at = meta(p.env)
  let dir = directory({ fetch: over(at) })
  let person = crypto.randomUUID()
  let as = { 'x-yak-person': person, 'x-yak-role': 'owner' }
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
  ], as)
  let space = (await dir.space('ada'))!
  let who: Who = { person, role: 'owner' }
  let post = (fields: Record<string, string | File>, search = '?space=ada') => {
    let form = new FormData()
    for (let [k, v] of Object.entries(fields)) form.set(k, v)
    return connecting(
      new Request(`https://yaks.app/manage/connections${search}`),
      p.env,
      space,
      who,
      form,
    )
  }
  let shown = (enable?: string[]) =>
    connectionsOf(p.env, space, person, { enable })
  // Every row the directory's SQLite holds, as text.
  let dump = () => {
    let held = p.states.get(PLATFORM_OBJECT)!
    return named(held, { type: 'table' })
      .map((t) => JSON.stringify(scan(db(held), t))).join('\n')
  }
  return { p, at, dir, space, person, post, shown, dump }
}

test(
  'a pasted key is sealed in the vault, and the directory holds its handle',
  async () => {
    let s = await setup()
    let said = await s.post({
      do: 'add',
      integration: 'Weather',
      hosts: 'api.weather.test',
      key: 'sk-live-0123456789',
    })
    assertEquals(said, {
      say: 'Saved. The key is kept safe and never shown again.',
      no: false,
    })
    let [one] = (await s.shown()).list
    assertEquals(
      [
        one.integration,
        one.held,
        one.keyed,
        one.hosts,
        one.saving,
        one.failed,
      ],
      ['Weather', true, true, ['api.weather.test'], '', ''],
    )
    let [b] = await s.at.query(line`.entity.eid=${one.eid}&.secret`)
    let handle = (b.secret as { value: string }).value
    assertEquals(handle, '[set]')
    assertEquals(
      (await vaultOf(s.p.env).read(one.eid))?.value,
      'sk-live-0123456789',
    )
    assert(!s.dump().includes('sk-live-0123456789'))
  },
)

let liveApp = async (s: Awaited<ReturnType<typeof setup>>) => {
  await s.at.apply([{
    entity: { eid: '$app' },
    doc: { title: 'Notes' },
    app: {
      slug: 'notes',
      space: s.space.eid,
      version: 0,
      access: 'public',
      store: 'ada/notes.a1',
    },
  }], KERNEL)
  return (await s.dir.app(s.space, 'notes'))!
}

// Which seat attaching takes is the tool's role, which admission holds it to.
test('attaching a space connection is an owner tool, not an editor tool', async () => {
  let s = await setup()
  let editor = crypto.randomUUID()
  await s.at.apply([
    { entity: { eid: editor }, person: {} },
    {
      entity: { eid: '$seat' },
      member: { space: s.space.eid, person: editor, role: 'editor' },
    },
  ], KERNEL)
  await liveApp(s)
  await assertRejects(
    () =>
      TOOLS.find((t) => t.name == 'connection_attach')!.run(
        { env: s.p.env, dir: s.dir, person: editor },
        { space: 'ada', app: 'notes', connection: crypto.randomUUID() },
      ),
    Error,
    'not an owner of ada',
  )
})

// An Operator turn of the owner's, whose calls run at their word.
let operatorOf = async (s: Awaited<ReturnType<typeof setup>>) => {
  let operator = operating(operatorMemory(), s.p.env, {
    ...operatorModel(() => Promise.reject(new Error('No model call expected'))),
    directory: () => s.dir,
  })
  return (await operator.tools({ person: s.person }, s.space)).run
}

// Connections the space keeps, by their services, and the apps using each.
let kept = async (
  s: Awaited<ReturnType<typeof setup>>,
  uses: Record<string, string[]>,
) => {
  let eids = Object.fromEntries(
    Object.keys(uses).map((name) => [name, crypto.randomUUID()]),
  )
  await s.at.apply([
    ...Object.entries(eids).map(([integration, eid]) => ({
      entity: { eid },
      connection: { integration, owner: s.space.eid },
    })),
    ...Object.entries(uses).flatMap(([name, apps]) =>
      apps.map((app) => ({ ...link(app, USES, eids[name]), [USES]: {} }))
    ),
  ] as Bundle[], KERNEL)
  return eids
}

// What a call's words name of the space's connections.
let naming = (said: string) =>
  ['Maps', 'Unused', 'Weather'].filter((name) => said.includes(name))

// What an act widening an app says of them, asked or run, is
// operator-approvals_test.ts's; which they are is `appConnections`'.
test('an Operator turn names the space connections an app uses as it invites someone to it', async () => {
  let s = await setup()
  let app = await liveApp(s)
  await kept(s, { Weather: [app.eid], Unused: [] })
  let run = await operatorOf(s)
  let invited = await run('member_add', {
    app: app.slug,
    email: 'new@example.test',
  })
  assertEquals(naming(invited), ['Weather'])
  assertEquals((await s.at.query(line`.invite`)).length, 1)
})

test('what a turn knows of an app a call names: the space connections it uses, which an update of a copy out of the sandbox opens to nobody new', async () => {
  let s = await setup()
  let notes = await liveApp(s)
  await s.at.apply([{
    entity: { eid: '$copy' },
    doc: { title: 'Copy' },
    app: {
      slug: 'copy',
      space: s.space.eid,
      version: 0,
      access: 'public',
      store: 'ada/copy.a1',
    },
    installed: {
      of: crypto.randomUUID(),
      version: 1,
      sandboxed: new Date().toISOString(),
    },
  }], KERNEL)
  let copy = (await s.dir.app(s.space, 'copy'))!
  let { Weather: weather } = await kept(s, {
    Weather: [notes.eid, copy.eid],
    Maps: [notes.eid],
    Unused: [],
  })
  let { connections, ours, named } = appConnections({
    env: s.p.env,
    dir: s.dir,
    person: s.person,
  })
  let cases: [Parameters<typeof connections>[1], string, string[]][] = [
    ['member_add', 'notes', ['Maps', 'Weather']],
    ['app_set', 'notes', ['Maps', 'Weather']],
    ['app_update', 'notes', []],
    ['app_update', 'copy', ['Weather']],
    ['member_add', 'gone', []],
  ]
  for (let [tool, app, want] of cases) {
    assertEquals(await connections({ app }, tool), want, `${tool} ${app}`)
  }
  // Given to an app only the space reaches, the space's own reaches nobody
  // outside it, and anyone else's is not the space's to give.
  assertEquals(await ours(weather, 'notes'), [])
  assertEquals(await ours(crypto.randomUUID(), 'notes'), null)
  assertEquals(await named({ app: 'notes', connection: weather }), {
    app: 'Notes',
    service: 'Weather',
  })
})

// Every request the kernel sends out while `fn` runs, answered by `answer`.
let wired = async (
  env: Env,
  answer: (r: Request) => Response,
  fn: (sent: Request[]) => Promise<void>,
) => {
  let sent: Request[] = []
  let pending: Promise<void>[] = []
  let was = globalThis.fetch
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let r = new Request(input, init)
    sent.push(r)
    return Promise.resolve(answer(r))
  }
  try {
    await within(env, {}, () => fn(sent), undefined, {
      retain: (work) => pending.push(work),
    })
  } finally {
    for (let i = 0; i < pending.length; i++) await pending[i]
    globalThis.fetch = was
  }
}

test(
  'an app calls out with the key in its sentinel’s place, for whom its link allows, and its running worker is bound to it',
  async () => {
    let s = await setup()
    s.p.env.CF_WORKERS_TOKEN = 'cf'
    s.p.env.CF_ACCOUNT = 'acct'
    // Deployed: its live release runs a script of its own.
    await s.at.apply([{
      entity: { eid: '$app' },
      doc: { title: 'Notes' },
      app: {
        slug: 'notes',
        space: s.space.eid,
        version: 1,
        access: 'public',
        store: 'ada/notes.a1',
        script: 'app-notes-r-1',
        worker: 'w-1',
      },
    }], KERNEL)
    let app = (await s.dir.app(s.space, 'notes'))!
    let c = ctxOf(s.p.env)
    let made = await c.graph.apply(
      await need(c.graph.read, {
        owner: s.space.eid,
        app: app.eid,
        integration: 'Hub',
        hosts: ['api.hub.test'],
      }),
    )
    let eid = made.find((b) => b.connection)!.entity.eid
    let bound: Request[] = []
    await wired(
      s.p.env,
      (r) =>
        Response.json({ success: true, result: r.method == 'GET' ? [] : {} }),
      async (sent) => {
        await s.post({ do: 'key', connection: eid, key: 'sk-hub' })
        await s.p.settled()
        bound = sent
      },
    )
    let { HUB } = await envOf(ctxOf(s.p.env), app.eid)
    assert(HUB.startsWith('yak_sentinel_'))
    // Kept, the key's sentinel is bound as the name the app's code reads, on
    // the script serving now: no deploy needed.
    let put = bound.find((r) => r.method == 'PUT')!
    assertEquals(put.url.split('/scripts/')[1], 'app-notes-r-1/secrets')
    assertEquals(await put.json(), {
      name: 'HUB',
      text: HUB,
      type: 'secret_text',
    })
    let call = (to = 'https://api.hub.test/v1') =>
      new Request(`${to}?key=${HUB}`, { headers: { 'x-api-key': HUB } })
    let page = async (path: string, req: Request, role: 'viewer' | null) => {
      let at: Asked = {
        env: s.p.env,
        req,
        path,
        space: s.space,
        app,
        who: { person: null, role },
        refuse: () => Promise.resolve(new Response(null, { status: 403 })),
        json: (status) => new Response(null, { status }),
      }
      return (await envDoor(at) ?? await fetchDoor(at))!
    }
    await wired(s.p.env, (r) => new Response(r.url), async (sent) => {
      let out = (level: 'viewer' | null, to?: string) =>
        outbound(call(to), s.p.env, { app: app.eid, level, person: null })
      assertEquals(await (await out('viewer')).text(), sent[0].url)
      assertEquals(
        [sent[0].url, sent[0].headers.get('x-api-key')],
        ['https://api.hub.test/v1?key=sk-hub', 'sk-hub'],
      )
      // A stranger, or another host, is refused before anything is sent.
      assertEquals((await out(null)).status, 403)
      assertEquals((await out('viewer', 'https://evil.test/')).status, 403)
      assertEquals(sent.length, 1)
      // A page asks for its sentinels, and sends the call through the door.
      assertEquals(
        await (await page('/env', new Request('https://x/'), null)).json(),
        {},
      )
      assertEquals(
        await (await page('/env', new Request('https://x/'), 'viewer')).json(),
        { HUB },
      )
      let door = (to: string, headers: Record<string, string> = {}) =>
        new Request(
          `https://ada.yaks.app/notes/api/fetch?url=${encodeURIComponent(to)}`,
          { headers: { cookie: 'yak_session=mine', ...headers } },
        )
      assertEquals(
        (await page('/fetch', door('https://api.hub.test/'), 'viewer')).status,
        400,
      )
      let res = await page(
        '/fetch',
        door(`https://api.hub.test/v2?key=${HUB}`),
        'viewer',
      )
      assertEquals(await res.text(), 'https://api.hub.test/v2?key=sk-hub')
      assertEquals(sent[1].headers.get('cookie'), null)
      // A key the service reads from a header (ESV's `Authorization: Token`).
      await page(
        '/fetch',
        door('https://api.hub.test/v3', { authorization: `Token ${HUB}` }),
        'viewer',
      )
      assertEquals(sent[2].headers.get('authorization'), 'Token sk-hub')
      let basic = await page(
        '/fetch',
        door('https://api.hub.test/v4', {
          authorization: `Basic ${btoa(`reader:${HUB}`)}`,
        }),
        'viewer',
      )
      assertEquals(basic.status, 200)
      assertEquals(
        sent[3].headers.get('authorization'),
        `Basic ${btoa('reader:sk-hub')}`,
      )
      // Opened to anyone, a stranger calls out through it too.
      await s.at.apply([{
        entity: { eid: edgeEid(app.eid, USES, eid) },
        uses: { anyone: true },
      }], KERNEL)
      assertEquals((await out(null)).status, 200)
    })
  },
)

// Everything the list is drawn from is asked by the walk to the space, its
// address or the caller's seats, beside admitting the caller (tool.ts
// `entered`), so both are one trip: however many connections it holds, apps
// use them, or other spaces the caller sits in hold.
test('connection_list reads the directory in one trip, whatever the space holds', async () => {
  let s = await setup()
  let env = s.p.env
  let reopen = () => directory({ fetch: over(meta(env)) })
  let tool = TOOLS.find((t) => t.name == 'connection_list')!
  let listed = async (
    args: Record<string, unknown>,
  ): Promise<[string[] | null, number | undefined]> => {
    // Each call opens its own invocation and directory, as the connector does.
    let ctx = { env, dir: reopen(), reopen, person: s.person }
    let tally = new Map<string, number>()
    let out = await within(
      env,
      {},
      () => tallying(tally, () => tool.run(ctx, args)),
    )
    return [
      out.text.match(/^\S+(?= \()|\w+ reads it as env\.\w+/gm),
      tally.get('hops'),
    ]
  }
  let add = (n: number) =>
    s.post({
      do: 'add',
      integration: `W${n}`,
      hosts: `api.w${n}.test`,
      key: 'sk-0123456789',
    })
  assertEquals(await listed({ space: 'ada' }), [null, 1])
  for (let n of [0, 1, 2]) await add(n)
  let app = await liveApp(s)
  let w0 = (await s.shown()).list.find((c) => c.integration == 'W0')!
  await s.post({ do: 'attach', connection: w0.eid, app: app.eid })
  // A space the caller only sits in, with a connection of its own.
  await meta(s.p.env).apply([
    {
      entity: { eid: '$away' },
      doc: { title: 'bea' },
      space: { slug: 'bea', store: 'bea' },
    },
    {
      entity: { eid: '$sat' },
      member: { space: '$away', person: s.person, role: 'editor' },
    },
    {
      entity: { eid: '$theirs' },
      connection: { integration: 'openai', owner: '$away' },
    },
  ], KERNEL)
  let held: [string[], number] = [[
    'W0',
    'notes reads it as env.W0',
    'W1',
    'W2',
  ], 1]
  assertEquals(await listed({ space: 'ada' }), held)
  assertEquals(await listed({}), held)
  assertEquals(await listed({ space: 'bea' }), [['openai'], 1])
  // A walk that missed the space it learns is asked again by its eid.
  assertEquals(
    (await connectionsOf(s.p.env, Promise.resolve(s.space), s.person, {
      by: line`.space.slug=bea`,
    })).list.map((c) => c.integration),
    ['W0', 'W1', 'W2'],
  )
})

// Nango, as far as a Gmail connect asks it: the session it makes, tagged as
// `begin` asked, and the sign-in finished there once someone approves at
// Google, under the account `approved` names. The beginner signs in to
// yaks.app as ada@example.com.
let brokered = async () => {
  let s = await setup()
  await s.at.apply([
    brokerKey('nango', 'nk'),
    { entity: { eid: s.person }, email: { address: 'ada@example.com' } },
    { entity: { eid: s.space.eid }, doc: { title: 'Acme\nPayroll' } },
  ], KERNEL)
  let nango = {
    tags: {} as Record<string, string>,
    approved: '',
    forgot: [] as string[],
    // Whether Nango refuses to start a session, as it does for an
    // integration it has no configuration of.
    refuses: false,
  }
  let real = globalThis.fetch
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let r = new Request(input, init)
    let u = new URL(r.url)
    if (u.host != 'api.nango.dev') return real(r)
    if (r.method == 'POST' && u.pathname == '/connect/sessions') {
      if (nango.refuses) {
        return Response.json({ error: { code: 'invalid_body' } }, {
          status: 400,
        })
      }
      nango.tags = (await r.json()).tags
      return Response.json({
        data: { connect_link: 'https://connect.nango.dev/?session_token=s' },
      })
    }
    if (u.pathname == '/connections') {
      return Response.json({
        connections: nango.approved
          ? [{
            connection_id: `n-${nango.approved}`,
            provider_config_key: 'google-mail',
            tags: nango.tags,
          }]
          : [],
      })
    }
    if (r.method == 'DELETE') {
      nango.forgot.push(decodeURIComponent(u.pathname.split('/').at(-1)!))
      return Response.json({})
    }
    return Response.json({
      connection_config: { emailAddress: nango.approved },
      credentials: {
        access_token: 'G1',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      },
    })
  }
  let gmail = async () =>
    (await s.shown()).list.find((c) => c.integration == 'gmail')
  // The letters written about the connection, as their bodies.
  let mailed = async () =>
    (await s.at.query(line`.mail.target=${(await gmail())!.eid}&*`))
      .map((b) => String(comp(b, 'doc').body))
  // The link a letter carries, opened (GET) or answered (POST).
  let opened = async (link: string, chose?: string) => {
    let form = new FormData()
    if (chose) form.set('answer', chose)
    let req = new Request(link, chose ? { method: 'POST', body: form } : {})
    let res = await callback({ env: s.p.env, req, path: APPROVE, space: null })
    return parseHTML(await res!.text()).document
  }
  let answer = async (link: string, chose?: string) =>
    (await opened(link, chose)).querySelector('h1')?.textContent
  // The lead of the page the link opens.
  let lead = async (link: string) =>
    (await opened(link)).querySelector('p')?.textContent ?? ''
  return {
    ...s,
    nango,
    gmail,
    mailed,
    opened,
    answer,
    lead,
    [Symbol.dispose]: () => (globalThis.fetch = real),
  }
}

test('confirmed credential purge forgets the grant kept by a disconnected Gmail connection', async () => {
  using s = await brokered()
  await s.post({ do: 'add', integration: 'gmail' })
  s.nango.approved = 'ada@example.com'
  let connection = (await s.gmail())!
  assertEquals(connection.held, true)
  await s.post({ do: 'disconnect', connection: connection.eid })
  await s.p.settled()
  assertEquals(s.nango.forgot, [])

  let { env } = s.p
  let [saved] = await retainedCredentials(env, s.dir, s.space, s.person)
  assertEquals(saved.eid, connection.eid)
  await trashedCredential.act(env, s.dir, s.space, saved, {
    person: s.person,
    role: 'owner',
  })
  assertEquals(await retainedCredentials(env, s.dir, s.space, s.person), [])
  await s.p.settled()
  assertEquals(s.nango.forgot, ['n-ada@example.com'])
})
