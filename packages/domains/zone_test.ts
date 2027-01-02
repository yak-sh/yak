import { equal, ok, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { matcher } from '@yaks/match'
import { loadVocab } from '@yaks/vocab'
import { domainsDoc } from './vocab.ts'
import type { Answer, Resolve } from './doh.ts'
import type { Rec } from './mod.ts'
import {
  connected,
  Full,
  glanced,
  kept,
  lacking,
  nextStep,
  said,
  type Served,
  settled,
  type Standing,
  stands,
  surveyed,
  unzoned,
  type ZonePorts,
} from './zone.ts'

let NUMBER: Record<string, number> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
  DS: 43,
  CAA: 257,
}

// DNS holding `answers`, each at its name and of its type, an alias answering
// for every type.
let dns = (...answers: Answer[]): Resolve => (name, type) =>
  Promise.resolve({
    Status: 0,
    Answer: answers.filter((a) =>
      a.name == name && [NUMBER[type], NUMBER.CNAME].includes(a.type)
    ),
  })

// ada.com: a site at one host, mail at another, with SPF, DKIM and DMARC.
let ada: Answer[] = [
  { name: 'ada.com', type: 2, data: 'dns1.registrar-servers.com.' },
  { name: 'ada.com', type: 15, data: '10 in1-smtp.messagingengine.com.' },
  {
    name: 'ada.com',
    type: 16,
    data: '"v=spf1 include:spf.messagingengine.com ~all"',
  },
  { name: 'ada.com', type: 1, data: '203.0.113.7' },
  { name: 'www.ada.com', type: 5, data: 'sites.example.net.' },
  { name: '_dmarc.ada.com', type: 16, data: '"v=DMARC1; p=none"' },
  {
    name: 'google._domainkey.ada.com',
    type: 16,
    data: '"v=DKIM1; k=rsa; " "p=abc"',
  },
  { name: 's1._domainkey.ada.com', type: 5, data: 's1.domainkey.example.net.' },
]
let signed: Answer = { name: 'ada.com', type: 43, data: '2371 13 2 abcd' }

let mx: Rec = {
  type: 'MX',
  name: 'ada.com',
  content: 'in1-smtp.messagingengine.com',
  priority: 10,
}
let spf: Rec = {
  type: 'TXT',
  name: 'ada.com',
  content: '"v=spf1 include:spf.messagingengine.com ~all"',
}
let mail: Rec[] = [
  mx,
  spf,
  { type: 'TXT', name: '_dmarc.ada.com', content: '"v=DMARC1; p=none"' },
  {
    type: 'TXT',
    name: 'google._domainkey.ada.com',
    content: '"v=DKIM1; k=rsa; " "p=abc"',
  },
  {
    type: 'CNAME',
    name: 's1._domainkey.ada.com',
    content: 's1.domainkey.example.net',
  },
]

let survey = await surveyed(dns(...ada), 'Ada.com.')

test('a survey reads the mail, site and key records a domain answers', () => {
  equal(survey.email, true)
  equal(survey.dnssec, false)
  equal(lacking(survey.records, [], 'ada.com'), mail)
  equal(survey.records.some((r) => r.type == 'A' && r.name == 'ada.com'), true)
  equal(survey.records.some((r) => r.name == 'www.ada.com'), true)
})

test('a DS record at the registry says DNSSEC is on', async () => {
  equal((await surveyed(dns(...ada, signed), 'ada.com')).dnssec, true)
})

test('a domain with no mail servers has no email', async () => {
  equal(await surveyed(dns(), 'ada.com'), {
    records: [],
    email: false,
    dnssec: false,
    unread: [],
  })
})

let named = (records: Rec[]) =>
  records.map((r) => `${r.type} ${r.name} ${r.content}`)

test('a survey follows records to the names inside the domain they need', async () => {
  let { records } = await surveyed(
    dns(
      { name: 'ada.com', type: 15, data: '30 post.ada.com.' },
      { name: 'ada.com', type: 16, data: '"v=spf1 include:spf.ada.com ~all"' },
      { name: 'post.ada.com', type: 1, data: '203.0.113.9' },
      { name: 'spf.ada.com', type: 16, data: '"v=spf1 ip4:203.0.113.9 -all"' },
      {
        name: '_caldavs._tcp.ada.com',
        type: 33,
        data: '0 0 2080 dav.ada.com.',
      },
      { name: 'dav.ada.com', type: 5, data: 'box.ada.com.' },
      { name: 'box.ada.com', type: 1, data: '203.0.113.10' },
    ),
    'ada.com',
  )
  equal(named(records), [
    'MX ada.com post.ada.com',
    'TXT ada.com "v=spf1 include:spf.ada.com ~all"',
    'SRV _caldavs._tcp.ada.com 0 0 2080 dav.ada.com',
    'A post.ada.com 203.0.113.9',
    'TXT spf.ada.com "v=spf1 ip4:203.0.113.9 -all"',
    'CNAME dav.ada.com box.ada.com',
    'A box.ada.com 203.0.113.10',
  ])
})

