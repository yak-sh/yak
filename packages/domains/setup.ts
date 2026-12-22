/**
 * What a person sets up for a domain, as pure functions over what the host
 * found: each record's line, what it is for or what to change, in a sentence a
 * person can read, what the domain still waits on, and whether a domain name
 * already sends its visitors to www.
 *
 * @module
 */

import { apex } from './attach.ts'
import {
  type DnsHost,
  dnsHostOf,
  forwardOf,
  type Rec,
  relative,
} from './dns-hosts.ts'
import {
  type Answer,
  nearestZone,
  plain,
  type Resolve,
  takesMail,
} from './doh.ts'

/** What a record a person adds is for, in one plain sentence. A TXT record
 * lets `platform` confirm that the person controls `name`; any other record
 * makes `name` show the person's site on `platform`. */
export let purposeOf = (
  platform: string,
  name: string,
  type: string,
): string =>
  type == 'TXT'
    ? `Lets ${platform} confirm that you control ${name}.`
    : `Makes ${name} show your ${platform} site.`

// The value the name of `r` holds where `r` asks for another. A name holds one
// CNAME, so that one has to be changed; a TXT goes beside what is there.
let held = async (resolve: Resolve, r: Rec): Promise<string | undefined> => {
  if (r.type != 'CNAME') return
  let reply = await resolve(r.name, 'CNAME')
  let now = reply.Answer?.find((a) =>
    a.type == 5 && plain(a.name) == plain(r.name)
  )?.data
  // Without the dot DNS ends a name in, which no provider's form shows.
  if (now && plain(now) != plain(r.value)) return now.replace(/[.]$/, '')
}

/** Each of `records` (named in full) for the domain `name`, with its line in
 * the setup step as `purpose`: what it is for (`purposeOf`), or, where its name
 * already holds another value that the record replaces, to change that one.
 * DNS is asked through `resolve`, and not of a record already `found`. */
export let lined = <R extends Rec & { found?: boolean }>(
  records: R[],
  platform: string,
  name: string,
  resolve: Resolve,
): Promise<(R & { purpose: string })[]> =>
  Promise.all(records.map(async (r) => {
    let now = r.found ? undefined : await held(resolve, r)
    return {
      ...r,
      purpose: now
        ? `Change the record for ${plain(r.name)} from ${now} to ${r.value}.`
        : purposeOf(platform, name, r.type),
    }
  }))

/** A record a person adds, by its type, and whether it has been found. */
export type Sought = { type: string; found?: boolean }

/** What a domain still needs from its owner, in the words they read: each
 * record not found yet, and nothing once every one is. */
export let waitingOn = (records: Sought[]): string[] =>
  records.filter((r) => !r.found)
    .map((r) => `The ${r.type} record has not been found yet.`)

/** What its owner reads once every record is found, until the domain is live:
 * what is left is ours to do. */
export let FINISHING: string = 'We are finishing up. Nothing more to do.'

/** A domain's setup in lines an assistant can read out: each record, found or
 * not, and, once every one is found and until it is `live`,
 * {@link FINISHING}. */
export let reading = (records: Sought[], live: boolean): string => {
  let missing = waitingOn(records)
  return [
    ...records.filter((r) => r.found)
      .map((r) => `✓ The ${r.type} record has been found.`),
    ...missing.map((m) => `… ${m}`),
    ...missing.length || live ? [] : [`… ${FINISHING}`],
  ].join('\n')
}

// The hops a redirect is followed through while it stays on the domain name,
// as http → https does, and how long one may take to answer.
let HOPS = 3
let PATIENCE = 3_000

/** Whether `http://<bare>/` already sends its visitors to `www.<bare>`: its
 * redirects followed through `get` while they stay on the domain name. A
 * domain that answers nothing is not sending anyone there yet. */
export let forwarded = async (
  bare: string,
  get: typeof fetch = fetch,
): Promise<boolean> => {
  let at = `http://${bare}/`
  for (let hop = 0; hop < HOPS; hop++) {
    // Somebody else's server, asked whether it redirects: no answer is the
    // answer no, not a failure of ours.
    let res = await get(at, {
      redirect: 'manual',
      signal: AbortSignal.timeout(PATIENCE),
    }).catch(() => null)
    await res?.body?.cancel()
    let to = res && res.status >= 300 && res.status < 400 &&
      res.headers.get('location')
    let next = to ? URL.parse(to, at) : null
    if (!next) return false
    if (next.hostname == `www.${bare}`) return true
    if (next.hostname != bare) return false
    at = next.href
  }
  return false
}

