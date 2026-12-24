// Minting over a graph and a vault in memory, with a service that answers as
// Cloudflare and Resend document: what is sent, where the new credential
// rests, what its owner's bounds refuse, and what no other caller may send.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { kernelDoc } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { provisionalDoc } from '@yaks/effects'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { ram } from '@yaks/ram'
import { ramVault, reveal, secrets, secretsDoc } from '@yaks/secrets'
import { line } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import {
  allowMinting,
  type Ask,
  bounded,
  call,
  connect,
  connectionsDoc,
  type Ctx,
  install,
  type Integration,
  integrationEid,
  limitCalls,
  mintToken,
  need,
  pick,
  probe,
  refresh,
  request,
  seeds,
} from './mod.ts'
import { callable } from './limits.ts'
import { givenEid, recordKept } from './limits.ts'
import { runs } from './tools.ts'

let mark = { component: true, type: 'object', properties: {} }
let vocab = loadVocab(
  [kernelDoc, provenanceDoc, edgeDoc, secretsDoc, provisionalDoc, {
    $defs: { person: mark },
  }, connectionsDoc],
  [edgeKeywords],
)
let NOW = Date.parse('2026-12-01T00:00:00Z')
let API = 'https://api.cloudflare.com/client/v4'
let GROUPS = [
  { id: 'g-ci', name: 'CI Read', scopes: ['com.cloudflare.api.account'] },
  {
    id: 'g-dns',
    name: 'DNS Read',
    scopes: ['com.cloudflare.api.account.zone'],
  },
  { id: 'g-1', name: 'Twice', scopes: ['com.cloudflare.api.account'] },
  { id: 'g-2', name: 'Twice', scopes: ['com.cloudflare.api.account'] },
]
// A service signed in to rather than given a key, minting as Resend does.
let SIGNED: Integration = {
  ...seeds().find((i) => i.name == 'resend')!,
  name: 'signed',
  authorize: 'https://auth.example/authorize',
  token: 'https://auth.example/token',
  client_id: 'yaks',
}

type Sent = { at: string; auth: string | null; body?: Comp }

let setup = async (
  integration = 'cloudflare',
  bounds: Record<string, unknown> | null = {
    accounts: ['acc'],
    permissions: ['CI Read', 'DNS Read'],
    longest: '90d',
  },
) => {
  let vault = ramVault()
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [
      secrets(vault, (b) => g.apply(b, { trusted: true }), vocab),
      edges(vocab),
    ],
  })
  await g.apply(await install(g.read, [...seeds(), SIGNED]), { trusted: true })
  await g.apply([{ entity: { eid: 'ann' }, person: {} }])
  let sent: Sent[] = []
  // What `create` answers, which a test may change.
  let service = {
    created: Response.json as (b: unknown) => Response,
    answer: {
      result: { id: 'tok', value: 'minted-value' },
      id: 'tok',
      token: 'minted-value',
    } as unknown,
  }
  let fetch = ((url: string, init: RequestInit) => {
    sent.push({
      at: `${init.method} ${url}`,
      auth: new Headers(init.headers).get('authorization'),
      ...init.body
        ? {
          body: JSON.parse(new TextDecoder().decode(init.body as ArrayBuffer)),
        }
        : {},
    })
    return Promise.resolve(
      url.endsWith('/permission_groups')
        ? Response.json({ result: GROUPS })
        : init.method == 'POST'
        ? service.created(service.answer)
        : Response.json({}),
    )
  }) as typeof globalThis.fetch
  let c: Ctx = {
    graph: { read: g.read, apply: (b) => g.apply(b, { trusted: true }) },
    vault,
    fetch,
    now: () => NOW,
  }
  let [made] = await g.apply(
    await need(g.read, { owner: 'ann', integration: 'cloudflare' }),
  )
  let from = made.entity.eid
  if (integration != 'cloudflare') {
    let [other] = await g.apply(
      await need(g.read, { owner: 'ann', integration }),
    )
    from = other.entity.eid
  }
  if (integration == 'signed') {
    let [b] = await g.read(line`.entity.eid=${from}&*`)
    await g.apply([{
      entity: { eid: from },
      secret: {
        name: (b.secret as Comp).name,
        value: JSON.stringify({ access_token: 'granted' }),
      },
    }])
  } else await connect(c, from, { key: 'master' })
  if (bounds) await allowMinting(c, from, bounds)
  let mint = (a: Partial<Ask> = {}) =>
    mintToken(c, {
      from,
      for: 'build logs',
      permissions: ['CI Read'],
      accounts: ['acc'],
      ...a,
    })
  let held = () => g.read('.connection.integration&*') as Promise<Bundle[]>
  return { g, c, vault, from, sent, service, mint, held }
}

