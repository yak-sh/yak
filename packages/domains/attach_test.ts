import { equal, test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import {
  apex,
  type Attached,
  attaching,
  domainTools,
  hostname,
  type Named,
  type Opened,
} from './attach.ts'

test('the apex hint knows a bare name from one with a label', () => {
  for (let host of ['herbusiness.com', 'herbusiness.co.uk', 'a.io']) {
    assert(apex(host), host)
  }
  for (
    let host of ['www.herbusiness.com', 'shop.herbusiness.co.uk', 'a.b.io']
  ) {
    assert(!apex(host), host)
  }
})

test('a hostname is read as forgivingly as a person pastes it', () => {
  for (
    let typed of [
      'herbusiness.com',
      'HerBusiness.com.',
      'https://herbusiness.com/menu?x=1',
    ]
  ) assertEquals(hostname(typed), 'herbusiness.com')
  for (let typed of ['herbusiness', 'her business.com', '', 7]) {
    assertThrows(() => hostname(typed), CallError)
  }
})

// One space with one app, its domains in `rows`, over a provider that
// provisions every name and reads each as live.
let opened = (rows: Attached[], wrote: Bundle[][] = []) => {
  let space = { eid: 'space', slug: 'ada' }
  let app = { eid: 'app', slug: 'menu' }
  let p: Opened<Named, Named, { id: string }> = {
    space,
    app: null,
    hosts: () => Promise.resolve(rows),
    apps: () => Promise.resolve([app]),
    taken: (host) => Promise.resolve(rows.some((r) => r.name == host)),
    apply: (b) => {
      wrote.push(b)
      for (
        let { entity, hostname } of b as (Bundle & { hostname?: Attached })[]
      ) {
        if (hostname?.name) rows.push({ ...hostname, eid: entity.eid })
      }
      return Promise.resolve()
    },
    trash: (row) => Promise.resolve(`${row.name} trashed`),
    purge: (row) => Promise.resolve(`${row.name} purge page`),
    ours: (host) => host.endsWith('.yaks.app') ? 'yaks.app' : null,
    spaceHost: 'ada.yaks.app',
    manage: 'https://yaks.app/manage/ada/domains',
    gated: () => null,
    apexHelp: '',
    reachable: () => {},
    forwardsOnly: () => Promise.resolve(false),
    custom: () => Promise.resolve(null),
    provision: () => Promise.resolve({ id: 'c' }),
    challenge: () => ({}),
    records: () => [],
    refresh: (row) =>
      Promise.resolve({
        read: '… dns: waiting',
        stage: 'pending',
        records: [{ type: 'CNAME', name: row.name, value: 'origin' }],
      }),
    mail: {
      place: (host) => Promise.resolve({ name: `mail.${host}`, via: 'resend' }),
      setUp: () => Promise.resolve({ records: [] }),
      read: () => Promise.resolve({ records: [] }),
    },
    offers: () => Promise.resolve([]),
    caught: () => {},
    renewal: '',
  }
  return { p, app }
}

let tools = (p: Opened<Named, Named, { id: string }>, app?: Named) =>
  Object.fromEntries(
    domainTools<null, Named, Named, { id: string }>({
      space: {},
      app: {},
      open: (_ctx, args) =>
        Promise.resolve({ ...p, app: args.app ? app ?? null : null }),
    }).map((
      t,
    ) => [t.name, (args: Record<string, unknown>) => t.run(null, args)]),
  )

test('a www name takes no mail, and its answer asks nothing of its bare name', async () => {
  let wrote: Bundle[][] = []
  let { p } = opened([], wrote)
  let { text } = await tools(p).domain_attach({ hostname: 'www.example.com' })
  assert(!('mail_domain' in wrote[0][0]), 'the row carries no mail domain')
  assert(text.includes('No mail is set up at www.example.com'), text)
  assert(!/redirect|forward|sending example\.com/i.test(text), text)
  let again = await tools(p).domain_attach({ hostname: 'www.example.com' })
  assert(!wrote.flat().some((b) => 'mail_domain' in b), again.text)
})

test('attaching writes the hostname row, and says the records', async () => {
  let wrote: Bundle[][] = []
  let rows: Attached[] = []
  let { p, app } = opened(rows, wrote)
  let { text } = await tools(p, app).domain_attach({
    hostname: 'menu.example.com',
    app: 'menu',
  })
  assertEquals(rows[0].serves, 'app')
  // Its setup step is read off the row, so nothing is filed beside it.
  assertEquals(wrote.flat().filter((b) => b.need), [])
  assert(text.includes('menu.example.com is attached to ada/menu'), text)
  assert(text.includes('CNAME  menu.example.com  →  origin'), text)
})

test('a domain sends its visitors on only to a sibling that serves the place itself', async () => {
  let at = { stage: 'active', mail: null, to: null }
  let rows: Attached[] = [
    { ...at, eid: 'w', name: 'www.example.com', serves: 'space' },
    {
      ...at,
      eid: 'x',
      name: 'old.example.com',
      serves: 'space',
      to: 'www.example.com',
    },
    { ...at, eid: 'o', name: 'other.example.com', serves: 'app' },
  ]
  let { domain_attach } = tools(opened(rows).p)
  let refused = (to: string, said: string) =>
    assertRejects(
      () => domain_attach({ hostname: 'example.com', to }),
      CallError,
      said,
    )
  await refused('example.com', 'cannot send visitors to itself')
  await refused('other.example.com', 'is not a domain of ada')
  await refused('old.example.com', 'sends its own visitors to www.example.com')
  await assertRejects(
    () => domain_attach({ hostname: 'shop.yaks.app' }),
    CallError,
    'which is ours',
  )
})

test('detach trashes first, and only a trashed domain asks to be purged', async () => {
  let row = {
    eid: 'w',
    name: 'www.example.com',
    serves: 'space',
    stage: 'active',
    mail: null,
    to: null,
  }
  let { domain_detach } = tools(opened([row]).p)
  await assertRejects(
    () => domain_detach({ hostname: 'www.example.com', purge: true }),
    CallError,
    'trash first',
  )
  assertEquals(
    (await domain_detach({ hostname: 'www.example.com' })).text,
    'www.example.com trashed',
  )
  let trashed = tools(opened([{ ...row, trashed: {} }]).p)
  assertEquals(
    (await trashed.domain_detach({ hostname: 'www.example.com', purge: true }))
      .text,
    'www.example.com purge page',
  )
})

test('an attachment is left to its own attach, for as long as one takes', () => {
  let at = '2026-12-22T15:00:00.000Z'
  let after = (seconds: number) => Date.parse(at) + seconds * 1000
  let row = { stage: 'pending', verification: {}, at }
  equal(attaching(row, after(5)), true)
  equal(attaching(row, after(600)), false)
  // One already given its challenge, or serving, is past being attached.
  let given = { ...row, verification: { value: 'token' } }
  equal(attaching(given, after(5)), false)
  equal(attaching({ ...row, stage: 'active' }, after(5)), false)
})

test('a provider that fails is heard by the tracker in its words, and by the caller in plain ones', async () => {
  let heard: unknown[] = []
  let why = new Error('provider: token refused')
  let fails = () => Promise.reject(why)
  let { p } = opened([{
    eid: 'host',
    name: 'www.example.com',
    serves: 'space',
    to: null,
    stage: 'pending',
    mail: null,
  }])
  let down = tools({
    ...p,
    custom: fails,
    provision: fails,
    caught: (e) => void heard.push(e),
  })
  let { text } = await down.domain_status({})
  assert(text.includes('www.example.com'), text)
  let refused = await assertRejects(
    () => down.domain_attach({ hostname: 'www.example.org' }),
    CallError,
  )
  assertEquals(heard, [why, why])
  let said = text + refused.message
  assert(!said.includes('token refused'), said)
})

test('a trashed bare name that only forwards comes back with its mail and no custom hostname', async () => {
  let at = { serves: 'space', stage: 'pending', mail: null, to: null }
  let bare = 'lovedfirst.org', www = 'www.lovedfirst.org'
  let wrote: Bundle[][] = []
  let { p } = opened([
    { ...at, eid: 'w', name: www },
    {
      ...at,
      eid: 'b',
      name: bare,
      trashed: {},
      mail: { name: `mail.${bare}`, via: 'resend' },
    },
  ], wrote)
  let provisioned: string[] = []
  let mx = { type: 'MX', name: `mail.${bare}`, value: 'mx.example.net' }
  let { text } = await tools({
    ...p,
    forwardsOnly: ({ to }) => Promise.resolve(to == www),
    provision: (host) => {
      provisioned.push(host)
      return Promise.resolve({ id: 'c' })
    },
    records: (name) => [{ type: 'CNAME', name, value: 'origin' }],
    mail: { ...p.mail, setUp: () => Promise.resolve({ records: [mx] }) },
  }).domain_attach({ hostname: bare, to: www })
  equal(provisioned, [])
  equal(wrote.flat().map((b) => b.trashed), [null])
  assert(text.includes(`MX  mail.${bare}`), text)
  assert(!text.includes('CNAME'), text)
  assert(!/redirect|forward/i.test(text), text)
})

test('a plan with room for two domains refuses a third, and only a third', async () => {
  let wrote: Bundle[][] = []
  let { p, app } = opened([], wrote)
  p.gated = (held) => held != null && held >= 2 ? `full at ${held}` : null
  let { domain_attach } = tools(p, app)
  await domain_attach({ hostname: 'www.one.com' })
  await domain_attach({ hostname: 'two.com', app: 'menu' })
  let before = wrote.length
  let { text } = await domain_attach({ hostname: 'three.com' })
  assertEquals([text, wrote.length], ['full at 2', before])
  // One it holds already is repaired, and one that forwards is none more.
  for (
    let args of [
      { hostname: 'www.one.com' },
      { hostname: 'one.com', to: 'www.one.com' },
    ]
  ) assert((await domain_attach(args)).text.includes('is attached to'))
})
