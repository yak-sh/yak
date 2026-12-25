// What yak-account does for the directory beside a paid domain
// (./index_test.ts), each through the worker, the store's door and the kernel's
// entrypoint: connections, app bindings, domain sweeps, guests' work, feedback
// and a raised cap.
import { stub } from '@std/testing/mock'
import { brokerKey, integrationEid } from '@yaks/connections'
import { purgingCredential } from '@yaks/connections/effects'
import { vaultOf } from '@yaks/connections/vault'
import { link } from '@yaks/edge'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { claimed } from '@yaks/identity/attribution'
import { line } from '@yaks/query'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { equal, ok, test } from '@yaks/testing'
import { appStore } from '../directory.ts'
import type { Env } from '../env.ts'
import { events, graphed } from '../operator-event-probe.ts'
import {
  attached,
  connector,
  dnsTxt,
  domainDropped,
  domainState,
  onPlus,
  seed,
  unique,
} from '../probe.ts'
import { meta } from '../speaks.ts'
import { staffed } from '../staff-probe.ts'
import { ai, heldConnection, vaulted } from '../testing.ts'
import { ledgerOf } from '../visit.ts'

let DAY = 86_400_000
let ago = (ms: number) => new Date(Date.now() - ms).toISOString()

// The broker, which holds no grant but what a test's vault names.
let broker: string[] = []
let nango = (input: RequestInfo | URL, init?: RequestInit) => {
  let r = new Request(input, init), url = new URL(r.url)
  broker.push(`${r.method} ${url.pathname}`)
  return Promise.resolve(Response.json({ connections: [] }))
}
let scripted = ai([])
let model = {
  ...scripted,
  run: async (name: string, input: unknown) => ({
    ...await scripted.run(name, input) as object,
    response: 'Thanks, we will look.',
  }),
}
let heard: string[] = []
let k = await staffed(
  {
    ...vaulted(),
    CONNECTION_FETCH: nango,
    AI: model as unknown as Env['AI'],
    OPERATOR_GATHER_MS: 0,
  },
  undefined,
  (effect) => void heard.push(effect),
)
let at = meta(k.env), vault = vaultOf(k.env)
let read = (q: Parameters<typeof at.query>[0]) =>
  at.query(q, { trusted: true, live: true })
let write = async (...rows: Bundle[]) => {
  await at.apply(rows, KERNEL)
  await k.settled()
}
let slug = unique('staff')
let them = await seed(k, [{ slug, apps: ['club'] }])
let space = them.eids[slug], app = them.eids[`${slug}/club`]
await write(
  brokerKey('nango', 'nk'),
  {
    entity: { eid: integrationEid('mail') },
    integration: {
      name: 'mail',
      authorize: 'https://auth.example/authorize',
      token: 'https://auth.example/token',
      client: 'example',
      broker: { name: 'nango', integration: 'google-mail' },
      hosts: ['mail.example'],
    },
  },
  {
    entity: { eid: integrationEid('Weather') },
    integration: { name: 'Weather', hosts: ['api.weather.test'] },
  },
)
let forgot = (id: string) =>
  broker.filter((r) => r == `DELETE /connections/${id}`).length

// A connection whose credential is a grant the broker holds as `id`, since
// disconnected: its saved version stays in the vault's trash.
let disconnected = async (owner: string, id: string) => {
  let row = heldConnection({ integration: 'mail', owner, broker: 'nango' })
  let { eid } = row.entity
  row.secret.value = JSON.stringify({
    broker: 'nango',
    integration: 'google-mail',
    id,
  })
  await write(row)
  await write({ entity: { eid }, tombstone: {} })
  equal(forgot(id), 0)
  return { eid, saved: (await vault.trash()).filter((t) => t.eid == eid) }
}
let gone = async (eid: string) => {
  equal((await vault.trash()).filter((t) => t.eid == eid), [])
  equal(await vault.read(eid), undefined)
  equal(await at.trash!([eid]), [])
}

test('yak-account forgets a held grant a day after it was held, not before', async () => {
  let held = (id: string, when: string) => ({
    entity: { eid: mint() },
    connection: { integration: 'mail', owner: space },
    approving: { id, account: 'bob@example.com', at: when },
  })
  let old = held('old', ago(2 * DAY)), young = held('young', ago(0))
  await write(old, young)
  ok(heard.includes('connection_hold_lapse'))
  equal([forgot('old'), forgot('young')], [1, 0])
  let marked = await read(
    line`.entity.eid=${[old.entity.eid, young.entity.eid]}&.approving`,
  )
  equal(marked.map((b) => b.entity.eid), [young.entity.eid])
})

test('yak-account forgets a purged credential at its broker, and all of it here', async () => {
  let { eid, saved } = await disconnected(space, 'purged')
  equal(saved.length, 1)
  let version = saved[0].id
  let [row] = purgingCredential(
    eid,
    version,
    await vault.past(version),
    'nango',
  )
  await write(row)
  ok(heard.includes('credential_purged'))
  equal(forgot('purged'), 1)
  await gone(eid)
  equal(await read(line`.entity.eid=${row.entity.eid}&.credential_purge`), [])
})

test('yak-account wipes what an erased owner had already disconnected', async () => {
  let person = mint()
  await write({ entity: { eid: person }, person: {} })
  let { eid, saved } = await disconnected(person, 'erased')
  equal(saved.length, 1)
  await write({ entity: { eid: person }, tombstone: {} })
  ok(heard.includes('connection_owner_gone'))
  equal(forgot('erased'), 1)
  await gone(eid)
})

