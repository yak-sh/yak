import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph/mint'
import type { Answer, Reply, Resolve } from './doh.ts'
import { dnsHostOf } from './dns-hosts.ts'
import {
  directionsOf,
  FINISHING,
  lined,
  lookedUp,
  mailChoices,
  onlyForwards,
  planned,
  purposeOf,
  reading,
  setupOf,
  target,
  waitingOn,
} from './setup.ts'

test('each record says what it is for, in one plain sentence', () => {
  equal(
    purposeOf('yaks.app', 'www.ada.com', 'CNAME'),
    'Makes www.ada.com show your yaks.app site.',
  )
  equal(
    purposeOf('yaks.app', 'ada.com', 'CNAME'),
    'Makes ada.com show your yaks.app site.',
  )
  equal(
    purposeOf('yaks.app', 'www.ada.com', 'TXT'),
    'Lets yaks.app confirm that you control www.ada.com.',
  )
})

// DNS holding `answers`, each at its name.
let dns = (...answers: Answer[]): Resolve => (name) =>
  Promise.resolve({
    Status: 0,
    Answer: answers.filter((a) => a.name == name),
  })

let site = {
  type: 'CNAME',
  name: 'www.ada.com',
  value: 'origin.saas.yaks.app',
}

let lines = async (resolve: Resolve, ...records: (typeof site)[]) =>
  (await lined(records, 'yaks.app', 'www.ada.com', resolve))
    .map((r) => r.purpose)

let adds = 'Makes www.ada.com show your yaks.app site.'

test('a name already pointing elsewhere is changed, naming where it points', async () => {
  equal(
    await lines(dns({ name: site.name, type: 5, data: 'ada.com.' }), site),
    [
      'Change the record for www.ada.com from ada.com to origin.saas.yaks.app.',
    ],
  )
})

test('a name holding nothing, or the value asked, gets the record added', async () => {
  equal(await lines(dns(), site), [adds])
  equal(
    await lines(
      dns({ name: site.name, type: 5, data: 'Origin.saas.yaks.app.' }),
      site,
    ),
    [adds],
  )
})

test('a TXT goes beside the TXT its name already holds', async () => {
  let name = '_check.www.ada.com'
  equal(
    await lines(dns({ name, type: 16, data: '"old"' }), {
      type: 'TXT',
      name,
      value: 'new',
    }),
    ['Lets yaks.app confirm that you control www.ada.com.'],
  )
})

// The fakes are the live DNS answers read by curl on 2026-12-22, from
// Cloudflare's address. No network and no process: each lookup is a table.
let answer = (name: string, type: number, data: string): Answer => ({
  name,
  type,
  data,
})

let fake = (table: Record<string, Reply>): Resolve => (name, type) =>
  Promise.resolve(table[`${name} ${type}`] ?? { Status: 0 })

let LOVEDFIRST = fake({
  'lovedfirst.org NS': {
    Status: 0,
    Answer: [
      answer('lovedfirst.org', 2, 'dns1.namecheaphosting.com.'),
      answer('lovedfirst.org', 2, 'dns2.namecheaphosting.com.'),
    ],
  },
  'lovedfirst.org MX': {
    Status: 0,
    Answer: [
      answer('lovedfirst.org', 15, '5 mx1-hosting.jellyfish.systems.'),
      answer('lovedfirst.org', 15, '10 mx2-hosting.jellyfish.systems.'),
      answer('lovedfirst.org', 15, '20 mx3-hosting.jellyfish.systems.'),
    ],
  },
})

// What DNS answers for the names a setup asks: www holds a CNAME to the bare
// name, which is what made the bare name's CNAME route through it.
let LOVEDFIRST_ANSWERS: Record<string, Answer[]> = {
  'www.lovedfirst.org': [
    answer('www.lovedfirst.org', 5, 'lovedfirst.org.'),
    answer('lovedfirst.org.', 1, '68.65.122.103'),
  ],
  'www.lovedfirst.org.lovedfirst.org': [],
}

let CLOUDFLARE_NS = fake({
  'ada.com NS': {
    Status: 0,
    Answer: [answer('ada.com', 2, 'ada.ns.cloudflare.com.')],
  },
})

let TOKEN = target(mint())

