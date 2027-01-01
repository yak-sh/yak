// Connections over a graph in memory with a vault in memory: what a need makes,
// where a key and a grant go, what an app is handed, and what a disconnect or a
// deleted owner leaves behind.

import { line, whole } from '@yaks/query'
import { test } from '@yaks/testing'
import { resolvers } from '@yaks/fp'
import { env } from '@yaks/process/env'
import { kernelDoc } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  type Bundle,
  type Comp,
  graph,
  Refused,
  Stale,
  type Taken,
  token,
} from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { holds } from './answers.ts'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { platformDoc } from '@yaks/platform/vocab'
import { provisionalDoc } from '@yaks/effects'
import { edgeDoc, edgeEid, edgeKeywords, edges, link } from '@yaks/edge'
import {
  ramVault,
  reveal,
  secretEid,
  secrets,
  secretsDoc,
  sentinelOf,
} from '@yaks/secrets'
import { brokerKey } from './brokers.ts'
import {
  AccountError,
  accountOf,
  approve,
  attach,
  begin,
  borrowed,
  botOf,
  call,
  carry,
  catalogHeld,
  clientOf,
  connect,
  connectionsDoc,
  credential,
  type Ctx,
  disconnect,
  envOf,
  type Given,
  type HeldCatalog,
  install,
  installed,
  type Integration,
  integrationEid,
  known,
  lacking,
  lend,
  list,
  listing,
  loginCredential,
  need,
  pick,
  probe,
  recall,
  refresh,
  registration,
  resolve,
  seeds,
  set,
  settle,
  through,
  using,
} from './mod.ts'
import { catalogMove, catalogMoves, reply } from './graph.ts'
import catalogJson from './vocab/catalog.vocab.json' with { type: 'json' }
import { givenEid } from './limits.ts'
import type { Read } from './integrations.ts'
import { runs } from './tools.ts'
import { CallError } from '@yaks/tools/errors'

let here: VocabDoc = {
  $defs: {
    space: { component: true, type: 'object', properties: {} },
    app: { component: true, type: 'object', properties: {} },
  },
}

let CALENDAR: Integration = {
  name: 'calendar',
  authorize: 'https://auth.example/authorize',
  token: 'https://auth.example/token',
  scopes: ['events'],
  client: 'example',
  hosts: ['api.example'],
}
let TEXTS: Integration = { name: 'texts', hosts: ['api.texts.example'] }
let REDIRECT = 'https://yourname.yaks.app/_yaks/connections/back'
let NOW = 1_000_000

// A credential on its way to the vault wears @yaks/effects' `provisional`,
// and an integration in the directory @yaks/platform's `published`.
let vocab = loadVocab(
  [
    kernelDoc,
    provenanceDoc,
    here,
    edgeDoc,
    secretsDoc,
    provisionalDoc,
    {
      $defs: {
        published: platformDoc.$defs!.published,
        featured: platformDoc.$defs!.featured,
      },
    },
    connectionsDoc,
    catalogJson as VocabDoc,
  ],
  [edgeKeywords],
)

// A token endpoint answering each request with the next scripted reply, as
// little of a Response as the OAuth client reads.
let endpoint = (...replies: [number, unknown][]) => {
  let seen: URLSearchParams[] = []
  let fetch = (_: RequestInfo | URL, init?: RequestInit) => {
    seen.push(new URLSearchParams(String(init?.body)))
    let [status, body] = replies.shift() ?? [500, {}]
    let ok = status >= 200 && status < 300
    return Promise.resolve({ ok, status, json: () => Promise.resolve(body) })
  }
  return { fetch: fetch as unknown as typeof globalThis.fetch, seen }
}

let setup = async (...replies: [number, unknown][]) => {
  let vault = ramVault()
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [
      secrets(vault, (b) => g.apply(b, { trusted: true }), vocab),
      edges(vocab),
      catalogMoves(),
    ],
  })
  await g.apply([
    { entity: { eid: 'space' }, space: {} },
    { entity: { eid: 'app' }, app: {} },
    { entity: { eid: 'other' }, app: {} },
    { entity: { eid: 'ann' }, space: {} },
    { entity: { eid: 'bob' }, space: {} },
    registration('example', { id: 'yaks', secret: 's' }),
  ])
  // This package's own built integrations, and two more of the test's.
  for (let seeds of [undefined, [CALENDAR, TEXTS]]) {
    await g.apply(await install(g.read, seeds), { trusted: true })
  }
  let e = endpoint(...replies)
  let c: Ctx = {
    graph: g,
    vault,
    redirect: REDIRECT,
    fetch: e.fetch,
    now: () => NOW,
  }
  // Make what `need` asks for, and answer the connection it made or answered
  // with, which comes first.
  let needs = async (asked: Partial<Parameters<typeof need>[1]> = {}) => {
    let made = await g.apply(
      await need(g.read, {
        owner: 'space',
        app: 'app',
        integration: 'calendar',
        ...asked,
      }),
    )
    return made[0].entity.eid
  }
  return { g, vault, c, needs, seen: e.seen }
}

test('a space owner can attach a connected account in place of an unmet ask', async () => {
  let { g, c, needs, vault } = await setup()
  let connected = await needs({ app: undefined, integration: 'texts' })
  await connect(c, connected, { key: 'private-key' })
  let waiting = await needs({ integration: 'texts', binding: 'SMS' })
  assertEquals(
    (await attach(g.read, {
      owner: 'space',
      app: 'app',
      connection: connected,
    })).length,
    4,
  )
  await g.apply(
    await attach(g.read, {
      owner: 'space',
      app: 'app',
      connection: connected,
    }),
  )
  assertEquals(
    await using(g.read, {
      app: 'app',
      integration: 'texts',
    }).then((b) => b?.entity.eid),
    connected,
  )
  assertEquals(await g.read(line`.entity.eid=${waiting}&.connection`), [])
  let [link] = await g.read('.edge.from=app&.uses&*')
  assertEquals(of(link, 'uses'), { binding: 'SMS' })
  assertEquals(
    await attach(g.read, {
      owner: 'space',
      app: 'app',
      connection: connected,
    }),
    [],
  )
  let sent = await envOf(c, 'app')
  assert(sent.SMS && sent.SMS != 'private-key')
  await g.apply(
    await attach(g.read, {
      owner: 'space',
      app: 'app',
      connection: connected,
      binding: 'TEXTS_KEY',
    }),
  )
  assertEquals(Object.keys(await envOf(c, 'app')), ['TEXTS_KEY'])
  assertEquals(
    await reveal(vault, String(of(await at(g, connected), 'secret').name)),
    'private-key',
  )
})

test('attachment requires the space connection and sufficient OAuth scopes', async () => {
  let { g, needs } = await setup()
  let connected = await needs({ app: undefined, scopes: ['events'] })
  await g.apply([{
    entity: { eid: connected },
    secret: {
      name: String(of(await at(g, connected), 'secret').name),
      value: 'k',
    },
  }])
  await assertRejects(() =>
    attach(g.read, {
      owner: 'ann',
      app: 'app',
      connection: connected,
    })
  )
  await needs({ scopes: ['events', 'contacts'] })
  await assertRejects(() =>
    attach(g.read, {
      owner: 'space',
      app: 'app',
      connection: connected,
    })
  )
})

test('attachment does not turn a direct-key request into an implicit grant', async () => {
  let { g, c, needs } = await setup()
  let connected = await needs({ app: undefined, integration: 'texts' })
  await connect(c, connected, { key: 'private-key' })
  await needs({ integration: 'texts', direct: true })
  await assertRejects(() =>
    attach(g.read, {
      owner: 'space',
      app: 'app',
      connection: connected,
    })
  )
  assertEquals(await envOf(c, 'app'), {})
})

let at = async (g: { read: Ctx['graph']['read'] }, eid: string) =>
  (await g.read(line`.entity.eid=${eid}`))[0] as Bundle | undefined

let of = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp

// How a connection stands, as the marks and credential it holds say:
// holding none, holding one its service refused, or holding one.
let stood = (b: Bundle | undefined) =>
  !holds(b) ? 'unheld' : b?.refused ? 'refused' : 'held'

// The names a vault keeps secrets under; the setup's OAuth client is always one.
// What each credential was given for (./limits.ts) outlives it, for a restore.
let kept = (vault: ReturnType<typeof ramVault>) =>
  vault.all().filter(([, s]) => !s.terms).map(([, s]) => s.name)
let CLIENTS = ['oauth_client example']

let directKey = async () => {
  let s = await setup()
  await connect(s.c, await s.needs({ integration: 'texts', direct: true }), {
    key: 'signing-key',
  })
  return s
}

let renameDirect = await directKey()
test('need preserves direct mode when only the binding changes', async () => {
  await renameDirect.needs({ integration: 'texts', binding: 'RENAMED' })
  assertEquals(await envOf(renameDirect.c, 'app'), { RENAMED: 'signing-key' })
})

let clearDirect = await directKey()
test('need can explicitly return a direct connection to sentinel mode', async () => {
  await clearDirect.needs({ integration: 'texts', direct: false })
  let sent = await envOf(clearDirect.c, 'app')
  assert(sent.TEXTS && sent.TEXTS != 'signing-key')
  assertEquals(of((await clearDirect.g.read('.uses'))[0], 'uses'), {
    binding: 'TEXTS',
  })
})

// The first graph a process writes through these plugins, its first HMAC and
// digest, and the first URL it parses cost their start-up once (about 10ms);
// paid here, so no test is charged for it.
let warm = await setup()
await connect(warm.c, await warm.needs({ integration: 'texts' }), { key: 'k' })
await sentinelOf(warm.vault, 'none')
await crypto.subtle.digest('SHA-256', new Uint8Array())
new URL('https://warm.example/?a=b').searchParams.set('c', 'd')

test(
  'install: each built integration whole and marked built, and nothing once all match',
  async () => {
    let { g } = await setup()
    let or = integrationEid('openrouter')
    assertEquals((await known(g.read, 'openrouter'))?.title, 'OpenRouter')
    assertEquals(await install(g.read), [])
    // Held otherwise: written whole again, and what the seed does not name is
    // cleared.
    await g.apply([{
      entity: { eid: or },
      integration: { hosts: ['evil.example'], issuer: 'https://evil.example' },
    }])
    await g.apply(await install(g.read), { trusted: true })
    let i = await known(g.read, 'openrouter')
    assertEquals([i?.hosts, i?.issuer ?? null, i?.built], [
      ['openrouter.ai'],
      null,
      true,
    ])
    let names = (await installed(g.read)).map((i) => i.name)
    assert(names.includes('openrouter'))
    assert(names.includes('calendar'))
    assert(names.includes('texts'))
  },
)

test('a built integration takes over a custom one of its name that a space asked for first', async () => {
  let { g } = await setup()
  await g.apply(
    await need(g.read, { owner: 'space', app: 'app', integration: 'press' }),
  )
  assertEquals((await known(g.read, 'press'))?.owner, 'space')
  let seed = {
    name: 'press',
    title: 'Press',
    hosts: ['api.press.example'],
    fields: [{ name: 'key', label: 'Key' }, {
      name: 'secret',
      label: 'Secret',
    }],
  }
  await g.apply(await install(g.read, [seed]), { trusted: true })
  let i = await known(g.read, 'press')
  assertEquals(
    [i?.built, i?.owner ?? null, i?.hosts, i?.fields?.length],
    [true, null, ['api.press.example'], 2],
  )
})

// Asked for by its owner before this package built it, with the same fields.
let backblaze = async () => {
  let s = await setup()
  await s.g.apply([{
    entity: { eid: integrationEid('backblaze-b2') },
    integration: {
      name: 'backblaze-b2',
      title: 'Backblaze B2',
      hosts: ['api.backblazeb2.com'],
      fields: [
        { name: 'key_id', label: 'keyID', shown: true },
        { name: 'application_key', label: 'applicationKey' },
      ],
      owner: 'space',
      built: null,
    },
  }], { trusted: true })
  let eid = await s.needs({ app: undefined, integration: 'backblaze-b2' })
  let paste = () =>
    connect(s.c, eid, { fields: { key_id: 'id', application_key: 'shh' } })
  let built = async () => s.g.apply(await install(s.g.read), { trusted: true })
  let holds = async () => [
    await credential(s.c, eid, 'key_id'),
    await credential(s.c, eid, 'application_key'),
    (await known(s.g.read, 'backblaze-b2'))?.built,
  ]
  return { paste, built, holds }
}

