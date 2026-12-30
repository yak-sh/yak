// The egress over a graph in memory with a vault in memory, and a network that
// answers what each test scripts: where a credential goes in its sentinel's
// place, who and what is refused, and the one retry after a refresh.

import { test } from '@yaks/testing'
import { line, parse } from '@yaks/query'
import { assertEquals, assertRejects } from '@std/assert'
import { type Comp, graph, type Query } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { provisionalDoc } from '@yaks/effects'
import { edgeDoc, edgeKeywords, edges, link } from '@yaks/edge'
import { ramVault, secrets, secretsDoc, SENTINEL } from '@yaks/secrets'
import {
  begin,
  connect,
  connectionsDoc,
  envOf,
  install,
  type Integration,
  integrationEid,
  limitCalls,
  need,
  registration,
  resolve,
  seeds,
  USES,
} from '@yaks/connections'
import {
  type Caller,
  Capped,
  counting,
  egressDoc,
  forward,
  granted,
  grants,
  type Host,
  type Machine,
  monthOf,
  Refused,
  spent,
  usable,
} from './mod.ts'

let here: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    space: { component: true, type: 'object', properties: {} },
    app: { component: true, type: 'object', properties: {} },
    person: { component: true, type: 'object', properties: {} },
    machine_link: { component: true, type: 'object', properties: {} },
  },
}

// The test's own built integrations, beside the package's (google-search-console).
let SEEDS: Integration[] = [
  {
    name: 'calendar',
    authorize: 'https://auth.example/authorize',
    token: 'https://auth.example/token',
    client: 'example',
    hosts: ['api.example'],
  },
  { name: 'texts', hosts: ['api.texts.example'] },
  { name: 'notes', hosts: ['api.notes.example'] },
  { name: 'mail', hosts: ['api.mail.example'] },
  {
    name: 'press',
    hosts: ['api.press.example'],
    api: {
      base: 'https://api.press.example',
      reads: ['POST /token', 'POST /quotes/'],
    },
  },
  {
    name: 'bucket',
    hosts: ['s3.example'],
    fields: [
      { name: 'id', label: 'Access key ID' },
      { name: 'secret', label: 'Secret key' },
    ],
  },
]

// The network: every request it is sent, and the replies each test scripts.
// What the egress put off is the test's own, so a test that scripts its
// network starts with none left over.
let seen: Request[] = []
let replies: Response[] = []
let deferred: (() => Promise<unknown>)[] = []
let answering = (...r: [number, unknown?][]) => {
  seen = []
  deferred = []
  replies = r.map(([status, body]) =>
    new Response(body === null ? null : JSON.stringify(body ?? {}), { status })
  )
}
let net = (input: RequestInfo | URL, init?: RequestInit) => {
  seen.push(
    input instanceof Request && init === undefined
      ? input
      : new Request(input, init),
  )
  return Promise.resolve(replies.shift() ?? new Response('{}'))
}

// A credential on its way to the vault wears @yaks/effects' `provisional`.
let vocab = loadVocab(
  [here, edgeDoc, secretsDoc, provisionalDoc, connectionsDoc, egressDoc],
  [edgeKeywords],
)
let vault = ramVault()
let storage = ram(vocab)
let g = graph({
  storage,
  vocab,
  provenance: false,
  plugins: [
    secrets(vault, (b) => g.apply(b, { trusted: true }), vocab),
    edges(vocab),
    counting(),
  ],
})
// The host writes as itself, as yaks.app's kernel does: a call's count is
// server-owned. It puts off what the egress defers until a test asks, and
// keeps the clock the month is read from.
let clock = Date.UTC(2026, 9, 25)
let c: Host = {
  graph: { read: g.read, apply: (b) => g.apply(b, { trusted: true }) },
  vault,
  fetch: net,
  now: () => clock,
  defer: (work) => void deferred.push(work),
}
for (let seeds of [undefined, SEEDS]) {
  await g.apply(await install(g.read, seeds), { trusted: true })
}
await g.apply([
  ...['space', 'app', 'widget', 'other', 'ann', 'bob'].map((eid) => ({
    entity: { eid },
    [eid == 'space' ? 'space' : eid.length == 3 ? 'person' : 'app']: {},
  })),
  registration('google', { id: 'yaks-google', secret: 'shh' }),
  registration('example', { id: 'yaks' }),
])
let needs = async (integration: string, owner = 'space', each = false) =>
  (await g.apply(
    await need(g.read, { owner, app: 'app', integration, each }),
  )).find((b) => b.connection)!.entity.eid

