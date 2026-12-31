import { equal, test } from '@yaks/testing'
import { matcher } from '@yaks/match'
import { loadVocab } from '@yaks/vocab'
import { domainsDoc } from './vocab.ts'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import type { Bundle, Graph } from '@yaks/graph'
import { CallError, renderCommands } from '@yaks/tools/errors'
import type { Answer, Resolve } from './doh.ts'
import type { Rec } from './mod.ts'
import type { Standing, Zones } from './zone.ts'
import {
  apex,
  type Attached,
  attaching,
  hostname,
  type Named,
  type Opened,
} from './attach.ts'
import { runs } from './tools.ts'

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

// A DNS provider's account and DNS in memory: the zones it holds with their
// records, what DNS answers, the `domain_zone` rows, the URLs that answer,
// and what was done.
// The directory's words a connected domain is kept in, and the trash.
let vocab = loadVocab([
  domainsDoc,
  { $defs: { trashed: { component: true, type: 'object' } } },
])

// Each bundle written onto the row of its eid, as a store patches one.
let patched = (rows: Bundle[], bundles: Bundle[]) => {
  for (let { entity, ...comps } of bundles) {
    let row = rows.find((r) => r.entity.eid == entity.eid) ??
      rows[rows.push({ entity }) - 1]
    for (let [name, comp] of Object.entries(comps)) {
      if (comp === null) delete row[name]
      else row[name] = { ...row[name] as object, ...comp as object }
    }
  }
}

type Zoned = Standing & { records: Rec[] }
let NUMBER: Record<string, number> = { NS: 2, MX: 15, TXT: 16, DS: 43 }
let cloud = (answers: Answer[] = []) => {
  let held = new Map<string, Zoned>()
  let by = (id: string) => [...held.values()].find((z) => z.id == id)!
  let world = {
    held,
    answers,
    rows: [] as Bundle[],
    up: new Set<string>(),
    did: [] as string[],
    resolve: ((name, type) =>
      Promise.resolve({
        Status: 0,
        Answer: world.answers.filter((a) =>
          a.name == name && a.type == NUMBER[type]
        ),
      })) as Resolve,
    zones: {
      standing: (name) => Promise.resolve(held.get(name)),
      make: (name) => {
        let made: Zoned = {
          id: `zone-${name}`,
          active: false,
          nameservers: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
          registrar: 'Namecheap',
          made: '2026-12-01T00:00:00Z',
          records: [],
        }
        held.set(name, made)
        return Promise.resolve(made)
      },
      remove: (id) => {
        for (let [name, z] of held) if (z.id == id) held.delete(name)
        return Promise.resolve()
      },
      scan: () => Promise.resolve(),
      list: (id) => Promise.resolve([...by(id).records]),
      write: (id, records) => {
        by(id).records.push(...records)
        return Promise.resolve()
      },
      unwrite: (id, records) => {
        let z = by(id)
        z.records = z.records.filter((r) => !records.includes(r))
        return Promise.resolve()
      },
    } as Zones,
  }
  return world
}

// One space with one app, its domains in `rows`, over a provider that
// provisions every name and reads each as live.
let opened = (
  rows: Attached[],
  wrote: Bundle[][] = [],
  world = cloud(),
) => {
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
        let had = rows.find((r) => r.eid == entity.eid)
        if (had) Object.assign(had, hostname)
        else if (hostname?.name) rows.push({ ...hostname, eid: entity.eid })
      }
      return Promise.resolve()
    },
    trash: (row) => Promise.resolve(`${row.name} trashed`),
    purge: (row) => Promise.resolve(`${row.name} purge page`),
    ours: (host) => host.endsWith('.yaks.app') ? 'yaks.app' : null,
    spaceHost: 'ada.yaks.app',
    manage: 'https://yaks.app/manage/ada/domains',
    gated: () => null,
    reachable: () => {},
    bought: () => Promise.resolve(false),
    platform: 'yaks.app',
    bareType: () => Promise.resolve(undefined),
    links: () => Promise.resolve(undefined),
    custom: () => Promise.resolve(null),
    provision: () => Promise.resolve({ id: 'c' }),
    challenge: () => ({}),
    refresh: (row) =>
      Promise.resolve({
        read: '… dns: waiting',
        stage: 'pending',
        records: [{ type: 'CNAME', name: row.name, value: 'origin' }],
      }),
    mail: {
      place: (host) => Promise.resolve({ name: `mail.${host}`, via: 'resend' }),
      elsewhere: () => Promise.resolve(undefined),
      remove: () => Promise.resolve(),
      setUp: () => Promise.resolve({ records: [] }),
      read: () => Promise.resolve({ records: [] }),
    },
    offers: () => Promise.resolve([]),
    zones: () => world.zones,
    their: () => Promise.resolve(null),
    resolve: world.resolve,
    connecting: {
      graph: {
        read: (q) => Promise.resolve(matcher(q, vocab)(world.rows)),
        apply: (bundles) => Promise.resolve(patched(world.rows, bundles)),
      },
      origin: 'origin.saas.yaks.app',
      hold: () => Promise.resolve({ records: [], ready: true }),
      hosts: (domain) =>
        Promise.resolve(
          rows.filter((r) => [domain, `www.${domain}`].includes(r.name)),
        ),
      attach: (name) => {
        world.did.push(`attach ${name}`)
        return Promise.resolve([
          { type: 'CNAME', name, content: 'origin.saas.yaks.app' },
        ])
      },
      answers: (url) => Promise.resolve(world.up.has(url)),
      sends: () => Promise.resolve(null),
    },
    caught: () => {},
    renewal: '',
  }
  return { p, app }
}