test('a typed domain is looked up in its zone: its provider, and whether it takes mail', async () => {
  let found = await lookedUp(LOVEDFIRST, 'lovedfirst.org')
  equal(found.domain, 'lovedfirst.org')
  equal(found.zone, 'lovedfirst.org')
  equal(found.host?.name, 'namecheap-hosting')
  equal(found.email, true)
})

test('a name below a domain is looked up in the domain it is in', async () => {
  let found = await lookedUp(LOVEDFIRST, 'www.lovedfirst.org')
  equal([found.domain, found.zone, found.email], [
    'lovedfirst.org',
    'lovedfirst.org',
    true,
  ])
})

test('a domain with no MX and Cloudflare nameservers has no mail and a Cloudflare provider', async () => {
  let found = await lookedUp(CLOUDFLARE_NS, 'ada.com')
  equal(found.host?.name, 'cloudflare')
  equal(found.email, false)
})

test('a bare domain attaches www, and the bare name to it; a name below attaches only itself', () => {
  equal(
    planned('lovedfirst.org', {
      domain: 'lovedfirst.org',
      zone: 'lovedfirst.org',
      email: true,
    }),
    [
      { name: 'www.lovedfirst.org' },
      { name: 'lovedfirst.org', to: 'www.lovedfirst.org' },
    ],
  )
  equal(
    planned('shop.ada.com', {
      domain: 'ada.com',
      zone: 'ada.com',
      email: false,
    }),
    [{ name: 'shop.ada.com' }],
  )
})

test('a domain that takes mail keeps it at mail.<domain>; one with none is offered the bare domain first', async () => {
  let found = await lookedUp(LOVEDFIRST, 'lovedfirst.org')
  equal(mailChoices(found), [
    {
      at: 'mail.lovedfirst.org',
      recommended: true,
      note: 'Email already at lovedfirst.org keeps working.',
    },
    { none: true },
  ])
  let none = await lookedUp(CLOUDFLARE_NS, 'ada.com')
  equal(mailChoices(none), [
    { at: 'ada.com', recommended: true },
    { at: 'mail.ada.com' },
    { none: true },
  ])
})

test('the site token is the 32 hex digits of the hostname row eid', () => {
  let eid = mint()
  equal(target(eid), eid.replaceAll('-', ''))
  equal(/^[0-9a-f]{32}$/.test(target(eid)), true)
})

test('lovedfirst.org as it stands: the www record shows another record holds the name, and the bare name asks for no record', async () => {
  let found = await lookedUp(LOVEDFIRST, 'lovedfirst.org')
  let setup = setupOf({
    platform: 'yaks.app',
    zone: found.zone,
    host: found.host,
    hosts: [
      { name: 'www.lovedfirst.org', target: TOKEN },
      { name: 'lovedfirst.org', to: 'www.lovedfirst.org' },
    ],
    answers: LOVEDFIRST_ANSWERS,
  })
  equal(setup.records, [{
    purpose:
      `Change the record for www.lovedfirst.org from lovedfirst.org to ${TOKEN}.saas.yaks.app.`,
    type: 'CNAME',
    name: 'www',
    value: `${TOKEN}.saas.yaks.app`,
    found: false,
    fix:
      'Another record still holds www.lovedfirst.org, an old A or CNAME record.',
  }])
  equal(setup.provider?.title, 'Namecheap')
  equal(setup.live, false)
})

test('a Cloudflare bare name is a CNAME record at @ to www, found as the caller says', () => {
  let setup = (found?: boolean) =>
    setupOf({
      platform: 'yaks.app',
      zone: 'ada.com',
      host: dnsHostOf(['ada.ns.cloudflare.com']),
      hosts: [{ name: 'ada.com', to: 'www.ada.com', found }],
      answers: {},
    })
  equal(setup().records[0], {
    purpose: 'Makes ada.com show your yaks.app site.',
    type: 'CNAME',
    name: '@',
    value: 'www.ada.com',
    found: false,
  })
  equal(setup(true).records[0].found, true)
  equal(setup().forwards, undefined)
})
test('a provider not in the table takes no record at the domain name', () => {
  let setup = setupOf({
    platform: 'yaks.app',
    zone: 'ada.com',
    hosts: [{ name: 'ada.com', to: 'www.ada.com' }],
    answers: {},
  })
  equal(setup.records, [])
})

