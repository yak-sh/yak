// Domain Connect (github.com/Domain-Connect/spec): a person approves a set of
// DNS records at the provider that already runs their domain's DNS, and the
// provider writes them. This module holds the protocol's logic. It finds a
// zone's provider from its `_domainconnect` TXT record and that provider's
// settings, asks whether the provider offers a template, and builds the apply
// URL that asks the person to approve it. The URL is signed, so the provider
// can check that it came from us. The host supplies the DNS lookups and the GET
// as `Ports`, and the signing key as a `CryptoKey`; this module reaches no
// network and no store itself.
import { HOST } from './attach.ts'
import { plain, unquoted } from './doh.ts'
import { needs, usesOf } from './setup.ts'
import receiving from './templates/yaks.app.receiving.json' with {
  type: 'json',
}
import sending from './templates/yaks.app.sending.json' with { type: 'json' }
import cname from './templates/yaks.app.website-cname.json' with {
  type: 'json',
}
import website from './templates/yaks.app.website.json' with { type: 'json' }

/** What the host supplies: the strings of the TXT records at a name, none when
 * the name has none, with or without the quotes a DNS-over-HTTPS answer puts
 * around them; and a GET of a URL. */
export type Ports = {
  resolve: (name: string, type: string) => Promise<string[]>
  fetch: (url: string) => Promise<Response>
}

/** A DNS provider's settings for one zone: its id, the name a person is shown,
 * and the two URLs the protocol runs from. */
export type Settings = {
  providerId: string
  title: string
  urlSyncUX: string
  urlAPI: string
}

/** A template, by the ids its provider knows it under. */
export type Template = { providerId: string; serviceId: string }

/** A template as its file says it, with the records it can write. */
export type Written = Template & {
  /** whether it is for a name below the zone, since it puts a CNAME there */
  hostRequired?: boolean
  records: {
    groupId: string
    type: string
    host: string
    pointsTo?: string
    data?: string
    spfRules?: string
    priority?: number
  }[]
}

/** yaks.app's templates for each choice, the first that fits being used. No
 * choice has a template that writes another's records. */
export let TEMPLATES: Record<'website' | 'send' | 'receive', Written[]> = {
  website: [website, cname],
  send: [sending],
  receive: [receiving],
}

/** What an apply URL asks for: the zone, the host inside it when the template
 * applies below the zone, the group or groups to apply, and the variables.
 * `groupId` is required, so an apply URL sets up only the groups it names:
 * mail is never set up unasked. */
export type Apply = {
  domain: string
  host?: string
  groupId: string
  vars?: Record<string, string>
}

// The TXT record the public half of the signing key is published at. An apply
// URL names it in its `key` parameter.
let KEY_TXT = '_dcpubkeyv1'

// One label or path segment of a `_domainconnect` value.
let SEGMENT = /^[A-Za-z0-9_~-]+([.][A-Za-z0-9_~-]+)*$/

// The last label starts with a letter, so an address such as 10.0.0.1 is not
// taken for a host.
let TLD = /[.][a-z][a-z0-9-]*$/

// A value's text, or undefined when it is not a non-empty string.
let text = (v: unknown): string | undefined =>
  typeof v == 'string' && v ? v : undefined

// Whether `url` parses as an https address.
let https = (url: string): boolean => {
  try {
    return new URL(url).protocol == 'https:'
  } catch {
    return false
  }
}

// `v` as an https address, or undefined.
let secure = (v: unknown): string | undefined => {
  let s = text(v)
  return s && https(s) ? s : undefined
}

// A URL or path without trailing slashes, so a path joins onto it.
let root = (url: string): string => url.replace(/[/]+$/, '')

// The host and path a `_domainconnect` value names. Anything else is refused:
// the value says where the settings are fetched from, so it must be a plain
// host with an optional path.
let settingsHost = (value: string): string | undefined => {
  let base = root(value)
  let [host, ...path] = base.split('/')
  let plain = HOST.test(host) && TLD.test(host)
  return plain && path.every((s) => SEGMENT.test(s)) ? base : undefined
}

// A character as a percent-encoded byte, in capitals as encodeURIComponent
// writes them.
let pct = (c: string): string =>
  `%${c.charCodeAt(0).toString(16).toUpperCase()}`

// Percent-encoding for a query name or value: encodeURIComponent, with the
// marks it leaves bare (`!'()*`) encoded too. A URL parser encodes `'` on its
// own, so a bare `'` would change the query after it was signed.
let enc = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, pct)

// A template's path under a provider's API or its sync UX.
let at = (base: string, template: Template): string =>
  `${root(base)}/v2/domainTemplates/providers/${enc(template.providerId)}` +
  `/services/${enc(template.serviceId)}`

// A query pair, when there is a value to send.
let opt = (name: string, v: string | undefined): [string, string][] =>
  v ? [[name, v]] : []