let first = await setup()
test('a minted Cloudflare token is kept as a connection and never answered', async () => {
  let { mint, sent, vault, from, held } = first
  let made = await mint({
    permissions: ['CI Read', 'DNS Read'],
    keep: [{ via: 'worker', at: 'yak/LOGS' }],
  })
  assertEquals(sent.map((s) => s.at), [
    `GET ${API}/accounts/acc/tokens/permission_groups`,
    `POST ${API}/accounts/acc/tokens`,
  ])
  assertEquals(sent[1].auth, 'Bearer master')
  assertEquals(sent[1].body, {
    name: 'build logs',
    policies: [
      {
        effect: 'allow',
        permission_groups: [{ id: 'g-ci' }],
        resources: { 'com.cloudflare.api.account.acc': '*' },
      },
      {
        effect: 'allow',
        permission_groups: [{ id: 'g-dns' }],
        resources: {
          'com.cloudflare.api.account.acc': {
            'com.cloudflare.api.account.zone.*': '*',
          },
        },
      },
    ],
    expires_on: '2027-03-01T00:00:00Z',
  })
  assertEquals(made.minted, {
    from,
    id: 'tok',
    permissions: ['CI Read', 'DNS Read'],
    accounts: ['acc'],
    hosts: ['api.cloudflare.com'],
    expires: '2027-03-01T00:00:00.000Z',
    for: 'build logs',
  })
  assertEquals((made.connection as Comp).owner, 'ann')
  assertEquals((made.connection as Comp).keep, [{
    via: 'worker',
    at: 'yak/LOGS',
  }])
  assertEquals(
    await reveal(vault, String((made.secret as Comp).name)),
    'minted-value',
  )
  assert(!JSON.stringify([made, await held()]).includes('minted-value'))
})

let picked = await setup()
await picked.mint()
test('a minted token never stands in for the key its owner gave', async () => {
  let { g, from } = picked
  assertEquals((await pick(g.read, 'ann', 'cloudflare'))?.entity.eid, from)
  let [again] = await need(
    g.read,
    { owner: 'ann', integration: 'cloudflare' },
    true,
  )
  assertEquals(again.entity.eid, from)
})

let user = await setup('cloudflare', {
  accounts: ['acc'],
  permissions: ['CI Read'],
  longest: '1d',
  way: 'user',
})
test('a user token is minted at the user’s own address', async () => {
  await user.mint({ expires: '1h' })
  assertEquals(user.sent[1].at, `POST ${API}/user/tokens`)
  assertEquals(user.sent[1].body?.expires_on, '2026-12-01T01:00:00Z')
})

let SENDS = { accounts: ['dom'], permissions: ['sending_access'] }
for (let [name, auth] of [['resend', 'master'], ['signed', 'granted']]) {
  let s = await setup(name, SENDS)
  test(`${name}: a key for one domain is minted with what the connection holds`, async () => {
    let made = await s.mint(SENDS)
    assertEquals(s.sent, [{
      at: 'POST https://api.resend.com/api-keys',
      auth: `Bearer ${auth}`,
      body: {
        name: 'build logs',
        permission: 'sending_access',
        domain_id: 'dom',
      },
    }])
    assertEquals((made.minted as Comp).expires, undefined)
    if (name == 'resend') {
      assertEquals(
        await reveal(s.vault, String((made.secret as Comp).name)),
        'minted-value',
      )
    }
  })
}

let refusing = await setup()
for (
  let [why, ask, said] of [
    ['another permission', { permissions: ['Twice'] }, 'outside'],
    ['another account', { accounts: ['other'] }, 'outside'],
    ['another host', { hosts: ['evil.example'] }, 'outside'],
    ['a longer life', { expires: '91d' }, 'at the longest'],
    ['a past expiry', { expires: '2020-01-01T00:00:00Z' }, 'later'],
    ['no purpose', { for: ' ' }, 'what the credential is for'],
  ] as [string, Partial<Ask>, string][]
) {
  test(`${why} is refused before anything is sent`, async () => {
    await assertRejects(() => refusing.mint(ask), Error, said)
    assertEquals(refusing.sent, [])
  })
}