let tools = (p: Opened<Named, Named, { id: string }>, app?: Named) =>
  Object.fromEntries(
    Object.entries(runs<Named, Named, { id: string }>(null, {
      reach: {
        domains: (args) =>
          Promise.resolve({ ...p, app: args.app ? app ?? null : null }),
      },
    })).map(([name, run]) => [
      name,
      async (args: Record<string, unknown>) => {
        let call = { entity: { eid: 'call' }, call: { args } }
        let [said] = await run(call, null as unknown as Graph)
        return { text: String((said.content as { body: string }).body) }
      },
    ]),
  )

test('a missing domain gives door-specific connect and status commands', async () => {
  let { p } = opened([])
  let error = await assertRejects(
    () => tools(p).domain_status({ hostname: 'example.com' }),
    CallError,
  )
  assertEquals(error.commands?.map((c) => c.name), [
    'domain_connect',
    'domain_status',
  ])
  assert(error.message.includes('domain_connect'), error.message)
  let cli = renderCommands(
    error.message,
    error.commands,
    (c) => `yak ${c.name.replaceAll('_', ' ')}`,
  )
  assert(cli.includes('yak domain connect'), cli)
  assert(cli.includes('yak domain status'), cli)
})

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
    offers: fails,
    caught: (e) => void heard.push(e),
  })
  let { text } = await down.domain_status({})
  assert(text.includes('www.example.com'), text)
  let refused = await assertRejects(
    () => down.domain_attach({ hostname: 'www.example.org' }),
    CallError,
  )
  let search = await assertRejects(
    () => down.domain_search({ query: 'ada' }),
    CallError,
  )
  assertEquals(heard, [why, why, why])
  let said = text + refused.message + search.message
  assert(!said.includes('token refused'), said)
})

// What no answer about a bare name says: a record to add, or a word for one.
let RECORD = /\b(CNAME|TXT|MX|apex|flatten\w*|ALIAS|ANAME)\b|_dmarc/i

test('a bare name is asked for no record, only the nameserver switch', async () => {
  let wrote: Bundle[][] = []
  let { p, app } = opened([], wrote)
  let notNeeded = () => {
    throw new Error('provider setup before nameservers')
  }
  let t = tools({
    ...p,
    provision: notNeeded,
    mail: { ...p.mail, place: notNeeded, setUp: notNeeded },
  }, app)
  let said = [
    await t.domain_attach({ hostname: 'example.com' }),
    await t.domain_attach({ hostname: 'example.com' }),
    await t.domain_status({}),
  ]
  equal(wrote.length, 2)
  equal(wrote[0][0].entity.eid, wrote[1][0].entity.eid)
  assert(wrote.flat().every((b) => b.hostname && !b.mail_domain))
  for (let { text } of said) {
    assert(!RECORD.test(text), text)
    assert(text.includes('It is not live yet.'), text)
    assert(text.includes("domain_connect(hostname: 'example.com')"), text)
  }
})

test('a bare name sent on is told only of the nameserver switch', async () => {
  let bare = 'givengrace.org', www = 'www.givengrace.org'
  let at = { serves: 'space', stage: 'pending', mail: null }
  let { p } = opened([
    { ...at, eid: 'w', name: www, to: null },
    { ...at, eid: 'b', name: bare, to: www },
  ])
  let { text } = await tools(p).domain_status({ hostname: bare })
  assert(!RECORD.test(text), text)
  assert(!text.includes('domain_attach'), text)
  assert(text.includes(`domain_connect(hostname: '${bare}')`), text)
})

test('a bare name bought here is told of nothing to change', async () => {
  let row = { eid: 'b', name: 'example.com', serves: 'space', stage: 'pending' }
  let { p } = opened([{ ...row, to: null, mail: null }])
  let bought = () => Promise.resolve(true)
  let { text } = await tools({ ...p, bought }).domain_status({})
  assert(!/nameservers|domain_connect/.test(text), text)
})