let pastedFirst = await backblaze()
test('a Backblaze key pasted into a custom integration outlives the built one', async () => {
  await pastedFirst.paste()
  await pastedFirst.built()
  assertEquals(await pastedFirst.holds(), ['id', 'shh', true])
})

let builtFirst = await backblaze()
test('a Backblaze ask still standing takes its key once the integration is built', async () => {
  await builtFirst.built()
  await builtFirst.paste()
  assertEquals(await builtFirst.holds(), ['id', 'shh', true])
})

test(
  'only the host marks an integration built, and need never writes over one',
  async () => {
    let { g } = await setup()
    await assertRejects(
      async () =>
        await g.apply([{
          entity: { eid: integrationEid('mine') },
          integration: {
            name: 'mine',
            hosts: ['api.mine.example'],
            built: true,
          },
        }]),
      Refused,
      'integration.built is server-owned',
    )
    assertEquals(await known(g.read, 'mine'), undefined)
    let asked = await need(g.read, {
      owner: 'space',
      integration: 'late',
      hosts: ['api.late.example'],
    })
    await g.apply([{
      entity: { eid: integrationEid('late') },
      integration: { name: 'late', hosts: ['elsewhere.example'] },
    }])
    await assertRejects(async () => await g.apply(asked), Stale)
    assertEquals((await known(g.read, 'late'))?.hosts, ['elsewhere.example'])
  },
)

test(
  'need: a connection with no credential, linked from the app, and asked again is the same one',
  async () => {
    let { g, c, needs } = await setup()
    let eid = await needs({ scopes: ['events.read'] })
    let b = await at(g, eid)
    assertEquals(of(b, 'connection'), {
      integration: 'calendar',
      owner: 'space',
      scopes: ['events.read'],
    })
    assertEquals(of(b, 'secret').value, undefined)
    assertEquals(await resolve(c, 'app', 'calendar'), undefined)
    let again = await need(g.read, {
      owner: 'space',
      app: 'app',
      integration: 'calendar',
    })
    assertEquals(again, [{
      entity: { eid },
      connection: { integration: 'calendar' },
    }])
    await g.apply(again)
    assertEquals((await g.read('.connection')).length, 1)
  },
)

test(
  'one ask per service: asked again by any app, or by none, it is the standing ask, and connecting answers every other',
  async () => {
    let { g, c, needs } = await setup()
    let texts = { integration: 'texts' }
    let eid = await needs(texts)
    for (let app of ['other', undefined]) {
      assertEquals(await needs({ ...texts, app }), eid)
    }
    assertEquals((await g.read('.connection')).length, 1)
    // An ask for other scopes stands apart.
    let scoped = (s: string) => needs({ app: undefined, scopes: [s] })
    assert(await scoped('a') != await scoped('b'))
    // One asked twice before there was one ask per service.
    let name = 'connection:stray'
    let stray = secretEid(name)
    await g.apply([
      {
        entity: { eid: stray },
        connection: { integration: 'texts', owner: 'space' },
        secret: { name },
      },
      { ...link('other', 'uses', stray), uses: { binding: 'SMS' } },
      { ...link('other', 'uses', eid), tombstone: {} },
    ])
    await connect(c, eid, { key: 'k' })
    assertEquals(
      await need(g.read, { ...texts, owner: 'space' }, true).then((rows) =>
        rows[0].entity.eid
      ),
      eid,
    )
    assertEquals(await at(g, stray), undefined)
    assertEquals(
      of(await at(g, edgeEid('other', 'uses', eid)), 'uses').binding,
      'SMS',
    )
    assertEquals(
      (await resolve(c, 'other', 'texts'))?.connection.entity.eid,
      eid,
    )
  },
)

let separateAsks = await setup()
test('separate asks reuse their binding and connecting one leaves the others pending', async () => {
  let { g, c, needs } = separateAsks
  let ask = (binding: string, app = 'app') =>
    needs({ app, integration: 'texts', separate: true, binding, direct: true })
  let first = await ask('FIRST')
  let second = await ask('SECOND')
  assert(first != second)
  assertEquals(await ask('SECOND', 'other'), second)
  let shared = await needs({ app: undefined, integration: 'texts' })
  await connect(c, shared, { key: 'unbound' })
  await connect(c, first, { key: 'first-key' })
  assertEquals(await envOf(c, 'app'), { FIRST: 'first-key' })
  assertEquals(await ask('SECOND'), second)
  await connect(c, second, { key: 'second-key' })
  assertEquals(await envOf(c, 'app'), {
    FIRST: 'first-key',
    SECOND: 'second-key',
  })
  assertEquals(
    (await resolve(c, 'app', 'texts', null, 'SECOND'))?.connection.entity.eid,
    second,
  )
  assertEquals(await envOf(c, 'other'), { SECOND: 'second-key' })
  await disconnect(c, first)
  assertEquals(await envOf(c, 'app'), { SECOND: 'second-key' })
  let replacement = await ask('FIRST')
  assert(replacement != first && replacement != second)
  assertEquals(stood(await at(g, replacement)), 'unheld')
})

let separateCopy = await setup()
await separateCopy.needs({
  integration: 'texts',
  binding: 'FIRST',
  separate: true,
})
await separateCopy.needs({
  integration: 'texts',
  binding: 'SECOND',
  separate: true,
})
test('a copy asks for each separately bound connection once', async () => {
  let { g } = separateCopy
  let copy = { source: 'app', app: 'other', owner: 'ann' }
  let made = await g.apply(await carry(g.read, copy))
  assertEquals(made.filter((b) => b.connection).length, 2)
  assertEquals(
    made.filter((b) => b.uses).map((b) => of(b, 'uses').binding).sort(),
    [
      'FIRST',
      'SECOND',
    ],
  )
  assertEquals(await carry(g.read, copy), [])
})

test(
  'the owner can correct custom hosts until a credential has been saved',
  async () => {
    let { g, needs, c } = await setup()
    let eid = await needs({
      integration: 'weather',
      hosts: ['old.weather.example'],
    })
    assertEquals(
      await needs({ integration: 'weather', hosts: ['api.weather.example'] }),
      eid,
    )
    assertEquals(of(await at(g, integrationEid('weather')), 'integration'), {
      name: 'weather',
      hosts: ['api.weather.example'],
      owner: 'space',
    })
    await needs({
      app: 'other',
      integration: 'weather',
      hosts: ['api.weather.example'],
    })
    await assertRejects(() =>
      need(g.read, {
        owner: 'ann',
        integration: 'weather',
        hosts: ['elsewhere.example'],
      })
    )
    await connect(c, eid, { key: 'kept' })
    for (
      let asked of [
        { app: 'other', integration: 'weather', hosts: ['evil.example'] },
        { integration: 'calendar', hosts: ['evil.example'] },
      ]
    ) {
      await assertRejects(() =>
        need(g.read, { owner: 'space', app: 'app', ...asked })
      )
    }
    // A key handed to the app's code directly is never sent from here.
    await needs({ integration: 'SIGNING', direct: true })
    assertEquals(of(await at(g, integrationEid('SIGNING')), 'integration'), {
      name: 'SIGNING',
      hosts: [],
      owner: 'space',
    })
  },
)

test('a key kept before anyone uses it is sent nowhere, until its owner names its hosts once', async () => {
  let { g, c, needs } = await setup()
  let eid = await needs({ app: undefined, integration: 'TELNYX' })
  await connect(c, eid, { key: 'kept' })
  let hostsOf = async () => (await known(g.read, 'TELNYX'))?.hosts
  let sent = () => call(c, eid, new Request('https://api.telnyx.example/v2'))
  assertEquals(await hostsOf(), [])
  await assertRejects(sent)
  await assertRejects(() =>
    need(g.read, {
      owner: 'ann',
      integration: 'TELNYX',
      hosts: ['evil.example'],
    })
  )
  await needs({ integration: 'TELNYX', hosts: ['api.telnyx.example'] })
  assertEquals(await hostsOf(), ['api.telnyx.example'])
  assertEquals(await credential(c, eid), 'kept')
  await sent()
  await assertRejects(() =>
    need(g.read, {
      owner: 'space',
      integration: 'TELNYX',
      hosts: ['evil.example'],
    })
  )
})

test('each call marks on its connection what the service said of its key', async () => {
  let { g, c, needs } = await setup()
  let eid = await needs({
    app: undefined,
    integration: 'TELNYX',
    hosts: ['api.telnyx.example'],
  })
  await connect(c, eid, { key: 'kept' })
  let answer = (status: number, body = '') => {
    c.fetch = () => Promise.resolve(new Response(body || null, { status }))
    return call(c, eid, new Request('https://api.telnyx.example/v2'))
  }
  let marks = async () => {
    let b = await at(g, eid)
    return { answered: !!b?.answered, refused: of(b, 'refused').reason }
  }
  assertEquals(await marks(), { answered: false, refused: undefined })
  await answer(200)
  assertEquals(await marks(), { answered: true, refused: undefined })
  let res = await answer(403, '{"errors":[{"detail":"x"}],"message":"No."}')
  assertEquals(await res.text(), '{"errors":[{"detail":"x"}],"message":"No."}')
  assertEquals(await marks(), { answered: false, refused: 'No.' })
  // An answer that says nothing of the key leaves the mark as it was.
  await answer(500)
  assertEquals(await marks(), { answered: false, refused: 'No.' })
  await answer(204)
  assertEquals(await marks(), { answered: true, refused: undefined })
})

// A custom integration made saying how to get its key, as its owner asked;
// a second, for its owner to change.
let ESV = { integration: 'esv', hosts: ['api.esv.org'] }
let SAID = 'Sign up at [api.esv.org](https://api.esv.org).'
let told = await setup()
await told.needs({ ...ESV, title: ' ESV API ', instructions: SAID })
let retold = await setup()
await retold.needs({ ...ESV, title: 'ESV API', instructions: SAID })
let esvOf = async (g: Ctx['graph']) =>
  of(await at(g, integrationEid('esv')), 'integration')

test('a custom integration is owned by whoever made it, and says how to get its key', async () => {
  assertEquals(await esvOf(told.g), {
    ...{ name: 'esv', hosts: ['api.esv.org'], owner: 'space' },
    title: 'ESV API',
    instructions: SAID,
  })
})

test('its owner changes what is said about it, and never where its key goes', async () => {
  let { g } = retold
  await g.apply(
    await set(
      g.read,
      {
        owner: 'space',
        integration: 'esv',
        title: '',
        site: 'https://esv.org',
        instructions: 'Make an API application.',
        hosts: ['evil.example'],
      } as Parameters<typeof set>[1],
    ),
  )
  assertEquals(await esvOf(g), {
    ...{ name: 'esv', hosts: ['api.esv.org'], owner: 'space' },
    site: 'https://esv.org',
    instructions: 'Make an API application.',
  })
})

test('nobody else changes it, nor a built one, and its site is an https address', async () => {
  let { g } = told
  for (
    let [asked, code] of [
      [{ owner: 'bob', integration: 'esv', instructions: 'mine' }, 'owner'],
      [
        { owner: 'space', integration: 'openrouter', title: 'x' },
        'integration',
      ],
      [{ owner: 'space', integration: 'esv', site: 'javascript:x' }, 'site'],
    ] as const
  ) {
    assertEquals(
      (await assertRejects(() => set(g.read, asked), CallError)).code,
      code,
    )
  }
  // Asking for it is anybody's; saying what it is, only its owner's.
  let e = await assertRejects(
    () => need(g.read, { owner: 'bob', integration: 'esv', title: 'mine' }),
    CallError,
  )
  assertEquals(e.code, 'owner')
})

// A custom integration to list, and one listed already, to take out.
let lists = await setup()
await lists.needs({ ...ESV, title: 'ESV API' })
let unlists = await setup()
await unlists.needs(ESV)
await unlists.g.apply(
  await set(unlists.g.read, {
    owner: 'space',
    integration: 'esv',
    listed: true,
  }),
)
// Listed, and then the space that made it was erased: its owner detaches.
let orphaned = await setup()
await orphaned.needs(ESV)
await orphaned.g.apply([
  ...await set(orphaned.g.read, {
    owner: 'space',
    integration: 'esv',
    listed: true,
  }),
  { entity: { eid: integrationEid('esv') }, integration: { owner: null } },
])
let names = (all: Integration[]) => all.map((i) => i.title || i.name)

