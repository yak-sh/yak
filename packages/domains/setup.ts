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
 * A name that already shows a site somewhere else (`elsewhere`) keeps showing
 * it until the new one is ready: its site record is held back until then.
 *
 * @module
 */

import { type DnsHost, dnsHostOf, type Rec, relative } from './dns-hosts.ts'
import {
  type Answer,
  answered,
  hasMx,
  nearestZone,
  plain,
  type Resolve,
} from './doh.ts'

// A registry's own second level, for the apex hint below. Not a public
// suffix list (a list is a thing to forget), just the handful that make
// `herbusiness.co.uk` three labels and still an apex.
let SECOND = /^(?:co|com|net|org|edu|gov|ac|or|ne|nom|sch|ltd|plc|firm|gen)$/

/** Whether `host` looks like a bare name, a domain with nothing in front of
 * it. Such a name is asked for no record: it connects by its nameservers. A
 * guess from its labels. */
export let apex = (host: string): boolean => {
  let l = host.split('.')
  return l.length == 2 ||
    (l.length == 3 && SECOND.test(l[1]) && l[2].length == 2)
}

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

/** What a record a mail domain needs is for, in one plain sentence. The MX at
 * `domain` itself brings in the mail sent there; one at a name below it returns
 * word of mail that bounced. A TXT record lets other mail servers check what
 * `platform` sends, and any other record routes part of the mail through it.
 * Read from the type and name, so it holds whichever provider carries the
 * domain. */
export let mailPurposeOf = (
  platform: string,
  domain: string,
  r: { type: string; name: string },
): string =>
  r.type == 'TXT'
    ? `Lets other mail servers check that ${platform} may send mail for ${domain}.`
    : r.type != 'MX'
    ? `Routes part of the mail for ${domain} through ${platform}.`
    : plain(r.name) == plain(domain)
    ? `Brings mail sent to ${domain} to ${platform}.`
    : `Tells ${platform} when mail sent for ${domain} bounces.`

/** What `host` points at now, when that is not `origin`: the name its CNAME
 * holds, or else its address. Undefined when it points at nothing, or here.
 * `answers` are what DNS says at `host`, and `ours` at `origin`: a flattened
 * record has no CNAME to read, only the same addresses. */
export let elsewhere = (
  host: string,
  origin: string,
  answers: Answer[],
  ours: Answer[] = [],
): string | undefined => {
  let addresses = (all: Answer[]) =>
    all.filter((a) => a.type == 1).map((a) => a.data)
  let names = answers.filter((a) => a.type == 5)
  let here = addresses(ours)
  if (names.some((a) => plain(a.data) == plain(origin))) return
  if (addresses(answers).some((a) => here.includes(a))) return
  let name = names.find((a) => plain(a.name) == plain(host)) ?? names[0]
  return name ? name.data.replace(/[.]$/, '') : addresses(answers)[0]
}

/** What its owner reads while a name in use keeps its record: the change that
 * would move it comes last. */
export let leaveBe = (platform: string, name: string): string =>
  `Leave the record for ${name} as it is for now. Its last change appears ` +
  `here once ${platform} is ready to show your site there.`

/** The one sentence a record's setup step gives: the change to make where its
 * name already holds another value (`now`), else what the record is for.
 * An address is held by a record of another type, which this one replaces. `r`
 * is named in full. */
export let lineOf = (
  platform: string,
  name: string,
  r: Rec,
  now?: string,
): string =>
  now && /^[0-9.]+$/.test(now)
    ? `Replace the A record for ${plain(r.name)} (${now}) with this one. ` +
      'Where there is a Proxy status setting, choose DNS only.'
    : now
    ? `Change the record for ${plain(r.name)} from ${now} to ${r.value}.`
    : r.name.startsWith('_acme-challenge.')
    ? `Lets ${platform} make ${name} secure before it moves.`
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

/** One record a person adds where their domain's DNS is managed, as its records
 * view lists it: the Domains page's and the tools'. */
export type ToAdd = {
  type: string
  name: string
  value: string
  priority?: number
  arrived: boolean
  /** what it is for, or the change to make, in one sentence */
  purpose: string
  /** one of the records its mail needs, which the web does not */
  mail?: boolean
}

/** Whether a record is there yet, as its records view says it. */
export let foundWords = (arrived?: boolean): string =>
  arrived ? 'Found' : 'Not found yet'

/** What a records view says above its mail records. */
export let MAIL_TOO: string =
  'To send and receive mail at this domain, add these records too.'