test('a trashed bare name that only forwards comes back with its mail and no custom hostname', async () => {
  let at = { serves: 'space', stage: 'pending', mail: null, to: null }
  let bare = 'givengrace.org', www = 'www.givengrace.org'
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
  let { text } = await tools({
    ...p,
    provision: (host) => {
      provisioned.push(host)
      return Promise.resolve({ id: 'c' })
    },
    mail: {
      ...p.mail,
      setUp: () => {
        throw new Error('reset existing mail')
      },
    },
  }).domain_attach({ hostname: bare, to: www })
  equal(provisioned, [])
  equal(wrote.flat().map((b) => b.trashed), [null])
  assert(text.includes(`Mail is at mail.${bare}`), text)
  assert(!RECORD.test(text), text)
  assert(!/redirect|forward/i.test(text), text)
  assert(text.includes('still shows its current site'), text)
})

test('a name set to send visitors on says it does only once it is live', async () => {
  let at = { serves: 'space', mail: null }
  let to = 'www.example.com'
  let { p } = opened([
    { ...at, eid: 'w', name: to, to: null, stage: 'active' },
    { ...at, eid: 'b', name: 'example.com', to, stage: 'pending' },
  ])
  let status = async (stage: string) =>
    (await tools({
      ...p,
      bareType: () => Promise.resolve('ALIAS'),
      refresh: () =>
        Promise.resolve({ read: '', stage, records: [], held: true }),
    }).domain_status({ hostname: 'example.com' })).text
  let waiting = await status('pending')
  let live = await status('active')
  assert(waiting.includes(to) && live.includes(to), live)
  assert(/once \S+ is live/i.test(waiting), waiting)
  assert(!/once \S+ is live/i.test(live), live)
})