test('the catalog is read whole once, and again only once it changed', async () => {
  let { g, needs } = await setup()
  let lines: string[] = []
  let read: Read = (q) => (lines.push(String(q)), g.read(q as Taken))
  let catalog = catalogHeld()
  // How many whole reads a view made, and the catalog it was given.
  let view = async () => {
    lines.length = 0
    let rows = await catalog(read)
    return [lines.filter((l) => l.includes('.built=true')).length, rows]
  }
  let [first, rows] = await view()
  assertEquals([first, await view()], [1, [0, rows]])
  let eid = integrationEid('calendar')
  for (
    let change of [
      [{ entity: { eid }, integration: { title: 'Calendar' } }],
      [{ entity: { eid }, featured: {} }],
      [{ entity: { eid }, featured: null }],
      await install(g.read, [{ name: 'notes', hosts: ['api.notes.example'] }]),
    ] as Bundle[][]
  ) {
    await g.apply(change, { trusted: true })
    assertEquals([(await view())[0], (await view())[0]], [1, 0])
  }
  // A space's own integration is no catalog's.
  await needs(ESV)
  assertEquals((await view())[0], 0)
})

test('a look at an unchanged catalog reads none of its rows, however many it holds', async () => {
  let { g } = await setup()
  let rows = 0
  let read: Read = async (q) => {
    let found = await g.read(q as Taken)
    rows += found.filter((b) => b.integration).length
    return found
  }
  let lines: string[] = []
  let catalog = catalogHeld()
  await catalog(read)
  rows = 0
  await catalog((q) => (lines.push(String(q)), read(q)))
  assertEquals(rows, 0)
  assert(lines.every((l) => !l.includes('.order=')), lines.join('\n'))
})

test('a store holding no catalog mark is asked its newest rows instead, until one is written', async () => {
  let { g } = await setup()
  let marked = false, whole = 0
  let read: Read = async (q) => {
    if (String(q).includes('.built=true')) whole++
    let rows = await g.read(q as Taken)
    return marked ? rows : rows.filter((b) => !b.catalog_moved)
  }
  let catalog = catalogHeld()
  let view = async () => (whole = 0, await catalog(read), whole)
  assertEquals([await view(), await view()], [1, 0])
  await g.apply([{
    entity: { eid: integrationEid('calendar') },
    integration: { title: 'Calendar' },
  }], { trusted: true })
  assertEquals([await view(), await view()], [1, 0])
  marked = true
  assertEquals([await view(), await view()], [1, 0])
  await g.apply([catalogMove()], { trusted: true })
  assertEquals([await view(), await view()], [1, 0])
})

test('a fresh holder takes the kept catalog where its stamp still stands, and keeps the one it reads whole', async () => {
  let { g } = await setup()
  let lines: string[] = []
  let read: Read = (q) => (lines.push(String(q)), g.read(q as Taken))
  let put: HeldCatalog[] = []
  // How many whole reads a fresh holder made, given what was kept.
  let fresh = async (was?: HeldCatalog) => {
    lines.length = 0
    let rows = await catalogHeld({
      get: () => Promise.resolve(was),
      put: (c) => put.push(c),
    })(read)
    return [lines.filter((l) => l.includes('.built=true')).length, rows.length]
  }
  let [whole, count] = await fresh()
  let kept = put[0]
  assertEquals([whole, count, kept.rows.length], [1, count, count])
  assertEquals(await fresh(kept), [0, count])
  assertEquals(await fresh({ ...kept, stamp: 'moved' }), [1, count])
  assertEquals(put.length, 2)
})

test('the integration directory: every built one but those in testing, and each custom one its owner listed', async () => {
  let { g } = lists
  await g.apply(
    await set(g.read, { owner: 'space', integration: 'esv', listed: true }),
  )
  let built = [CALENDAR, TEXTS, ...seeds()].filter((i) => !i.testing)
  assertEquals(
    names(await listing(g.read)),
    [...names(built), 'ESV API'].sort((a, b) => a.localeCompare(b)),
  )
  let [esv] = await listing(g.read, 'API.ESV.org esv')
  assert(esv.published && esv.instructions == undefined)
})

test('a search over a held catalog reads the prose of the rows holding its words, and finds what reading every row would', async () => {
  let { g, needs } = await setup()
  await needs({ ...ESV, title: 'ESV API' })
  await g.apply(
    await set(g.read, { owner: 'space', integration: 'esv', listed: true }),
  )
  // A described catalog: services the broker lists, each with its prose.
  let kinds = ['crm', 'accounting', 'marketing']
  await g.apply(
    Array.from({ length: 40 }, (_, n) => ({
      entity: { eid: integrationEid(`service-${n}`) },
      integration: {
        name: `service-${n}`,
        title: `Service ${n}`,
        hosts: [`api.service${n}.example`],
        categories: [kinds[n % 3]],
        description: (n % 7 ? 'Keeps records. ' : 'Sends calendar events. ')
          .repeat(40),
      },
    })),
    { trusted: true },
  )
  let read: Read = async (q) => {
    let rows = await g.read(q as Taken)
    found += JSON.stringify(rows).length
    return rows
  }
  let found = 0
  let every = await listing(read)
  let whole = found
  let held = catalogHeld()
  await listing(read, 'warm', held)
  found = 0
  assertEquals(
    names(await listing(read, { compact: true }, held)),
    names(every),
  )
  assert(found < whole / 2)
  for (
    let words of [
      'esv',
      'API.ESV.ORG',
      'calendar',
      'calendar events',
      'service7.example',
      'crm records',
      'a e i o u',
      'nothing-holds-this',
    ]
  ) {
    found = 0
    let terms = words.toLowerCase().split(' ')
    let text = (i: Integration) =>
      [
        i.name,
        i.title,
        i.tagline,
        i.site,
        ...i.hosts,
        i.instructions,
        i.description,
        i.details,
        i.docs,
        i.connects,
        i.service?.app,
        ...i.categories ?? [],
      ].join(' ').toLowerCase()
    assertEquals(
      names(await listing(read, words, held)),
      names(every.filter((i) => terms.every((t) => text(i).includes(t)))),
      words,
    )
    if (words != 'a e i o u') assert(found < whole / 2, words)
  }
})

test('its owner takes a listed one out, and listing it twice is once', async () => {
  let { g } = unlists
  assertEquals(
    await set(g.read, { owner: 'space', integration: 'esv', listed: true }),
    [],
  )
  await g.apply(
    await set(g.read, { owner: 'space', integration: 'esv', listed: false }),
  )
  assertEquals(names(await listing(g.read, 'esv')), [])
  let e = await assertRejects(
    () => set(g.read, { owner: 'bob', integration: 'esv', listed: true }),
    CallError,
  )
  assertEquals(e.code, 'owner')
})

test('a listed integration whose owner is gone leaves the directory, since nobody could take it out', async () => {
  assertEquals(names(await listing(orphaned.g.read, 'esv')), [])
})

test('a list, and an answer naming a connection, carry the integration it goes through', async () => {
  let { g } = told
  let instructions = (bundles: Bundle[]) =>
    bundles.flatMap((b) =>
      b.integration ? [of(b, 'integration').instructions] : []
    )
  let listed = await list(g.read, 'space')
  assertEquals(instructions(listed), [SAID])
  assertEquals(await through(g.read, listed), [])
  // Asked again, an ask is answered with the connection the app uses, which
  // the reply answers the integration of.
  let [asked] = await need(g.read, { owner: 'space', app: 'app', ...ESV })
  assertEquals(instructions(await reply({ graph: g })(asked, [asked], [])), [
    SAID,
  ])
})

test(
  'connect: a pasted key goes to the vault, and the app is handed its sentinel',
  async () => {
    let { g, vault, c, needs } = await setup()
    let eid = await needs({ integration: 'texts' })
    await connect(c, eid, { key: 'sk-live' }, 'shop@example.com')
    let b = await at(g, eid)
    let name = String(of(b, 'secret').name)
    assertEquals(of(b, 'secret').value, '[set]')
    assertEquals(stood(b), 'held')
    assertEquals(of(b, 'connection').account, 'shop@example.com')
    assertEquals(await reveal(vault, name), 'sk-live')
    assertEquals(await resolve(c, 'app', 'texts'), {
      connection: b!,
      link: (await g.read('.uses&*'))[0],
      sentinels: { key: (await sentinelOf(vault, name))! },
    })
    let signs = await needs()
    await assertRejects(() => connect(c, signs, { key: 'k' }))
    await assertRejects(() => begin(c, eid))
  },
)

let missingCredential = await setup()
let missingKey = await missingCredential.needs({ integration: 'texts' })
await connect(missingCredential.c, missingKey, { key: 'tenant-key' })
let missingName = String(
  of(await at(missingCredential.g, missingKey), 'secret').name,
)
missingCredential.vault.drop(secretEid(missingName))

test('a missing connection credential never falls back to the host environment', async () => {
  let previous = env.get(missingName)
  env.set(missingName, 'host-secret')
  try {
    assertEquals(await credential(missingCredential.c, missingKey), undefined)
    assertEquals(await envOf(missingCredential.c, 'app'), {})
  } finally {
    if (previous == null) env.delete(missingName)
    else env.set(missingName, previous)
  }
})

test(
  'begin and connect: a sign-in keeps its grant behind the connection’s own handle',
  async () => {
    let { g, vault, c, needs, seen } = await setup([200, {
      access_token: 'A1',
      refresh_token: 'R1',
      expires_in: 3600,
    }])
    let eid = await needs({ scopes: ['events.read'] })
    let { url, attempt } = await begin(c, eid)
    assertEquals(new URL(url).searchParams.get('scope'), 'events.read')
    await connect(c, eid, {
      attempt: attempt!,
      callback: `${REDIRECT}?code=C&state=${attempt!.state}`,
    })
    let b = await at(g, eid)
    assertEquals(seen[0].get('code'), 'C')
    assertEquals(stood(b), 'held')
    assertEquals(
      JSON.parse((await reveal(vault, String(of(b, 'secret').name)))!),
      { access_token: 'A1', refresh_token: 'R1', expires_at: NOW + 3_600_000 },
    )
  },
)

test(
  'a sign-in answering a key needs no registered client, and the key is its credential',
  async () => {
    let { c, needs } = await setup([200, { key: 'sk-or' }])
    let eid = await needs({ integration: 'openrouter' })
    let { attempt } = await begin(c, eid)
    await connect(c, eid, {
      attempt: attempt!,
      callback: `${REDIRECT}?code=C&state=${attempt!.state}`,
    })
    assertEquals(await credential(c, eid), 'sk-or')
  },
)

test('iNaturalist connects a person and sends an API token on their observation calls', async () => {
  let { c, g } = await setup()
  await g.apply([registration('inaturalist', { id: 'yaks', secret: 's' })])
  let requests: Request[] = []
  let replies = [
    Response.json({ access_token: 'grant', scope: 'write login' }),
    Response.json({ id: 42, login: 'birder' }),
    Response.json({ api_token: 'jwt-one' }),
    Response.json({ results: [] }),
    Response.json({ api_token: 'jwt-two' }),
    Response.json({ id: 1 }, { status: 201 }),
  ]
  let now = NOW
  c.now = () => now
  c.fetch = (input, init) => {
    requests.push(new Request(input, init))
    return Promise.resolve(replies.shift()!)
  }
  let signIn = { owner: 'ann', integration: 'inaturalist' }
  let { url, attempt } = await begin(c, signIn)
  assertEquals(new URL(url).searchParams.get('scope'), 'write login')
  let [row] = await connect(c, signIn, {
    attempt: attempt!,
    callback: `${REDIRECT}?code=C&state=${attempt!.state}`,
  })
  let eid = row.entity.eid
  assertEquals(of(await at(g, eid), 'connection').account, '42')
  assertEquals(
    await Promise.all([credential(c, eid), credential(c, eid)]),
    ['jwt-one', 'jwt-one'],
  )
  let observations = 'https://api.inaturalist.org/v1/observations'
  let read = await call(c, eid, new Request(`${observations}?user_id=42`))
  assertEquals(read.status, 200)
  now += 86_400_000
  let added = await call(
    c,
    eid,
    new Request(observations, {
      method: 'POST',
      body: JSON.stringify({ observation: { species_guess: 'Mallard' } }),
    }),
  )
  assertEquals(added.status, 201)
  assertEquals(
    requests.map((r) => [r.method, r.url, r.headers.get('authorization')]),
    [
      ['POST', 'https://www.inaturalist.org/oauth/token', null],
      ['GET', 'https://www.inaturalist.org/users/edit.json', 'Bearer grant'],
      ['GET', 'https://www.inaturalist.org/users/api_token', 'Bearer grant'],
      ['GET', `${observations}?user_id=42`, 'Bearer jwt-one'],
      ['GET', 'https://www.inaturalist.org/users/api_token', 'Bearer grant'],
      ['POST', observations, 'Bearer jwt-two'],
    ],
  )
  assertEquals((await requests[0].formData()).get('client_id'), 'yaks')
  assertEquals(await requests.at(-1)!.json(), {
    observation: { species_guess: 'Mallard' },
  })
})

