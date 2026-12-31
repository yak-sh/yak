import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import {
  applyUrl,
  discover,
  keyRecords,
  links,
  type Listed,
  offered,
  offers,
  type Ports,
  type Settings,
  TEMPLATES,
} from './connect.ts'

// A TXT string as a DNS-over-HTTPS answer gives it: its text in quotes.
let quoted = (s: string) => JSON.stringify(s)

// Cloudflare's settings for cloudflare.com as Cloudflare answers them, and the
// TXT record that names the host they are fetched from. The tests answer from
// these tables and make no network call.
let API = 'https://api.cloudflare.com/client/v4/dns/domainconnect'
let TXT = quoted('api.cloudflare.com/client/v4/dns/domainconnect')
let SETTINGS_URL = `${API}/v2/cloudflare.com/settings`
let RECORDED = {
  providerId: 'cloudflare.com',
  providerName: 'cloudflare',
  providerDisplayName: 'Cloudflare',
  urlSyncUX: 'https://dash.cloudflare.com/domainconnect',
  urlAPI: API,
}
let SETTINGS: Settings = {
  providerId: 'cloudflare.com',
  title: 'Cloudflare',
  urlSyncUX: RECORDED.urlSyncUX,
  urlAPI: API,
}

let [SITE, CNAME] = TEMPLATES.website

// Ports that answer from two tables and record each URL asked for. A name with
// no row has no TXT record, and a URL with no row is a 404.
let ports = (dns: Record<string, string[]>, web: Record<string, unknown>) => {
  let asked: string[] = []
  let p: Ports = {
    resolve: (name) => Promise.resolve(dns[name] ?? []),
    fetch: (url) => {
      asked.push(url)
      return Promise.resolve(
        url in web
          ? Response.json(web[url])
          : new Response(null, { status: 404 }),
      )
    },
  }
  return { p, asked }
}

// A signing key, made when the file loads.
let pair = await crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
)

// The query a provider reads from a link: what follows the `?` and comes before
// `&key=`. The signature covers exactly that.
let signed = (link: string): string =>
  new URL(link).search.slice(1).split('&key=')[0]

// Whether the link's `sig` is a signature of its query under the public key.
let verifies = (link: string): Promise<boolean> =>
  crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    pair.publicKey,
    Uint8Array.from(
      atob(new URL(link).searchParams.get('sig') ?? ''),
      (c) => c.charCodeAt(0),
    ),
    new TextEncoder().encode(signed(link)),
  )

test('discover finds the provider and its settings', async () => {
  let { p, asked } = ports(
    { '_domainconnect.cloudflare.com': [TXT] },
    { [SETTINGS_URL]: RECORDED },
  )
  assertEquals(await discover(p, 'cloudflare.com'), SETTINGS)
  assertEquals(asked, [SETTINGS_URL])
})

test('discover reads a path with a trailing slash', async () => {
  let { p } = ports(
    {
      '_domainconnect.cloudflare.com': [
        quoted('api.cloudflare.com/client/v4/dns/domainconnect/'),
      ],
    },
    { [SETTINGS_URL]: RECORDED },
  )
  assertEquals(await discover(p, 'cloudflare.com'), SETTINGS)
})

test('discover refuses a _domainconnect value that is not a plain host', async () => {
  let refused = [
    'https://evil.example',
    'evil.example:8443',
    'evil.example?x=1',
    'evil.example/../x',
    'evil.example/a%2Fb',
    'localhost',
    '10.0.0.1',
    'a b.example',
  ]
  for (let value of refused) {
    let { p, asked } = ports(
      { '_domainconnect.cloudflare.com': [quoted(value)] },
      { [SETTINGS_URL]: RECORDED },
    )
    assertEquals(await discover(p, 'cloudflare.com'), undefined, value)
    assertEquals(asked, [], value)
  }
})

test('discover answers nothing for no record or no zone', async () => {
  let { p, asked } = ports({}, {})
  assertEquals(await discover(p, 'cloudflare.com'), undefined)
  assertEquals(await discover(p, 'not a zone'), undefined)
  assertEquals(asked, [])
})