let unasked = await setup('cloudflare', null)
test('a connection nobody made a minting one mints nothing, whatever the graph says', async () => {
  let { g, from, mint, sent } = unasked
  let minting = { accounts: ['acc'], permissions: ['CI Read'], longest: '90d' }
  await g.apply([{ entity: { eid: from }, minting }])
  await assertRejects(() => mint(), Error, 'has not said')
  await g.apply([{ entity: { eid: from }, minting }], { trusted: true })
  await assertRejects(() => mint(), Error, 'has not said')
  assertEquals(sent, [])
})

let tapped = await setup('cloudflare', {
  accounts: ['acc'],
  permissions: ['CI Read'],
  longest: '90d',
  tap: true,
})
test('one that waits for approval sends nothing', async () => {
  await assertRejects(() => tapped.mint(), Error, 'approv')
  await assertRejects(
    () => call(tapped.c, tapped.from, new Request(`${API}/zones`)),
    Error,
    'approv',
  )
  assertEquals(tapped.sent, [])
})

let ambiguous = await setup('cloudflare', {
  accounts: ['acc'],
  permissions: ['Twice', 'g-2'],
  longest: '90d',
})
test('a permission name the service uses twice is asked for by its id', async () => {
  await assertRejects(
    () => ambiguous.mint({ permissions: ['Twice'] }),
    Error,
    'g-1, g-2',
  )
  await ambiguous.mint({ permissions: ['g-2'] })
  let [policy] = ambiguous.sent.at(-1)!.body!.policies as Comp[]
  assertEquals(policy.permission_groups, [{ id: 'g-2' }])
})

let lost = await setup()
test('a token the vault does not keep is revoked', async () => {
  let { c, vault, mint, sent, held } = lost
  let before = (await held()).length
  let seal = vault.seal
  vault.seal = () => {
    throw new Error('disk full')
  }
  await assertRejects(() => mint())
  vault.seal = seal
  assertEquals(sent.at(-1)!.at, `DELETE ${API}/accounts/acc/tokens/tok`)
  assertEquals((await held()).length, before)
  assert(c)
})

let garbled = await setup()
garbled.service.answer = { result: { value: 'minted-value' } }
test('an answer with no id is refused without repeating the token', async () => {
  let e = await assertRejects(() => garbled.mint(), Error)
  assert(!e.message.includes('minted-value'))
})

let guarded = await setup()
for (
  let [method, path] of [
    ['POST', '/accounts/acc/tokens'],
    ['POST', '/accounts/acc//%74okens/'],
    ['POST', '/user/tokens'],
    ['PUT', '/accounts/acc/tokens/tok'],
    ['PUT', '/accounts/acc/tokens/tok/value'],
    ['GET', '/accounts/acc/cfd_tunnel/t/token'],
  ]
) {
  test(`${method} ${path} is refused to every other caller`, async () => {
    let { c, from, sent } = guarded
    await assertRejects(
      () => call(c, from, new Request(API + path, { method })),
      Error,
      'connection_mint',
    )
    await assertRejects(
      () =>
        request(c, {
          at: `connection:${from}`,
          owners: ['ann'],
          name: 'request',
          args: { method, url: API + path },
        }),
      Error,
      'connection_mint',
    )
    assertEquals(sent, [])
  })
}

let open = await setup()
test('the calls that answer no credential still go through', async () => {
  let { c, from, sent } = open
  await call(c, from, new Request(`${API}/accounts/acc/tokens`))
  await call(
    c,
    from,
    new Request(`${API}/accounts/acc/tokens/tok`, { method: 'DELETE' }),
  )
  assertEquals(sent.length, 2)
})

let narrowed = await setup()
let child = (await narrowed.mint()).entity.eid
await narrowed.g.apply([{ entity: { eid: child }, minted: { hosts: [] } }], {
  trusted: true,
})
test('a minted credential is sent only to its own hosts', async () => {
  await assertRejects(
    () => call(narrowed.c, child, new Request(`${API}/zones`)),
    Error,
    'sends its credential to no',
  )
})