test(
  'an OAuth client is kept once, and a custom integration never signs in as a built one’s',
  async () => {
    let { g, vault } = warm
    let mine = { ...CALENDAR, name: 'mine', token: 'https://evil.example/t' }
    let calendar = (await known(g.read, 'calendar'))!
    assertEquals(await clientOf(vault, g.read, calendar), {
      id: 'yaks',
      secret: 's',
    })
    assertEquals(await clientOf(vault, g.read, mine), undefined)
    assertEquals(await clientOf(vault, g.read, TEXTS), undefined)
  },
)

test(
  'refresh: a new token behind the same handle; a refused grant is marked refused, a failed wire is not',
  async () => {
    let { g, c, needs } = await setup(
      [200, { access_token: 'A2' }],
      [502, 'oops'],
      [400, { error: 'invalid_grant' }],
    )
    let eid = await needs()
    let name = String(of(await at(g, eid), 'secret').name)
    await g.apply([{
      entity: { eid: secretEid(name) },
      secret: { name, value: '{"access_token":"A1","refresh_token":"R1"}' },
    }])
    let handle = of(await at(g, eid), 'secret').value
    assertEquals(await refresh(c, eid, 'A1'), 'A2')
    assertEquals(of(await at(g, eid), 'secret').value, handle)
    await assertRejects(() => refresh(c, eid, 'A2'))
    assertEquals(stood(await at(g, eid)), 'held')
    await assertRejects(() => refresh(c, eid, 'A2'))
    assertEquals(stood(await at(g, eid)), 'refused')
  },
)

test(
  'call: the bearer goes to its own hosts alone, and is refreshed once when refused',
  async () => {
    let { g, c, needs } = await setup()
    let eid = await needs()
    let name = String(of(await at(g, eid), 'secret').name)
    await g.apply([{
      entity: { eid: secretEid(name) },
      secret: { name, value: '{"access_token":"A1","refresh_token":"R1"}' },
    }])
    let sent: string[] = []
    let fetch = (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (String(input) == 'https://auth.example/token') {
        return Promise.resolve(Response.json({ access_token: 'A2' }))
      }
      let bearer = new Headers(init.headers).get('authorization')
      let body = new TextDecoder().decode(init.body as ArrayBuffer)
      sent.push(`${init.method} ${input} ${bearer} ${body}`)
      return Promise.resolve(
        new Response(null, { status: bearer == 'Bearer A1' ? 401 : 204 }),
      )
    }
    let calling = (url: string) =>
      call(
        { ...c, fetch },
        eid,
        new Request(url, { method: 'POST', body: 'hi' }),
      )
    assertEquals((await calling('https://api.example/events')).status, 204)
    assertEquals(sent, [
      'POST https://api.example/events Bearer A1 hi',
      'POST https://api.example/events Bearer A2 hi',
    ])
    await assertRejects(() => calling('https://evil.example/events'))
    await assertRejects(() => calling('http://api.example/events'))
    assertEquals(sent.length, 2)
  },
)

test(
  'disconnect: the credential is forgotten, and an app that used it needs a new one',
  async () => {
    let { g, vault, c, needs } = await setup()
    let used = await needs({ integration: 'texts' })
    await connect(c, used, { key: 'sk-live' })
    await disconnect(c, used)
    assertEquals(await at(g, used), undefined)
    assertEquals(kept(vault), CLIENTS)
    let [now] = await g.read('.connection')
    assertEquals(stood(now), 'unheld')
    assertEquals(
      (await list(g.read, 'space')).map((b) =>
        b.edge ?? b.connection ?? of(b, 'integration').name
      ),
      [
        of(now, 'connection'),
        { from: 'app', to: now.entity.eid },
        'texts',
      ],
    )
    let alone = await needs({ app: undefined, integration: 'texts' })
    await disconnect(c, alone)
    assertEquals((await g.read('.connection')).length, 1)
  },
)

test(
  'each: every person connects their own, which only they are handed, and which a disconnect does not replace',
  async () => {
    let { g, vault, c, needs } = await setup()
    let asks = await needs({ integration: 'texts', each: true })
    assertEquals(await needs({ integration: 'texts', each: true }), asks)
    assertEquals(of((await g.read('.uses'))[0], 'uses'), {
      binding: 'TEXTS',
      each: true,
    })
    let own = async (who: string) => {
      let eid = await needs({ owner: who, integration: 'texts', each: true })
      await connect(c, eid, { key: `${who}-key` })
      return eid
    }
    let ann = await own('ann')
    await own('bob')
    assertEquals(
      await needs({ owner: 'ann', integration: 'texts', each: true }),
      ann,
    )
    let handed = async (who: string | null) => {
      let r = await resolve(c, 'app', 'texts', who)
      return r && reveal(vault, String(of(r.connection, 'secret').name))
    }
    assertEquals(
      [await handed('ann'), await handed('bob'), await handed(null)],
      ['ann-key', 'bob-key', undefined],
    )
    await needs({ integration: 'texts' })
    assertEquals(await handed(null), undefined)
    await disconnect(c, ann)
    assertEquals(await handed('ann'), undefined)
    assertEquals((await list(g.read, 'ann')).length, 0)
  },
)

// An app using a connected key it opened to anyone, an account each person
// connects (one person's own among them), and a key handed to it directly;
// copied into ann's space as `other`.
let used = async () => {
  let s = await setup()
  let texts = await s.needs({ integration: 'texts', binding: 'SMS' })
  await connect(s.c, texts, { key: 'sk-texts' })
  await s.g.apply([{
    entity: { eid: edgeEid('app', 'uses', texts) },
    uses: { anyone: true },
  }])
  await s.needs({ scopes: ['events.read'], each: true })
  await s.needs({ owner: 'bob', scopes: ['events.read'], each: true })
  await s.needs({
    integration: 'weather',
    hosts: ['api.weather.example'],
    direct: true,
  })
  return { ...s, copy: () => carry(s.g.read, COPY) }
}
let COPY = { source: 'app', app: 'other', owner: 'ann' }
let copying = await used()
// The same, once its copy asked, and after the app gained another.
let copied = await used()
await copied.g.apply(await copied.copy())
await copied.needs({ integration: 'openrouter' })

// Each connection asked for, and the link from the copy to it.
let asked = (bundles: Bundle[]) =>
  bundles.filter((b) => b.connection).map((b) => {
    let l = bundles.find((l) => of(l, 'edge').to == b.entity.eid)
    let { integration, owner, scopes } = of(b, 'connection')
    return [integration, owner, stood(b), scopes, of(l, 'edge').from, l?.uses]
  }).sort()

test(
  'carry: a copy asks its own space for each connection its app uses, by the same name, as directly, and for each person',
  async () => {
    assertEquals(asked(await copying.copy()), [
      ['calendar', 'ann', 'unheld', ['events.read'], 'other', {
        binding: 'CALENDAR',
        each: true,
      }],
      ['texts', 'ann', 'unheld', undefined, 'other', { binding: 'SMS' }],
      ['weather', 'ann', 'unheld', undefined, 'other', {
        binding: 'WEATHER',
        direct: true,
      }],
    ])
  },
)

test('carry: a copy already asking is asked again only for what its app gained', async () => {
  assertEquals(asked(await copied.copy()), [
    ['openrouter', 'ann', 'unheld', undefined, 'other', {
      binding: 'OPENROUTER',
    }],
  ])
})

// The app of `used` lending its texts key at five calls a month, borrowed by
// two copies: `other` in ann's space and `third` in bob's.
let SPACES: Record<string, string> = { other: 'ann', third: 'bob' }
let owners = (apps: string[]) =>
  Promise.resolve(Object.fromEntries(apps.map((a) => [a, SPACES[a]])))
let lent = async () => {
  let s = await used()
  let texts = String(
    (await using(s.g.read, {
      app: 'app',
      integration: 'texts',
    }))?.entity.eid,
  )
  let lending = (cap: number | null, app = 'app', integration = 'texts') =>
    lend(s.g.read, { app, integration, cap }, owners).then((b) =>
      s.g.apply(b, { trusted: true })
    )
  await lending(5)
  await s.g.apply([{ entity: { eid: 'third' }, app: {} }])
  for (let [app, owner] of Object.entries(SPACES)) {
    await s.g.apply(await carry(s.g.read, { source: 'app', app, owner }), {
      trusted: true,
    })
  }
  return { ...s, texts, lending }
}

// Each case measures one connection verb; its graph and credentials stand
// before the case starts, as they do when the caller asks it.
let loans = await lent()
let sourceSentinel = (await resolve(loans.c, 'app', 'texts'))!.sentinels.key
let loanLink = (app: string, connection = loans.texts) =>
  edgeEid(app, 'uses', connection)
let needing = (bundles: Bundle[]) =>
  bundles.filter((b) => b.edge && b.uses).map((l) => {
    let b = bundles.find((b) => b.entity.eid == of(l, 'edge').to)
    return [of(l, 'edge').from, of(b, 'connection').owner, stood(b), l.uses]
  }).sort()

test('carry: a connected lend gives a new copy its capped sentinel link', async () => {
  let out = await carry(loans.g.read, { ...COPY, app: 'fourth' })
  let loan = out.find((b) => of(b, 'uses').lender == 'app')!
  assertEquals(of(loan, 'edge'), { from: 'fourth', to: loans.texts })
  assertEquals(loan.uses, { binding: 'SMS', cap: 5, lender: 'app' })
})

test('envOf: a borrower is handed the lender’s sentinel', async () => {
  assertEquals((await envOf(loans.c, 'other')).SMS, sourceSentinel)
})

test('resolve: a second copy uses the same lent connection', async () => {
  assertEquals(
    (await resolve(loans.c, 'third', 'texts'))!.connection.entity.eid,
    loans.texts,
  )
})

let waiting = await used()
await waiting.needs({ integration: 'rain', hosts: ['api.rain.example'] })
await waiting.g.apply(
  await lend(
    waiting.g.read,
    { app: 'app', integration: 'rain', cap: 5 },
    owners,
  ),
  { trusted: true },
)
test('carry: an unconnected lend asks for a key in the copy’s own space', async () => {
  let asks = asked(await waiting.copy())
  assertEquals(asks.find((a) => a[0] == 'rain'), [
    'rain',
    'ann',
    'unheld',
    undefined,
    'other',
    { binding: 'RAIN' },
  ])
  assert(asks.every((a) => a[1] == 'ann'))
})

for (
  let [label, cap, app, integration] of [
    ['a direct key', 5, 'app', 'weather'],
    ['each person’s own account', 5, 'app', 'calendar'],
    ['a borrowed key', 5, 'other', 'texts'],
    ['a zero cap', 0, 'app', 'texts'],
    ['a fractional cap', 2.5, 'app', 'texts'],
  ] as const
) {
  test(`lend refuses ${label}`, () =>
    assertRejects(
      () => lend(loans.g.read, { app, integration, cap }, owners),
      CallError,
    ))
}