test('discover answers nothing when settings fail or are not https', async () => {
  let dns = { '_domainconnect.cloudflare.com': [TXT] }
  assertEquals(await discover(ports(dns, {}).p, 'cloudflare.com'), undefined)
  for (
    let answer of [
      { ...RECORDED, urlSyncUX: undefined },
      { ...RECORDED, urlSyncUX: 'http://dash.cloudflare.com/domainconnect' },
    ]
  ) {
    let { p } = ports(dns, { [SETTINGS_URL]: answer })
    assertEquals(await discover(p, 'cloudflare.com'), undefined)
  }
})

test('discover names a provider by its provider name when it has no display name', async () => {
  let { p } = ports(
    { '_domainconnect.cloudflare.com': [TXT] },
    { [SETTINGS_URL]: { ...RECORDED, providerDisplayName: undefined } },
  )
  assertEquals((await discover(p, 'cloudflare.com'))?.title, 'cloudflare')
})

test('offered reads a 2xx as offered and a 404 as not', async () => {
  let url = `${API}/v2/domainTemplates/providers/yaks.app/services/website`
  let yes = ports({}, { [url]: {} })
  assertEquals(await offered(yes.p, SETTINGS, SITE), true)
  assertEquals(yes.asked, [url])
  assertEquals(await offered(ports({}, {}).p, SETTINGS, SITE), false)
})

test('applyUrl ends with key then sig, and the signature verifies', async () => {
  let link = await applyUrl(
    SETTINGS,
    SITE,
    {
      domain: 'ada.com',
      host: 'mail',
      groupId: 'mail',
      vars: { target: `it's a+b&c` },
    },
    pair.privateKey,
  )
  let url = new URL(link)
  assertEquals(
    url.origin + url.pathname,
    'https://dash.cloudflare.com/domainconnect/v2/domainTemplates/providers/yaks.app/services/website/apply',
  )
  assertEquals([...url.searchParams.keys()].slice(-2), ['key', 'sig'])
  assertEquals(url.searchParams.get('key'), '_dcpubkeyv1')
  assertEquals(url.searchParams.get('groupId'), 'mail')
  assertEquals(url.searchParams.get('target'), `it's a+b&c`)
  assert(await verifies(link))
})

test('a link whose query changed after it was signed does not verify', async () => {
  let link = await applyUrl(
    SETTINGS,
    SITE,
    { domain: 'ada.com', groupId: 'bare' },
    pair.privateKey,
  )
  assert(await verifies(link))
  assert(!(await verifies(link.replace('domain=ada.com', 'domain=ada.org'))))
})

let rec = (type: string, name: string, value: string, more = {}) => ({
  type,
  name,
  value,
  ...more,
})
let ORIGIN = 'origin.saas.yaks.app'
let OTHER: Settings = { ...SETTINGS, providerId: 'dns.example', title: 'Dns' }
let every = Object.values(TEMPLATES).flat().map((t) => t.serviceId)
// What the links for `listed` ask of the provider, by choice.
let asks = async (
  domain: string,
  listed: Listed,
  settings = OTHER,
): Promise<Record<string, Record<string, string | undefined>>> => {
  let found = await links(
    { settings, services: every },
    pair.privateKey,
    'ada.com',
    domain,
    listed,
  )
  return Object.fromEntries(
    Object.entries(found?.urls ?? {}).map(([choice, url]) => {
      let { pathname, searchParams } = new URL(url!)
      let q: Record<string, string> = Object.fromEntries(searchParams)
      delete q.sig
      delete q.key
      return [choice, { service: pathname.split('/').at(-2), ...q }]
    }),
  )
}

let www = [
  rec('CNAME', 'www.ada.com', ORIGIN),
  rec('TXT', '_cf-custom-hostname.www.ada.com', 'proof'),
]
let certificate = rec(
  'CNAME',
  '_acme-challenge_x1.ada.com',
  'ab-1.4.authorize.certificatemanager.goog',
)
let bare = [
  rec('A', 'ada.com', '35.186.207.126'),
  rec('AAAA', 'ada.com', '2600:1901:0:8276::'),
]