// The settings a provider answers with, once the protocol's needs are there:
// its id, a name to show and both URLs. Without an https sync URL and an https
// API URL the provider offers no one-click for the zone, so there is no answer.
let answer = (a: Record<string, unknown>): Settings | undefined => {
  let providerId = text(a.providerId)
  let title = text(a.providerDisplayName) ?? text(a.providerName)
  let urlSyncUX = secure(a.urlSyncUX)
  let urlAPI = secure(a.urlAPI)
  return providerId && title && urlSyncUX && urlAPI
    ? { providerId, title, urlSyncUX, urlAPI }
    : undefined
}

/** The DNS provider of `zone` and its settings, or undefined where there is
 * none to ask: no `_domainconnect` record, a value that is not a plain host
 * with an optional path, a settings answer that fails, or settings without an
 * https sync and API URL. A lookup that fails rejects, for the host to report. */
export let discover = async (
  ports: Ports,
  zone: string,
): Promise<Settings | undefined> => {
  if (!HOST.test(zone)) return undefined
  let [txt] = await ports.resolve(`_domainconnect.${zone}`, 'TXT')
  let base = txt && settingsHost(unquoted(txt))
  if (!base) return undefined
  let res = await ports.fetch(`https://${base}/v2/${zone}/settings`)
  if (!res.ok) {
    await res.body?.cancel()
    return undefined
  }
  let said = await res.json().catch(() => null) as
    | Record<string, unknown>
    | null
  return answer(said ?? {})
}

/** Whether the provider's API answers 2xx for `template`. The spec reads a 2xx
 * as the provider offering the template, and a 404 as not. */
export let offered = async (
  ports: Ports,
  settings: Settings,
  template: Template,
): Promise<boolean> => {
  let res = await ports.fetch(at(settings.urlAPI, template))
  await res.body?.cancel()
  return res.ok
}

// The RSA-SHA256 signature of `query` under `key`, as base64.
let sign = async (key: CryptoKey, query: string): Promise<string> => {
  let bytes = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    key,
    new TextEncoder().encode(query),
  )
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

/** The apply URL a person opens to apply `template` to the zone at its
 * provider. The query names the zone, then the host, the group and the
 * variables given, each percent-encoded. `key` is the private half of the key
 * whose public half is published at `_dcpubkeyv1` under the template's
 * `syncPubKeyDomain`. It signs the query, and `key` and then `sig` follow it,
 * so the signed part is everything before them. */
export let applyUrl = async (
  settings: Settings,
  template: Template,
  { domain, host, groupId, vars = {} }: Apply,
  key: CryptoKey,
): Promise<string> => {
  let pairs: [string, string][] = [
    ['domain', domain],
    ...opt('host', host),
    ['groupId', groupId],
    ...Object.entries(vars),
  ]
  let query = pairs.map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&')
  let sig = await sign(key, query)
  return `${at(settings.urlSyncUX, template)}/apply?${query}` +
    `&key=${KEY_TXT}&sig=${enc(sig)}`
}

/** A record as the person's list has it, named in full. */
export type Wanted = {
  type: string
  name: string
  value: string
  priority?: number
  arrived?: boolean
}

// What each `%variable%` of `pattern` holds in `text`, or undefined where the
// two differ.
let held = (
  pattern: string,
  text: string,
): Record<string, string> | undefined => {
  let parts = pattern.split(/%([a-z]+)%/)
  let source = parts.map((s, i) =>
    i % 2 ? '(.+)' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  ).join('')
  let found = text.match(new RegExp(`^${source}$`))
  return found
    ? Object.fromEntries(
      parts.filter((_, i) => i % 2).map((name, i) => [name, found[i + 1]]),
    )
    : undefined
}

// The variables that make the template record `t`, applied at `at`, into `r`.
let made = (t: Written['records'][number], at: string, r: Wanted) => {
  let type = t.type == 'SPFM' ? 'TXT' : t.type
  if (type != r.type || (t.priority ?? r.priority) != r.priority) return
  let name = held(t.host == '@' ? at : `${t.host}.${at}`, plain(r.name))
  let value = t.pointsTo != null
    ? held(t.pointsTo, plain(r.value))
    : held(t.data ?? `v=spf1 ${t.spfRules} ~all`, r.value)
  return name && value && { ...name, ...value }
}

/** The groups and variables with which `template`, applied at the name `at`,
 * writes the `records` that have not arrived, or undefined where it cannot: it
 * lacks one of them, or a group it would need writes one that is not listed. So
 * a link never adds a record the person's list does not show. A group whose
 * records have all arrived is left out. */
export let filled = (
  template: Written,
  at: string,
  records: Wanted[],
): Pick<Apply, 'groupId' | 'vars'> | undefined => {
  let fits = new Map<
    Written['records'][number],
    { vars: Record<string, string>; arrived: boolean }
  >()
  for (let r of records) {
    let fit = template.records.flatMap((t) => {
      let vars = fits.has(t) ? undefined : made(t, plain(at), r)
      return vars ? [{ t, vars }] : []
    })[0]
    if (!fit) return
    fits.set(fit.t, { vars: fit.vars, arrived: !!r.arrived })
  }
  let groups = new Set(
    [...fits].filter(([, f]) => !f.arrived).map(([t]) => t.groupId),
  )
  let vars: Record<string, string> = {}
  for (let t of template.records.filter((t) => groups.has(t.groupId))) {
    let fit = fits.get(t)
    if (!fit) return
    for (let [name, value] of Object.entries(fit.vars)) {
      if ((vars[name] ??= value) != value) return
    }
  }
  return groups.size ? { groupId: [...groups].join(','), vars } : undefined
}

