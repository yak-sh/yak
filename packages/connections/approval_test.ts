// Google Ads over a graph and a vault in memory: which calls go out unasked,
// which wait for the yes of whoever connected the account, and that a yes
// sends the one it was given for.
import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { provisionalDoc } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { ramVault, secrets, secretsDoc } from '@yaks/secrets'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import {
  awaits,
  begin,
  call,
  connect,
  connectionsDoc,
  type Ctx,
  install,
  registration,
  request,
  waitsAt,
} from './mod.ts'

let ADS = 'https://googleads.googleapis.com/v26'
let MUTATE = `${ADS}/customers/1/googleAds:mutate`

let post = (url: string, body: unknown, headers = {}) =>
  new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body == 'string' ? body : JSON.stringify(body),
  })
let waits = async (req: Request) => !!waitsAt(req, await req.clone().text())
let mutate = (...mutateOperations: unknown[]) =>
  waits(post(MUTATE, { mutateOperations }))

let campaign = (status?: string) => ({
  campaignOperation: {
    create: {
      resourceName: 'customers/1/campaigns/-2',
      name: 'First',
      advertisingChannelType: 'DEMAND_GEN',
      ...status ? { status } : {},
    },
  },
})
let budget = {
  campaignBudgetOperation: {
    create: { resourceName: 'customers/1/campaignBudgets/-1', amountMicros: 1 },
  },
}
let group = (of: string) => ({
  adGroupOperation: {
    create: {
      resourceName: 'customers/1/adGroups/-3',
      campaign: `customers/1/campaigns/${of}`,
    },
  },
})
let ad = (create: Record<string, string>) => ({
  adGroupAdOperation: { create: { ad: {}, ...create } },
})
let set = (update: Record<string, string>, updateMask = 'status') => ({
  campaignOperation: {
    update: { resourceName: 'customers/1/campaigns/7', ...update },
    updateMask,
  },
})

test('reports and checks of a change go out unasked', async () => {
  equal(
    await waits(new Request(`${ADS}/customers:listAccessibleCustomers`)),
    false,
  )
  equal(
    await waits(
      post(`${ADS}/customers/1/googleAds:search`, { query: 'SELECT 1' }),
    ),
    false,
  )
  equal(
    await waits(post(MUTATE, {
      mutateOperations: [campaign('ENABLED')],
      validateOnly: true,
    })),
    false,
  )
})

test('a paused draft and a pause go out unasked', async () => {
  equal(
    await mutate(
      budget,
      campaign('PAUSED'),
      group('-2'),
      ad({ adGroup: 'customers/1/adGroups/-3' }),
    ),
    false,
  )
  equal(await mutate(set({ status: 'PAUSED' })), false)
})

test('what starts, or could start, an ad waits', async () => {
  // Google starts a campaign whose status is left out.
  equal(await mutate(campaign()), true)
  equal(await mutate(campaign('ENABLED')), true)
  equal(await mutate(campaign('PAUSED'), set({ status: 'ENABLED' })), true)
  equal(await mutate(set({ status: 'PAUSED' }, 'status,name')), true)
  equal(await mutate(group('7')), true)
  equal(await mutate(ad({ adGroup: 'customers/1/adGroups/7' })), true)
  equal(
    await mutate({
      campaignBudgetOperation: {
        update: { resourceName: 'customers/1/campaignBudgets/7' },
        updateMask: 'amountMicros',
      },
    }),
    true,
  )
  equal(await waits(post(`${ADS}/customers/1/campaigns:mutate`, {})), true)
})

test('a body or address another reader could take differently waits', async () => {
  let both = {
    adGroup: 'customers/1/adGroups/-3',
    ad_group: 'customers/1/adGroups/7',
  }
  equal(await mutate(ad(both)), true)
  let draft = JSON.stringify({ mutateOperations: [campaign('PAUSED')] })
  equal(await waits(post(MUTATE, draft)), false)
  equal(await waits(post(`${MUTATE}?validateOnly=false`, draft)), true)
  equal(
    await waits(post(MUTATE, draft, { 'content-type': 'text/plain' })),
    true,
  )
  equal(
    await waits(post(
      MUTATE,
      draft.replace('"status"', '"status":"ENABLED","status"'),
    )),
    true,
  )
})

let here: VocabDoc = {
  $defs: {
    space: { component: true, type: 'object', properties: {} },
    person: { component: true, type: 'object', properties: {} },
  },
}
let vocab = loadVocab(
  [here, edgeDoc, secretsDoc, provisionalDoc, connectionsDoc],
  [edgeKeywords],
)
let vault = ramVault()
let g = graph({
  storage: ram(vocab),
  vocab,
  provenance: false,
  plugins: [
    secrets(vault, (b) => g.apply(b, { trusted: true }), vocab),
    edges(vocab),
  ],
})
let sent: Request[] = []
let c: Ctx = {
  graph: { read: g.read, apply: (b) => g.apply(b, { trusted: true }) },
  vault,
  redirect: 'https://yaks.app/connections/callback',
  fetch: (input, init) => {
    let req = new Request(input, init)
    let { host } = new URL(req.url)
    if (host == 'oauth2.googleapis.com') {
      return Promise.resolve(
        Response.json({ access_token: 'A1', refresh_token: 'R1' }),
      )
    }
    if (host == 'openidconnect.googleapis.com') {
      return Promise.resolve(Response.json({ email: 'ann@example.com' }))
    }
    sent.push(req)
    return Promise.resolve(Response.json({ ok: true }))
  },
}
await g.apply(await install(g.read), { trusted: true })
await g.apply([
  { entity: { eid: 'space' }, space: {} },
  { entity: { eid: 'ann' }, person: {} },
  registration('google', { id: 'yaks', secret: 'shh' }),
])
let asked = { owner: 'space', integration: 'google-ads' }
let { attempt } = await begin(c, asked)
let connection = (await connect(c, asked, {
  attempt: attempt!,
  callback: `${c.redirect}?code=C&state=${attempt!.state}`,
  person: 'ann',
})).find((b) => b.connection)!.entity.eid

let start = {
  method: 'POST',
  url: MUTATE,
  body: { mutateOperations: [set({ status: 'ENABLED' })] },
}
let through = { at: `connection:${connection}`, owners: ['space'] }

test('a call that starts an ad is refused, and goes out once its yes is in hand', async () => {
  sent = []
  let run = (approved?: boolean) =>
    request(c, { ...through, name: 'request', args: start, approved })
  await assertRejects(() => run(), Error, 'waits for the yes')
  await assertRejects(
    () => call(c, connection, post(start.url, start.body)),
    Error,
    'waits for the yes',
  )
  equal(sent.length, 0)
  equal((await run(true)).value.status, 200)
  equal(sent.map((r) => r.headers.get('authorization')), ['Bearer A1'])
})

test('the yes is the one who signed in’s, and they read the call itself', async () => {
  let ask = await awaits(c, { ...through, args: start })
  equal(ask?.by, 'ann')
  equal(ask?.say.includes(JSON.stringify(start.body)), true)
  let report = { url: `${ADS}/customers:listAccessibleCustomers` }
  equal(await awaits(c, { ...through, args: report }), undefined)
  let long = { ...start, body: { mutateOperations: ['x'.repeat(2000)] } }
  await assertRejects(
    () => awaits(c, { ...through, args: long }),
    Error,
    'too long',
  )
})