test('one website link adds the bare name and its www, and no email', async () => {
  assertEquals(
    await asks('ada.com', { records: [...www, certificate, ...bare] }),
    {
      website: {
        service: 'website',
        domain: 'ada.com',
        groupId: 'www,www-ownership,certificate,bare',
        wwwownership: 'proof',
        certificate: 'x1',
        target: 'ab-1.4',
      },
    },
  )
})

test('a link leaves out what has arrived, and asks again for half a pair', async () => {
  let arrived = { arrived: true }
  assertEquals(
    await asks('ada.com', {
      records: [
        ...www.map((r) => ({ ...r, ...arrived })),
        { ...certificate, ...arrived },
        { ...bare[0], ...arrived },
        bare[1],
      ],
    }),
    { website: { service: 'website', domain: 'ada.com', groupId: 'bare' } },
  )
})

test('there is no link for a record no template writes', async () => {
  let records = [...www, rec('A', 'ada.com', '203.0.113.9')]
  assertEquals(await asks('ada.com', { records }), {})
  assertEquals(await asks('ada.com', { records: [bare[0]] }), {})
})

test('a CNAME goes at a name below the zone, and at the zone only where it is flattened', async () => {
  assertEquals(
    await asks('shop.ada.com', {
      records: [rec('CNAME', 'shop.ada.com', ORIGIN)],
    }),
    {
      website: {
        service: CNAME.serviceId,
        domain: 'ada.com',
        host: 'shop',
        groupId: 'name',
      },
    },
  )
  let records = [rec('CNAME', 'ada.com', ORIGIN), www[0]]
  assertEquals(await asks('ada.com', { records }), {})
  assertEquals(
    (await asks('ada.com', { records }, SETTINGS)).website.groupId,
    'name,www',
  )
})

test('sending and receiving are a link each, and the signing key is in one', async () => {
  let at = 'mail.ada.com', mail = { mail: true }
  let key = rec('TXT', `resend._domainkey.${at}`, 'p=MIGf+/=', mail)
  let inbox = rec('MX', at, 'receive.forge.rmta.net', { ...mail, priority: 10 })
  let sending = [
    rec('MX', `send.${at}`, 'feedback-smtp.us-east-1.amazonses.com', {
      ...mail,
      priority: 10,
    }),
    rec('TXT', `send.${at}`, 'v=spf1 include:amazonses.com ~all', mail),
    rec('CNAME', `rsend.${at}`, 'send.forge.rmta.net', mail),
    rec('TXT', `_dmarc.${at}`, 'v=DMARC1; p=none', mail),
  ]
  let on = { domain: 'ada.com', host: 'mail' }
  assertEquals(
    await asks('ada.com', {
      records: [key, ...sending, inbox],
      mail: { name: at },
    }),
    {
      send: {
        service: 'sending',
        ...on,
        groupId: 'key,bounces,policy',
        domainkey: 'MIGf+/=',
        region: 'us-east-1',
      },
      receive: { service: 'receiving', ...on, groupId: 'inbox' },
    },
  )
  assertEquals(
    await asks('ada.com', {
      records: [key, inbox],
      mail: { name: at, sends: false },
    }),
    {
      receive: {
        service: 'receiving',
        ...on,
        groupId: 'key,inbox',
        domainkey: 'MIGf+/=',
      },
    },
  )
})

test('a provider offers only the templates it answers for', async () => {
  let dns = { '_domainconnect.cloudflare.com': [TXT] }
  let web = { [SETTINGS_URL]: RECORDED }
  assertEquals(await offers(ports(dns, web).p, 'cloudflare.com'), null)
  let sending = `${API}/v2/domainTemplates/providers/yaks.app/services/sending`
  assertEquals(
    await offers(ports(dns, { ...web, [sending]: {} }).p, 'cloudflare.com'),
    { settings: SETTINGS, services: ['sending'] },
  )
})

test('the published records put back together are the key that checks a link', async () => {
  let b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)))
  let pem = b64(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  let records = await keyRecords(pem, 'yaks.app')
  assert(records.every((r) => r.content.length <= 255))
  assertEquals(records[0].name, '_dcpubkeyv1.yaks.app')
  assertEquals(
    records.map((r) => r.content.split(',d=')[1]).join(''),
    b64(await crypto.subtle.exportKey('spki', pair.publicKey)),
  )
})