/** How a domain name stands at sending its visitors to www, for its setup
 * step: whether it already does, its DNS provider's words for making it, and
 * that provider's page. */
export type Forwarding = {
  done: boolean
  directions: string
  dns?: { title: string; page: string }
}

/** How `bare` stands: the provider its nameservers name (`zoneOf`), and, once
 * `live` says www serves, whether it sends its visitors there (`forwarded`).
 * Until then it is not asked, as there is nowhere yet to send them. */
export let forwardingOf = async (
  bare: string,
  live: boolean,
  zoneOf: (name: string) => Promise<{ ns: string[] } | undefined>,
  get?: typeof fetch,
): Promise<Forwarding> => {
  let [where, done] = await Promise.all([
    zoneOf(bare),
    live ? forwarded(bare, get) : false,
  ])
  let host = where && dnsHostOf(where.ns)
  return {
    done,
    directions: forwardOf(bare, host),
    ...host ? { dns: { title: host.title, page: host.page(bare) } } : {},
  }
}

/** What DNS says about a typed name: the domain it is in, the zone that holds
 * its DNS (the nearest name above it with nameservers), that zone's provider
 * when it is known, and whether the domain takes mail. */
export type LookedUp = {
  domain: string
  zone: string
  host?: DnsHost
  email: boolean
}

/** The registered domain a name is in: the nearest name above it that is an
 * apex, as the worker's `registered` finds it. */
let domainOf = (name: string): string => {
  let l = name.split('.')
  while (l.length > 2 && !apex(l.join('.'))) l.shift()
  return l.join('.')
}

/** What DNS says about `typed`, asked through `resolve`: its nameservers, from
 * the nearest zone up, and whether its domain has mail servers. */
export let lookedUp = async (
  resolve: Resolve,
  typed: string,
): Promise<LookedUp> => {
  let name = plain(typed)
  let domain = domainOf(name)
  let labels = name.split('.')
  let names = labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'))
  let replies = await Promise.all(names.map((n) => resolve(n, 'NS')))
  let where = nearestZone(names, replies)
  let host = where && dnsHostOf(where.ns)
  let mx = await resolve(domain, 'MX')
  return {
    domain,
    zone: where?.zone ?? domain,
    ...host ? { host } : {},
    email: takesMail(mx),
  }
}

/** A hostname to attach. A bare domain gets `www` and, to send the domain name
 * there, the bare name pointing at it (`to`); a name below a domain gets only
 * itself. */
export type Planned = { name: string; to?: string }

/** The hostnames a typed name attaches: a domain's bare name gets `www` and the
 * bare name pointing at it; any name below the domain gets only itself. `found`
 * is what `lookedUp` says about the typed name. */
export let planned = (typed: string, found: LookedUp): Planned[] => {
  let name = plain(typed)
  return name == found.domain && apex(name)
    ? [{ name: `www.${name}` }, { name, to: `www.${name}` }]
    : [{ name }]
}

/** Where a person may put email for a domain: at the domain, or at mail.<domain>,
 * or none. */
export type MailChoice =
  | { at: string; recommended?: boolean; note?: string }
  | {
    none: true
  }

/** The mail choices for a looked-up domain. A domain that already takes mail
 * keeps it where it is, and a new mail name goes beside it; the bare domain is
 * offered only when no mail is there yet. */
export let mailChoices = (found: LookedUp): MailChoice[] => {
  let d = found.domain
  return found.email
    ? [
      {
        at: `mail.${d}`,
        recommended: true,
        note: `Email already at ${d} keeps working.`,
      },
      { none: true },
    ]
    : [{ at: d, recommended: true }, { at: `mail.${d}` }, { none: true }]
}

/** The token a hostname's site record points at: the 32 hex digits of its row's
 * eid, dashes removed. */
export let target = (eid: string): string => eid.replaceAll('-', '')

/** A record a person adds: what it is for, its type, name and value, and whether
 * DNS has it (`found`), with a `fix` for a mistake to put right first. The
 * shape the Setup kit takes (@yaks/ui). */
export type Entry = {
  purpose?: string
  type: string
  name: string
  value: string
  priority?: number
  found?: boolean
  fix?: string
}

/** A hostname to point at the site, with the token its record names (`target`),
 * or a bare name pointing at another hostname (`to`). */
export type Hosting = { name: string; target: string } | {
  name: string
  to: string
}