test('a name typed in full shows the record landed at www.<d>.<d>', () => {
  let setup = setupOf({
    platform: 'yaks.app',
    zone: 'ada.com',
    host: dnsHostOf(['dns1.namecheaphosting.com']),
    hosts: [{ name: 'www.ada.com', target: TOKEN }],
    answers: {
      'www.ada.com.ada.com': [
        answer('www.ada.com.ada.com', 5, 'x.saas.yaks.app.'),
      ],
    },
  })
  equal(
    setup.records[0].fix,
    'The name was typed in full, so the record landed at www.ada.com.ada.com: type only www in the Name box.',
  )
})

test('a record proxied at Cloudflare shows addresses, not the name, and says so', () => {
  let setup = setupOf({
    platform: 'yaks.app',
    zone: 'ada.com',
    host: dnsHostOf(['ada.ns.cloudflare.com']),
    hosts: [{ name: 'www.ada.com', target: TOKEN }],
    answers: { 'www.ada.com': [answer('www.ada.com', 1, '104.21.0.1')] },
  })
  equal(
    setup.records[0].fix,
    'At Cloudflare the record is proxied, so DNS answers with addresses, not the name: set Proxy status to DNS only (the grey cloud).',
  )
})

let sought = (cname: boolean, txt: boolean) => [
  { type: 'CNAME', found: cname },
  { type: 'TXT', found: txt },
]

test('what a domain waits on names each record not found yet', () => {
  let named = (cname: boolean, txt: boolean) => {
    let said = waitingOn(sought(cname, txt))
    return ['CNAME', 'TXT'].filter((t) => said.some((s) => s.includes(t)))
  }
  equal(named(false, false), ['CNAME', 'TXT'])
  equal(named(true, false), ['TXT'])
  equal(named(false, true), ['CNAME'])
  equal(waitingOn(sought(true, true)), [])
})

test('the lines read out mark what is found and what is waited on', () => {
  let marks = (cname: boolean, txt: boolean, live = false) =>
    reading(sought(cname, txt), live).split('\n').map((l) => l[0]).join('')
  equal(marks(false, false), '……')
  equal(marks(true, false), '✓…')
  equal(marks(true, true, true), '✓✓')
  equal(
    reading(sought(true, true), false).split('\n').at(-1),
    `… ${FINISHING}`,
  )
})

test('a bare name only forwards to its www name where its provider takes no record at it', async () => {
  let row = { name: 'lovedfirst.org', to: 'www.lovedfirst.org' }
  let { host } = await lookedUp(LOVEDFIRST, 'lovedfirst.org')
  equal(onlyForwards(row, host), true)
  equal(onlyForwards(row), true)
  equal(onlyForwards(row, dnsHostOf(['ada.ns.cloudflare.com'])), false)
  equal(onlyForwards({ ...row, to: null }, host), false)
  equal(onlyForwards({ ...row, to: 'shop.lovedfirst.org' }, host), false)
})
test('a lookup that fails is not read as a domain with no mail', async () => {
  let failing = fake({
    'ada.com NS': {
      Status: 0,
      Answer: [answer('ada.com', 2, 'ada.ns.cloudflare.com.')],
    },
    'ada.com MX': { Status: 2 },
  })
  let threw = await lookedUp(failing, 'ada.com').then(() => false, () => true)
  equal(threw, true)
})

test('a record proxied at Cloudflare answers AAAA too, and gets the proxy fix', () => {
  let setup = setupOf({
    platform: 'yaks.app',
    zone: 'ada.com',
    host: dnsHostOf(['ada.ns.cloudflare.com']),
    hosts: [{ name: 'www.ada.com', target: TOKEN }],
    answers: { 'www.ada.com': [answer('www.ada.com', 28, '2606:4700::1')] },
  })
  equal(
    setup.records[0].fix,
    'At Cloudflare the record is proxied, so DNS answers with addresses, not the name: set Proxy status to DNS only (the grey cloud).',
  )
})