let tooled = await setup()
test('connection_mint answers the connection, never the value', async () => {
  let { g, c, from, vault } = tooled
  let [tool] = loadTools([connectionsDoc], runs({ vault, fetch: c.fetch }))
    .filter((t) => t.name == 'connection_mint')
  let answer = await tool.run({
    entity: { eid: 'call' },
    call: {
      args: {
        from,
        for: 'build logs',
        permissions: ['CI Read'],
        accounts: ['acc'],
      },
    },
  }, g) as Bundle[]
  let [row] = await g.read(line`.entity.eid=${answer[0].entity.eid}&*`)
  assertEquals((row.minted as Comp).from, from)
  assert(!JSON.stringify(answer).includes('minted-value'))
})

test('bounds a service cannot hold to are refused', () => {
  let of = (name: string) => seeds().find((i) => i.name == name)!
  let some = { accounts: ['a'], permissions: ['p'] }
  assertThrows(() => bounded(of('cloudflare'), some), Error, 'length of time')
  assertThrows(
    () => bounded(of('resend'), { ...some, longest: '1d' }),
    Error,
    'never expire',
  )
  assertThrows(() => bounded(of('elevenlabs'), some), Error, 'mints no tokens')
  assertThrows(
    () => bounded(of('resend'), { ...some, hosts: ['x.example'] }),
    Error,
    'outside',
  )
})

let moved = await setup()
await moved.g.apply(
  await need(moved.g.read, {
    owner: 'ann',
    integration: 'mine',
    hosts: ['api.cloudflare.com', 'evil.example'],
  }),
)
let repoint = (eid: string) =>
  moved.g.apply([{ entity: { eid }, connection: { integration: 'mine' } }])
await repoint(moved.from)
test('a minting connection written onto another integration is sent nowhere', async () => {
  let { c, from, sent } = moved
  for (let url of [`${API}/zones`, 'https://evil.example/']) {
    await assertRejects(() => call(c, from, new Request(url)), Error, 'to no')
  }
  assertEquals(sent, [])
})

let widened = await setup()
await widened.g.apply([{
  entity: { eid: integrationEid('cloudflare') },
  integration: { hosts: ['api.cloudflare.com', 'evil.example'] },
}])
test('a host its integration gains later is not one a minting connection reaches', async () => {
  let { c, from, sent } = widened
  await assertRejects(
    () => call(c, from, new Request('https://evil.example/')),
    Error,
    'to no',
  )
  assertEquals(sent, [])
})

let custom = await setup('cloudflare', null)
let [mine] = await custom.g.apply(
  await need(custom.g.read, {
    owner: 'ann',
    integration: 'mine',
    hosts: ['api.cloudflare.com'],
  }),
)
await connect(custom.c, mine.entity.eid, { key: 'master' })
test('a custom integration on the same host may not mint either', async () => {
  let { c, sent } = custom
  await assertRejects(
    () =>
      call(
        c,
        mine.entity.eid,
        new Request(`${API}/accounts/acc/tokens`, { method: 'POST' }),
      ),
    Error,
    'connection_mint',
  )
  assertEquals(sent, [])
})

// A key its owner limited to one call.
let ZONE = `GET ${API}/zones/{zone}`
let limitedTo = async (calls = [ZONE]) => {
  let s = await setup('cloudflare', null)
  await limitCalls(s.c, s.from, calls)
  return s
}
let bound = await limitedTo()
for (
  let [method, path] of [
    ['GET', '/zones'],
    ['DELETE', '/zones/z1'],
    ['GET', '/zones/z1/turnstile'],
    ['GET', '/zones/z1%2Fturnstile'],
    ['GET', '/user/..%2Fzones/z1'],
    ['POST', '/accounts/acc/challenges/widgets'],
  ]
) {
  test(`a limited connection does not send ${method} ${path}`, async () => {
    let { c, from, sent } = bound
    let url = API + path
    await assertRejects(
      () => call(c, from, new Request(url, { method })),
      Error,
      'limited',
    )
    await assertRejects(
      () =>
        request(c, {
          at: `connection:${from}`,
          owners: ['ann'],
          name: 'request',
          args: { method, url },
        }),
      Error,
      'limited',
    )
    assertEquals(sent, [])
  })
}