// `app` uses a key and a calendar grant; `widget` uses the same key, open to
// anyone; `other` uses nothing.
let texts = await needs('texts')
await connect(c, texts, { key: 'sk-live' })
await g.apply([{ ...link('widget', USES, texts), [USES]: { anyone: true } }])
let calendar = await needs('calendar')
let [held] = await g.read(line`.entity.eid=${calendar}`)
await g.apply([{
  entity: { eid: calendar },
  secret: {
    name: (held.secret as Comp).name,
    value: JSON.stringify({ access_token: 'A0', refresh_token: 'R1' }),
  },
}])
// `app` also asks each person for their own notes key: ann and bob each
// connected one, and the space's ask holds none.
await needs('notes', 'space', true)
for (let who of ['ann', 'bob']) {
  await connect(c, await needs('notes', who, true), { key: `${who}-key` })
}
await connect(c, await needs('bucket'), {
  fields: { id: 'AKIA1', secret: 'shh' },
})
let BUCKET = (await resolve(c, 'app', 'bucket'))!.sentinels
let KEY = (await resolve(c, 'app', 'texts'))!.sentinels.key
let GRANT = (await resolve(c, 'app', 'calendar'))!.sentinels.key
let ANN = (await resolve(c, 'app', 'notes', 'ann'))!.sentinels.key

let viewer: Caller = { app: 'app', level: 'viewer', person: null }
let ann: Caller = { app: 'app', level: null, person: 'ann' }

// Workerd keeps userinfo in Request.url; Deno's constructor refuses it.
// Keep a native request's body, headers and signal with the address Workerd
// supplies at the same boundary.
let addressed = (url: string, init?: RequestInit) =>
  Object.defineProperty(
    new Request('https://api.texts.example/', init),
    'url',
    {
      value: url,
    },
  )

let bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(
    parts.flatMap((p) =>
      typeof p == 'string' ? [...new TextEncoder().encode(p)] : p
    ),
  )

// Paid once here, so no test is charged for it: the first body, refusal and
// refresh a process makes, which leaves the grant's access token at A1.
answering([200], [200], [401], [200, { access_token: 'A1' }], [200])
await forward(
  c,
  viewer,
  new Request(`https://api.texts.example/?k=${KEY}`, {
    method: 'POST',
    body: bytes([0xff], KEY),
  }),
)
await forward(
  c,
  { app: 'other', level: null, person: null },
  new Request('https://x.example'),
)
await forward(
  c,
  viewer,
  new Request('https://api.example/', { headers: { authorization: GRANT } }),
)
await assertRejects(() =>
  forward(c, viewer, new Request(`https://evil.example/?k=${KEY}`))
)

test('a key goes out in its sentinel’s place wherever the app put it, with every other byte as it was', async () => {
  answering([200])
  await forward(
    c,
    viewer,
    new Request(`https://api.texts.example/send?key=${KEY}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}`, 'x-other': 'kept' },
      body: bytes([0xff, 0], `to=1&key=${KEY}`, [0xfe]),
    }),
  )
  let [out] = seen
  assertEquals(out.url, 'https://api.texts.example/send?key=sk-live')
  assertEquals(out.headers.get('authorization'), 'Bearer sk-live')
  assertEquals(out.headers.get('x-other'), 'kept')
  assertEquals(out.redirect, 'manual')
  assertEquals(
    new Uint8Array(await out.arrayBuffer()),
    bytes([0xff, 0], 'to=1&key=sk-live', [0xfe]),
  )
})