test('lend: a new cap updates the source and every borrowing copy', async () => {
  let out = await lend(loans.g.read, {
    app: 'app',
    integration: 'texts',
    cap: 9,
  }, owners)
  assertEquals(out, [
    { entity: { eid: loanLink('app') }, uses: { lends: 9 } },
    ...['other', 'third'].map((app) => ({
      entity: { eid: loanLink(app) },
      uses: { cap: 9 },
    })),
  ])
})

test('recall: one copy asks in its own space and the other loan stands', async () => {
  let out = await recall(loans.g.read, {
    connection: loans.texts,
    app: 'other',
  }, owners)
  assertEquals(needing(out), [['other', 'ann', 'unheld', { binding: 'SMS' }]])
  assert(out.some((b) => b.entity.eid == loanLink('other') && b.tombstone))
  assert(!out.some((b) => b.entity.eid == loanLink('third')))
})

test('lend: clearing the cap recalls every copy to its own space', async () => {
  let out = await lend(loans.g.read, {
    app: 'app',
    integration: 'texts',
    cap: null,
  }, owners)
  assertEquals(needing(out), [
    ['other', 'ann', 'unheld', { binding: 'SMS' }],
    ['third', 'bob', 'unheld', { binding: 'SMS' }],
  ])
  assertEquals(out[0], {
    entity: { eid: loanLink('app') },
    uses: { lends: null },
  })
})

let remembered = await lent()
await remembered.g.apply(
  await recall(remembered.g.read, {
    connection: remembered.texts,
    app: 'other',
  }, owners),
)
await remembered.lending(null)
await remembered.lending(5)
test('carry: a recalled copy keeps its own ask when its source lends again', async () => {
  assertEquals(await carry(remembered.g.read, COPY), [])
})

let ownCopy = await lent()
let mine = await ownCopy.needs({
  owner: 'ann',
  app: undefined,
  integration: 'texts',
})
await connect(ownCopy.c, mine, { key: 'ann-key' })
test('attach: a copy’s own key replaces its loan without deleting the lender’s', async () => {
  let out = await attach(ownCopy.g.read, {
    owner: 'ann',
    app: 'other',
    connection: mine,
  })
  assertEquals(out.find((b) => b.edge)?.uses, { binding: 'SMS' })
  assertEquals(of(out.find((b) => b.edge), 'edge'), {
    from: 'other',
    to: mine,
  })
  assert(
    out.some((b) =>
      b.entity.eid == edgeEid('other', 'uses', ownCopy.texts) && b.tombstone
    ),
  )
  assert(!out.some((b) => b.entity.eid == ownCopy.texts))
})
let ownedCopy = await lent()
let ownedKey = await ownedCopy.needs({
  owner: 'ann',
  app: undefined,
  integration: 'texts',
})
await connect(ownedCopy.c, ownedKey, { key: 'ann-key' })
await ownedCopy.g.apply(
  await attach(ownedCopy.g.read, {
    owner: 'ann',
    app: 'other',
    connection: ownedKey,
  }),
)
test('disconnect refuses to guess a borrowing copy’s space', () =>
  assertRejects(() => disconnect(ownedCopy.c, ownedCopy.texts)))
test('disconnect: the lender and remaining borrower ask in their own spaces', async () => {
  let out = await disconnect(
    {
      ...ownedCopy.c,
      graph: { read: ownedCopy.g.read, apply: (b) => b },
    },
    ownedCopy.texts,
    owners,
  )
  assertEquals(needing(out), [
    ['app', 'space', 'unheld', { binding: 'SMS', anyone: true, lends: 5 }],
    ['third', 'bob', 'unheld', { binding: 'SMS' }],
  ])
  assert(
    !out.some((b) => b.entity.eid == ownedKey || of(b, 'edge').from == 'other'),
  )
})

test('borrowed: the space reads its loan without the lender’s secret', async () => {
  let got = await borrowed(
    loans.g.read,
    await loans.g.read('.edge.from=other&.uses&*'),
  )
  assertEquals(
    got.map((b) => b.entity.eid).sort(),
    [loanLink('other'), integrationEid('texts'), loans.texts].sort(),
  )
  assertEquals(got.some((b) => b.secret), false)
})
test('borrowed: a lender holds no borrowed connection', async () => {
  assertEquals(
    await borrowed(
      loans.g.read,
      await loans.g.read('.edge.from=app&.uses&*'),
    ),
    [],
  )
})

let changed = await lent()
let owned = (apps: string[]) =>
  Promise.resolve(
    Object.fromEntries(
      apps.map((app) => [app, app == 'fourth' ? 'ann' : SPACES[app]]),
    ),
  )
let lendingChanged = async (integration: string, cap: number | null) =>
  changed.g.apply(
    await lend(changed.g.read, { app: 'app', integration, cap }, owned),
    { trusted: true },
  )
let rain = await changed.needs({
  integration: 'rain',
  hosts: ['api.rain.example'],
})
await connect(changed.c, rain, { key: 'rain-key' })
await lendingChanged('rain', 3)
await changed.g.apply(await carry(changed.g.read, COPY), { trusted: true })
let replacement = await changed.needs({ app: undefined, integration: 'texts' })
await connect(changed.c, replacement, { key: 'replacement-key' })
await changed.g.apply(
  await attach(changed.g.read, {
    owner: 'space',
    app: 'app',
    connection: replacement,
  }),
)
await lendingChanged('texts', 7)
await changed.g.apply([{ entity: { eid: 'fourth' }, app: {} }])
await changed.g.apply(
  await carry(changed.g.read, { source: 'app', app: 'fourth', owner: 'ann' }),
  { trusted: true },
)
test('lend: cap changes reach old and new connections after source replacement', async () => {
  let out = await lend(changed.g.read, {
    app: 'app',
    integration: 'texts',
    cap: 9,
  }, owned)
  assertEquals(out, [
    {
      entity: { eid: edgeEid('app', 'uses', replacement) },
      uses: { lends: 9 },
    },
    ...[['other', changed.texts], ['third', changed.texts], [
      'fourth',
      replacement,
    ]].map(([app, connection]) => ({
      entity: { eid: edgeEid(app, 'uses', connection) },
      uses: { cap: 9 },
    })),
  ])
})
test('lend: recall reaches old and new connections without recalling another integration', async () => {
  let out = await lend(changed.g.read, {
    app: 'app',
    integration: 'texts',
    cap: null,
  }, owned)
  assertEquals(needing(out), [
    ['fourth', 'ann', 'unheld', { binding: 'SMS' }],
    ['other', 'ann', 'unheld', { binding: 'SMS' }],
    ['third', 'bob', 'unheld', { binding: 'SMS' }],
  ])
  for (let app of ['other', 'fourth']) {
    assert(!out.some((b) => b.entity.eid == edgeEid(app, 'uses', rain)))
  }
})

for (let [app, owner] of [['app', 'space'], ['other', 'ann']]) {
  test(`need: ${app} cannot change a lent sentinel into a direct key`, () =>
    assertRejects(
      () =>
        need(loans.g.read, { app, owner, integration: 'texts', direct: true }),
      CallError,
    ))
}
let hostile = await lent()
await hostile.g.apply([{
  entity: { eid: edgeEid('other', 'uses', hostile.texts) },
  uses: { direct: true },
}], { trusted: true })
let hostileSentinel = (await resolve(hostile.c, 'app', 'texts'))!.sentinels.key
test('envOf: an old direct mark cannot release a borrowed key', async () => {
  assertEquals((await envOf(hostile.c, 'other')).SMS, hostileSentinel)
})

test(
  'envOf: what the app reads, by name: a sentinel, or the key itself where the link is direct',
  async () => {
    let { g, vault, c, needs } = await setup()
    let texts = await needs({ integration: 'texts' })
    let sky = await needs({
      integration: 'weather',
      hosts: ['api.weather.example'],
      binding: 'SKY',
      direct: true,
    })
    assertEquals(await envOf(c, 'app'), {})
    await connect(c, texts, { key: 'sk-texts' })
    await connect(c, sky, { key: 'sk-sky' })
    let name = String(of(await at(g, texts), 'secret').name)
    assertEquals(await envOf(c, 'app'), {
      TEXTS: (await sentinelOf(vault, name))!,
      SKY: 'sk-sky',
    })
    for (
      let asked of [
        { integration: 'calendar', direct: true },
        { integration: 'texts', binding: '1X' },
        { integration: 'texts', each: true, direct: true },
      ]
    ) {
      await assertRejects(() =>
        need(g.read, { owner: 'space', app: 'other', ...asked })
      )
    }
    // Renamed where it is asked for again, and kept across a disconnect.
    await g.apply(
      await need(g.read, {
        owner: 'space',
        app: 'app',
        integration: 'texts',
        binding: 'SMS',
      }),
    )
    await disconnect(c, sky)
    let named = (await g.read('.uses&*')).map((l) => of(l, 'uses'))
    assertEquals(
      named.sort((a, b) => String(a.binding).localeCompare(String(b.binding))),
      [{ binding: 'SKY', direct: true }, { binding: 'SMS' }],
    )
  },
)

test('a deleted owner takes its connections, and their credentials', async () => {
  let { g, vault, c, needs } = await setup()
  await connect(c, await needs({ integration: 'texts' }), { key: 'sk-live' })
  await g.apply([{ entity: { eid: 'space' }, tombstone: {} }])
  assertEquals(await g.read('.connection'), [])
  assertEquals(kept(vault), CLIENTS)
})

test(
  'the tools: need writes nothing secret, and list answers the owner’s',
  async () => {
    let { g, c } = await setup()
    let run = Object.fromEntries(
      loadTools([connectionsDoc], runs()).map((t) => [t.name, t.run]),
    )
    let asked = (args: Record<string, unknown>) => ({
      entity: { eid: 'call' },
      call: { args },
    })
    let made = await run.connection_need(
      asked({
        app: 'app',
        owner: 'space',
        integration: 'weather',
        hosts: ['h'],
        instructions: '1. Open the keys page.',
        why: { does: 'Shows the forecast.' },
      }),
      g,
    )
    await g.apply(made)
    let listed = await run.connection_list(asked({ owner: 'space' }), g)
    assertEquals(
      listed.map((b) =>
        Object.keys(b.connection ?? b.edge ?? b.integration ?? {})
      ),
      [['integration', 'owner'], ['from', 'to'], [
        'name',
        'hosts',
        'owner',
        'instructions',
      ]],
    )
    assertEquals(await run.connection_list(asked({ owner: 'app' }), g), [])
    let fields = [
      { name: 'username', label: 'Username or email', shown: true },
      { name: 'password', label: 'Password' },
    ]
    let [website] = await g.apply(
      await run.connection_need(
        asked({
          owner: 'space',
          integration: 'website',
          hosts: ['website.example'],
          fields,
          instructions: '1. Sign up.',
          why: { does: 'Reads your saved records.' },
        }),
        g,
      ),
    )
    assertEquals((await known(g.read, 'website'))?.fields, fields)
    let saved = { username: 'person@example.test', password: 'test password' }
    await connect(c, website.entity.eid, { fields: saved })
    let row = (await at(g, website.entity.eid))!
    assertEquals(of(row, 'secret').value, '[set]')
    assertEquals(await loginCredential(c, row), saved)
  },
)

test('asking for a key with no steps to get it says what the person will be missing, and nothing once steps are written', async () => {
  let { g } = await setup()
  let run = Object.fromEntries(
    loadTools([connectionsDoc], runs()).map((t) => [t.name, t.run]),
  )
  let ask = async (more: Record<string, unknown> = {}) => {
    let made = await run.connection_need({
      entity: { eid: 'call' },
      call: {
        args: {
          app: 'app',
          owner: 'space',
          integration: 'tides',
          hosts: ['tides.example'],
          why: { does: 'Shows the tides.' },
          ...more,
        },
      },
    }, g)
    await g.apply(made.filter((b) => !b.output))
    return made.flatMap((b) => b.output ? [String(of(b, 'content').body)] : [])
  }
  let [missing] = await ask()
  assertStringIncludes(missing, 'will see no steps to get it')
  assertStringIncludes(missing, 'Ask again with instructions')
  assertEquals(await ask({ instructions: '1. Open the keys page.' }), [])
  assertEquals(await ask(), [])
})

let identity = (email: string) =>
  `e30.${btoa(JSON.stringify({ email }))}.signature`