test('live needs every record found and the hostname active; a pending certificate reads as finishing up', () => {
  let setup = (found: boolean, active?: boolean) =>
    setupOf({
      platform: 'yaks.app',
      zone: 'ada.com',
      host: dnsHostOf(['ada.ns.cloudflare.com']),
      hosts: [{ name: 'www.ada.com', target: TOKEN, found }],
      ownership: {
        record: {
          type: 'TXT',
          name: '_cf-custom-hostname.www.ada.com',
          value: 'tok',
        },
        of: 'www.ada.com',
        found: true,
      },
      active,
      answers: {},
    })
  let pending = setup(true, false)
  equal([pending.live, pending.records[0].found], [false, true])
  equal(
    pending.waiting,
    'Finishing up: the certificate for your site is still being issued.',
  )
  equal([setup(true, true).live, setup(true, true).waiting], [true, undefined])
  equal(setup(false, true).live, false)
})
test('a name already holding another CNAME gets the change; setupOf and lined write it in one sentence', async () => {
  let value = `${TOKEN}.saas.yaks.app`
  let setup = setupOf({
    platform: 'yaks.app',
    zone: 'ada.com',
    host: dnsHostOf(['ada.ns.cloudflare.com']),
    hosts: [{ name: 'www.ada.com', target: TOKEN }],
    answers: { 'www.ada.com': [answer('www.ada.com', 5, 'other.example.')] },
  })
  let sentence =
    `Change the record for www.ada.com from other.example to ${value}.`
  equal(setup.records[0].purpose, sentence)
  let asked = await lined(
    [{ type: 'CNAME', name: 'www.ada.com', value }],
    'yaks.app',
    'www.ada.com',
    dns(answer('www.ada.com', 5, 'other.example.')),
  )
  equal(asked.map((r) => r.purpose), [sentence])
})

test('a fix names the cause and never the change, which the purpose carries', () => {
  let setup = setupOf({
    platform: 'yaks.app',
    zone: 'ada.com',
    host: dnsHostOf(['ada.ns.cloudflare.com']),
    hosts: [{ name: 'www.ada.com', target: TOKEN }],
    answers: { 'www.ada.com': [answer('www.ada.com', 5, 'other.example.')] },
  })
  equal(
    setup.records[0].fix,
    'Another record still holds www.ada.com, an old A or CNAME record.',
  )
})

// The records a domain needs at its name, as the provider takes them, with the
// ownership TXT every attachment has.
let apexOf = (ns: string[], name = 'ada.com') =>
  setupOf({
    platform: 'yaks.app',
    zone: 'ada.com',
    host: dnsHostOf(ns),
    hosts: [{ name, target: 'origin' }],
    ownership: {
      record: {
        type: 'TXT',
        name: `_cf-custom-hostname.${name}`,
        value: 'tok',
      },
      of: name,
    },
    answers: {},
  })

test('a provider that takes a record at the domain name gets the type it takes', () => {
  equal(
    apexOf(['x.ns.cloudflare.com']).records.map((r) => [r.type, r.name]),
    [['CNAME', '@'], ['TXT', '_cf-custom-hostname']],
  )
  equal(apexOf(['dns1.registrar-servers.com']).records[0].type, 'ALIAS')
  equal(apexOf(['maceio.ns.porkbun.com']).records[0].type, 'ALIAS')
  equal(apexOf(['ns-15-a.gandi.net']).records[0].type, 'ALIAS')
  equal(apexOf(['ns1.name.com']).records[0].type, 'ANAME')
})

test('a provider that takes no record at the domain name is asked for none there', () => {
  equal(apexOf(['ns1.domaincontrol.com']).records.map((r) => r.type), ['TXT'])
  equal(apexOf(['ns1.example.net']).records[0].type, 'CNAME')
})

test('a www record is written as its provider names it', () => {
  let www = apexOf(['ns1.domaincontrol.com'], 'www.ada.com')
  equal(www.records.map((r) => `${r.type} ${r.name}`), [
    'CNAME www',
    'TXT _cf-custom-hostname.www',
  ])
})

test('directions name the provider, or any provider when it is not known', () => {
  let godaddy = dnsHostOf(['ns1.domaincontrol.com'])
  equal(
    directionsOf('ada.com', godaddy, false).includes('Domain Portfolio'),
    true,
  )
  equal(/forward|redirect/i.test(directionsOf('ada.com', godaddy, true)), false)
  let any = directionsOf('ada.com', undefined, true)
  equal(any.includes('Sign in where the DNS for ada.com is managed'), true)
  equal(any.includes('refuses a record at the domain name'), true)
  equal(/forward|redirect/i.test(any), false)
})

test('a bare name sent to www where its provider takes no record at it has no record and forwards', () => {
  let setup = setupOf({
    platform: 'yaks.app',
    zone: 'ada.com',
    host: dnsHostOf(['ns1.domaincontrol.com']),
    hosts: [{ name: 'ada.com', to: 'www.ada.com' }],
    answers: {},
  })
  equal([setup.records, setup.forwards], [[], true])
})