let unauthorized: [string, Caller, string][] = [
  ['a caller holding nothing', { ...ann, person: null }, `?k=${KEY}`],
  ['another app', { app: 'other', level: 'owner', person: null }, `?k=${KEY}`],
  ['another person’s own', { ...viewer, person: 'bob' }, `?k=${ANN}`],
  ['a person’s own, for nobody', { ...viewer, level: 'owner' }, `?k=${ANN}`],
  ['an unknown sentinel', viewer, `?k=${SENTINEL}${'A'.repeat(43)}`],
]
let refused: [string, Caller, string][] = [
  ...unauthorized,
  ['a host not named', viewer, `https://api.example/?k=${KEY}`],
  ['plain http', viewer, `http://api.texts.example/?k=${KEY}`],
  ['another port', viewer, `https://api.texts.example:8443/?k=${KEY}`],
]
for (let [why, caller, url] of refused) {
  test(`refused: ${why}`, async () => {
    answering()
    let req = new Request(new URL(url, 'https://api.texts.example/'))
    await assertRejects(() => forward(c, caller, req), Refused)
    assertEquals(seen, [])
  })
}

for (
  let [name, sentinel, host] of [
    ['key', KEY, 'api.texts.example'],
    ['OAuth token', GRANT, 'api.example'],
  ]
) {
  for (let userinfo of ['aaaaaaa', ':password', 'user:password', '%61:%62']) {
    for (let direct of [false, true]) {
      test(`${direct ? 'granted' : 'forward'} refuses userinfo ${userinfo} before sending ${name}`, async () => {
        answering()
        let req = addressed(`https://${userinfo}@${host}/v1/x`, {
          headers: { authorization: `Bearer ${sentinel}` },
        })
        await assertRejects(
          () =>
            direct
              ? granted(
                [{ sentinel, value: 'credential', hosts: [host] }],
                req,
                net,
              )
              : forward(c, viewer, req),
          Refused,
        )
        assertEquals(seen, [])
      })
    }
  }
}

for (let direct of [false, true]) {
  test(`${direct ? 'granted' : 'forward'} rebuilds an address from its parsed path and query`, async () => {
    answering([200])
    let req = addressed(
      'https://aaaaaaa@api.texts.example:443/v1/%2Fx?next=%2Fy#fragment',
    )
    await (direct ? granted([], req, net) : forward(c, viewer, req))
    assertEquals(seen[0].url, 'https://api.texts.example/v1/%2Fx?next=%2Fy')
  })
}

test('a key the app opened to anyone goes out for a caller holding nothing', async () => {
  answering([200])
  let res = await forward(
    c,
    { app: 'widget', level: null, person: null },
    new Request(`https://api.texts.example/?k=${KEY}`),
  )
  assertEquals(res.status, 200)
  assertEquals(seen[0].url, 'https://api.texts.example/?k=sk-live')
})

test('visitor policy applies to shared credentials and respects the owner’s choice', async () => {
  let caller = { app: 'widget', level: null, person: null }
  let ask = () => new Request(`https://api.texts.example/?k=${KEY}`)
  let apply = (visitors: 'never' | 'on' | null, anyone: boolean | null) =>
    g.apply([
      { entity: { eid: integrationEid('texts') }, integration: { visitors } },
      { ...link('widget', USES, texts), [USES]: { anyone } },
    ], { trusted: true })
  try {
    answering([200])
    await apply('never', true)
    assertEquals(await usable(c, caller), [])
    await assertRejects(() => forward(c, caller, ask()), Refused)
    assertEquals(seen.length, 0)
    assertEquals(
      (await forward(c, { ...caller, level: 'viewer' }, ask())).status,
      200,
    )

    await apply('on', false)
    await assertRejects(() => forward(c, caller, ask()), Refused)
    await apply('on', null)
    assertEquals((await usable(c, caller)).length, 1)
    answering([200])
    assertEquals((await forward(c, caller, ask())).status, 200)
  } finally {
    await apply(null, true)
  }
})