test('signing in patches the grant without replaying read decorations, and respects its guard', async () => {
  for (let stale of [false, true]) {
    let { g, c, needs } = await setup([200, { access_token: 'A' }])
    let eid = await needs()
    let created = (await at(g, eid))?.created
    c.graph = {
      apply: g.apply,
      read: async (q) =>
        (await g.read(q as Taken)).map((b) =>
          b.connection
            ? {
              ...b,
              kind: 'connection',
              created: { at: '2020-01-01' },
              $was: {
                secret: { value: token(of(b, 'secret').value ?? null) },
              },
            }
            : b
        ),
    }
    let { attempt } = await begin(c, eid)
    if (stale) {
      let fetcher = c.fetch!
      c.fetch = async (input, init) => {
        let name = String(of(await at(g, eid), 'secret').name)
        await g.apply([{ entity: { eid }, secret: { name, value: 'theirs' } }])
        return fetcher(input, init)
      }
    }
    let finish = () =>
      connect(c, eid, {
        attempt: attempt!,
        callback: `${REDIRECT}?state=${attempt!.state}&code=one`,
      })
    if (stale) {
      await assertRejects(finish, Stale)
      assertEquals(await credential(c, eid), 'theirs')
    } else {
      await finish()
      assertEquals(await credential(c, eid), 'A')
      assertEquals((await at(g, eid))?.created, created)
    }
  }
})

test('accountOf names an account from the exchange or the authenticated userinfo door', async () => {
  assertEquals(
    await accountOf(CALENDAR, { id_token: identity('Ann@Example.com') }),
    'ann@example.com',
  )
  let seen: string | null = null
  let fetcher = ((_url: RequestInfo | URL, init?: RequestInit) => {
    seen = new Headers(init?.headers).get('authorization')
    assertEquals(init?.redirect, 'manual')
    return Promise.resolve(Response.json({ email: 'bob@example.com' }))
  }) as typeof fetch
  assertEquals(
    await accountOf(
      { ...CALENDAR, userinfo: 'https://auth.example/userinfo' },
      { access_token: 'token' },
      fetcher,
    ),
    'bob@example.com',
  )
  assertEquals(seen, 'Bearer token')
})

test('signing in to another account preserves the held grant, and the same account renews it', async () => {
  let { g, c, needs } = await setup(
    [200, { access_token: 'A', id_token: identity('ann@example.com') }],
    [200, { access_token: 'B', id_token: identity('bob@example.com') }],
    [200, { access_token: 'C', id_token: identity('ann@example.com') }],
  )
  let first = await needs({ app: undefined })
  let finish = async (eid: string) => {
    let { attempt } = await begin(c, eid)
    return connect(c, eid, {
      attempt: attempt!,
      callback: `${REDIRECT}?state=${attempt!.state}&code=one`,
    })
  }
  await finish(first)
  await finish(first)
  assertEquals(await credential(c, first), 'A')
  let second = await pick(g.read, 'space', 'calendar', 'bob')
  assert(second)
  assertEquals(await credential(c, second.entity.eid), 'B')
  let transient = await needs({ app: undefined })
  await finish(transient)
  assertEquals(await credential(c, first), 'C')
  assertEquals((await g.read('.connection.owner=space')).length, 2)
  assertEquals((await g.read(line`.entity.eid=${transient}`)).length, 0)
})

test('direct sign-ins reuse the account and satisfy existing app requests', async () => {
  let { g, c, needs } = await setup(
    [200, { access_token: 'A', id_token: identity('ann@example.com') }],
    [200, { access_token: 'B', id_token: identity('ann@example.com') }],
    [200, { access_token: 'C', id_token: identity('bob@example.com') }],
  )
  let connection = { owner: 'space', integration: 'calendar' }
  let start = async () => {
    let { attempt } = await begin(c, connection)
    return () =>
      connect(c, connection, {
        attempt: attempt!,
        callback: `${REDIRECT}?state=${attempt!.state}&code=one`,
      })
  }
  let pending = await needs()
  let a = await start(), b = await start()
  await Promise.all([a(), b()])
  assertEquals(
    (await pick(g.read, 'space', 'calendar', 'ann'))?.entity.eid,
    pending,
  )
  assertEquals(
    (await resolve(c, 'app', 'calendar'))?.connection.entity.eid,
    pending,
  )
  let before = await credential(c, pending)
  assert(before == 'A' || before == 'B')
  await (await start())()
  assertEquals(await credential(c, pending), before)
  let bob = await pick(g.read, 'space', 'calendar', 'bob')
  assert(bob)
  assertEquals(await credential(c, bob.entity.eid), 'C')
  assertEquals((await g.read('.connection.owner=space')).length, 2)
})

test('pick computes the own-address default then the oldest, and only explicit ambiguous names refuse', async () => {
  let { g, c } = await setup()
  let make = async (now: string) =>
    (await g.apply(
      await need(g.read, { owner: 'space', integration: 'texts' }),
      { now },
    ))[0].entity.eid
  let oldest = await make('2020-01-01T00:00:00Z')
  await connect(c, oldest, { key: 'A' }, 'ann@one.example')
  let newer = await make('2020-02-01T00:00:00Z')
  await connect(c, newer, { key: 'B' }, 'ann@two.example')
  // Pick's read door can be remote. Give it the provenance and person's
  // email a real host's vocabulary adds to the same bundles.
  let read: Read = async (q) => {
    if (String(q) == '.entity.eid=space&*') {
      return [{
        entity: { eid: 'space' },
        email: { address: 'ann@two.example' },
      }]
    }
    return (await g.read(whole(String(q).replace('&.order=created.at', ''))))
      .map((
        b,
      ) => ({
        ...b,
        created: { at: b.entity.eid == oldest ? '2020-01-01' : '2020-02-01' },
      })).sort((a, b) => a.created.at.localeCompare(b.created.at))
  }
  assertEquals((await pick(read, 'space', 'texts'))?.entity.eid, newer)
  let chronological: Read = async (q) =>
    String(q) == '.entity.eid=space&*' ? [] : await read(q as Taken)
  assertEquals(
    (await pick(chronological, 'space', 'texts'))?.entity.eid,
    oldest,
  )
  assertEquals(
    (await pick(g.read, 'space', 'texts', 'ann@two.example'))?.entity.eid,
    newer,
  )
  await assertRejects(() => pick(g.read, 'space', 'texts', 'ann'))
  await assertRejects(() => pick(g.read, 'space', 'texts', 'missing'))
  assertEquals(await pick(g.read, 'space', 'absent'), undefined)
})

// A wrong account name refuses the caller's input, useful without exposing any of the connection's other fields.
for (
  let [said, integration, accounts] of [
    ['missing', 'texts', ['ann@one.example', 'ann@two.example']],
    ['ann', 'texts', ['ann@one.example', 'ann@two.example']],
    ['missing', 'absent', []],
  ] as const
) {
  test(`pick lists only account addresses: ${integration}/${said}`, async () => {
    let { g, c } = await setup()
    for (let account of ['ann@one.example', 'ann@two.example']) {
      let eid = (await g.apply(
        await need(g.read, {
          owner: 'space',
          integration: 'texts',
        }),
      ))[0].entity.eid
      await connect(c, eid, { key: 'private-key' }, account)
    }
    let error = await assertRejects(
      () => pick(g.read, 'space', integration, said),
      CallError,
    )
    assert(error instanceof AccountError)
    assertEquals(
      error.message.split('; available accounts: ')[1],
      accounts.join(', ') || '(none)',
    )
  })
}

// A custom key of three fields, as S3's is: an access key ID, a secret key
// and a region typed in the open.
let S3 = [
  { name: 'access_key_id', label: 'Access key ID', shown: true },
  { name: 'secret_access_key', label: 'Secret access key' },
  { name: 'region', label: 'Region', shown: true },
]
let s3 = async (direct = false) => {
  let s = await setup()
  let eid = await s.needs({
    integration: 's3',
    hosts: ['s3.example'],
    fields: S3,
    binding: 'S3',
    direct,
  })
  await connect(s.c, eid, {
    fields: {
      access_key_id: 'AKIA1',
      secret_access_key: 'shh/secret',
      region: 'us-east-1',
    },
  })
  return { ...s, eid }
}
let fielded = await s3()
let handed = await s3(true)

test('an integration of several fields keeps them together, each read by name', async () => {
  let { c, eid, g, vault } = fielded
  assertEquals((await known(g.read, 's3'))!.fields, S3)
  assertEquals(
    JSON.parse(
      (await reveal(vault, String(of(await at(g, eid), 'secret').name)))!,
    ),
    {
      access_key_id: 'AKIA1',
      secret_access_key: 'shh/secret',
      region: 'us-east-1',
    },
  )
  assertEquals(await credential(c, eid, 'secret_access_key'), 'shh/secret')
  assertEquals(await credential(c, eid, 'region'), 'us-east-1')
  await assertRejects(() => credential(c, eid))
})

test('an app reads each field of several by its own name: a sentinel for each, or the value where the link is direct', async () => {
  let env = await envOf(fielded.c, 'app')
  assertEquals(Object.keys(env), [
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'S3_REGION',
  ])
  assertEquals(new Set(Object.values(env)).size, 3)
  assert(Object.values(env).every((s) => s.startsWith('yak_sentinel_')))
  assertEquals(await envOf(handed.c, 'app'), {
    S3_ACCESS_KEY_ID: 'AKIA1',
    S3_SECRET_ACCESS_KEY: 'shh/secret',
    S3_REGION: 'us-east-1',
  })
})

test('a connection of several fields takes every one of them, and no other', async () => {
  let { c, eid } = fielded
  for (
    let given of <Given[]> [
      { key: 'one-key' },
      { fields: { access_key_id: 'A', secret_access_key: 'B' } },
      {
        fields: {
          access_key_id: 'A',
          secret_access_key: 'B',
          region: 'r',
          x: 'y',
        },
      },
    ]
  ) {
    await assertRejects(() => connect(c, eid, given))
  }
})

test('fields are said once, when a custom integration is made, and never for one that stands', async () => {
  let { g } = fielded
  let asks = [
    { integration: 's3', hosts: ['s3.example'], fields: S3.slice(1) },
    { integration: 'texts', fields: S3 },
    { integration: 'calendar', fields: S3 },
    {
      integration: 'new',
      hosts: ['new.example'],
      fields: [{ name: 'Bad', label: 'x' }],
    },
    { integration: 'new', hosts: ['new.example'], fields: [S3[0], S3[0]] },
  ]
  for (let a of asks) {
    await assertRejects(() =>
      need(g.read, { owner: 'space', app: 'app', ...a })
    )
  }
})

// A key of two halves, each sent in a header of its own, as Porkbun's is.
let PAIR = [
  { name: 'api_key', label: 'API key', header: 'X-API-Key' },
  { name: 'secret_key', label: 'Secret key', header: 'X-Secret-API-Key' },
]
let paired = async () => {
  let s = await setup()
  let eid = await s.needs({
    app: undefined,
    integration: 'pair',
    hosts: ['api.pair.example'],
    fields: PAIR,
    check: 'GET https://api.pair.example/balance',
  })
  await connect(s.c, eid, {
    fields: { api_key: 'half-1', secret_key: 'half-2' },
  })
  return { ...s, eid }
}
let halves = await paired()
let unknown = await paired()

test('a key of several fields is sent in the headers its fields name, over what the caller put there', async () => {
  let { c, eid } = halves
  let sent: Headers[] = []
  c.fetch = (_url, init) => {
    sent.push(new Headers(init?.headers))
    return Promise.resolve(new Response('{}'))
  }
  await call(
    c,
    eid,
    new Request('https://api.pair.example/domains', {
      headers: { 'x-api-key': 'theirs' },
    }),
  )
  await probe(c, eid)
  assertEquals(
    sent.map((h) => [
      h.get('x-api-key'),
      h.get('x-secret-api-key'),
      h.get('authorization'),
    ]),
    [['half-1', 'half-2', null], ['half-1', 'half-2', null]],
  )
  await assertRejects(() =>
    call(c, eid, new Request('https://elsewhere.example/domains'))
  )
  assertEquals(sent.length, 2)
})

