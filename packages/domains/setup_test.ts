import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph/mint'
import type { Answer, Reply, Resolve } from './doh.ts'
import { dnsHostOf } from './dns-hosts.ts'
import {
  elsewhere,
  FINISHING,
  leaveBe,
  lineOf,
  lookedUp,
  mailPurposeOf,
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

test('each mail record says what it is for, the two MX records apart', () => {
  let line = (type: string, name: string) =>
    mailPurposeOf('yaks.app', 'mail.ada.com', { type, name })
  equal(
    line('MX', 'mail.ada.com'),
    'Brings mail sent to mail.ada.com to yaks.app.',
  )
  equal(
    line('MX', 'send.mail.ada.com'),
    'Tells yaks.app when mail sent for mail.ada.com bounces.',
  )
  equal(
    line('TXT', 'send.mail.ada.com'),
    'Lets other mail servers check that yaks.app may send mail for mail.ada.com.',
  )
  equal(
    line('CNAME', 'rsend.mail.ada.com'),
    'Routes part of the mail for mail.ada.com through yaks.app.',
  )
})

let site = {
  type: 'CNAME',
  name: 'www.ada.com',
  value: 'origin.saas.yaks.app',
}

test('a name in use is changed, naming what it holds now', () => {
  let line = (now?: string) => lineOf('yaks.app', site.name, site, now)
  equal(line(), 'Makes www.ada.com show your yaks.app site.')
  equal(
    line('ada.com'),
    'Change the record for www.ada.com from ada.com to origin.saas.yaks.app.',
  )
  equal(line('192.0.2.7').includes('Replace the A record'), true)
})

test('a name is elsewhere until it points at the origin, by name or by address', () => {
  let at = (...answers: Answer[]) =>
    elsewhere(site.name, site.value, answers, [
      answer(site.value, 1, '104.16.0.1'),
    ])
  equal(at(), undefined)
  equal(
    at(answer(site.name, 5, 'ada.com.'), answer('ada.com', 1, '192.0.2.7')),
    'ada.com',
  )
  equal(at(answer(site.name, 1, '192.0.2.7')), '192.0.2.7')
  equal(at(answer(site.name, 5, 'Origin.saas.yaks.app.')), undefined)
  // A flattened record shows only the origin's addresses.
  equal(at(answer(site.name, 1, '104.16.0.1')), undefined)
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

let GIVENGRACE = fake({
  'givengrace.org NS': {
    Status: 0,
    Answer: [
      answer('givengrace.org', 2, 'dns1.namecheaphosting.com.'),
      answer('givengrace.org', 2, 'dns2.namecheaphosting.com.'),
    ],
  },
  'givengrace.org MX': {
    Status: 0,
    Answer: [
      answer('givengrace.org', 15, '5 mx1-hosting.jellyfish.systems.'),
      answer('givengrace.org', 15, '10 mx2-hosting.jellyfish.systems.'),
      answer('givengrace.org', 15, '20 mx3-hosting.jellyfish.systems.'),
    ],
  },
})

// What DNS answers for the names a setup asks: www holds a CNAME to the bare
// name, which is what made the bare name's CNAME route through it.
let GIVENGRACE_ANSWERS: Record<string, Answer[]> = {
  'www.givengrace.org': [
    answer('www.givengrace.org', 5, 'givengrace.org.'),
    answer('givengrace.org.', 1, '68.65.122.103'),
  ],
  'www.givengrace.org.givengrace.org': [],
}

let CLOUDFLARE_NS = fake({
  'ada.com NS': {
    Status: 0,
    Answer: [answer('ada.com', 2, 'ada.ns.cloudflare.com.')],
  },
})

let TOKEN = target(mint())

test('a typed domain is looked up in its zone: its provider, and whether it takes mail', async () => {
  let found = await lookedUp(GIVENGRACE, 'givengrace.org')
  equal(found.domain, 'givengrace.org')
  equal(found.zone, 'givengrace.org')
  equal(found.host?.name, 'namecheap-hosting')
  equal(found.email, true)
})

test('a name below a domain is looked up in the domain it is in', async () => {
  let found = await lookedUp(GIVENGRACE, 'www.givengrace.org')
  equal([found.domain, found.zone, found.email], [
    'givengrace.org',
    'givengrace.org',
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
    planned('givengrace.org', {
      domain: 'givengrace.org',
      zone: 'givengrace.org',
      email: true,
    }),
    [
      { name: 'www.givengrace.org' },
      { name: 'givengrace.org', to: 'www.givengrace.org' },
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

test('the site token is the 32 hex digits of the hostname row eid', () => {
  let eid = mint()
  equal(target(eid), eid.replaceAll('-', ''))
  equal(/^[0-9a-f]{32}$/.test(target(eid)), true)
})

test('givengrace.org as it stands: the www record shows another record holds the name, and the bare name asks for no record', async () => {
  let found = await lookedUp(GIVENGRACE, 'givengrace.org')
  let setup = setupOf({
    platform: 'yaks.app',
    zone: found.zone,
    host: found.host,
    hosts: [
      { name: 'www.givengrace.org', target: TOKEN },
      { name: 'givengrace.org', to: 'www.givengrace.org' },
    ],
    answers: GIVENGRACE_ANSWERS,
  })
  equal(setup.records, [{
    purpose:
      `Change the record for www.givengrace.org from givengrace.org to ${TOKEN}.saas.yaks.app.`,
    type: 'CNAME',
    name: 'www',
    value: `${TOKEN}.saas.yaks.app`,
    found: false,
    fix:
      'Another record still holds www.givengrace.org: change it to this one, or delete it.',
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

test('a proxied record answers with addresses, which say nothing of another record', () => {
  let fix = (type: number, data: string) =>
    setupOf({
      platform: 'yaks.app',
      zone: 'ada.com',
      host: dnsHostOf(['ada.ns.cloudflare.com']),
      hosts: [{ name: 'www.ada.com', target: TOKEN }],
      answers: { 'www.ada.com': [answer('www.ada.com', type, data)] },
    }).records[0].fix
  equal([fix(1, '104.21.0.1'), fix(28, '2606:4700::1')], [undefined, undefined])
})

let sought = (site: boolean, proof: boolean) => [
  { type: 'CNAME', found: site },
  { type: 'TXT', found: proof },
]

test('what a domain waits on names each record not found yet', () => {
  let named = (site: boolean, proof: boolean) => {
    let said = waitingOn(sought(site, proof))
    return ['site', 'ownership'].filter((n) => said.some((s) => s.includes(n)))
  }
  equal(named(false, false), ['site', 'ownership'])
  equal(named(true, false), ['ownership'])
  equal(named(false, true), ['site'])
  equal(waitingOn(sought(true, true)), [])
})

test('the two proofs a name may ask for read as different records', () => {
  let [theirs, secure] = waitingOn([
    { type: 'TXT', name: '_cf-custom-hostname.www.ada.com' },
    { type: 'TXT', name: '_acme-challenge.www.ada.com' },
  ])
  equal(theirs == secure, false)
})

test('the lines read out mark what is found and what is waited on', () => {
  let marks = (cname: boolean, txt: boolean, live = false) =>
    reading(sought(cname, txt), live).split('\n').map((l) => l[0]).join('')
  equal(marks(false, false), '……')
  equal(marks(true, false), '✓…')
  equal(marks(true, true, true), '✓✓')
  let leave = leaveBe('yaks.app', 'www.ada.com')
  equal(
    reading([{ type: 'TXT', found: true }], false, leave).split('\n').at(-1),
    `… ${leave}`,
  )
  equal(
    reading(sought(true, true), false).split('\n').at(-1),
    `… ${FINISHING}`,
  )
})

test('a bare name only forwards to its www name where its provider takes no record at it', async () => {
  let row = { name: 'givengrace.org', to: 'www.givengrace.org' }
  let { host } = await lookedUp(GIVENGRACE, 'givengrace.org')
  equal(onlyForwards(row, host), true)
  equal(onlyForwards(row), true)
  equal(onlyForwards(row, dnsHostOf(['ada.ns.cloudflare.com'])), false)
  equal(onlyForwards({ ...row, to: null }, host), false)
  equal(onlyForwards({ ...row, to: 'shop.givengrace.org' }, host), false)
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

test('live needs every record found and the hostname active; until then it is finishing up', () => {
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
  equal(pending.waiting, FINISHING)
  equal([setup(true, true).live, setup(true, true).waiting], [true, undefined])
  equal(setup(false, true).live, false)
})
test('a name already holding another CNAME gets the change, in one sentence', () => {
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
    'Another record still holds www.ada.com: change it to this one, or delete it.',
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
