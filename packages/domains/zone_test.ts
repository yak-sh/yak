import { equal, ok, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import type { Answer, Resolve } from './doh.ts'
import type { Rec } from './mod.ts'
import {
  connected,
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
  type ZonePorts,
} from './zone.ts'

let NUMBER: Record<string, number> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  DS: 43,
  CAA: 257,
}

// DNS holding `answers`, each at its name and of its type.
let dns = (...answers: Answer[]): Resolve => (name, type) =>
  Promise.resolve({
    Status: 0,
    Answer: answers.filter((a) => a.name == name && a.type == NUMBER[type]),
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
  })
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
  equal(stands(read), 'switch')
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
  let zones = (z?: Standing) =>
    ({ standing: () => Promise.resolve(z) }) as unknown as ZonePorts['zones']
  let named = { ...zone, registrar: 'Namecheap' }
  let waiting = await glanced(
    { resolve: dns(...ada), zones: zones(named) },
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
    { resolve: dns(...ada, signed), zones: zones(zone) },
    'ada.com',
  )
  equal(
    nextStep(locked, 'ada.com').split('\n\n')[1],
    'Sign in where ada.com was bought and turn DNSSEC off for ada.com. Left on, ada.com stops answering once its nameservers change.',
  )
  let none = await glanced({ resolve: dns(...ada), zones: zones() }, 'ada.com')
  equal(nextStep(none, 'ada.com'), 'Getting ada.com ready.')
  let done = await glanced(
    { resolve: dns(...ada), zones: zones({ ...zone, active: true }) },
    'ada.com',
    true,
  )
  equal(nextStep(done, 'ada.com'), 'Live.')
})

// A provider's account in memory, saying each thing it was asked to do, and a
// graph of plain bundles read by `domain_zone.name`.
let world = (
  resolve: Resolve,
  { scanned = [], held = false }: { scanned?: Rec[]; held?: boolean } = {},
) => {
  let zones = new Map<string, Standing & { records: Rec[] }>()
  let rows: Bundle[] = []
  let did: string[] = []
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
      read: (q) => {
        let name = /^\.domain_zone\.name="?(.*?)"?$/.exec(String(q))![1]
        return Promise.resolve(
          rows.filter((b) => (b.domain_zone as { name: string }).name == name),
        )
      },
      apply: (bundles) => Promise.resolve(void rows.push(...bundles)),
    },
  }
  return { p, zones, rows, did }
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
    stands: 'switch',
    nameservers: zone.nameservers,
    registrar: 'Namecheap',
    email: true,
    lacking: [],
  })
  equal(w.rows.map((b) => b.domain_zone), [{
    name: 'ada.com',
    space: 'space-a',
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

test('a domain another account holds is held, and gets no row', async () => {
  let { p, rows } = world(dns(...ada), { held: true })
  let got = await connected(p, { name: 'ada.com', space: 'space-a' })
  equal(got.stands, 'held')
  equal(rows, [])
})

test('a domain another space connected is refused', async () => {
  let refused = await connected(w.p, { name: 'ada.com', space: 'space-b' })
    .catch((e) => e)
  equal(refused instanceof CallError, true)
  equal(w.did, after)
})

// A connected domain kept with nobody looking: its zone as the provider has
// it, one hostname at the bare name, and what was told.
let keeping = (zone?: Standing, www: Partial<Served> = {}) => {
  let { p, rows, did } = world(dns(...ada))
  let told: string[] = []
  let notes: string[] = []
  rows.push({ entity: { eid: 'row' }, domain_zone: { name: 'ada.com' } })
  return {
    did,
    told,
    notes,
    rows,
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
  equal(k.rows.slice(1), cleared)
  ok(k.notes[0].includes('Nothing of that setup is left waiting'), k.notes[0])
})

// Set up before this zone was: asked to prove itself, or live from before
// anyone was asked.
test('a hostname set up before stays, and the note names it', async () => {
  for (let was of [{ verification: { value: 'proof' } }, { stage: 'active' }]) {
    let k = keeping({ ...zone, made: made(26) }, was)
    equal(await kept(k.p, about, now), 'removed')
    equal(k.rows.slice(1), [{ entity: { eid: 'row' }, domain_zone: null }])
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
  equal(k.rows.slice(1), cleared)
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