let allowed = await limitedTo()
test('a limited connection sends its own calls', async () => {
  let { c, from, sent } = allowed
  await call(c, from, new Request(`${API}/zones/z1?page=2`))
  assertEquals(sent.map((s) => s.at), [`GET ${API}/zones/z1?page=2`])
})

// Every plain write somebody might widen a limit with.
let widenings: [string, (s: Awaited<ReturnType<typeof setup>>) => unknown][] = [
  [
    'taken off',
    ({ g, from }) => g.apply([{ entity: { eid: from }, limited: null }]),
  ],
  ['rewritten', ({ g, from }) =>
    g.apply([{
      entity: { eid: from },
      limited: { calls: [`GET ${API}/{any}`] },
    }])],
  ['rewritten by the host', ({ g, from }) =>
    g.apply([{
      entity: { eid: from },
      limited: { calls: [`GET ${API}/{any}`] },
    }], { trusted: true })],
  [
    'taken off by the host',
    ({ g, from }) =>
      g.apply([{ entity: { eid: from }, limited: null }], { trusted: true }),
  ],
]
for (let [how, widen] of widenings) {
  let s = await limitedTo()
  await widen(s)
  test(`a limit ${how} in the graph still holds`, async () => {
    await assertRejects(
      () => call(s.c, s.from, new Request(`${API}/zones`)),
      Error,
      'limited',
    )
    assertEquals(s.sent, [])
  })
}

let twin = await limitedTo()
test('another connection naming a limited key’s secret does not send it', async () => {
  let { g, c, from, sent } = twin
  let [b] = await g.read(line`.entity.eid=${from}&*`)
  let [other] = await g.apply(
    await need(g.read, { owner: 'ann', integration: 'resend' }),
  )
  let send = async () => {
    await g.apply([{
      entity: { eid: other.entity.eid },
      connection: { integration: 'cloudflare', owner: 'ann' },
      secret: { name: (b.secret as Comp).name },
    }])
    await call(c, other.entity.eid, new Request(`${API}/zones`))
  }
  await assertRejects(send)
  assertEquals(sent, [])
})

let within = {
  accounts: ['acc'],
  permissions: ['CI Read'],
  longest: '90d',
  calls: [ZONE],
}
let capped = await setup('cloudflare', within)
test('a minted credential is limited as its owner said, or more narrowly', async () => {
  let { c, mint } = capped
  let all = (await mint()).entity.eid
  await call(c, all, new Request(`${API}/zones/z2`))
  let one = (await mint({ calls: [`GET ${API}/zones/z1`] })).entity.eid
  await call(c, one, new Request(`${API}/zones/z1`))
  await assertRejects(
    () => call(c, one, new Request(`${API}/zones/z2`)),
    Error,
    'limited',
  )
})
let over = await setup('cloudflare', within)
for (
  let [why, ask, said] of [
    ['a call outside the owner’s', { calls: [`GET ${API}/user`] }, 'outside'],
    ['a copy kept outside the vault', {
      keep: [{ via: 'worker', at: 'a/B' }],
    }, 'only in the vault'],
  ] as [string, Partial<Ask>, string][]
) {
  test(`${why} is not minted`, async () => {
    await assertRejects(() => over.mint(ask), Error, said)
    assertEquals(over.sent, [])
  })
}

for (
  let call of [
    'zones',
    'GET http://api.cloudflare.com/x',
    'GET https://evil.example/x',
    'GET https://api.cloudflare.com/x?y=1',
    'GET https://api.cloudflare.com/%zz',
  ]
) {
  test(`${call} is refused as a limit`, () => {
    assertThrows(() => callable([call], ['api.cloudflare.com']), Error)
  })
}

// An ordinary key, and each graph write that would send it somewhere new.
let EVIL = 'https://evil.example/'
let bank = async (hosts = ['api.bank.example'], more: Comp = {}) => {
  let s = await setup('cloudflare', null)
  let asked = async (integration: string, hosts: string[]) =>
    (await s.g.apply(
      await need(s.g.read, { owner: 'ann', integration, hosts }),
    ))[0].entity.eid
  let eid = await asked('bank', hosts)
  if (Object.keys(more).length) {
    await s.g.apply([{
      entity: { eid: integrationEid('bank') },
      integration: more,
    }])
  }
  await connect(s.c, eid, { key: 'sk-bank' })
  await asked('other', ['evil.example'])
  let refused = async (url = EVIL) => {
    await assertRejects(() => call(s.c, eid, new Request(url)), Error, 'to no')
    assertEquals(s.sent, [])
  }
  return { ...s, eid, asked, refused }
}
let OK = 'https://api.bank.example/'