/** The records view of `name`, for an owner who keeps its DNS: each record of
 * its web (`web`, none once it is live) and of its mail (`mail`, until every one
 * has arrived), with what it is for; which record to leave alone while it is
 * `held`; and why there are no mail records yet. At a bare name, `bare` is the
 * type its provider takes there (`./dns-hosts`), which its site record then
 * has.
 *
 * ```ts
 * import { toAdd } from '@yaks/domains/setup'
 * import { equal } from '@yaks/testing'
 *
 * let web = [{ type: 'CNAME', name: 'ada.com', value: 'origin.saas.x.test' }]
 * equal(toAdd('x.test', 'ada.com', { web, bare: 'ALIAS' }).records, [{
 *   type: 'ALIAS',
 *   name: 'ada.com',
 *   value: 'origin.saas.x.test',
 *   arrived: false,
 *   purpose: 'Makes ada.com show your x.test site.',
 * }])
 * ```
 */
export let toAdd = (
  platform: string,
  name: string,
  { web, mail, held, bare }: {
    web: (Rec & { found?: boolean; now?: string })[]
    mail?: {
      name: string
      records: (Rec & { priority?: number; arrived?: boolean })[]
    } | null
    held?: boolean
    bare?: string
  },
): { records?: ToAdd[]; hint?: string; mail?: string } => {
  let site = web.map(({ found, now, ...r }): ToAdd => ({
    ...r,
    type: bare && r.type == 'CNAME' && r.name == name ? bare : r.type,
    arrived: !!found,
    purpose: lineOf(platform, name, r, now),
  }))
  let sent = (mail?.records ?? []).map((r): ToAdd => ({
    ...r,
    arrived: !!r.arrived,
    mail: true,
    purpose: mailPurposeOf(platform, mail!.name, r),
  }))
  let records = [...site, ...sent]
  return {
    ...records.length ? { records } : {},
    ...held ? { hint: leaveBe(platform, name) } : {},
    ...mail && !mail.records.length
      ? {
        mail:
          `Mail at ${mail.name} is being set up; the records it needs appear here when they are ready.`,
      }
      : {},
  }
}

/** A record a person adds, by its type and name, and whether it has been
 * found. */
export type Sought = { type: string; name?: string; found?: boolean }

// What a person reads it called, by what it does: a TXT record proves the
// domain is theirs, or lets it be made secure before it moves; any other makes
// it show their site.
let called = (r: Sought) =>
  `The ${
    r.type != 'TXT'
      ? 'site'
      : r.name?.startsWith('_acme-challenge.')
      ? 'security'
      : 'ownership'
  } record`

/** What a domain still needs from its owner, in the words they read: each
 * record not found yet, and nothing once every one is. */
export let waitingOn = (records: Sought[]): string[] =>
  records.filter((r) => !r.found)
    .map((r) => `${called(r)} has not been found yet.`)

/** What its owner reads once every record is found, until the domain is live:
 * what is left is ours to do. */
export let FINISHING: string = 'We are finishing up. Nothing more to do.'

/** A domain's setup in lines an assistant can read out: each record, found or
 * not, and, once every one is found and until it is `live`,
 * {@link FINISHING}, or what is `held` back ({@link leaveBe}). */
export let reading = (
  records: Sought[],
  live: boolean,
  held?: string,
): string => {
  let missing = waitingOn(records)
  return [
    ...records.filter((r) => r.found)
      .map((r) => `✓ ${called(r)} has been found.`),
    ...missing.map((m) => `… ${m}`),
    ...held ? [`… ${held}`] : missing.length || live ? [] : [`… ${FINISHING}`],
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
  // A lookup that failed is no answer: nothing here guesses that a domain has no
  // mail.
  let mx = answered(await resolve(domain, 'MX'), domain, 'MX')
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

/** Why a site record is not found, from the answers DNS gave: the name was typed
 * in full, or another record holds the name. Nothing else makes a fix, and it
 * is undefined when DNS says nothing that explains it. */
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
  // A provider that proxies a record answers it with addresses, so at one they
  // say nothing about another record.
  let proxied = host?.name == 'cloudflare' &&
    here.every((a) => a.type == 1 || a.type == 28)
  if (here.length && !proxied) {
    return `Another record still holds ${name}: change it to this one, or delete it.`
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
        ? FINISHING
        : 'Waiting for DNS to show the records above.',
    },
    live,
  }
}