test('yak-account gives a running app a connection as it is linked, and again as it is limited', async () => {
  let home = (await k.dir.at(space))!
  let { store } = (await k.dir.app(home, 'club'))!
  let script = store!.replaceAll(/[^a-zA-Z0-9-]/g, '_')
  let made = await fetch(
    `${k.cloudflare}/accounts/account/workers/dispatch/namespaces/yak-apps/scripts/${script}`,
    { method: 'PUT', body: '' },
  )
  equal(made.status, 200)
  await made.body?.cancel()
  let bound: { name: string; text: string }[] = []
  let real = globalThis.fetch
  using _ = stub(globalThis, 'fetch', async (input, init) => {
    let r = new Request(input, init)
    if (r.method == 'PUT' && r.url.endsWith(`${script}/secrets`)) {
      let { name, text } = await r.clone().json()
      bound.push({ name, text })
    }
    return await real(r)
  })
  let one = heldConnection({ integration: 'Weather', owner: space })
  one.secret.value = 'weather-key'
  await write(one)
  equal(bound, [])
  await write({
    ...link(app, 'uses', one.entity.eid),
    uses: { binding: 'WEATHER', direct: true },
  })
  ok(heard.includes('bind_connections'))
  equal(bound, [{ name: 'WEATHER', text: 'weather-key' }])
  // Limited, the app is handed a sentinel instead of the key.
  bound.length = 0
  await write({
    entity: one.entity,
    limited: { calls: ['GET https://api.weather.test/days'] },
  })
  equal(bound.map((b) => b.name), ['WEATHER'])
  ok(bound[0].text && bound[0].text != 'weather-key')
  equal(await read(line`.entity.eid=${app}&.connection_binding`), [])
})

test('yak-account turns a waiting domain live, and sets a live one its provider dropped up again', async () => {
  let ring = async (kind: string) => {
    let [row] = await read(line`.sweep.kind=${kind}&.wake`)
    await write({
      entity: { eid: row.entity.eid },
      fired: { at: new Date().toISOString() },
    })
  }
  await onPlus(k, space)
  let host = `www.${unique('swept')}.org`
  await connector(k, them.cookie).tool('domain_attach', {
    space: slug,
    app: 'club',
    hostname: host,
  })
  let kept = async () =>
    (await k.dir.hosts({ eid: space })).find((h) => h.name == host)!
  ok((await kept()).stage != 'active')
  let { name, value } = (await domainState(k, host)).ownership_verification!
  await dnsTxt(k, name, value)
  await ring('domains')
  ok(heard.includes('sweep_waiting_domains'))
  equal((await kept()).stage, 'active')
  await domainDropped(k, host)
  equal(await attached(k, host), false)
  await ring('live_domains')
  ok(heard.includes('sweep_live_domains'))
  equal(await attached(k, host), true)
})

test("yak-account names a guest's rows as theirs once they sign in", async () => {
  let home = (await k.dir.at(space))!
  let club = metaOf(
    appStore(k.env.STORE, home, (await k.dir.app(home, 'club'))!, k.env),
    KERNEL,
  )
  let via = mint(), eid = mint()
  await club.apply([{ entity: { eid }, doc: { title: 'A guest wrote' } }], {
    ...KERNEL,
    'x-yak-via': via,
  })
  await k.settled()
  let by = async () => {
    let [row] = await club.query(line`.entity.eid=${eid}&*`, {
      trusted: true,
      live: true,
    })
    return (row.created as Comp).by ?? null
  }
  equal(await by(), null)
  await claimed(ledgerOf(k.env), { via }, them.person)
  await k.settled()
  ok(heard.includes('attribute_writes'))
  equal(await by(), them.person)
  let owed = await read(line`.worked&.edge.from=${via}&!completed`)
  equal(owed, [])
})

test("yak-account answers a visitor's feedback and tells the owner's Operator", async () => {
  let visitor = await k.account()
  let say = async (body: object) => {
    let r = await k.at(`${slug}.${k.host}`, '/club/api/feedback', {
      method: 'POST',
      headers: {
        cookie: visitor.cookie,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    equal(r.status, 200)
    return await r.json()
  }
  let text = 'The last column is cut off.'
  let { thread } = await say({ text })
  await k.settled()
  ok(heard.includes('app_feedback'))
  equal(
    (await say({ thread })).messages.at(-1).words,
    'Thanks, we will look.',
  )
  let { asks } = await events(k, space, them.person)
  equal(asks.filter((a) => a.includes(text)).length, 1)
})

test("yak-account tells an owner their app's badge earned a free month", async () => {
  let invitee = mint(), when = ago(0)
  let said = async () =>
    (await events(k, space, them.person)).lines
      .filter((l) => l.startsWith('Your app earned a free month'))
  equal(await said(), [])
  await write(
    { entity: { eid: invitee }, person: {} },
    {
      entity: { eid: identityEid('referral', [invitee]) },
      referral: { inviter: them.person, invitee },
      badge_referral: { app, space },
      rewarded: { at: when, space, until: when },
    },
  )
  ok(heard.includes('badge_referral_update'))
  let [line, ...more] = await said()
  ok(line?.includes('the club badge'), line)
  equal(more, [])
})

test("yak-account resumes the Operator's work that waited for funds once a cap is set", async () => {
  let session = mint(), ask = mint()
  await graphed(k, space, {
    bundles: [
      { entity: { eid: session }, session: {} },
      {
        entity: { eid: ask },
        entry: { session },
        ask: {},
        provisional: { resume_on: 'funds' },
      },
    ],
    by: space,
  })
  let waiting = async () =>
    (await graphed(k, space, { q: '.ask&.provisional.resume_on=funds' }))
      .map((b) => b.entity.eid)
  equal(await waiting(), [ask])
  await write({ entity: { eid: space }, overage: { cap: 5 } })
  ok(heard.includes('operator_funds'))
  equal(await waiting(), [])
})
