import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import {
  applyUrl,
  discover,
  offered,
  type Ports,
  type Settings,
  SITE,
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
  let url = `${API}/v2/domainTemplates/providers/yaks.app/services/site`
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
    'https://dash.cloudflare.com/domainconnect/v2/domainTemplates/providers/yaks.app/services/site/apply',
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