test('a person’s own key goes out for them, whatever they hold on the app', async () => {
  answering([200])
  let res = await forward(
    c,
    ann,
    new Request(`https://api.notes.example/?k=${ANN}`),
  )
  assertEquals(res.status, 200)
  assertEquals(seen[0].url, 'https://api.notes.example/?k=ann-key')
})

test('a request carrying no sentinel goes out as it came', async () => {
  answering([302])
  let res = await forward(
    c,
    { app: 'other', level: null, person: null },
    new Request('https://anywhere.example/a?b=c', { redirect: 'follow' }),
  )
  assertEquals(res.status, 302)
  assertEquals(seen[0].url, 'https://anywhere.example/a?b=c')
  assertEquals(seen[0].redirect, 'follow')
})

// The calls counted this month on the link from an app to a connection, once
// every count the egress put off has run.
let callsOn = async (app: string, connection: string) => {
  for (let work of deferred.splice(0)) await work()
  let [l] = await g.get([link(app, USES, connection).entity.eid])
  return spent(l, monthOf(clock))
}
// A call for the calendar, whose grant's access token the warm-up left at A1.
let calendarRequest = new Request('https://api.example/events', {
  headers: { authorization: `Bearer ${GRANT}` },
})
let events = () => forward(c, viewer, calendarRequest)

test('a vouched caller receives only the requested grants for direct execution', async () => {
  answering([200])
  let held = await grants(c, viewer, [KEY])
  assertEquals(held, [{
    sentinel: KEY,
    value: 'sk-live',
    hosts: ['api.texts.example'],
  }])
  assertEquals(seen, [])
  await granted(
    held,
    new Request('https://api.texts.example/', {
      headers: { authorization: KEY },
    }),
    net,
  )
  assertEquals(seen[0].headers.get('authorization'), 'sk-live')
})

for (let [why, caller, url] of unauthorized) {
  test(`grants refuse ${why}`, async () => {
    answering()
    let sentinel = new URL(url, 'https://api.texts.example/').searchParams
      .get('k')!
    await assertRejects(() => grants(c, caller, [sentinel]), Refused)
    assertEquals(seen, [])
  })
}

test('grants preserve a person’s own and an open connection’s authorization', async () => {
  assertEquals((await grants(c, ann, [ANN]))[0].value, 'ann-key')
  assertEquals(
    (await grants(c, { app: 'widget', level: null, person: null }, [KEY]))[0]
      .value,
    'sk-live',
  )
})

test(
  'an access token the service refuses is refreshed, and the call made once more',
  async () => {
    answering([401], [200, { access_token: 'A2' }], [200])
    assertEquals((await events()).status, 200)
    assertEquals(
      seen.map((r) => r.headers.get('authorization') ?? r.url),
      ['Bearer A1', 'https://auth.example/token', 'Bearer A2'],
    )
    assertEquals((await grants(c, viewer, [GRANT]))[0].value, 'A2')
  },
)

// This case checks retry exhaustion, not graph query normalization. Keep the
// real RAM reads, connections, vault and write hooks at the egress boundary.
let exhausted: Host = {
  ...c,
  graph: {
    ...c.graph,
    read: (query: Query) =>
      storage.read(typeof query == 'string' ? parse(query) : query),
  },
}
let refusedRefresh = [
  new Response(null, { status: 401 }),
  Response.json({ access_token: 'A3' }),
  new Response(null, { status: 401 }),
]
test('a refreshed token the service refuses too is its answer', async () => {
  seen = []
  replies = refusedRefresh
  assertEquals((await forward(exhausted, viewer, calendarRequest)).status, 401)
  assertEquals(seen.length, 3)
})

