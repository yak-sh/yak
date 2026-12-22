/**
 * What a person sets up for a domain, as pure functions over what the host
 * found: each record's line, what it is for or what to change, in a sentence a
 * person can read, and what the domain still waits on.
 *
 * A record's `found` is the caller's. The hostname's own steps say when its
 * site record (its dns step) and its ownership TXT (its ownership step) have
 * arrived, and `setupOf` takes that as given. DNS answers feed only the fix
 * sentences and the "Change the record for X from Y to Z" purpose; `setupOf`
 * asks DNS for nothing.
 *
 * @module
 */

import { apex } from './attach.ts'
import { type DnsHost, dnsHostOf, type Rec, relative } from './dns-hosts.ts'
import { type Answer, hasMx, nearestZone, plain, type Resolve } from './doh.ts'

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

/** The one sentence a record's setup step gives: the change to make where its
 * name already holds another value (`now`), else what the record is for.
 * `lined` and `setupOf` both write their lines here. `r` is named in full. */
export let lineOf = (
  platform: string,
  name: string,
  r: Rec,
  now?: string,
): string =>
  now
    ? `Change the record for ${plain(r.name)} from ${now} to ${r.value}.`
    : purposeOf(platform, name, r.type)

// The value a record's name holds where the record asks for another, out of
// the answers DNS gave for that name. A name holds one CNAME, so that one has
// to be changed; a TXT goes beside what is there.
let heldBy = (answers: Answer[], r: Rec): string | undefined => {
  if (r.type != 'CNAME') return
  let now = answers.find((a) => a.type == 5 && plain(a.name) == plain(r.name))
    ?.data
  // Without the dot DNS ends a name in, which no provider's form shows.
  if (now && plain(now) != plain(r.value)) return now.replace(/[.]$/, '')
}

let held = async (resolve: Resolve, r: Rec): Promise<string | undefined> =>
  r.type == 'CNAME'
    ? heldBy((await resolve(r.name, 'CNAME')).Answer ?? [], r)
    : undefined

/** Each of `records` (named in full) for the domain `name`, with its line in
 * the setup step as `purpose`: what it is for, or, where its name already holds
 * another value that the record replaces, to change that one. DNS is asked
 * through `resolve`, and not of a record already `found`. `setupOf` gives the
 * same lines from the answers it is handed. */