test('a domain answering for any name keeps its wildcard, and only the names that differ', async () => {
  let held = dns(
    { name: 'ada.com', type: 15, data: '30 mx.ada.com.' },
    { name: 'mx.ada.com', type: 1, data: '203.0.113.9' },
  )
  let { records } = await surveyed(async (name, type) => {
    let reply = await held(name, type)
    return reply.Answer!.length || name == 'ada.com' || name == 'mx.ada.com'
      ? reply
      : { Status: 0, Answer: [{ name, type: 5, data: 'sites.example.net.' }] }
  }, 'ada.com')
  equal(named(records), [
    'MX ada.com mx.ada.com',
    'CNAME www.ada.com sites.example.net',
    'A mx.ada.com 203.0.113.9',
    'CNAME mail.ada.com sites.example.net',
    'CNAME *.ada.com sites.example.net',
  ])
})

test('a lookup DNS fails is said, never read as no record', async () => {
  let held = dns(...ada)
  let failing: Resolve = (name, type) =>
    name == '_dmarc.ada.com' ? Promise.resolve({ Status: 2 }) : held(name, type)
  let { p } = world(failing)
  equal(
    (await connected(p, { name: 'ada.com', space: 'space-a' })).unread,
    [{ type: 'TXT', name: '_dmarc.ada.com' }],
  )
})

test('the zone lacks what it does not hold, compared as DNS compares', () => {
  let held: Rec[] = [
    { ...mx, content: 'IN1-smtp.messagingengine.com.', priority: 20 },
    { ...spf, content: 'v=spf1 include:spf.messagingengine.com ~all' },
    {
      type: 'TXT',
      name: 'google._domainkey.ada.com',
      content: '"v=DKIM1; k=rsa; p=abc"',
    },
  ]
  equal(
    lacking(survey.records, held, 'ada.com').map((r) => r.name),
    ['_dmarc.ada.com', 's1._domainkey.ada.com'],
  )
})

let DAY = 86_400_000
let now = Date.parse('2026-12-22T00:00:00Z')
let zone: Standing = {
  id: 'z',
  active: false,
  nameservers: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
}
let read = {
  zone,
  live: ['dns1.registrar-servers.com'],
  lacking: [],
  dnssec: false,
  host: false,
}

test('where a connection stands follows what was read', () => {
  equal(stands({ ...read, zone: undefined }), 'prepare')
  equal(stands({ ...read, lacking: [mx] }), 'prepare')
  equal(stands({ ...read, zone: { held: true } }), 'held')
  equal(stands({ ...read, dnssec: true }), 'dnssec')
  equal(stands(read), 'confirm')
  equal(stands({ ...read, clearing: true, confirmed: true }), 'clearing')
  equal(stands({ ...read, confirmed: true }), 'switch')
  equal(stands({ ...read, lacking: [mx], confirmed: true }), 'switch')
  equal(stands({ ...read, live: ['Bob.ns.cloudflare.com.'] }), 'finishing')
  equal(stands({ ...read, zone: { ...zone, active: true } }), 'finishing')
  equal(
    stands({ ...read, zone: { ...zone, active: true }, host: true }),
    'live',
  )
})

test('a person reads where it stands in one plain sentence', () => {
  let about = { domain: 'ada.com', registrar: 'Namecheap' }
  equal(
    said('switch', about),
    'Waiting for the nameservers to change at Namecheap',
  )
  equal(
    said('switch', { domain: 'ada.com' }),
    'Waiting for the nameservers to change',
  )
  equal(said('live', about), 'Live')
})