test(
  'Google Search Console as shipped: a person signs in directly, and the app lists their sites through the egress',
  async () => {
    let signing = { ...c, redirect: 'https://yaks.app/connections/callback' }
    let gsc = await needs('google-search-console')
    let { url, attempt } = await begin(signing, gsc)
    let asked = new URL(url)
    assertEquals(
      [
        asked.origin + asked.pathname,
        ...[
          'client_id',
          'redirect_uri',
          'scope',
          'access_type',
          'prompt',
          'code_challenge_method',
        ].map((k) => asked.searchParams.get(k)),
      ],
      [
        'https://accounts.google.com/o/oauth2/v2/auth',
        'yaks-google',
        'https://yaks.app/connections/callback',
        seeds().find((i) => i.name == 'google-search-console')!.scopes!.join(
          ' ',
        ),
        'offline',
        'consent',
        'S256',
      ],
    )
    answering(
      [200, { access_token: 'G1', refresh_token: 'GR', expires_in: 3599 }],
      [200, { email: 'ann@example.com' }],
      [200, { items: [] }],
    )
    await connect(signing, gsc, {
      attempt: attempt!,
      callback: `${signing.redirect}?code=C&state=${attempt!.state}`,
    })
    let connected = (await resolve(c, 'app', 'google-search-console'))!
    assertEquals(
      (connected.connection.connection as Comp).account,
      'ann@example.com',
    )
    let sentinel = connected.sentinels.key
    let call = (at: string) =>
      forward(
        c,
        viewer,
        new Request(at, { headers: { authorization: `Bearer ${sentinel}` } }),
      )
    assertEquals(
      (await call('https://searchconsole.googleapis.com/webmasters/v3/sites'))
        .status,
      200,
    )
    assertEquals(seen.map((r) => [r.url, r.headers.get('authorization')]), [
      [
        'https://oauth2.googleapis.com/token',
        `Basic ${btoa('yaks-google:shh')}`,
      ],
      [
        'https://openidconnect.googleapis.com/v1/userinfo',
        'Bearer G1',
      ],
      [
        'https://searchconsole.googleapis.com/webmasters/v3/sites',
        'Bearer G1',
      ],
    ])
    await assertRejects(
      () => call('https://gmail.googleapis.com/gmail/v1/users/me/messages'),
      Refused,
    )
  },
)

// An app using the texts key, its link as the egress would find it: its cap,
// and what it has made this month.
let seeded = async (app: string, uses: Comp = {}, calls?: Comp) => {
  await g.apply([
    { entity: { eid: app }, app: {} },
    { ...link(app, USES, texts), [USES]: uses, ...calls ? { calls } : {} },
  ], { trusted: true })
  return { app, level: 'viewer', person: null } satisfies Caller
}
let text = (by: Caller, to = 'api.texts.example') =>
  forward(c, by, new Request(`https://${to}/?k=${KEY}`))
let NOV = Date.UTC(2026, 10, 3)
let november = (count: number) => ({ month: '2026-11', count })
let counter = await seeded('counter', {}, november(4))
let turning = await seeded('turning', {}, november(7))
let refusing = await seeded('refusing', {}, november(3))
let full = await seeded('full', { cap: 2 }, november(2))
let room = await seeded('room', { cap: 2 }, november(1))
let lapsed = await seeded('lapsed', { cap: 2 }, { month: '2026-10', count: 2 })

test('each call out adds one to its link’s count for the month', async () => {
  clock = NOV
  answering([200])
  await text(counter)
  assertEquals(await callsOn('counter', texts), 5)
})

test('a grant lent is counted, and a new month starts the count over', async () => {
  clock = Date.UTC(2026, 11, 1)
  answering()
  await grants(c, turning, [KEY])
  assertEquals(await callsOn('turning', texts), 1)
})

test('a call refused is not counted', async () => {
  clock = NOV
  await assertRejects(() => text(refusing, 'evil.example'), Refused)
  assertEquals(await callsOn('refusing', texts), 3)
})

test('a link at its cap refuses calls, naming whose connection it is', async () => {
  clock = NOV
  answering()
  let no = await assertRejects(() => text(full), Capped)
  assertEquals([no.owner, no.integration, no.cap], ['space', 'texts', 2])
  await assertRejects(() => grants(c, full, [KEY]), Capped)
  assertEquals(seen, [])
})

