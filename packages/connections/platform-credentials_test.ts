// The platform admin's own calls through a provider connection, over a graph
// and a vault in memory.
import { equal, ok, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { toBase64 } from '@yaks/fp'
import { graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { provisionalDoc } from '@yaks/effects'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { ramVault, secrets, secretsDoc } from '@yaks/secrets'
import { CallError } from '@yaks/tools/errors'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import {
  connect,
  connectionsDoc,
  type Ctx,
  install,
  integrationEid,
  need,
} from './mod.ts'
import { clientSecret, registered } from './clients.ts'
import { importClient, platformRequest } from './platform-credentials.ts'

let here: VocabDoc = {
  $defs: {
    space: { component: true, type: 'object', properties: {} },
    app: {
      component: true,
      type: 'object',
      properties: { store: { type: 'string' }, space: { type: 'string' } },
    },
  },
}
let vocab = loadVocab(
  [
    kernelDoc,
    provenanceDoc,
    here,
    edgeDoc,
    secretsDoc,
    provisionalDoc,
    connectionsDoc,
  ],
  [edgeKeywords],
)

let pair = await crypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign', 'verify'],
) as CryptoKeyPair
let key = toBase64(
  new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)),
)

let vault = ramVault()
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [
    secrets(vault, (b) => g.apply(b, { trusted: true }), vocab),
    edges(vocab),
  ],
})
await g.apply([
  { entity: { eid: 'space' }, space: {} },
  { entity: { eid: 'app' }, app: { store: PLATFORM_STORE, space: 'space' } },
])
await g.apply(await install(g.read), { trusted: true })
let sent: { url: string; method?: string; auth: string }[] = []
let c: Ctx = {
  graph: g,
  vault,
  redirect: 'https://yaks.app/back',
  now: () => 1_000_000,
  fetch: (url, init) => {
    sent.push({
      url: String(url),
      method: init?.method,
      auth: new Headers(init?.headers).get('authorization') ?? '',
    })
    return Promise.resolve(Response.json({ data: [] }))
  },
}
let [made] = await g.apply(
  await need(g.read, {
    owner: 'space',
    app: 'app',
    integration: 'app-store-connect',
    binding: 'APP_STORE_CONNECT',
  }),
)
await connect(c, made.entity.eid, {
  fields: {
    key_id: 'K1',
    issuer_id: 'issuer',
    team_id: 'TEAM',
    private_key: key,
  },
})

// An Apple sign-in client somebody pasted, its integration a custom one.
await g.apply([{
  entity: { eid: integrationEid('apple-signin-client') },
  integration: {
    name: 'apple-signin-client',
    title: 'Apple sign-in client',
    hosts: ['appleid.apple.com'],
    owner: 'space',
    fields: ['services_id', 'team_id', 'key_id', 'private_key'].map((name) => ({
      name,
      label: name,
    })),
  },
}], { trusted: true })
let asked = await g.apply(
  await need(g.read, {
    owner: 'space',
    app: 'app',
    integration: 'apple-signin-client',
    binding: 'APPLE_SIGNIN',
  }),
)
let pasted = asked.find((b) => b.connection)!.entity.eid
let paste = (private_key: string) =>
  connect(c, pasted, {
    fields: {
      services_id: 'app.signin',
      team_id: 'TEAM',
      key_id: 'K2',
      private_key,
    },
  })

let APPLE = 'https://api.appstoreconnect.apple.com/v1'
let TELNYX = 'https://api.telnyx.com/v2'

test("a platform call goes out signed, and answers the service's answer", async () => {
  sent.length = 0
  let said = await platformRequest(c, 'APP_STORE_CONNECT', {
    url: `${APPLE}/apps?limit=1`,
  })
  equal([said.status, said.body], [200, '{"data":[]}'])
  equal(sent.map(({ url, method }) => [url, method]), [
    [`${APPLE}/apps?limit=1`, 'GET'],
  ])
  ok(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(sent[0].auth))
  ok(!sent[0].auth.includes(key))
})

test('a call the platform does not make, or another binding, is never sent', async () => {
  let before = sent.length
  for (
    let [binding, method, url] of [
      ['APP_STORE_CONNECT', 'DELETE', `${APPLE}/certificates/1`],
      ['APP_STORE_CONNECT', 'POST', `${APPLE}/userInvitations`],
      ['APP_STORE_CONNECT', 'GET', 'https://elsewhere.example/v1/apps'],
      ['OPENAI_API_KEY', 'GET', 'https://api.openai.com/v1/models'],
      ['TELNYX_API_KEY', 'POST', `${TELNYX}/porting_orders`],
      ['TELNYX_API_KEY', 'PATCH', `${TELNYX}/porting_orders/1`],
      ['TELNYX_API_KEY', 'POST', `${TELNYX}/porting_orders/1/comments`],
      ['TELNYX_API_KEY', 'POST', `${TELNYX}/porting_orders/1/actions/confirm`],
      ['TELNYX_API_KEY', 'POST', `${TELNYX}/number_orders`],
      ['TELNYX_API_KEY', 'PATCH', `${TELNYX}/phone_numbers/1/voice`],
      ['TELNYX_API_KEY', 'DELETE', `${TELNYX}/phone_numbers/1`],
    ]
  ) {
    await assertRejects(
      () => platformRequest(c, binding, { url, method }),
      CallError,
    )
  }
  equal(sent.length, before)
})

test('a pasted OAuth client serves once imported, and its values stay out of the answer', async () => {
  await assertRejects(
    () => importClient(c, 'APPLE_SIGNIN'),
    CallError,
    'Nobody has pasted',
  )
  await paste('not a key')
  await assertRejects(
    () => importClient(c, 'APPLE_SIGNIN'),
    CallError,
    "can't sign",
  )
  equal(await registered(vault, 'apple-signin'), undefined)
  await paste(key)
  equal(await importClient(c, 'APPLE_SIGNIN'), {
    binding: 'APPLE_SIGNIN',
    connection: pasted,
    client: 'apple-signin',
  })
  equal(await registered(vault, 'apple-signin'), {
    id: 'app.signin',
    key: { id: 'K2', issuer: 'TEAM', pem: key },
  })
  let [row] = await g.read(line`.secret.name=${clientSecret('apple-signin')}&*`)
  ok(!JSON.stringify(row).includes(key))
})