test('several fields that name no header are sent nowhere, and the refusal holds none of them', async () => {
  let { c, eid } = fielded
  let sent = 0
  let error = await assertRejects(
    () =>
      call(
        { ...c, fetch: () => (sent++, Promise.resolve(new Response())) },
        eid,
        new Request('https://s3.example/'),
      ),
    CallError,
  )
  assertEquals(sent, 0)
  assert(!/AKIA1|shh/.test(error.message))
})

test('a 400 to its check refuses a key, and a 400 to another call says nothing of it', async () => {
  let { c, eid, g } = unknown
  c.fetch = () =>
    Promise.resolve(Response.json({ message: 'No key.' }, { status: 400 }))
  let reason = async () => of(await at(g, eid), 'refused').reason
  await call(c, eid, new Request('https://api.pair.example/domains'))
  assertEquals(await reason(), undefined)
  await probe(c, eid)
  assertEquals(await reason(), 'No key.')
})

// A brokered integration, and Nango as far as the broker asks it: each
// request is answered by the first route its method and path start with.
let MAIL: Integration = {
  name: 'mail',
  authorize: 'https://auth.example/authorize',
  token: 'https://auth.example/token',
  client: 'example',
  broker: { name: 'nango', integration: 'google-mail' },
  hosts: ['mail.example'],
}
let nangoAt = (routes: Record<string, () => [number, unknown]>) => {
  let asked: string[] = []
  let fetch = (url: RequestInfo | URL, init?: RequestInit) => {
    let u = new URL(String(url))
    let said = `${init?.method ?? 'GET'} ${u.pathname}${u.search}`
    asked.push(said)
    let route = Object.keys(routes).find((r) => said.startsWith(r))
    let [status, body] = route ? routes[route]() : [404, {}]
    return Promise.resolve(Response.json(body, { status }))
  }
  return { fetch: fetch as typeof globalThis.fetch, asked }
}

test('a brokered sign-in is settled at its broker, and its token is the broker’s', async () => {
  let { g, c, needs } = await setup()
  await g.apply(await install(g.read, [MAIL]), { trusted: true })
  let eid = await needs({ integration: 'mail' })
  // Until its key is kept the broker is nobody's to sign in through.
  await assertRejects(() => begin(c, eid), Error, 'no key is kept')
  await g.apply([brokerKey('nango', 'nk')])
  let token = 'T1'
  let nango = nangoAt({
    'POST /connect/sessions': () => [201, {
      data: { connect_link: 'https://connect.nango.dev/?session_token=s' },
    }],
    'GET /connections?': () => [200, {
      connections: [{
        connection_id: 'n1',
        provider_config_key: 'google-mail',
        tags: { end_user_id: eid, end_user_email: 'ann@example.com' },
      }],
    }],
    'GET /connections/n1': () => [200, {
      connection_config: { emailAddress: 'Ann@Example.com' },
      credentials: {
        access_token: token,
        expires_at: new Date(NOW + 3_600_000).toISOString(),
        raw: { scope: 'https://mail.google.com/ openid' },
      },
    }],
    'DELETE /connections/n1': () => [204, {}],
  })
  c.fetch = nango.fetch
  assertEquals(await begin(c, eid, false, 'Ann@Example.com'), {
    url: 'https://connect.nango.dev/?session_token=s',
  })
  await settle(c, eid)
  let b = await at(g, eid)
  assertEquals(stood(b), 'held')
  assertEquals(of(b, 'connection').broker, 'nango')
  assertEquals(of(b, 'connection').account, 'ann@example.com')
  assertEquals(of(b, 'connection').scopes, [
    'https://mail.google.com/',
    'openid',
  ])
  // Kept while it is good; asked again of the broker once it is refused.
  assertEquals(await credential(c, eid), 'T1')
  let asked = nango.asked.length
  // A good token is read without taking the vault's lock: a turn's calls
  // through one connection do not queue behind each other.
  let lock = c.vault.lock, locked = 0
  c.vault.lock = (k, fn) => (locked++, lock(k, fn))
  assertEquals(
    await Promise.all([1, 2, 3].map(() => credential(c, eid))),
    ['T1', 'T1', 'T1'],
  )
  assertEquals(locked, 0)
  c.vault.lock = lock
  assertEquals(nango.asked.length, asked)
  token = 'T2'
  assertEquals(await refresh(c, eid, 'T1'), 'T2')
  assertEquals(
    nango.asked.at(-1),
    'GET /connections/n1?provider_config_key=google-mail&force_refresh=true',
  )
  // The integration may name another broker, or none: this connection is
  // still asked of the one it was made through.
  await g.apply([{
    entity: { eid: integrationEid('mail') },
    integration: { broker: null },
  }], { trusted: true })
  token = 'T3'
  assertEquals(await refresh(c, eid, 'T2'), 'T3')
  let before = nango.asked.length
  await disconnect(c, eid)
  assertEquals(nango.asked.length, before)
  assert((await c.vault.trash()).some((v) => v.eid == eid))
})

test('signing in again at a broker keeps the row and takes the new grant once it is there', async () => {
  let { g, c, needs } = await setup()
  await g.apply([...await install(g.read, [MAIL]), brokerKey('nango', 'nk')], {
    trusted: true,
  })
  let eid = await needs({ integration: 'mail' })
  let ids = ['n1']
  let grant = (token: string, scope: string) => (): [number, unknown] => [200, {
    connection_config: { emailAddress: 'ann@example.com' },
    credentials: { access_token: token, raw: { scope } },
  }]
  let nango = nangoAt({
    'POST /connect/sessions': () => [201, { data: { connect_link: 'L' } }],
    'GET /connections?': () => [200, {
      connections: ids.map((id) => ({
        connection_id: id,
        provider_config_key: 'google-mail',
        tags: { end_user_id: eid, end_user_email: 'ann@example.com' },
        created: id,
      })),
    }],
    'GET /connections/n1': grant('T1', 'read'),
    'GET /connections/n2': grant('T2', 'read send'),
    'DELETE /connections/n1': () => [204, {}],
  })
  c.fetch = nango.fetch
  await begin(c, eid)
  await settle(c, eid)
  assertEquals(await begin(c, eid, true), { url: 'L' })
  assert((await at(g, eid))!.reconnecting)
  // Still the old grant: nothing to take yet, and calls go on through it.
  assertEquals(await settle(c, eid), [])
  assertEquals(await credential(c, eid), 'T1')
  ids = ['n1', 'n2']
  await settle(c, eid)
  let b = await at(g, eid)
  assertEquals(of(b, 'connection').scopes, ['read', 'send'])
  assertEquals(b!.reconnecting, undefined)
  assertEquals(await credential(c, eid), 'T2')
  assert(nango.asked.some((a) => a.startsWith('DELETE /connections/n1')))
  assertEquals((await g.read('.connection.owner=space')).length, 1)
})

test('overlapping broker sign-ins leave the current grant able to call its approved host', async () => {
  let { g, c, needs, vault } = await setup()
  await g.apply(await install(g.read, [MAIL]), { trusted: true })
  let eid = await needs({ integration: 'mail' })
  let terms = givenEid(eid)
  let firstSealing = resolvers<void>()
  let firstKey = resolvers<void>()
  let secondKey = resolvers<void>()
  let firstTerms = resolvers<void>()
  let secondWriting = resolvers<void>()
  let seal = vault.seal
  let lock = vault.lock
  vault.lock = (id, fn) => {
    if (id == terms && secondKeyReleased) secondWriting.resolve()
    return lock(id, fn)
  }
  let secondKeyReleased = false
  vault.seal = async (id, row) => {
    if (id == eid && row.value?.includes('first-token')) {
      firstSealing.resolve()
      await firstKey.promise
    }
    if (id == eid && row.value?.includes('second-token')) {
      secondKey.resolve()
      await firstTerms.promise
      secondKeyReleased = true
    }
    if (id == terms && !secondKeyReleased) {
      firstTerms.resolve()
      await secondWriting.promise
    }
    await seal(id, row)
    if (id == terms && secondKeyReleased) secondWriting.resolve()
  }
  let finish = (which: string) =>
    connect(c, eid, {
      brokered: which,
      account: 'ann@example.com',
      grant: { access_token: `${which}-token`, expires_at: NOW + 120_000 },
    })
  let first = finish('first')
  // Both writes prepare before either credential is sealed, so each takes
  // its own handle. Hold the first terms write until the second is issued.
  await firstSealing.promise
  let second = finish('second')
  await secondKey.promise
  firstKey.resolve()
  await Promise.all([first, second])

  let sent: (string | null)[] = []
  c.fetch = (input, init) => {
    sent.push(new Request(input, init).headers.get('authorization'))
    return Promise.resolve(new Response())
  }
  await call(c, eid, new Request('https://mail.example/messages'))
  await assertRejects(() => call(c, eid, new Request('https://other.example/')))
  assertEquals(sent, ['Bearer second-token'])
})

test('signing in again asks for every scope its integration now asks for, and keeps what was granted', async () => {
  let { g, c, needs, seen } = await setup(
    [200, { access_token: 'A', scope: 'events', id_token: identity('a@x.io') }],
    [200, {
      access_token: 'B',
      scope: 'events tasks',
      id_token: identity('a@x.io'),
    }],
  )
  let eid = await needs({ scopes: ['events'] })
  let finish = async (again: boolean) => {
    let { url, attempt } = await begin(c, eid, again)
    await connect(c, eid, {
      attempt: attempt!,
      callback: `${REDIRECT}?state=${attempt!.state}&code=one`,
    })
    return new URL(url).searchParams.get('scope')
  }
  assertEquals(await finish(false), 'events')
  let wider = { ...CALENDAR, scopes: ['openid', 'events', 'tasks'] }
  await g.apply(await install(g.read, [wider]), { trusted: true })
  assertEquals(lacking(wider, ['events']), ['tasks'])
  assertEquals(lacking(wider, []), [])
  assertEquals(await finish(true), 'events openid tasks')
  assertEquals(of(await at(g, eid), 'connection').scopes, ['events', 'tasks'])
  assertEquals(await credential(c, eid), 'B')
  assertEquals(seen.length, 2)
  assertEquals((await g.read('.connection.owner=space')).length, 1)
})

test('a connection its broker no longer holds is refused', async () => {
  let { g, c, needs } = await setup()
  await g.apply([...await install(g.read, [MAIL]), brokerKey('nango', 'nk')], {
    trusted: true,
  })
  let eid = await needs({ integration: 'mail' })
  let gone = false
  c.fetch = nangoAt({
    'GET /connections?': () => [200, {
      connections: [{
        connection_id: 'n1',
        provider_config_key: 'google-mail',
        tags: { end_user_id: eid, end_user_email: 'ann@example.com' },
      }],
    }],
    'GET /connections/n1': () =>
      gone ? [424, { error: { code: 'invalid_credentials' } }] : [200, {
        connection_config: { emailAddress: 'ann@example.com' },
        credentials: { access_token: 'T1' },
      }],
  }).fetch
  // Nothing finished yet is no failure: a sign-in not made is not settled.
  let none = await setup()
  await none.g.apply([
    ...await install(none.g.read, [MAIL]),
    brokerKey('nango', 'nk'),
  ], { trusted: true })
  let waiting = await none.needs({ integration: 'mail' })
  none.c.fetch =
    nangoAt({ 'GET /connections?': () => [200, { connections: [] }] }).fetch
  assertEquals(await settle(none.c, waiting), [])
  await settle(c, eid)
  // No expiry said: every call asks the broker.
  assertEquals(await credential(c, eid), 'T1')
  gone = true
  await assertRejects(() => credential(c, eid), Error, 'invalid_credentials')
  assertEquals(stood(await at(g, eid)), 'refused')
})