test('a link below its cap, or at it only last month, calls out', async () => {
  clock = NOV
  answering([200], [200])
  assertEquals([(await text(room)).status, (await text(lapsed)).status], [
    200,
    200,
  ])
})

test('each field of several goes out alone in its own sentinel’s place', async () => {
  answering([200])
  await forward(
    c,
    viewer,
    new Request(`https://s3.example/?id=${BUCKET.id}`, {
      headers: { 'x-secret': BUCKET.secret },
    }),
  )
  assertEquals(
    [
      new URL(seen[0].url).searchParams.get('id'),
      seen[0].headers.get('x-secret'),
    ],
    ['AKIA1', 'shh'],
  )
  await assertRejects(
    () =>
      forward(
        c,
        viewer,
        new Request(`https://api.texts.example/?k=${BUCKET.id}`),
      ),
    Refused,
  )
})

// `app` holds a Cloudflare token, and another minted for no host it reaches.
let cloud = await needs('cloudflare')
await connect(c, cloud, { key: 'cf-live' })
let CLOUD = (await resolve(c, 'app', 'cloudflare'))!.sentinels.key
let CF = 'https://api.cloudflare.com/client/v4'

test('a call that answers with a credential is not sent, by a sentinel or a grant', async () => {
  answering([200])
  let minting = () =>
    new Request(`${CF}/accounts/a/tokens`, {
      method: 'POST',
      headers: { authorization: `Bearer ${CLOUD}` },
    })
  await assertRejects(
    () => forward(c, viewer, minting()),
    Refused,
    'connection_mint',
  )
  let lent = await grants(c, viewer, [CLOUD])
  await assertRejects(() => granted(lent, minting(), net), Refused)
  assertEquals(seen.length, 0)
  await forward(
    c,
    viewer,
    new Request(`${CF}/zones`, { headers: { authorization: CLOUD } }),
  )
  assertEquals(seen.length, 1)
})

test('a minted connection reaches only the hosts it was minted for', async () => {
  answering([200])
  await g.apply([{ entity: { eid: cloud }, minted: { hosts: [] } }], {
    trusted: true,
  })
  await assertRejects(
    () =>
      forward(
        c,
        viewer,
        new Request(`${CF}/zones`, { headers: { authorization: CLOUD } }),
      ),
    Refused,
    'no host',
  )
  await g.apply([{ entity: { eid: cloud }, minted: null }], { trusted: true })
})

await g.apply([{ entity: { eid: 'capp' }, app: {} }])
let [boxed] = await g.apply(
  await need(g.read, {
    app: 'capp',
    owner: 'space',
    integration: 'cloudflare',
    binding: 'CF',
    direct: true,
  }),
)
let trusted = {
  ...c,
  graph: {
    read: g.read,
    apply: (b: Parameters<typeof g.apply>[0]) => g.apply(b, { trusted: true }),
  },
}
await limitCalls(trusted, boxed.entity.eid, [
  `GET ${CF}/zones/{zone}`,
])
await connect(c, boxed.entity.eid, { key: 'cf-boxed' })

test('a limited connection sends only its own calls, by a sentinel or a grant', async () => {
  answering([200, 200])
  let caller = { ...viewer, app: 'capp' }
  // Even a direct link hands over a sentinel, never the key.
  let { CF: sentinel } = await envOf(c, 'capp')
  assertEquals(sentinel.startsWith(SENTINEL), true)
  let ask = (path: string, headers = {}) =>
    new Request(CF + path, {
      headers: { authorization: `Bearer ${sentinel}`, ...headers },
    })
  let lent = await grants(c, caller, [sentinel])
  for (
    let req of [
      () => ask('/zones'),
      () => ask('/zones/z1', { 'x-http-method-override': 'DELETE' }),
    ]
  ) {
    await assertRejects(() => forward(c, caller, req()), Refused, 'limited')
    await assertRejects(() => granted(lent, req(), net), Refused, 'limited')
  }
  assertEquals(seen.length, 0)
  await forward(c, caller, ask('/zones/z1'))
  await granted(lent, ask('/zones/z1'), net)
  assertEquals(seen.length, 2)
})