test('a live name sends nobody on until the name it goes to is live', async () => {
  let at = { serves: 'space', mail: null }
  let to = 'www.example.com'
  let { p } = opened([
    { ...at, eid: 'w', name: to, to: null, stage: 'pending' },
    { ...at, eid: 'b', name: 'example.com', to, stage: 'active' },
  ])
  let status = async (www: string) =>
    (await tools({
      ...p,
      refresh: (row) =>
        Promise.resolve({
          read: '',
          stage: row.name == to ? www : 'active',
          records: [],
        }),
    }).domain_status({ hostname: 'example.com' })).text
  let waiting = await status('pending')
  assert(
    waiting.includes(`Once ${to} is live, it sends every visitor`),
    waiting,
  )
  // Looked at, it is live, though its row still says it waits.
  let live = await status('active')
  assert(waiting.includes(to) && live.includes(to), live)
  assert(/once \S+ is live/i.test(waiting), waiting)
  assert(!/once \S+ is live/i.test(live), live)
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

// ada.com as it is before connecting: at Namecheap's nameservers, with mail.
let ada: Answer[] = [
  { name: 'ada.com', type: 2, data: 'dns1.registrar-servers.com.' },
  { name: 'ada.com', type: 15, data: '10 mx.fastmail.com.' },
  { name: 'ada.com', type: 16, data: '"v=spf1 include:fastmail.com ~all"' },
]

let w = cloud(ada)
let adaRows: Attached[] = []
let adaWrote: Bundle[][] = []
let site = opened(adaRows, adaWrote, w)
let listed = await tools(site.p).domain_connect({ hostname: 'www.Ada.com' })
let unasked = await tools(site.p).domain_status({ hostname: 'ada.com' })
let connect = await tools(site.p).domain_connect({
  hostname: 'www.Ada.com',
  confirmed: true,
})
let waiting = await tools(site.p).domain_status({ hostname: 'ada.com' })

test('the records found are listed first, and no nameserver is given until they are agreed to', () => {
  assert(listed.text.includes('mx.fastmail.com'), listed.text)
  assert(listed.text.includes('confirmed: true'), listed.text)
  for (let { text } of [listed, unasked]) {
    assert(!text.includes('ns.cloudflare.com'), text)
  }
  assert(!connect.text.includes('confirmed: true'), connect.text)
})

test('connecting says the registrar, the nameservers, and that email is kept', () => {
  let { text } = connect
  assert(text.includes('Registrar: Namecheap.'), text)
  assert(
    text.includes('  ada.ns.cloudflare.com\n  bob.ns.cloudflare.com'),
    text,
  )
  assert(text.includes('ada.com has email'), text)
  assert(text.includes('Email is off for ada.com'), text)
  assert(text.includes('send: true'), text)
  assert(!text.includes('DNSSEC'), text)
})

test('connecting copies the mail records, and keeps www serving with the bare name sent to it', () => {
  equal(
    w.held.get('ada.com')!.records.map((r) => `${r.type} ${r.name}`),
    ['MX ada.com', 'TXT ada.com'],
  )
  equal(
    adaRows.map((r) => [r.name, r.serves, r.to ?? null]),
    [['www.ada.com', 'space', null], ['ada.com', 'space', 'www.ada.com']],
  )
  equal(w.rows.length, 1)
  let { confirmed, ...claim } = w.rows[0].domain_zone as Record<string, unknown>
  equal(claim, {
    name: 'ada.com',
    space: 'space',
    records: w.held.get('ada.com')!.records,
  })
  equal(typeof confirmed, 'string')
  // Its own entity, so a hostname that goes leaves it saying whose zone it is.
  equal(adaRows.some((r) => r.eid == w.rows[0].entity.eid), false)
})

test('before the switch, status says it waits at the registrar and attaches nothing', () => {
  let { text } = waiting
  assert(
    text.includes('Namecheap'),
    text,
  )
  assert(text.includes('Seen now: dns1.registrar-servers.com'), text)
  assert(text.includes('… https://ada.com/ does not answer'), text)
  assert(text.includes('✓ all 2 mail records answer as before'), text)
  equal(w.did, [])
})

test('DNSSEC on is said first, and a second connect makes nothing twice', async () => {
  let world = cloud([...ada, { name: 'ada.com', type: 43, data: '1 13 2 ab' }])
  let rows: Attached[] = []
  let { p } = opened(rows, [], world)
  let first = await tools(p).domain_connect({ hostname: 'ada.com' })
  assert(first.text.includes('First, DNSSEC is on for ada.com'), first.text)
  await tools(p).domain_connect({ hostname: 'ada.com' })
  equal(rows.length, 2)
  equal(world.rows.length, 1)
  equal(world.held.get('ada.com')!.records.length, 2)
})

test('once the zone is active, status attaches both names and writes their records', async () => {
  let world = cloud(ada)
  let rows: Attached[] = []
  let { p } = opened(rows, [], world)
  await tools(p).domain_connect({ hostname: 'ada.com' })
  let zone = world.held.get('ada.com')!
  zone.active = true
  zone.records.push({ type: 'A', name: 'ada.com', content: '203.0.113.7' })
  world.answers = [
    { name: 'ada.com', type: 2, data: 'ada.ns.cloudflare.com.' },
    ...ada.slice(1),
  ]
  let finishing = await tools(p).domain_status({ hostname: 'ada.com' })
  assert(finishing.text.includes('We are finishing up'), finishing.text)
  equal(world.did, ['attach www.ada.com', 'attach ada.com'])
  equal(
    zone.records.map((r) => `${r.type} ${r.name}`).sort(),
    ['CNAME ada.com', 'CNAME www.ada.com', 'MX ada.com', 'TXT ada.com'],
  )
  world.up = new Set(['https://ada.com/', 'https://www.ada.com/'])
  let live = await tools(p).domain_status({ hostname: 'ada.com' })
  assert(live.text.includes('ada.com → ada. Live.'), live.text)
  assert(live.text.includes('✓ https://www.ada.com/ answers'), live.text)
  equal(world.did.length, 2)
  // A mail record that stopped answering is named.
  world.answers = world.answers.filter((a) => a.type != 15)
  let lost = await tools(p).domain_status({ hostname: 'ada.com' })
  assert(lost.text.includes('✗ 1 mail records no longer answer'), lost.text)
  assert(lost.text.includes('MX  ada.com  →  mx.fastmail.com'), lost.text)
})

test('a name below a domain, and one of ours, are refused', async () => {
  let { p } = opened([], [], cloud(ada))
  await assertRejects(
    () => tools(p).domain_connect({ hostname: 'shop.ada.com' }),
    CallError,
    'takes the whole domain',
  )
  await assertRejects(
    () => tools(p).domain_connect({ hostname: 'ada.yaks.app' }),
    CallError,
    'which is ours',
  )
})

test('detaching a connected domain trashes its domain_zone, and connecting again takes it up', async () => {
  let world = cloud(ada)
  let rows: Attached[] = []
  let { p } = opened(rows, [], world)
  await tools(p).domain_connect({ hostname: 'ada.com' })
  await tools(p).domain_detach({ hostname: 'ada.com' })
  equal(world.rows.map((b) => !!b.trashed), [true])
  equal(world.held.has('ada.com'), true)
  await tools(p).domain_connect({ hostname: 'ada.com' })
  equal(world.rows.map((b) => [b.domain_zone, !!b.trashed]), [
    [{
      name: 'ada.com',
      space: 'space',
      records: world.held.get('ada.com')!.records,
    }, false],
  ])
})