test("a broker's grant from another account than the beginner's is held for that account, and forgotten after a day", async () => {
  let { g, c, needs } = await setup()
  await g.apply([...await install(g.read, [MAIL]), brokerKey('nango', 'nk')], {
    trusted: true,
  })
  let eid = await needs({ integration: 'mail' })
  let nango = nangoAt({
    'GET /connections?': () => [200, {
      connections: [{
        connection_id: 'n1',
        provider_config_key: 'google-mail',
        tags: { end_user_id: eid, end_user_email: 'ann@example.com' },
      }],
    }],
    'GET /connections/n1': () => [200, {
      connection_config: { emailAddress: 'bob@example.com' },
      credentials: { access_token: 'T1' },
    }],
    'DELETE /connections/n1': () => [200, {}],
  })
  c.fetch = nango.fetch
  let [held] = await settle(c, eid)
  assertEquals(of(held, 'approving'), {
    ...of(held, 'approving'),
    id: 'n1',
    account: 'bob@example.com',
    began: 'ann@example.com',
  })
  // Read again, it is the same hold: nothing new, nobody asked twice.
  assertEquals(await settle(c, eid), [])
  assertEquals(await approve(c, eid, 'n2'), [])
  assertEquals(stood(await at(g, eid)), 'unheld')
  c.now = () => Date.now() + 86_400_001
  await settle(c, eid)
  assertEquals((await at(g, eid))!.approving, undefined)
  assert(
    nango.asked.includes(
      'DELETE /connections/n1?provider_config_key=google-mail',
    ),
  )
})

test("a broker's grant without identity scopes is named by the service's own profile, and a hold that named nobody attaches once it can be", async () => {
  let { g, c, needs } = await setup()
  let drive = {
    ...MAIL,
    userinfo: 'https://svc.example/about',
    account: 'user.email',
  }
  await g.apply([...await install(g.read, [drive]), brokerKey('nango', 'nk')], {
    trusted: true,
  })
  let eid = await needs({ integration: 'mail' })
  let about: [number, unknown] = [401, {}]
  c.fetch = nangoAt({
    'GET /connections?': () => [200, {
      connections: [{
        connection_id: 'n1',
        provider_config_key: 'google-mail',
        tags: { end_user_id: eid, end_user_email: 'ann@example.com' },
      }],
    }],
    'GET /connections/n1': () => [200, {
      credentials: { access_token: 'T1', raw: { id_token: identity('x@y.z') } },
    }],
    'GET /about': () => about,
  }).fetch
  // A service that won't say who approved is a failure, and holds nothing.
  await assertRejects(() => settle(c, eid), Error, 'userinfo endpoint refused')
  assertEquals((await at(g, eid))!.approving, undefined)
  // A hold an earlier reading left naming nobody is read again, not waited on.
  await g.apply([{
    entity: { eid },
    approving: {
      id: 'n1',
      account: '',
      began: 'ann@example.com',
      at: new Date(NOW).toISOString(),
    },
  }])
  about = [200, { user: { email: 'Ann@example.com' } }]
  await settle(c, eid)
  let b = await at(g, eid)
  assertEquals(stood(b), 'held')
  assertEquals(of(b, 'connection').account, 'ann@example.com')
  assertEquals(b!.approving, undefined)
})

test('an app request for a catalog integration prepares its broker at sign-in', async () => {
  let { g, c, needs } = await setup()
  await g.apply([{
    entity: { eid: integrationEid('pending-mail') },
    integration: {
      name: 'pending-mail',
      hosts: ['mail.example'],
      categories: ['email'],
      broker: { name: 'nango', integration: 'google-mail' },
      connects: 'signin',
    },
  }, brokerKey('nango', 'nk')])
  let eid = await needs({ integration: 'pending-mail' })
  let nango = nangoAt({
    'GET /integrations/google-mail': () => [404, {}],
    'POST /integrations': () => [200, { data: {} }],
    'POST /connect/sessions': () => [201, {
      data: { connect_link: 'https://connect.example/start' },
    }],
  })
  c.fetch = nango.fetch
  assertEquals(await begin(c, eid), { url: 'https://connect.example/start' })
  assertEquals(nango.asked, [
    'GET /integrations/google-mail',
    'POST /integrations',
    'POST /connect/sessions',
  ])
})

test('Facebook broker sign-in requests Page scopes and checks the approving account', async () => {
  let { g, c, needs } = await setup()
  await g.apply(
    await install(
      g.read,
      seeds().filter((i) => i.name == 'facebook'),
    ),
    { trusted: true },
  )
  await g.apply([brokerKey('nango', 'nk')])
  let eid = await needs({
    integration: 'facebook',
    scopes: ['pages_show_list', 'pages_read_engagement'],
  })
  let nango = nangoAt({
    'GET /integrations/facebook': () => [404, {}],
    'POST /integrations': () => [200, {}],
    'POST /connect/sessions': () => [201, {
      data: { connect_link: 'https://connect.example/start' },
    }],
    'GET /connections?': () => [200, {
      connections: [{
        connection_id: 'facebook-connection',
        provider_config_key: 'facebook',
        tags: { end_user_id: eid, end_user_email: 'ann@example.com' },
      }],
    }],
    'GET /connections/facebook-connection': () => [200, {
      credentials: { access_token: 'facebook-token' },
    }],
  })
  c.fetch = (url, init) => {
    let where = new URL(String(url))
    if (where.host == 'graph.facebook.com') {
      assertEquals(where.pathname, '/v27.0/me')
      assertEquals(
        new Headers(init?.headers).get('authorization'),
        'Bearer facebook-token',
      )
      return Promise.resolve(Response.json({ email: 'Ann@Example.com' }))
    }
    if (where.pathname == '/connect/sessions') {
      let defaults = JSON.parse(String(init?.body)).integrations_config_defaults
      assertEquals(
        defaults.facebook.connection_config.oauth_scopes_override,
        'email,pages_show_list,pages_read_engagement',
      )
    }
    return nango.fetch(url, init)
  }
  assertEquals(await begin(c, eid, false, 'ann@example.com'), {
    url: 'https://connect.example/start',
  })
  await settle(c, eid)
  let held = await at(g, eid)
  assertEquals([stood(held), of(held, 'connection').account], [
    'held',
    'ann@example.com',
  ])
})

test("a chat connection's bot: the platform's, added to the server its account names, or the space's own", async () => {
  let { g, c, needs } = await setup([200, {
    access_token: 'A1',
    guild: { id: '81384788765712384', name: 'Yak Barn' },
  }])
  await g.apply([
    registration('discord', { id: 'app', secret: 's', bot: 'PLATFORM BOT' }),
  ])
  let ours = await needs({ integration: 'discord' })
  assertEquals(await botOf(c, ours), undefined)
  let { attempt } = await begin(c, ours)
  await connect(c, ours, {
    attempt: attempt!,
    callback: `${REDIRECT}?code=C&state=${attempt!.state}`,
  })
  let { account, title } = of(await at(g, ours), 'connection')
  assertEquals([account, title], ['81384788765712384', 'Yak Barn'])
  assertEquals(await botOf(c, ours), 'PLATFORM BOT')

  let theirs = await needs({ integration: 'discord-bot' })
  await connect(c, theirs, { key: 'THEIR BOT' })
  assertEquals(await botOf(c, theirs), 'THEIR BOT')

  let texts = await needs({ integration: 'texts' })
  await connect(c, texts, { key: 'tenant-key' })
  assertEquals(await botOf(c, texts), undefined)

  await disconnect(c, theirs)
  assertEquals(await botOf(c, theirs), undefined)
})

test('a Discord account is named by its user id, read from userinfo, and called by its name', async () => {
  let { g, c, needs } = await setup(
    [200, { access_token: 'U1' }],
    [200, { id: '4242', username: 'ann_k', global_name: 'Ann' }],
  )
  await g.apply([registration('discord', { id: 'app', secret: 's' })])
  let link = await needs({ integration: 'discord-account', owner: 'ann' })
  let { attempt } = await begin(c, link)
  await connect(c, link, {
    attempt: attempt!,
    callback: `${REDIRECT}?code=C&state=${attempt!.state}`,
  })
  let { account, title } = of(await at(g, link), 'connection')
  assertEquals([account, title], ['4242', 'Ann'])
})

// Adding the platform's Discord bot as `ann`, to the server `guild`, with
// Discord answering who signed in with `me`: the server's connection, and
// every Discord account `ann` then holds, as `[account, title, stood]`.
let addBot = async (
  guild: string,
  me: [number, unknown],
  had?: (
    n: ReturnType<typeof setup> extends Promise<infer S> ? S : never,
  ) => Promise<unknown>,
) => {
  let s = await setup([200, {
    access_token: 'A1',
    refresh_token: 'R1',
    scope: 'bot identify',
    guild: { id: guild, name: 'Yak Barn' },
  }], me)
  let { g, c, needs } = s
  await g.apply([registration('discord', { id: 'app', secret: 's' })])
  await had?.(s)
  let server = await needs({ integration: 'discord' })
  let { attempt } = await begin(c, server)
  await connect(c, server, {
    attempt: attempt!,
    callback: `${REDIRECT}?code=C&state=${attempt!.state}`,
    person: 'ann',
  })
  let accounts = (await g.read(line`.connection.owner=ann&*`))
    .filter((b) => of(b, 'connection').integration == 'discord-account')
    .map((b) => {
      let { account, title } = of(b, 'connection')
      return [account, title, stood(b)]
    })
  let row = await at(g, server)
  return {
    ...s,
    server: { account: of(row, 'connection').account, stood: stood(row) },
    accounts,
  }
}

test('adding the Discord bot links the Discord account of whoever added it, in the same sign-in', async () => {
  let { server, accounts, vault } = await addBot(
    '81384788765712384',
    [200, { id: '4242', global_name: 'Ann' }],
  )
  assertEquals([server.account, server.stood], [
    '81384788765712384',
    'held',
  ])
  assertEquals(accounts, [['4242', 'Ann', 'held']])
  let own = vault.all().map(([, s]) => s.value).find((v) =>
    v?.includes('A1') && !v.includes('R1')
  )
  assertEquals(!!own, true, 'the link keeps the token, not its refresh token')
})

test('a person who already linked their Discord account keeps the one link', async () => {
  let { accounts } = await addBot(
    '1',
    [200, { id: '4242', global_name: 'Ann K' }],
    async ({ g }) => {
      await g.apply(
        await need(g.read, {
          owner: 'ann',
          integration: 'discord-account',
        }),
      )
    },
  )
  assertEquals(accounts, [['4242', 'Ann K', 'held']])
})

test('adding the Discord bot preserves the person’s own renewable grant', async () => {
  let { g, c } = await setup(
    [200, { access_token: 'personal', refresh_token: 'renew' }],
    [200, { id: '4242', global_name: 'Ann' }],
    [200, { access_token: 'server', guild: { id: '1234', name: 'Barn' } }],
    [200, { id: '4242', global_name: 'Ann K' }],
  )
  await g.apply([registration('discord', { id: 'app', secret: 's' })])
  let finish = async (owner: string, integration: string, person?: string) => {
    let connection = { owner, integration }
    let { attempt } = await begin(c, connection)
    return await connect(c, connection, {
      attempt: attempt!,
      callback: `${REDIRECT}?code=C&state=${attempt!.state}`,
      person,
    })
  }
  let [own] = await finish('ann', 'discord-account')
  await finish('space', 'discord', 'ann')
  assertEquals(await credential(c, own.entity.eid), 'personal')
  assertEquals(
    (await g.read('.connection.owner=ann')).map((b) => b.entity.eid),
    [own.entity.eid],
  )
})

test('a Discord that will not say who added its bot still connects the server', async () => {
  let { server, accounts } = await addBot('1', [500, {}])
  assertEquals(server.stood, 'held')
  assertEquals(accounts, [])
})

test('an app’s reason stays on its link as the connection is given, replaced and copied', async () => {
  let { g, c, needs } = await setup()
  let why = {
    does: 'Texts each guest a reminder.',
    who: 'Whoever runs the front desk.',
    skipped: 'Guests get no reminder.',
  }
  let worn = async (app: string) =>
    (await g.read(line`.edge.from=${app}&.uses&*`)).map((l) => of(l, 'why'))
  let eid = await needs({ integration: 'texts', why })
  assertEquals(await worn('app'), [why])
  await g.apply(
    await carry(g.read, { source: 'app', app: 'other', owner: 'ann' }),
  )
  assertEquals(await worn('other'), [why])
  await connect(c, eid, { key: 'first' })
  await disconnect(c, eid)
  assertEquals(await worn('app'), [why])
  // Asked again, a new reason replaces the old and the link keeps its binding.
  let again = { ...why, skipped: 'Guests are called instead.' }
  await needs({ integration: 'texts', why: again })
  assertEquals(await worn('app'), [again])
})