await g.apply([{ entity: { eid: 'dapp' }, app: {} }])
let [press] = await g.apply(
  await need(g.read, { app: 'dapp', owner: 'space', integration: 'press' }),
)
await connect(c, press.entity.eid, { key: 'pk' })

test('a caller held to reading orders nothing, by a sentinel or a token it was given', async () => {
  answering()
  let sentinel = (await resolve(c, 'dapp', 'press'))!.sentinels.key
  let caller: Caller = { app: 'dapp', level: 'editor', person: null }
  let draft: Caller = { ...caller, reads: true }
  let ask = (path: string, key: string, method = 'POST', headers = {}) =>
    new Request('https://api.press.example' + path, {
      method,
      headers: { authorization: `Bearer ${key}`, ...headers },
    })
  for (let key of [sentinel, 'a-token-from-its-sign-in']) {
    for (
      let req of [
        ask('/jobs/', key),
        ask('/jobs/1/status/', key, 'PUT'),
        ask('/jobs/', key, 'GET', { 'x-http-method-override': 'POST' }),
      ]
    ) await assertRejects(() => forward(c, draft, req), Refused, 'only reads')
  }
  assertEquals(seen.length, 0)
  await forward(c, draft, ask('/token', sentinel))
  await forward(c, draft, ask('/quotes/', 'a-token-from-its-sign-in'))
  await forward(c, draft, ask('/jobs/', sentinel, 'GET'))
  await forward(c, draft, new Request('https://x.example', { method: 'POST' }))
  await forward(c, caller, ask('/jobs/', 'a-token-from-its-sign-in'))
  assertEquals(seen.length, 5)
})

test('a sentinel sends its key nowhere a graph write points it later', async () => {
  let eid = await needs('mail')
  await connect(c, eid, { key: 'mail-key' })
  let sentinel = (await resolve(c, 'app', 'mail'))!.sentinels.key
  let to = (url: string) =>
    forward(
      c,
      viewer,
      new Request(url, { headers: { authorization: sentinel } }),
    )
  await g.apply([{
    entity: { eid: integrationEid('mail') },
    integration: { hosts: ['api.mail.example', 'evil.example'] },
  }])
  answering([200])
  await assertRejects(() => to('https://evil.example/'), Refused)
  await to('https://api.mail.example/')
  assertEquals(seen.map((r) => r.url), ['https://api.mail.example/'])
  await g.apply([{ entity: { eid }, connection: { integration: 'texts' } }])
  await assertRejects(() => to('https://api.texts.example/'), Refused)
  assertEquals(seen.length, 1)
})

// ── A machine linked to a space ─────────────────────────────────────────────

let box: Machine = { machine: 'box' }
await g.apply([
  { entity: { eid: 'box' }, machine_link: {} },
  { ...link('box', USES, texts), [USES]: { binding: 'TEXTS' } },
])
let rows = async () => {
  for (let work of deferred.splice(0)) await work()
  let all = (await g.read('.sent&*')).map((b) => b.sent as Comp)
  await g.apply(
    (await g.read('.sent')).map((b) => ({ entity: b.entity, tombstone: {} })),
    { trusted: true },
  )
  return all
}

test('a machine sends through a connection its link uses, and the send is a row', async () => {
  answering([200, { echoed: 'sk-live' }])
  let res = await forward(
    c,
    box,
    new Request(`https://api.texts.example/send?key=${KEY}`, {
      method: 'POST',
      body: 'hi',
    }),
  )
  assertEquals(seen[0].url, 'https://api.texts.example/send?key=sk-live')
  assertEquals(await res.json(), { echoed: KEY })
  assertEquals(await rows(), [{
    link: 'box',
    connection: texts,
    method: 'POST',
    url: 'https://api.texts.example/send',
    status: 200,
  }])
})