test('a glance says where a domain stands and the one thing its owner does next', async () => {
  let claim: Record<string, unknown> = { confirmed: '2026-12-22T00:00:00Z' }
  let graph = {
    read: () =>
      Promise.resolve([{ entity: { eid: 'row' }, domain_zone: claim }]),
  }
  let zones = (z?: Standing) =>
    ({ standing: () => Promise.resolve(z) }) as unknown as ZonePorts['zones']
  let named = { ...zone, registrar: 'Namecheap' }
  let waiting = await glanced(
    { resolve: dns(...ada), zones: zones(named), graph },
    'Ada.com.',
  )
  equal(waiting, {
    stands: 'switch',
    said: 'Waiting for the nameservers to change at Namecheap.',
    nameservers: zone.nameservers,
    registrar: 'Namecheap',
    email: true,
  })
  let step = nextStep(waiting, 'ada.com')
  equal(
    step,
    [
      'Waiting for the nameservers to change at Namecheap.',
      'Sign in to Namecheap and replace every nameserver ada.com has with these two.',
      '- `ada.ns.cloudflare.com`\n- `bob.ns.cloudflare.com`',
      'ada.com’s email keeps working. Its mail records were copied first.',
      'The change is usually seen within minutes and can take a day.',
    ].join('\n\n'),
  )
  equal(/apex|CNAME|flatten|ALIAS/i.test(step), false)
  let locked = await glanced(
    { resolve: dns(...ada, signed), zones: zones(zone), graph },
    'ada.com',
  )
  equal(
    nextStep(locked, 'ada.com').split('\n\n')[1],
    'Sign in where ada.com was bought and turn DNSSEC off for ada.com. Left on, ada.com stops answering once its nameservers change.',
  )
  let none = await glanced(
    { resolve: dns(...ada), zones: zones(), graph },
    'ada.com',
  )
  equal(nextStep(none, 'ada.com'), 'Getting ada.com ready.')
  let done = await glanced(
    { resolve: dns(...ada), zones: zones({ ...zone, active: true }), graph },
    'ada.com',
    true,
  )
  equal(nextStep(done, 'ada.com'), 'Live.')
  claim = {}
  let unasked = await glanced(
    { resolve: dns(...ada), zones: zones(zone), graph },
    'ada.com',
  )
  equal(unasked.stands, 'confirm')
  equal(nextStep(unasked, 'ada.com').includes('ns.cloudflare'), false)
})