/** A Domain Connect link the caller found and passed in. */
export type Connect = { url: string }

/** What a person does to set a domain up: the provider's name and page, the
 * records to add with their standing, the forwarding steps where the domain
 * name takes no record, and whether the site is live. */
export type Setup = {
  provider?: { title: string; page: string }
  connect?: Connect
  records: Entry[]
  forward?: string
  waiting?: string
  live: boolean
}

export type SetupInput = {
  platform: string
  zone: string
  host?: DnsHost
  hosts: Hosting[]
  answers: Record<string, Answer[]>
  connect?: Connect
}

// The three things a site record's DNS answers can say, when they say why the
// record is not found. Nothing else makes a fix.
let CLOUDFLARE_PROXY =
  'At Cloudflare the record is proxied, so DNS answers with addresses, not the name: set Proxy status to DNS only (the grey cloud).'

/** Why a site record is not found, from the answers DNS gave: the name was typed
 * in full, the record is proxied at Cloudflare, or another record holds the
 * name. Undefined when DNS says nothing that explains it. */
let fixOf = (
  name: string,
  zone: string,
  host: DnsHost | undefined,
  answers: Record<string, Answer[]>,
): string | undefined => {
  let at = (n: string): Answer[] => answers[plain(n)] ?? []
  let here = at(name)
  let typed = at(`${name}.${zone}`)
  if (typed.length) {
    return `The name was typed in full, so the record landed at ${name}.${zone}: type only ${
      relative(name, zone)
    } in the Name box.`
  }
  if (
    host?.name == 'cloudflare' && here.length && here.every((a) => a.type == 1)
  ) {
    return CLOUDFLARE_PROXY
  }
  if (here.length) {
    return `Another record still holds ${name}, an old A or CNAME record: remove it, then add this one.`
  }
  return undefined
}

// Whether the provider takes a record at the domain name; one not known is
// taken to take none, since at some a CNAME there deletes the A and MX records.
let takesBare = (
  host?: DnsHost,
): host is DnsHost & { bare: { type: string } } => !!host && 'type' in host.bare

/** Whether `name` only forwards: it is a bare domain sent to its own www name
 * (`to`), and its DNS provider `host` takes no record at it. The provider's
 * forwarding setting sends its visitors on, so it needs no record here. */
export let onlyForwards = (
  { name, to }: { name: string; to?: string | null },
  host?: DnsHost,
): boolean => apex(name) && to == `www.${name}` && !takesBare(host)

/** The setup for a domain: the provider's name and page, each record to add
 * with what it is for and whether DNS has it, the forwarding steps where the
 * domain name takes no record, and whether the site is live. `answers` holds
 * the DNS answers for each name asked, keyed by the name. `connect` is the
 * Domain Connect link the caller found; nothing here looks one up. */
export let setupOf = (
  { platform, zone, host, hosts, answers, connect }: SetupInput,
): Setup => {
  let at = (name: string): Answer[] => answers[plain(name)] ?? []
  let reached = (name: string, token: string): boolean =>
    at(name).some((a) =>
      a.type == 5 && plain(a.data) == plain(`${token}.saas.${platform}`)
    )
  let records = hosts.flatMap((h): Entry[] => {
    if ('target' in h) {
      let found = reached(h.name, h.target)
      let fix = found ? undefined : fixOf(h.name, zone, host, answers)
      return [{
        purpose: purposeOf(platform, h.name, 'CNAME'),
        type: 'CNAME',
        name: relative(h.name, zone),
        value: `${h.target}.saas.${platform}`,
        found,
        ...fix ? { fix } : {},
      }]
    }
    // The domain name takes a record where its provider has one; where it only
    // forwards, the steps below say how.
    if (!takesBare(host)) return []
    return [{
      purpose: purposeOf(platform, h.name, host.bare.type),
      type: host.bare.type,
      name: relative(h.name, zone),
      value: h.to,
      found: at(h.name).some((a) =>
        a.type == 5 && plain(a.data) == plain(h.to)
      ),
    }]
  })
  let live = hosts.every((h) => !('target' in h) || reached(h.name, h.target))
  let forward = hosts.some((h) => 'to' in h) && !takesBare(host)
    ? forwardOf(zone, host)
    : undefined
  return {
    ...host ? { provider: { title: host.title, page: host.page(zone) } } : {},
    ...connect ? { connect } : {},
    records,
    ...forward ? { forward } : {},
    ...live ? {} : { waiting: 'Waiting for DNS to show the records above.' },
    live,
  }
}
