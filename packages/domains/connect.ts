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
import site from './templates/yaks.app.site.json' with { type: 'json' }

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

/** yaks.app's site template, by the ids its file declares. */
export let SITE: Template = {
  providerId: site.providerId,
  serviceId: site.serviceId,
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

// A TXT string without the quotes around it.
let unquote = (s: string): string =>
  s.length > 1 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s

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
  let base = txt && settingsHost(unquote(txt))
  if (!base) return undefined
  let res = await ports.fetch(`https://${base}/v2/${zone}/settings`)
  if (!res.ok) {
    await res.body?.cancel()
    return undefined
  }
  return answer((await res.json().catch(() => null)) ?? {})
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