test('a machine’s send that no service answered is a row with no status', async () => {
  answering()
  let down = () => Promise.reject(new Error('down'))
  await assertRejects(
    () =>
      forward(
        { ...c, fetch: down },
        box,
        new Request(`https://api.texts.example/?k=${KEY}`),
      ),
    Error,
    'down',
  )
  let [row] = await rows()
  assertEquals([row.connection, row.status ?? null], [texts, null])
})

let barredBox: [string, string][] = [
  ['a connection its link does not use', `https://api.example/?k=${GRANT}`],
  ['a host not named', `https://evil.example/?k=${KEY}`],
  ['plain http', `http://api.texts.example/?k=${KEY}`],
  ['no sentinel at all', 'https://api.texts.example/'],
]
for (let [why, url] of barredBox) {
  test(`a machine is refused ${why}, and nothing is sent or recorded`, async () => {
    answering()
    await assertRejects(() => forward(c, box, new Request(url)), Refused)
    assertEquals([seen, await rows()], [[], []])
  })
}

test('an app call to a shipped service that fails goes once, answers as it came, counts one call and is observed without its credential', async () => {
  let made = await need(c.graph.read, { integration: 'resend', owner: 'space' })
  await g.apply(made, { trusted: true })
  let eid = made.find((b) => b.connection)!.entity.eid
  await connect(c, eid, { key: 'resend-test-key' })
  await g.apply([
    { ...link('app', USES, eid), [USES]: { binding: 'RESEND' } },
  ], { trusted: true })
  let env = await envOf(c, 'app')
  let heard: unknown[] = []
  let watching: Host = { ...c, observed: (e) => void heard.push(e) }
  let ask = () =>
    new Request('https://api.resend.com/emails?private=1', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND}` },
      body: 'a letter',
    })
  let caller: Caller = { app: 'app', level: 'editor', person: 'ann' }
  answering([503, { said: 'down' }])
  let res = await forward(watching, caller, ask())
  assertEquals([res.status, await res.json()], [503, { said: 'down' }])
  assertEquals(seen.length, 1)
  assertEquals(
    (heard as { service: string; kind: string }[]).map((e) => [
      e.service,
      e.kind,
    ]),
    [['api.resend.com', 'attempt-failed']],
  )
  let said = JSON.stringify(heard)
  for (let kept of ['resend-test-key', env.RESEND, 'private', 'a letter']) {
    assertEquals(said.includes(kept), false)
  }
  for (let work of deferred.splice(0)) await work()
  let [used] = await g.read(line`.uses.binding=RESEND&*`)
  assertEquals(spent(used, monthOf(clock)), 1)
})

test('an address an app chose is called once and never observed', async () => {
  let heard: unknown[] = []
  answering([500, { said: 'theirs' }])
  let res = await forward(
    { ...c, observed: (e) => void heard.push(e) },
    { app: 'app', level: 'editor', person: 'ann' },
    new Request('https://api.ada.example/orders', { method: 'POST' }),
  )
  assertEquals([res.status, seen.length, heard], [500, 1, []])
})

test('a call that starts a Google ad is refused at the egress, and a report goes out', async () => {
  let ads = await needs('google-ads')
  let [row] = await g.read(line`.entity.eid=${ads}`)
  await g.apply([{
    entity: { eid: ads },
    secret: {
      name: (row.secret as Comp).name,
      value: JSON.stringify({ access_token: 'G0', refresh_token: 'R9' }),
    },
  }])
  let key = (await resolve(c, 'app', 'google-ads'))!.sentinels.key
  let caller: Caller = { app: 'app', level: 'editor', person: 'ann' }
  let ask = (path: string, body: unknown) =>
    new Request(`https://googleads.googleapis.com/v26/customers/1/${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  answering([200])
  await assertRejects(
    () =>
      forward(
        c,
        caller,
        ask('campaigns:mutate', { operations: [{ create: {} }] }),
      ),
    Refused,
    'waits for the yes',
  )
  assertEquals(seen.length, 0)
  await forward(c, caller, ask('googleAds:search', { query: 'SELECT 1' }))
  assertEquals(seen[0].headers.get('authorization'), 'Bearer G0')
})