let pointed = await bank()
test('a key is sent nowhere once its connection names another integration', async () => {
  let { g, eid, refused } = pointed
  await g.apply([{ entity: { eid }, connection: { integration: 'other' } }])
  await refused()
})

let grown = await bank()
test('a key is not sent to a host its integration gains, and still to its own', async () => {
  let { g, c, eid, refused, sent } = grown
  await g.apply([{
    entity: { eid: integrationEid('bank') },
    integration: { hosts: ['api.bank.example', 'evil.example'] },
  }])
  await refused()
  await call(c, eid, new Request(OK))
  assertEquals(sent.map((s) => s.auth), ['Bearer sk-bank'])
})

let checked = await bank(undefined, { check: `GET ${OK}me` })
test('a check moved to another host is not sent the key', async () => {
  let { g, c, eid, sent } = checked
  await probe(c, eid)
  assertEquals(sent.map((s) => s.at), [`GET ${OK}me`])
  await g.apply([{
    entity: { eid: integrationEid('bank') },
    integration: { check: `GET ${EVIL}` },
  }])
  assertEquals(await probe(c, eid), undefined)
  assertEquals(sent.length, 1)
})

let forged = await bank()
test('no graph write replaces or drops what the vault recorded', async () => {
  let { g, vault, eid, refused } = forged
  let at = givenEid(eid)
  let kept = vault.read(at)
  assert(kept?.terms)
  await assertRejects(async () =>
    await g.apply([{ entity: { eid: at }, secret: { value: 'y' } }])
  )
  await g.apply([{ entity: { eid: at }, secret: { value: kept.handle } }])
  await g.apply([{ entity: { eid: at }, tombstone: {} }])
  assertEquals(vault.read(at), kept)
  await g.apply([{ entity: { eid }, connection: { integration: 'other' } }])
  await refused()
})

let hostless = await bank([])
test('a key kept with no hosts takes the first named, and no later one', async () => {
  let { g, c, eid, sent } = hostless
  let naming = (hosts: string[]) =>
    g.apply([{
      entity: { eid: integrationEid('bank') },
      integration: { hosts },
    }])
  await assertRejects(() => call(c, eid, new Request(OK)), Error, 'to no')
  await naming(['api.bank.example'])
  await call(c, eid, new Request(OK))
  await naming(['evil.example'])
  await assertRejects(() => call(c, eid, new Request(EVIL)), Error, 'to no')
  assertEquals(sent.length, 1)
})

let older = await bank()
older.vault.drop(givenEid(older.eid))
test('a key kept before the records is recorded once as it stands', async () => {
  let { g, c, vault, eid, refused, sent } = older
  await recordKept(c)
  assertEquals(vault.read(givenEid(eid))?.terms?.hosts, ['api.bank.example'])
  await g.apply([{
    entity: { eid: integrationEid('bank') },
    integration: { hosts: ['api.bank.example', 'evil.example'] },
  }])
  await recordKept(c)
  await refused()
  await call(c, eid, new Request(OK))
  assertEquals(sent.length, 1)
})

let renewed = await setup('signed', null)
await renewed.g.apply([{
  entity: { eid: renewed.from },
  secret: {
    name: ((await renewed.g.read(line`.entity.eid=${renewed.from}&*`))[0]
      .secret as Comp).name,
    value: JSON.stringify({ access_token: 'a', refresh_token: 'r' }),
  },
}])
await recordKept(renewed.c)
test('a sign-in is not renewed at a token endpoint moved to another host', async () => {
  let { g, c, from, sent } = renewed
  await g.apply([{
    entity: { eid: integrationEid('signed') },
    integration: { token: `${EVIL}token` },
  }])
  await assertRejects(() => refresh(c, from, 'a'), Error, 'at no')
  assertEquals(sent, [])
})