/** One choice a person makes for a domain, and so one template's worth. */
export type Choice = keyof typeof TEMPLATES

/** What a zone's DNS provider can do: its settings, and the services of ours it
 * offers. Plain data, so a host can keep it. */
export type Offers = { settings: Settings; services: string[] }

/** What the DNS provider of `zone` can add from our templates, or null where it
 * can add nothing. */
export let offers = async (
  ports: Ports,
  zone: string,
): Promise<Offers | null> => {
  let settings = await discover(ports, zone)
  if (!settings) return null
  let all = await Promise.all(
    Object.values(TEMPLATES).flat().map(async (t) =>
      await offered(ports, settings, t) ? [t.serviceId] : []
    ),
  )
  let services = all.flat()
  return services.length ? { settings, services } : null
}

/** A domain's records as its list shows them: those its email needs are marked
 * `mail`, and `mail` says where that email is and which ways it is on. */
export type Listed = {
  records: (Wanted & { mail?: boolean })[]
  mail?: { name: string; sends?: boolean; receives?: boolean } | null
}

// The records of each choice, and the name its template is applied at. The
// signing key serves both ways of email, so it goes with sending where both are
// on: a provider that remembers which template wrote a record would otherwise
// take the first template away for the second.
let askedOf = (
  domain: string,
  { records, mail }: Listed,
): [Choice, string, Wanted[]][] => {
  let sending = { sends: true, receives: false }
  let receiving = { sends: false, receives: true }
  let on = usesOf(mail)
  let sent = mail ? records.filter((r) => r.mail) : []
  return [
    ['website', domain, records.filter((r) => !r.mail)],
    [
      'send',
      mail?.name ?? domain,
      on.sends ? sent.filter((r) => needs(mail!.name, r, sending)) : [],
    ],
    [
      'receive',
      mail?.name ?? domain,
      on.receives
        ? sent.filter((r) =>
          needs(mail!.name, r, receiving) &&
          !(on.sends && needs(mail!.name, r, sending))
        )
        : [],
    ],
  ]
}

/** Where a person approves records at their DNS provider: its name, and a
 * signed link for each choice it can add. */
export type Links = { title: string; urls: Partial<Record<Choice, string>> }

/** A link for each choice whose records `listed` for `domain` the provider of
 * `zone` can add, or undefined where it can add none. The same list always
 * makes the same links. */
export let links = async (
  { settings, services }: Offers,
  key: CryptoKey,
  zone: string,
  domain: string,
  listed: Listed,
): Promise<Links | undefined> => {
  // Cloudflare takes a CNAME at the zone's own name, which it flattens.
  let flattens = settings.providerId == 'cloudflare.com'
  let urls: Links['urls'] = {}
  for (let [choice, at, records] of askedOf(domain, listed)) {
    let host = at == zone ? '' : at.slice(0, -zone.length - 1)
    for (let t of TEMPLATES[choice]) {
      if (!services.includes(t.serviceId)) continue
      if (t.hostRequired && !host && !flattens) continue
      let fit = filled(t, at, records)
      if (!fit) continue
      urls[choice] = await applyUrl(
        settings,
        t,
        { domain: zone, host, ...fit },
        key,
      )
      break
    }
  }
  return Object.keys(urls).length ? { title: settings.title, urls } : undefined
}

let RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }

let imported = (pem: string, extractable: boolean): Promise<CryptoKey> =>
  crypto.subtle.importKey(
    'pkcs8',
    Uint8Array.from(
      atob(pem.replace(/-----[^-]+-----|\s/g, '')),
      (c) => c.charCodeAt(0),
    ),
    RSA,
    extractable,
    ['sign'],
  )

/** The signing key in `pem`, the PKCS #8 text it is kept as. */
export let signingKey = (pem: string): Promise<CryptoKey> =>
  imported(pem, false)

/** The TXT records at `domain`, a template's `syncPubKeyDomain`, that publish
 * the public half of the key in `pem`. It is split over several, since one
 * string of a TXT record holds 255 characters. */
export let keyRecords = async (
  pem: string,
  domain: string,
): Promise<{ type: string; name: string; content: string }[]> => {
  let { kty, n, e } = await crypto.subtle.exportKey(
    'jwk',
    await imported(pem, true),
  )
  let open = await crypto.subtle.importKey('jwk', { kty, n, e }, RSA, true, [
    'verify',
  ])
  let spki = new Uint8Array(await crypto.subtle.exportKey('spki', open))
  let parts = btoa(String.fromCharCode(...spki)).match(/.{1,200}/g) ?? []
  return parts.map((d, i) => ({
    type: 'TXT',
    name: `${KEY_TXT}.${domain}`,
    content: `p=${i + 1},a=RS256,d=${d}`,
  }))
}