// The directory's words a connected domain is kept in, and the trash.
let vocab = loadVocab([
  domainsDoc,
  {
    $defs: {
      trashed: { component: true, type: 'object' },
      hostname: {
        component: true,
        type: 'object',
        properties: { name: { type: 'string' } },
      },
    },
  },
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

// A provider's account in memory, saying each thing it was asked to do, and a
// graph of plain bundles.
let world = (
  resolve: Resolve,
  { scanned = [], held = false }: { scanned?: Rec[]; held?: boolean } = {},
) => {
  let zones = new Map<string, Standing & { records: Rec[] }>()
  let rows: Bundle[] = []
  let did: string[] = []
  let wrote: Bundle[] = []
  let p: ZonePorts = {
    resolve,
    zones: {
      standing: (name) => Promise.resolve(zones.get(name)),
      make: (name) => {
        did.push(`make ${name}`)
        if (held) return Promise.resolve({ held: true })
        let made = { ...zone, id: name, registrar: 'Namecheap', records: [] }
        zones.set(name, made)
        return Promise.resolve(made)
      },
      remove: (id) => Promise.resolve(void did.push(`remove ${id}`)),
      scan: (id) => {
        did.push(`scan ${id}`)
        zones.get(id)!.records.push(...scanned)
        return Promise.resolve()
      },
      list: (id) => Promise.resolve([...zones.get(id)!.records]),
      write: (id, records) => {
        did.push(`write ${records.map((r) => r.name).join(' ')}`)
        zones.get(id)!.records.push(...records)
        return Promise.resolve()
      },
      unwrite: (id, records) => {
        did.push(
          `unwrite ${records.map((r) => `${r.type} ${r.name}`).join(' ')}`,
        )
        let z = zones.get(id)!
        z.records = z.records.filter((r) => !records.includes(r))
        return Promise.resolve()
      },
    },
    graph: {
      read: (q) => Promise.resolve(matcher(q, vocab)(rows)),
      apply: (bundles) => {
        wrote.push(...bundles)
        return Promise.resolve(patched(rows, bundles))
      },
    },
  }
  return { p, zones, rows, did, wrote }
}

let w = world(dns(...ada), { scanned: [mx] })
let first = await connected(w.p, { name: 'ada.com', space: 'space-a' })
let after = [...w.did]
let again = await connected(w.p, { name: 'ada.com', space: 'space-a' })

test('a domain with mail at another host keeps its MX, SPF and DKIM', () => {
  equal(lacking(mail, w.zones.get('ada.com')!.records, 'ada.com'), [])
})

test('the zone holds the old site until ours can take its place', () => {
  equal(
    w.zones.get('ada.com')!.records
      .filter((r) => ['ada.com', 'www.ada.com'].includes(r.name))
      .filter((r) => ['A', 'CNAME'].includes(r.type))
      .map((r) => `${r.type} ${r.name} ${r.content} ${r.proxied}`),
    [
      'A ada.com 203.0.113.7 false',
      'CNAME www.ada.com sites.example.net false',
    ],
  )
})

test('preparing makes the zone, scans and writes what it lacks', () => {
  equal(after, [
    'make ada.com',
    'scan ada.com',
    'write ada.com _dmarc.ada.com google._domainkey.ada.com s1._domainkey.ada.com ada.com www.ada.com',
  ])
  equal(first, {
    stands: 'confirm',
    nameservers: zone.nameservers,
    registrar: 'Namecheap',
    email: true,
    lacking: [],
    records: w.zones.get('ada.com')!.records,
    confirmed: false,
  })
  equal(w.rows.map((b) => b.domain_zone), [{
    name: 'ada.com',
    space: 'space-a',
    records: w.zones.get('ada.com')!.records,
  }])
})

test('a rerun makes and writes nothing', () => {
  equal(w.did, after)
  equal(w.rows.length, 1)
  equal(again, first)
})

test('DNSSEC on is answered before the switch', async () => {
  let { p } = world(dns(...ada, signed))
  equal(
    (await connected(p, { name: 'ada.com', space: 'space-a' })).stands,
    'dnssec',
  )
})

test('the switch waits for the records to be gone over, which a first call only lists', async () => {
  let { p } = world(dns(...ada))
  let asked = { name: 'ada.com', space: 'space-a', confirmed: true }
  let first = await connected(p, asked)
  equal([first.stands, first.confirmed], ['confirm', false])
  equal(lacking(mail, first.records, 'ada.com'), [])
  equal((await connected(p, asked)).stands, 'switch')
  equal(
    (await connected(p, { name: 'ada.com', space: 'space-a' })).stands,
    'switch',
  )
})

test('a zone made again has its records gone over again', async () => {
  let { p, zones } = world(dns(...ada))
  let asked = { name: 'ada.com', space: 'space-a' }
  await connected(p, asked)
  equal((await connected(p, { ...asked, confirmed: true })).stands, 'switch')
  zones.delete('ada.com')
  // Agreeing in the call that makes it is agreeing to what nobody was shown.
  let again = await connected(p, { ...asked, confirmed: true })
  equal([again.stands, again.confirmed], ['confirm', false])
  equal((await connected(p, asked)).stands, 'confirm')
  equal((await connected(p, { ...asked, confirmed: true })).stands, 'switch')
})

test('the switch waits a day after DNSSEC is seen off, and a failed lookup is not off', async () => {
  let ds: 'on' | 'off' | 'failing' = 'on'
  let { p, rows } = world((name, type) =>
    type == 'DS' && ds == 'failing'
      ? Promise.resolve({ Status: 2 })
      : dns(...ada, ...ds == 'on' ? [signed] : [])(name, type)
  )
  let run = async () => {
    let c = await connected(p, {
      name: 'ada.com',
      space: 'space-a',
      confirmed: true,
    })
    return [c.stands, !!c.until]
  }
  await run()
  equal(await run(), ['dnssec', false])
  ds = 'failing'
  equal(await run(), ['clearing', false])
  ds = 'off'
  equal(await run(), ['clearing', true])
  let claim = rows[0].domain_zone as { unsigned: string }
  claim.unsigned = new Date(Date.now() - DAY - 1000).toISOString()
  equal(await run(), ['switch', false])
  ds = 'on'
  equal(await run(), ['dnssec', false])
  ds = 'off'
  equal(await run(), ['clearing', true])
})

test('DNSSEC gone off is noticed with nobody looking', async () => {
  let k = keeping({ ...zone, made: made(2) })
  let row = { ...about, signed: made(1) }
  k.rows[0].domain_zone = { name: 'ada.com', signed: row.signed }
  let kept_ = () => k.rows[0].domain_zone as { unsigned?: string }
  let on = { ...k.p, resolve: dns(...ada, signed) }
  equal(await kept(on, row, now), 'waiting')
  equal(kept_().unsigned, undefined)
  equal(await kept(k.p, row, now), 'waiting')
  equal(!!kept_().unsigned, true)
})

test('a domain another account holds is held, and gets no row', async () => {
  let { p, rows } = world(dns(...ada), { held: true })
  let got = await connected(p, { name: 'ada.com', space: 'space-a' })
  equal(got.stands, 'held')
  equal(rows.filter((b) => b.domain_zone), [])
})

test('a domain another space connected is refused', async () => {
  let refused = await connected(w.p, { name: 'ada.com', space: 'space-b' })
    .catch((e) => e)
  equal(refused instanceof CallError, true)
  equal(w.did, after)
})

test('a zone no row names is refused and left alone', async () => {
  let { p, zones, rows, did } = world(dns(...ada))
  zones.set('ada.com', { ...zone, id: 'theirs', records: [] })
  let refused = await connected(p, { name: 'ada.com', space: 'space-a' })
    .catch((e) => e)
  equal(refused instanceof CallError, true)
  equal([did, rows], [[], []])
})

test('a zone is taken up by the space that bought its domain, once the registry holds it', async () => {
  let { p, zones, rows } = world(dns(...ada))
  zones.set('ada.com', { ...zone, id: 'ada.com', records: [] })
  rows.push({
    entity: { eid: 'order' },
    domain_order: { name: 'ada.com', space: 'space-a' },
  })
  let asked = { name: 'ada.com', space: 'space-a' }
  let early = await connected(p, asked).catch((e) => e)
  equal(early instanceof CallError, true)
  await p.graph.apply([{ entity: { eid: 'order' }, domain_registered: {} }])
  equal((await connected(p, asked)).lacking, [])
})

test('a connect cut off once its zone was made finishes when run again', async () => {
  let { p, zones } = world(dns(...ada))
  let cut = async (name: string) => {
    await p.zones.make(name)
    throw new Error('cut off')
  }
  let asked = { name: 'ada.com', space: 'space-a' }
  await connected({ ...p, zones: { ...p.zones, make: cut } }, asked)
    .catch(() => {})
  equal((await connected(p, asked)).lacking, [])
  equal(lacking(mail, zones.get('ada.com')!.records, 'ada.com'), [])
})

test('a connect that gets no zone leaves no row', async () => {
  let { p, rows } = world(dns(...ada))
  let make = () => Promise.reject(new Full('the account takes no more'))
  await connected({ ...p, zones: { ...p.zones, make } }, {
    name: 'ada.com',
    space: 'space-a',
  }).catch(() => {})
  equal(rows.filter((b) => b.domain_zone), [])
})

// A connected domain kept with nobody looking: its zone as the provider has
// it, one hostname at the bare name, and what was told.
let keeping = (zone?: Standing, www: Partial<Served> = {}) => {
  let { p, rows, did, wrote } = world(dns(...ada))
  let told: string[] = []
  let notes: string[] = []
  rows.push({ entity: { eid: 'row' }, domain_zone: { name: 'ada.com' } })
  return {
    did,
    told,
    notes,
    rows,
    wrote,
    p: {
      ...p,
      zones: {
        ...p.zones,
        standing: () => Promise.resolve(zone),
        list: () => Promise.resolve([]),
        unwrite: (_id: string, records: Rec[]) =>
          Promise.resolve(
            void did.push(`unwrite ${records.map((r) => r.name).join(' ')}`),
          ),
        write: (_id: string, records: Rec[]) =>
          Promise.resolve(
            void did.push(`write ${records.map((r) => r.name).join(' ')}`),
          ),
      },
      origin: 'origin.saas.yaks.app',
      hosts: () =>
        Promise.resolve([
          { eid: 'row', name: 'ada.com', serves: 'app', stage: 'pending' },
          {
            eid: 'www',
            name: 'www.ada.com',
            serves: 'app',
            stage: 'pending',
            ...www,
          },
        ]),
      attach: (name: string) =>
        Promise.resolve([
          { type: 'CNAME', name, content: 'origin.saas.yaks.app' },
        ]),
      hold: () => Promise.resolve({ records: [], ready: true }),
      answers: () => Promise.resolve(false),
      sends: () => Promise.resolve(null),
      tell: (space: string, note: { subject: string; body: string }) => {
        notes.push(note.body)
        return Promise.resolve(void told.push(`${space}: ${note.subject}`))
      },
    },
  }
}
let about = { eid: 'row', name: 'ada.com', space: 'space-a' }
let made = (days: number) => new Date(now - days * DAY).toISOString()

// The hostnames `connected`'s caller wrote go with the setup: nobody proved
// them or was asked to.
let cleared = ['row', 'www'].map((eid) => ({ entity: { eid }, tombstone: {} }))

test('a zone pending 25 days is removed with its hostnames, and the owners told', async () => {
  let k = keeping({ ...zone, made: made(26) })
  equal(await kept(k.p, about, now), 'removed')
  equal(k.did, ['remove z'])
  equal(k.told, ['space-a: ada.com was not connected'])
  equal(k.wrote, cleared)
  ok(k.notes[0].includes('Nothing of that setup is left waiting'), k.notes[0])
})

// Set up before this zone was: asked to prove itself, or live from before
// anyone was asked.
test('a hostname set up before stays, and the note names it', async () => {
  for (let was of [{ verification: { value: 'proof' } }, { stage: 'active' }]) {
    let k = keeping({ ...zone, made: made(26) }, was)
    equal(await kept(k.p, about, now), 'removed')
    equal(k.wrote, [{ entity: { eid: 'row' }, domain_zone: null }])
    ok(
      k.notes[0].includes('ada.com and www.ada.com are still on your Domains'),
      k.notes[0],
    )
  }
})

test('a zone that was live and moved away is left, however old', async () => {
  let k = keeping({ ...zone, activated: true, made: made(40) })
  equal(await kept(k.p, about, now), 'waiting')
  equal([k.did, k.told], [[], []])
})

test('a zone the provider dropped is not called one never switched', async () => {
  let k = keeping()
  equal(await kept(k.p, about, now), 'removed')
  equal(k.did, [])
  equal(k.told, ['space-a: ada.com is no longer connected'])
  equal(k.wrote, cleared)
})

test('a zone the domain already names is not removed under it', async () => {
  let k = keeping({ ...zone, made: made(26) })
  let resolve = dns({
    name: 'ada.com',
    type: 2,
    data: 'ada.ns.cloudflare.com.',
  })
  equal(await kept({ ...k.p, resolve }, about, now), 'waiting')
  equal([k.did, k.told], [[], []])
})

test('a zone is not removed where DNS does not say who has it', async () => {
  let k = keeping({ ...zone, made: made(26) })
  let resolve: Resolve = () => Promise.resolve({ Status: 2 })
  equal(await kept({ ...k.p, resolve }, about, now), 'waiting')
  equal([k.did, k.told], [[], []])
})

test('a domain_zone just written is left for its zone to be made', async () => {
  let k = keeping()
  let since = new Date(now - 60_000).toISOString()
  equal(await kept(k.p, { ...about, since }, now), 'waiting')
  equal([k.did, k.told], [[], []])
})

test('a space that holds no name of the domain is not told of its zone', async () => {
  let k = keeping({ ...zone, made: made(26) })
  let p = { ...k.p, hosts: () => Promise.resolve([]) }
  equal(await kept(p, about, now), 'removed')
  equal([k.did, k.told], [['remove z'], []])
})

test('a detached domain keeps its row only as long as its zone', async () => {
  let detached = { ...about, trashed: true }
  let held = keeping({ ...zone, active: true })
  equal(await kept(held.p, detached, now), 'waiting')
  equal([held.did, held.rows.length], [[], 1])
  let gone = keeping()
  let p = { ...gone.p, hosts: () => Promise.resolve([]) }
  equal(await kept(p, detached, now), 'removed')
  equal([gone.rows, gone.told], [[{ entity: { eid: 'row' } }], []])
})

test('a zone still inside its 25 days is left waiting', async () => {
  let k = keeping({ ...zone, made: made(24) })
  equal(await kept(k.p, about, now), 'waiting')
  equal([k.did, k.told], [[], []])
})

test('an active zone has its site written with nobody looking', async () => {
  let k = keeping({ ...zone, active: true, made: made(40) })
  equal(await kept(k.p, about, now), 'settled')
  equal(k.did, ['write ada.com', 'write www.ada.com'])
  equal(k.told, [])
})

// The switch, step by step, for a domain whose old host sends www to the bare
// name and has www as an alias of it. What a visitor to a name gets is read off
// the zone: the old site, ours, a certificate error, or nothing.
let switching = async () => {
  let origin = 'origin.saas.yaks.app'
  let certified = new Set<string>()
  let held: Rec[] = [
    { type: 'A', name: 'ada.com', content: '203.0.113.7' },
    { type: 'CNAME', name: 'www.ada.com', content: 'ada.com' },
  ]
  let gets = (name: string, asked = name): string => {
    let at = held.find((r) => r.name == name && ['A', 'CNAME'].includes(r.type))
    if (!at) return 'nothing'
    if (at.type == 'A') return 'old'
    if (at.content != origin) return gets(at.content, asked)
    return certified.has(asked) ? 'ours' : 'certificate error'
  }
  let steps: string[] = []
  let look = () => steps.push(`${gets('ada.com')} | ${gets('www.ada.com')}`)
  let k = keeping({ ...zone, active: true }, { to: 'ada.com' })
  let p = {
    ...k.p,
    zones: {
      ...k.p.zones,
      unwrite: (_id: string, gone: Rec[]) => {
        held = held.filter((r) => !gone.includes(r))
        return Promise.resolve()
      },
      // Each site record written is a step a visitor can see.
      write: (_id: string, records: Rec[]) => {
        for (let r of records) {
          held.push(r)
          if (r.content == origin) look()
        }
        return Promise.resolve()
      },
    },
    attach: (name: string, _: unknown, __: unknown, showing: boolean) =>
      Promise.resolve(
        !showing || certified.has(name)
          ? [{ type: 'CNAME', name, content: origin }]
          : [{ type: 'TXT', name: `_acme-challenge.${name}`, content: 'x' }],
      ),
  }
  let run = () =>
    settled(p, { name: 'ada.com', space: 'space-a' }, zone, [...held])
  let placed: boolean[] = []
  for (let name of [undefined, 'ada.com', 'www.ada.com']) {
    if (name) certified.add(name)
    placed.push(await run())
    look()
  }
  return { placed, steps }
}
let walked = await switching()

test('neither name leaves the old site until both have certificates', () => {
  equal(walked.placed, [false, false, true])
  equal(walked.steps.slice(0, 2), ['old | old', 'old | old'])
})

test('the name that serves moves first, and no step shows an error', () => {
  // www is an alias of the bare name, so it follows it until its own record.
  equal(walked.steps.slice(2), ['ours | ours', 'ours | ours', 'ours | ours'])
})

// The same domain with nothing at either name: there is no old site to keep up,
// so both are written at once, with no certificate waited for.
let bare = async () => {
  let k = keeping({ ...zone, active: true }, { to: 'ada.com' })
  let asked: boolean[] = []
  let written: string[] = []
  let placed = await settled(
    {
      ...k.p,
      zones: {
        ...k.p.zones,
        write: (_id: string, records: Rec[]) =>
          Promise.resolve(void written.push(...records.map((r) => r.name))),
      },
      attach: (name, _, __, showing) => {
        asked.push(showing)
        return Promise.resolve([
          { type: 'CNAME', name, content: 'origin.saas.yaks.app' },
        ])
      },
    },
    { name: 'ada.com', space: 'space-a' },
    zone,
    [],
  )
  return { placed, asked, written }
}
let fresh = await bare()

test('a domain that shows nothing moves at once', () => {
  equal(fresh, {
    placed: true,
    asked: [false, false],
    written: ['ada.com', 'www.ada.com'],
  })
})

// The bare name is sent on by another host, at a provider that says where.
let redirected = async () => {
  let origin = 'origin.saas.yaks.app'
  let k = keeping({ ...zone, active: true }, { name: 'www.ada.com' })
  let held: Rec[] = [
    { type: 'A', name: 'ada.com', content: '203.0.113.7' },
    mx,
    { type: 'CNAME', name: 'www.ada.com', content: 'ada.com' },
  ]
  let certified = false
  let attached: string[] = []
  let p = {
    ...k.p,
    hosts: () =>
      Promise.resolve([
        { eid: 'row', name: 'ada.com', serves: 'app', to: 'www.ada.com' },
        { eid: 'www', name: 'www.ada.com', serves: 'app' },
      ]),
    zones: {
      ...k.p.zones,
      redirects: () => Promise.resolve(['198.51.100.9', '2001:db8::9']),
      write: (_: string, records: Rec[]) =>
        Promise.resolve(void held.push(...records)),
      unwrite: (_: string, gone: Rec[]) =>
        Promise.resolve(void (held = held.filter((r) => !gone.includes(r)))),
    },
    attach: (name: string) => {
      attached.push(name)
      return Promise.resolve(
        certified ? [{ type: 'CNAME', name, content: origin }] : [],
      )
    },
  }
  let run = () =>
    settled(p, { name: 'ada.com', space: 'space-a' }, zone, [...held])
  let before = await run()
  let kept = held.length
  certified = true
  let after = await run()
  let asked = attached.length
  let again = await run()
  return { before, kept, after, again, held, attached, asked }
}
let onward = await redirected()

test('a bare name another host sends on is pointed there once www is ready, beside its mail', () => {
  equal([onward.before, onward.kept, onward.after], [false, 3, true])
  equal(onward.held.map((r) => `${r.type} ${r.name} ${r.content}`), [
    'MX ada.com in1-smtp.messagingengine.com',
    'CNAME www.ada.com origin.saas.yaks.app',
    'A ada.com 198.51.100.9',
    'AAAA ada.com 2001:db8::9',
  ])
  equal(new Set(onward.attached), new Set(['www.ada.com']))
  equal([onward.again, onward.attached.length], [true, onward.asked])
})

test('a bare name is pointed nowhere until the host that sends it on has its certificate', async () => {
  let k = keeping({ ...zone, active: true })
  let proof = {
    type: 'CNAME',
    name: '_acme-challenge.ada.com',
    content: 'p.test',
  }
  for (
    let old of [[], [{ type: 'A', name: 'ada.com', content: '203.0.113.7' }]]
  ) {
    let held: Rec[] = [...old]
    let ready = false
    let p = {
      ...k.p,
      hosts: () =>
        Promise.resolve([
          { eid: 'row', name: 'ada.com', serves: 'app', to: 'www.ada.com' },
          { eid: 'www', name: 'www.ada.com', serves: 'app' },
        ]),
      hold: () => Promise.resolve({ records: [proof], ready }),
      answers: () => Promise.resolve(true),
      zones: {
        ...k.p.zones,
        redirects: () => Promise.resolve(['198.51.100.9']),
        write: (_: string, records: Rec[]) =>
          Promise.resolve(void held.push(...records)),
        unwrite: (_: string, gone: Rec[]) =>
          Promise.resolve(void (held = held.filter((r) => !gone.includes(r)))),
      },
    }
    let run = () =>
      settled(p, { name: 'ada.com', space: 'space-a' }, zone, [...held])
    let bare = () =>
      held.filter((r) => r.name == 'ada.com').map((r) => r.content)
    equal([await run(), bare()], [false, old.map((r) => r.content)])
    equal(held.includes(proof), true)
    ready = true
    await run()
    equal([await run(), bare()], [true, ['198.51.100.9']])
  }
})

test('an old site at the bare name stays until www, just written, answers', async () => {
  let k = keeping({ ...zone, active: true })
  let held: Rec[] = [{ type: 'A', name: 'ada.com', content: '203.0.113.7' }]
  let up = false
  let p = {
    ...k.p,
    hosts: () =>
      Promise.resolve([
        { eid: 'row', name: 'ada.com', serves: 'app', to: 'www.ada.com' },
        { eid: 'www', name: 'www.ada.com', serves: 'app' },
      ]),
    answers: () => Promise.resolve(up),
    zones: {
      ...k.p.zones,
      redirects: () => Promise.resolve(['198.51.100.9']),
      write: (_: string, records: Rec[]) =>
        Promise.resolve(void held.push(...records)),
      unwrite: (_: string, gone: Rec[]) =>
        Promise.resolve(void (held = held.filter((r) => !gone.includes(r)))),
    },
  }
  let bare = () => held.find((r) => r.name == 'ada.com')!.content
  let run = async () => [
    await settled(p, { name: 'ada.com', space: 'space-a' }, zone, [...held]),
    bare(),
  ]
  equal(await run(), [false, '203.0.113.7'])
  equal(await run(), [false, '203.0.113.7'])
  up = true
  equal(await run(), [true, '198.51.100.9'])
})

test('a domain once seen switched is never put away as one that was not', async () => {
  let k = keeping({ ...zone, made: made(40) })
  let switched = made(30)
  equal(await kept(k.p, { ...about, switched }, now), 'waiting')
  equal([k.did, k.told], [[], []])
})

// Only the bare name has a site: www has nothing to keep up.
let half = async () => {
  let k = keeping({ ...zone, active: true }, { to: 'ada.com' })
  let written: string[] = []
  let placed = await settled(
    {
      ...k.p,
      zones: {
        ...k.p.zones,
        write: (_id: string, records: Rec[]) =>
          Promise.resolve(
            void written.push(...records.map((r) => `${r.type} ${r.name}`)),
          ),
      },
      attach: (name, _, __, showing) =>
        Promise.resolve([
          showing
            ? { type: 'TXT', name: `_acme-challenge.${name}`, content: 'x' }
            : { type: 'CNAME', name, content: 'origin.saas.yaks.app' },
        ]),
    },
    { name: 'ada.com', space: 'space-a' },
    zone,
    [{ type: 'A', name: 'ada.com', content: '203.0.113.7' }],
  )
  return { placed, written }
}
let halved = await half()

test('a name that shows nothing moves while the other waits', () => {
  equal(halved, {
    placed: false,
    written: ['TXT _acme-challenge.ada.com', 'CNAME www.ada.com'],
  })
})

// `name` released from a connected ada.com while `others` are still held.
let releasing = async (name: string, ...others: string[]) => {
  let k = world(dns(...ada))
  await connected(k.p, { name: 'ada.com', space: 'space-a' })
  let site = { type: 'CNAME', name, content: 'origin.saas.yaks.app' }
  k.zones.get('ada.com')!.records.push(site)
  k.rows.push(...[name, ...others].map((name) => ({
    entity: { eid: name },
    hostname: { name },
  })))
  k.did.length = 0
  let got = await unzoned(k.p, { name, space: 'space-a', records: [site] })
  return { got, did: k.did, zoned: k.rows.some((b) => b.domain_zone) }
}

test('a released name takes only its own records while another uses the zone', async () => {
  for (let other of ['www.ada.com', 'shop.ada.com']) {
    equal(await releasing('ada.com', other), {
      got: { domain: 'ada.com', gone: false },
      did: ['unwrite CNAME ada.com'],
      zoned: true,
    })
  }
})

test('the last name released takes the zone, whichever name it is', async () => {
  for (let name of ['ada.com', 'www.ada.com']) {
    equal(await releasing(name, 'nevada.com'), {
      got: { domain: 'ada.com', gone: true },
      did: ['remove ada.com'],
      zoned: false,
    })
  }
})