export let lined = <R extends Rec & { found?: boolean }>(
  records: R[],
  platform: string,
  name: string,
  resolve: Resolve,
): Promise<(R & { purpose: string })[]> =>
  Promise.all(records.map(async (r) => {
    let now = r.found ? undefined : await held(resolve, r)
    return { ...r, purpose: lineOf(platform, name, r, now) }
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
  // A lookup that failed is no answer: nothing here guesses that a domain has no mail.
  if (mx.Status != 0 && mx.Status != 3) {
    throw new Error(`MX lookup for ${domain} answered DNS status ${mx.Status}`)
  }
  return {
    domain,
    zone: where?.zone ?? domain,
    ...host ? { host } : {},
    email: hasMx(mx),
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

/** A hostname to point at the site: the token its record names (`target`), or a
 * bare name pointing at another hostname (`to`). `found` is whether that record
 * has arrived, as the caller reads it. */
export type Hosting = { name: string; target: string; found?: boolean } | {
  name: string
  to: string
  found?: boolean
}

/** What a person does to set a domain up: the provider's name and page, the
 * records to add with their standing, whether the name only forwards (no
 * record is asked for there), and whether the site is live. */
export type Setup = {
  provider?: { title: string; page: string }
  records: Entry[]
  forwards?: boolean
  waiting?: string
  live: boolean
}

export type SetupInput = {
  platform: string
  zone: string
  host?: DnsHost
  hosts: Hosting[]
  /** The ownership TXT record, the attached name it proves (`of`), and whether
   * its ownership step is done (`found`). */
  ownership?: { record: Rec; of: string; found?: boolean }
  /** Whether the hostname's stage is active: its certificate is issued. */
  active?: boolean
  answers: Record<string, Answer[]>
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
    host?.name == 'cloudflare' && here.length &&
    here.every((a) => a.type == 1 || a.type == 28)
  ) {
    return CLOUDFLARE_PROXY
  }
  if (here.length) {
    return `Another record still holds ${name}, an old A or CNAME record.`
  }
  return undefined
}

// Whether the provider takes a record at the domain name; one not known is
// taken to take none, since at some a CNAME there deletes the A and MX records.
let takesBare = (host?: DnsHost): host is DnsHost & { bare: string } =>
  !!host?.bare

/** Whether `name` only forwards: it is a bare domain sent to its own www name
 * (`to`), and its DNS provider `host` takes no record at it. Nothing is set up
 * for its web address, and no record is asked for. */
export let onlyForwards = (
  { name, to }: { name: string; to?: string | null },
  host?: DnsHost,
): boolean => apex(name) && to == `www.${name}` && !takesBare(host)

// What to do where the provider is not known.
let unknownWhere = (zone: string) =>
  `Sign in where the DNS for ${zone} is managed, usually the company the domain ` +
  'was bought from. Open the DNS settings there and add each record, typing the ' +
  'Name as shown; @ stands for the domain name.'

// What to do about a record at the domain name where the provider is not known.
let unknownApex =
  'If the provider refuses a record at the domain name, add the record type the ' +
  'provider offers for a name that points elsewhere, with the same value.'

/** What to do where a record is added, for `host`'s provider, or for any
 * provider in the zone `zone` when it is not known. `atApex` says the record is
 * at the domain name, where an unknown provider may refuse it. */
export let directionsOf = (
  zone: string,
  host: DnsHost | undefined,
  atApex: boolean,
): string =>
  [
    host ? host.where(zone) : unknownWhere(zone),
    !host && atApex ? unknownApex : '',
  ].filter(Boolean).join('\n\n')

/** The setup for a domain: the provider's name and page, each record to add
 * with what it is for and whether it is found, whether the name only forwards,
 * and whether the site is live. The records carry relative names, as the
 * provider takes them. The site record sits at the domain name with the
 * provider's bare type (`host.bare`): a provider that takes none there gets no
 * record, and one not known gets a CNAME. */
export let setupOf = (
  { platform, zone, host, hosts, ownership, active, answers }: SetupInput,
): Setup => {
  let at = (name: string): Answer[] => answers[plain(name)] ?? []
  let records = hosts.flatMap((h): Entry[] => {
    let found = !!h.found
    if ('target' in h) {
      let type = host && relative(h.name, zone) == '@' ? host.bare : 'CNAME'
      if (!type) return []
      let rec: Rec = {
        type,
        name: h.name,
        value: `${h.target}.saas.${platform}`,
      }
      let fix = found ? undefined : fixOf(h.name, zone, host, answers)
      return [{
        purpose: lineOf(
          platform,
          h.name,
          rec,
          found ? undefined : heldBy(at(h.name), rec),
        ),
        type,
        name: relative(h.name, zone),
        value: rec.value,
        found,
        ...fix ? { fix } : {},
      }]
    }
    // The domain name takes the record its provider offers, or none.
    if (!takesBare(host)) return []
    let type = host.bare
    let rec: Rec = { type, name: h.name, value: h.to }
    return [{
      purpose: lineOf(
        platform,
        h.name,
        rec,
        found ? undefined : heldBy(at(h.name), rec),
      ),
      type,
      name: relative(h.name, zone),
      value: h.to,
      found,
    }]
  })
  let forwards = hosts.some((h) => 'to' in h && onlyForwards(h, host))
  // The ownership record is one more plain record, found once its step is done.
  let proof: Entry[] = ownership
    ? [{
      purpose: purposeOf(platform, ownership.of, 'TXT'),
      type: 'TXT',
      name: relative(ownership.record.name, zone),
      value: ownership.record.value,
      found: !!ownership.found,
    }]
    : []
  let all = [...records, ...proof]
  let complete = all.every((r) => r.found)
  let live = !!active && complete
  return {
    ...host ? { provider: { title: host.title, page: host.page(zone) } } : {},
    records: all,
    ...forwards ? { forwards } : {},
    ...live ? {} : {
      waiting: complete
        ? 'Finishing up: the certificate for your site is still being issued.'
        : 'Waiting for DNS to show the records above.',
    },
    live,
  }
}
