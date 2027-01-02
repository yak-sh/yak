/**
 * Connecting a domain a person already owns by its nameservers: yaks.app makes
 * a zone for it, copies the records the domain answers today into that zone,
 * and the person's one action is to switch the nameservers at their registrar.
 * This is the pure core of that. It reaches no network: DNS lookups come in as
 * the `Resolve` of `./doh`, and the DNS provider that holds the zone as a
 * {@link Zones} port, which @yaks/cloudflare/zones fills.
 *
 * `domain_zone{name, space, account, provider, records, switched, confirmed,
 * signed, unsigned}` says the domain's zone was made for a space, and keeps a
 * copy of its records and how far its setup has come. It
 * is written before the zone is made and removed only with it, going to the
 * trash while the domain is detached. A space takes over only a zone its own
 * `domain_zone` or `domain_order` names, and removes only one made for it.
 * Whether the zone is pending or live, and its nameservers, are read from the
 * port by name and never stored.
 *
 * @module
 */

import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph/mint'
import { line } from '@yaks/query'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { hasMx, plain, type Reply, type Resolve, type Type } from './doh.ts'
import type { Rec } from './mod.ts'

/** A zone as its provider holds it: whether the provider sees the domain
 * naming its nameservers now (`active`) and whether it ever has
 * (`activated`), the `nameservers` it gave for the domain (none while the zone
 * is half made, which `make` finishes), the registrar the
 * domain is held at, where it knows, and when the zone was `made`. */
export type Standing = {
  id: string
  active: boolean
  activated?: boolean
  nameservers: string[]
  registrar?: string
  /** when the zone was made */
  made?: string
  /** whether it was its owner's before the domain was connected (`./theirs`):
   * no nameserver changes, and it is never removed */
  theirs?: boolean
}

/** What making a zone answers for a domain another account holds and will not
 * release. */
export type Held = { held: true }

/** What making a zone throws where the account takes no more, saying why in
 * the provider's words. Which zone makes way is a person's to decide. */
export class Full extends Error {
  override name = 'Full'
}

/** The DNS provider for the domain, scoped to its account. */
export type Zones = {
  /** Settle where a new zone goes, before it is made, and answer what its claim
   * records of that. */
  prepare?: () => Promise<{ account?: string; provider?: string } | undefined>
  /** The addresses of the host that sends a bare name on to its `www`, for a
   * provider whose bare names cannot be pointed at the site itself. */
  redirects?: () => Promise<string[] | undefined>
  /** the zone for a domain, or undefined where the account has none */
  standing: (name: string) => Promise<Standing | undefined>
  /** make a zone for a domain, throwing {@link Full} where the account takes
   * no more */
  make: (name: string) => Promise<Standing | Held>
  /** remove a zone */
  remove: (id: string) => Promise<void>
  /** have the provider copy the records it can find for the domain */
  scan: (id: string) => Promise<void>
  /** the records a zone holds */
  list: (id: string) => Promise<Rec[]>
  /** write records into a zone, leaving the ones already there */
  write: (id: string, records: Rec[]) => Promise<void>
  /** remove records from a zone, leaving the others */
  unwrite: (id: string, records: Rec[]) => Promise<void>
  /** take what was written for `name` out of a zone that is its owner's, and
   * put back what it replaced */
  leave?: (id: string, name: string) => Promise<void>
  /** An owner’s edits, kept apart from records installed for an attachment. */
  editor?: Pick<Zones, 'list' | 'write' | 'unwrite'>
}

// The DNS type number an answer of each type carries.
let NUMBER: Record<Type, number> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
  DS: 43,
  CAA: 257,
}

// The records of `type` a reply holds at `name` itself. A reply for a name
// that is an alias also carries the alias and what it leads to; those are not
// this name's records of that type.
let read = (reply: Reply, name: string, type: Type): Rec[] =>
  (reply.Answer ?? [])
    .filter((a) => a.type == NUMBER[type] && plain(a.name) == name)
    .map((a): Rec => {
      if (type == 'MX') {
        let [priority, server = ''] = a.data.trim().split(/\s+/)
        return {
          type,
          name,
          content: plain(server),
          priority: Number(priority),
        }
      }
      let named = ['CNAME', 'NS', 'SRV'].includes(type)
      return { type, name, content: named ? plain(a.data) : a.data }
    })

/** Common record types at one name. Public DNS cannot enumerate a zone. */
export let publicRecords = async (
  resolve: Resolve,
  name: string,
): Promise<Rec[]> =>
  (await Promise.all(
    (Object.keys(NUMBER) as Type[]).map(async (type) =>
      read(await resolve(name, type), name, type)
    ),
  )).flat()

// Names below the domain that people, mail programs and phones use: the site,
// mail servers, webmail, Google's calendar and drive, Microsoft 365's sign-in.
let HOSTS = [
  'www',
  'autodiscover',
  'autoconfig',
  'imap',
  'smtp',
  'pop',
  'pop3',
  'mx',
  'email',
  'webmail',
  'calendar',
  'contacts',
  'drive',
  'docs',
  'mta-sts',
  'sip',
  'lyncdiscover',
  'enterpriseregistration',
  'enterpriseenrollment',
]

// Names that hold only text: DMARC, and mail servers' TLS policy and reports.
let POLICIES = ['_dmarc', '_mta-sts', '_smtp._tls']

// The services a mail, calendar or phone program finds by SRV record.
let SERVICES = [
  '_autodiscover._tcp',
  '_imap._tcp',
  '_imaps._tcp',
  '_pop3._tcp',
  '_pop3s._tcp',
  '_submission._tcp',
  '_submissions._tcp',
  '_caldav._tcp',
  '_caldavs._tcp',
  '_carddav._tcp',
  '_carddavs._tcp',
  '_sip._tls',
  '_sipfederationtls._tcp',
]

// The DKIM selectors the common mail providers use, under `_domainkey`.
let DKIM = [
  'default',
  'google',
  'selector1',
  'selector2',
  'k1',
  'k2',
  'k3',
  's1',
  's2',
  'fm1',
  'fm2',
  'fm3',
  'sig1',
  'protonmail',
  'protonmail2',
  'protonmail3',
  'zoho',
  'zmail',
  'mail',
  'dkim',
  'resend',
]

// The names a record sends its reader on to: a mail or service host, an alias,
// or a name an SPF record says to read.
let onward = (r: Rec): string[] =>
  r.type == 'TXT'
    ? /^"?v=spf1/i.test(r.content)
      ? [
        ...r.content.matchAll(/(?:include:|\ba:|\bmx:|redirect=)([^\s"/%]+)/gi),
      ]
        .map((m) => plain(m[1]))
      : []
    : ['MX', 'CNAME', 'SRV'].includes(r.type)
    ? [plain(r.content.split(' ').at(-1)!)]
    : []

/** What a domain answers today that is worth keeping, and the lookups DNS gave
 * no answer to (`unread`): a record may be there that `records` lacks. */
export type Survey = {
  records: Rec[]
  email: boolean
  dnssec: boolean
  unread: { type: Type; name: string }[]
}

/** The live records of `domain` worth keeping, asked through `resolve`: at the
 * bare name its MX, TXT, A, AAAA and CAA; the names below it that sites, mail
 * programs and phones commonly use; their SRV records; `_dmarc` and the common
 * DKIM names; and every name inside the domain that one of those records sends
 * its reader on to, such as its own mail server. DNS lists no names, so a name
 * of the domain's own that nothing points at is not found.
 *
 * A domain that answers for any name at all (a wildcard) answers for each of
 * these too. A random name tells: the wildcard is kept as `*.<domain>`, and a
 * guessed name that only repeats it is left out. `email` says whether the domain
 * takes mail, and `dnssec` whether its registry holds a DS record, so DNSSEC is
 * on. */
export let surveyed = async (
  resolve: Resolve,
  domain: string,
): Promise<Survey> => {
  let d = plain(domain)
  let unread: Survey['unread'] = []
  let ask = async (name: string, type: Type): Promise<Reply> => {
    let reply = await resolve(name, type)
    if (![0, 3].includes(reply.Status)) unread.push({ type, name })
    return reply
  }
  let at = async (name: string, ...types: Type[]): Promise<Rec[]> =>
    (await Promise.all(
      types.map(async (t) => read(await ask(name, t), name, t)),
    )).flat()
  // A name that is an alias answers it to any type and holds nothing else, and
  // a name there is none of (3) holds nothing of any type.
  let below = async (
    name: string,
    first: Type,
    ...types: Type[]
  ): Promise<Rec[]> => {
    let reply = await ask(name, first)
    let alias = read(reply, name, 'CNAME')
    if (alias.length || reply.Status == 3) return alias
    return [...read(reply, name, first), ...await at(name, ...types)]
  }
  let under = (label: string) => `${label}.${d}`
  let random = under(`x${crypto.randomUUID().slice(0, 12)}`)
  let [mx, ds, bare, any, guessed] = await Promise.all([
    ask(d, 'MX'),
    ask(d, 'DS'),
    at(d, 'TXT', 'A', 'AAAA', 'CAA'),
    below(random, 'A', 'AAAA', 'MX', 'TXT'),
    Promise.all([
      ...HOSTS.map((h) => below(under(h), 'A', 'AAAA')),
      below(under('mail'), 'A', 'AAAA', 'MX', 'TXT'),
      ...POLICIES.map((p) => below(under(p), 'TXT')),
      ...DKIM.map((s) => below(under(`${s}._domainkey`), 'TXT')),
      ...SERVICES.map((s) => below(under(s), 'SRV', 'TXT')),
    ]),
  ])
  let wild = any.map((r) => ({ ...r, name: under('*') }))
  let repeats = new Set(wild.map(same))
  // The site's name is moved and `mail` is written to later, and a name with a
  // record of its own no longer answers the wildcard's, so both are kept whole.
  let own = [under('www'), under('mail')]
  let found = [
    ...read(mx, d, 'MX'),
    ...bare,
    ...guessed.flat().filter((r) =>
      own.includes(r.name) || !repeats.has(same({ ...r, name: under('*') }))
    ),
    ...wild,
  ]
  let seen = new Set([d, ...found.map((r) => r.name)])
  for (let next = found; next.length;) {
    let names = [...new Set(next.flatMap(onward))]
      .filter((n) => n.endsWith(`.${d}`) && !seen.has(n))
    names.forEach((n) => seen.add(n))
    next = (await Promise.all(
      names.map((n) => below(n, 'A', 'AAAA', 'TXT')),
    )).flat()
    found.push(...next)
  }
  return {
    records: found,
    email: hasMx(mx),
    dnssec: (ds.Answer ?? []).some((a) => a.type == NUMBER.DS),
    unread,
  }
}

// A record as DNS compares it: a TXT's text without its quotes, any other
// content as a name. An MX's priority is not part of it: the same server at
// another priority is the same server.
export let same = (r: Rec): string =>
  [
    r.type,
    plain(r.name),
    r.type == 'TXT'
      ? r.content.replace(/"\s*"/g, '').replace(/^"|"$/g, '')
      : plain(r.content),
  ].join(' ')

/** The `live` records of `domain` that `zone` does not hold, compared as DNS
 * compares them. The addresses and alias at the bare name and `www` are left
 * out: the site moves to yaks.app, which writes those itself. */
export let lacking = (live: Rec[], zone: Rec[], domain: string): Rec[] => {
  let d = plain(domain)
  let has = new Set(zone.map(same))
  let site = (r: Rec) =>
    ['A', 'AAAA', 'CNAME'].includes(r.type) &&
    [d, `www.${d}`].includes(plain(r.name))
  return live.filter((r) => !site(r) && !has.has(same(r)))
}

/** The provider deletes a pending zone at 28 days; ours go at this many ms. */
export let STALE: number = 25 * 86_400_000

/** Where connecting a domain stands. */
export type Stands =
  | 'prepare'
  | 'dnssec'
  | 'clearing'
  | 'confirm'
  | 'agree'
  | 'placing'
  | 'switch'
  | 'finishing'
  | 'live'
  | 'held'

/** Where connecting a domain stands, from what was read: its `zone` at the
 * provider, the nameservers DNS answers for it now (`live`), the records the
 * zone still lacks, whether DNSSEC is on at its registry, and whether the
 * site answers at it (`host`). DNSSEC comes before the switch: left on, the
 * domain stops answering once its nameservers change, and so it does for a DNS
 * server still holding the old DS record (`clearing`). The person agrees to the
 * records copied (`confirmed`) before the switch too, and one the zone still
 * lacks then is left behind knowingly. A zone that is its owner's waits only
 * for them to `agree` to the records, and then for those to answer
 * (`placing`). */
export let stands = (
  { zone, live, lacking, dnssec, host, clearing, confirmed }: {
    zone?: Standing | Held
    live: string[]
    lacking: Rec[]
    dnssec: boolean
    host: boolean
    clearing?: boolean
    confirmed?: boolean
  },
): Stands => {
  if (zone && 'held' in zone) return 'held'
  if (zone?.theirs) {
    return !zone.active
      ? 'prepare'
      : !confirmed
      ? 'agree'
      : host
      ? 'live'
      : 'placing'
  }
  if (!zone?.nameservers.length || lacking.length && !confirmed) {
    return 'prepare'
  }
  if (dnssec) return 'dnssec'
  let ours = new Set(zone.nameservers.map(plain))
  let switched = zone.active ||
    live.length > 0 && live.every((n) => ours.has(plain(n)))
  if (!switched) {
    return clearing ? 'clearing' : confirmed ? 'switch' : 'confirm'
  }
  return host ? 'live' : 'finishing'
}

/** Where a domain stands, in one plain sentence for the person who owns it. */
export let said = (
  stands: Stands,
  { domain, registrar }: { domain: string; registrar?: string },
): string => {
  let at = registrar ? ` at ${registrar}` : ''
  return {
    prepare: `Getting ${domain} ready`,
    dnssec: `Waiting for DNSSEC to be turned off${at}`,
    clearing: 'DNSSEC is off. Waiting a day for that to reach everyone',
    confirm: `Waiting for you to check the records found for ${domain}`,
    agree: `Waiting for you to agree to the records we add for ${domain}`,
    placing: 'Your records are being added. We are finishing up',
    switch: `Waiting for the nameservers to change${at}`,
    finishing: 'The nameservers have changed. We are finishing up',
    live: 'Live',
    held:
      `${domain} is locked by the company that runs it now, until they release it`,
  }[stands]
}

/** `words` as a sentence: ended with a period, unless one ends it already
 * (a registrar named "Namecheap, Inc."). */
export let sentence = (words: string): string =>
  words.endsWith('.') ? words : `${words}.`

// What a domain's claim keeps of how far its setup has come.
type Claim = {
  manual_sites?: string[]
  records?: Rec[]
  placed?: string | null
  switched?: string | null
  confirmed?: string | null
  signed?: string | null
  unsigned?: string | null
}

// The longest a DNS server holds a DS record: `.com` and `.net` give it a day,
// and `.org` and `.nl` an hour (read 2026-12-30).
let HOLDS = 86_400_000

// When a domain whose DNSSEC was on is safe to switch, once it is seen off.
let clearAt = (c: Claim): number | undefined =>
  c.unsigned ? Date.parse(c.unsigned) + HOLDS : undefined

// Whether DNS servers may still hold the DS record of a domain that had one.
let clearing = (c: Claim, now = Date.now()): boolean =>
  !!c.signed && !(now >= (clearAt(c) ?? Infinity))

let untilOf = (c: Claim): { until?: string } => {
  let at = clearAt(c)
  return at && clearing(c) ? { until: new Date(at).toISOString() } : {}
}

/** A connected domain at a glance: where it stands and that in a sentence,
 * the nameservers to set, its registrar where known, and whether it has
 * email. */
export type Glanced = {
  stands: Stands
  said: string
  nameservers: string[]
  registrar?: string
  email: boolean
}

/** Glance at a connected domain: its zone, the nameservers DNS answers, and
 * whether DNSSEC is on and it takes mail. It changes nothing and compares no
 * records, so it is cheap enough for a page that asks again and again;
 * {@link checked} is the full look. `host` says the site already answers at
 * it; without it a switched domain stands at `finishing`. */
export let glanced = async (
  p: Pick<ZonePorts, 'resolve' | 'zones'> & {
    graph: Pick<ZonePorts['graph'], 'read'>
  },
  name: string,
  host = false,
): Promise<Glanced> => {
  let domain = plain(name)
  let [zone, ns, ds, mx, [row]] = await Promise.all([
    p.zones.standing(domain),
    p.resolve(domain, 'NS'),
    p.resolve(domain, 'DS'),
    p.resolve(domain, 'MX'),
    p.graph.read(line`.domain_zone.name=${domain}&?trashed`),
  ])
  let claim = (row?.domain_zone ?? {}) as Claim
  let now = stands({
    zone,
    live: read(ns, domain, 'NS').map((r) => r.content),
    lacking: [],
    dnssec: (ds.Answer ?? []).some((a) => a.type == NUMBER.DS),
    host,
    clearing: clearing(claim),
    confirmed: !!claim.confirmed,
  })
  return {
    stands: now,
    said: sentence(said(now, { domain, registrar: zone?.registrar })),
    nameservers: zone?.nameservers ?? [],
    ...zone?.registrar ? { registrar: zone.registrar } : {},
    email: hasMx(mx),
  }
}

/** What the person who owns a connected domain does next, as Markdown: where
 * it stands in a sentence, and under it the one thing to do while it waits on
 * them. Nothing here is a record to add. */
export let nextStep = (g: Glanced, name: string): string => {
  let domain = plain(name)
  let at = g.registrar ? `to ${g.registrar}` : `where ${domain} was bought`
  let line = g.said
  if (g.stands == 'dnssec') {
    return `${line}\n\nSign in ${at} and turn DNSSEC off for ${domain}. ` +
      `Left on, ${domain} stops answering once its nameservers change.`
  }
  if (g.stands == 'confirm') {
    return `${line}\n\nYour Operator goes over them with you. Then you get ` +
      `the nameservers to set for ${domain}.`
  }
  if (g.stands == 'agree') {
    return `${line}\n\nYour Operator shows you each one, then adds them for ` +
      `you. Everything else ${domain} has stays as it is.`
  }
  if (g.stands != 'switch') return line
  return [
    line,
    `Sign in ${at} and replace every nameserver ${domain} has with these two.`,
    g.nameservers.map((n) => `- \`${n}\``).join('\n'),
    ...g.email
      ? [`${domain}’s email keeps working. Its mail records were copied first.`]
      : [],
    'The change is usually seen within minutes and can take a day.',
  ].join('\n\n')
}

/** What preparing a domain reaches outside through. */
export type ZonePorts = {
  resolve: Resolve
  zones: Zones
  graph: {
    read: (q: ReturnType<typeof line>) => Promise<Bundle[]>
    apply: (bundles: Bundle[]) => Promise<unknown>
  }
}

/** A prepared domain: where it stands, the nameservers to switch it to, its
 * registrar where known, whether it has email, and the live records the zone
 * could not be given. */
export type Connected = {
  stands: Stands
  nameservers: string[]
  registrar?: string
  email: boolean
  lacking: Rec[]
  /** the records its zone holds, for its owner to go over */
  records: Rec[]
  /** whether they have */
  confirmed: boolean
  /** when the nameservers may change, while DNSSEC's old record is held */
  until?: string
  /** the lookups DNS did not answer, where a live record may have been missed */
  unread?: Survey['unread']
}

/** The types of record that say where a name's site is. */
export let SITE: string[] = ['A', 'AAAA', 'CNAME', 'ALIAS']

// Whether `records` hold anything a visitor to `name` reaches.
let sited = (records: Rec[], name: string): boolean =>
  records.some((r) => SITE.includes(r.type) && plain(r.name) == name)

// Whether DNSSEC is on, or undefined where DNS did not say.
let signing = (survey: Survey): boolean | undefined =>
  survey.unread.some((u) => u.type == 'DS') ? undefined : survey.dnssec

// A name's records at the host that sends it on.
export let sentTo = (name: string, addresses: string[]): Rec[] =>
  addresses.map((content) => ({
    type: content.includes(':') ? 'AAAA' : 'A',
    name,
    content,
  }))

// Keep what was seen of a domain on its claim, and answer the claim: the records
// its zone holds, that the domain uses it, that DNSSEC is on or has gone off
// (`dnssec`, undefined where DNS did not say), and that its owner agreed to the
// records. A zone suddenly empty is not taken for its records.
export let noted = async (
  graph: ZonePorts['graph'],
  domain: string,
  { records, active, dnssec, confirmed }: {
    records: Rec[]
    active: boolean
    dnssec?: boolean
    confirmed?: boolean
  },
): Promise<Claim> => {
  let [row] = await graph.read(line`.domain_zone.name=${domain}&?trashed`)
  if (!row) return {}
  let had = row.domain_zone as Claim
  let at = new Date().toISOString()
  let order = (all: Rec[] = []) =>
    JSON.stringify(
      all.map((r) => [r.type, r.name, r.content, r.priority ?? null].join(' '))
        .sort(),
    )
  let next = {
    ...records.length && order(records) != order(had.records)
      ? { records }
      : {},
    ...active && !had.switched ? { switched: at } : {},
    ...confirmed && !had.confirmed ? { confirmed: at } : {},
    ...dnssec && !had.signed ? { signed: at } : {},
    ...dnssec && had.unsigned ? { unsigned: null } : {},
    ...dnssec === false && had.signed && !had.unsigned ? { unsigned: at } : {},
  }
  if (Object.keys(next).length) {
    await graph.apply([{ entity: { eid: row.entity.eid }, domain_zone: next }])
  }
  return { ...had, ...next }
}

// What a reference reads back as: an eid, or the entity it names.
let idOf = (v: unknown): string | undefined =>
  typeof v == 'string' ? v : (v as { eid?: string } | null | undefined)?.eid

// The orders for `domain` here that hold it or may yet: each one's space, and
// whether the registry holds it, which is when its zone is made.
export let buyers = async (
  graph: ZonePorts['graph'],
  domain: string,
): Promise<{ space?: string; held: boolean }[]> =>
  (await graph.read(
    line`.domain_order.name=${domain}&!domain_refused&?domain_registered`,
  )).map((b) => ({
    space: idOf((b.domain_order as { space?: unknown }).space),
    held: !!b.domain_registered,
  }))

export let elsewhere = (domain: string): CallError =>
  new CallError('conflict', `${domain} is already connected in another space`)

/** Prepare `name` for its nameservers to be switched: write `domain_zone`,
 * make its zone where the account has none, have the provider scan, and write
 * the live records the zone lacks. Run again it makes nothing twice, and one
 * cut off part way finishes. Refused, with nothing changed: a domain another
 * space connected or bought, and a zone already on the account that was not
 * made for `space`. No zone is removed to make room: an account that takes no
 * more throws {@link Full}. `confirmed` says the domain's owner went over the
 * records an earlier call answered; a first call lists them whatever it says,
 * and none is taken while DNS does not say whether DNSSEC is on. */
export let connected = async (
  p: ZonePorts,
  { name, space, confirmed }: {
    name: string
    space: string
    confirmed?: boolean
  },
): Promise<Connected> => {
  let domain = plain(name)
  let [row] = await p.graph.read(line`.domain_zone.name=${domain}&?trashed`)
  let owner = idOf((row?.domain_zone as { space?: unknown } | undefined)?.space)
  if (owner && owner != space) throw elsewhere(domain)
  let [survey, ns, had, bought] = await Promise.all([
    surveyed(p.resolve, domain),
    p.resolve(domain, 'NS'),
    p.zones.standing(domain),
    buyers(p.graph, domain),
  ])
  // A zone already there with no `domain_zone` of this space's is used only
  // where this space bought the domain.
  if (bought.some((o) => o.space != space)) throw elsewhere(domain)
  if (had && !owner) {
    if (!bought.some((o) => o.held)) {
      throw new CallError(
        'conflict',
        refusalWords(
          `${domain} cannot be connected: we already hold DNS for it that was `,
          'not set up for this space. Nothing has changed. ',
          commandRef('domain_attach'),
          ' still serves a domain whose owner adds its records.',
        ),
      )
    }
  }
  // The row before the zone, so no zone is left that no space can claim.
  let eid = row?.entity.eid ?? mint()
  if (!row) {
    let where = await p.zones.prepare?.()
    await p.graph.apply([{
      entity: { eid },
      domain_zone: { name: domain, space, ...where },
    }])
  }
  // No zone, no row. Where the provider can't say whether it made one, the row
  // stays, and `kept` looks again.
  let unmade = () => p.graph.apply([{ entity: { eid }, domain_zone: null }])
  let zone = had?.nameservers.length
    ? had
    : await p.zones.make(domain).catch(async (e) => {
      if (!await p.zones.standing(domain).catch(() => true)) await unmade()
      throw e
    })
  if ('held' in zone) {
    await unmade()
    return {
      stands: 'held',
      nameservers: [],
      email: survey.email,
      lacking: [],
      records: [],
      confirmed: false,
    }
  }
  // Connected again after a detach, the row comes out of the trash. Records
  // agreed to in a zone since gone were not this one's, so they are gone over
  // again.
  let stale = !had && !!(row?.domain_zone as Claim | undefined)?.confirmed
  if (row?.trashed || stale) {
    await p.graph.apply([{
      entity: { eid },
      ...row?.trashed ? { trashed: null } : {},
      ...stale ? { domain_zone: { confirmed: null } } : {},
    }])
  }
  if (!had) await p.zones.scan(zone.id)
  let held = await p.zones.list(zone.id)
  let missing = lacking(survey.records, held, domain)
  // The old site's records too, unproxied: from the switch until ours is
  // ready ({@link settled}) both names answer as they did.
  let old = zone.active ? [] : survey.records
    .filter((r) =>
      SITE.includes(r.type) && [domain, `www.${domain}`].includes(r.name) &&
      !sited(held, r.name)
    )
    .map((r) => ({ ...r, proxied: false }))
  if (missing.length || old.length) {
    await p.zones.write(zone.id, [...missing, ...old])
    held = await p.zones.list(zone.id)
    missing = lacking(survey.records, held, domain)
  }
  let dnssec = signing(survey)
  let claim = await noted(p.graph, domain, {
    records: held,
    active: zone.active,
    dnssec,
    confirmed: confirmed && !!row && !!had && dnssec !== undefined,
  })
  return {
    stands: stands({
      zone,
      live: read(ns, domain, 'NS').map((r) => r.content),
      lacking: missing,
      dnssec: survey.dnssec,
      host: false,
      clearing: clearing(claim),
      confirmed: !!claim.confirmed,
    }),
    records: held,
    confirmed: !!claim.confirmed,
    ...untilOf(claim),
    nameservers: zone.nameservers,
    ...zone.registrar ? { registrar: zone.registrar } : {},
    email: survey.email,
    lacking: missing,
    ...survey.unread.length ? { unread: survey.unread } : {},
  }
}

/** A hostname of a connected domain: its row, the place it serves, how far it
 * has come, and the proof of ownership it was asked for (`verification`) or
 * gave (`verified`). */
export type Served = {
  eid: string
  name: string
  serves?: string | null
  /** the name it sends its visitors to */
  to?: string | null
  stage?: string | null
  verification?: { value?: string } | null
  verified?: unknown
}

/** What looking after a connected domain reaches beyond preparing it. */
export type SettlePorts = ZonePorts & {
  /** the name a site record points at, `origin.saas.<platform>` */
  origin: string
  /** the live hostnames `space` holds at a domain and its `www` */
  hosts: (domain: string, space: string) => Promise<Served[]>
  /** attach a hostname to the place it serves and answer the records its DNS
   * needs now: its proofs, mail and the site record at `origin`. While the
   * name is still `showing` its old site, its certificate is validated ahead
   * of the move, and the site record is answered only once it would serve over
   * HTTPS at once */
  attach: (
    name: string,
    serves: string | undefined,
    space: string,
    showing: boolean,
  ) => Promise<Rec[]>
  /** hold a name that another host sends on, and answer the records it needs
   * beside its address, its mail and its certificate's, and whether that host
   * would serve it over HTTPS at once (`ready`) */
  hold: (
    name: string,
    serves: string | undefined,
    space: string,
  ) => Promise<{ records: Rec[]; ready: boolean }>
  /** whether a site answers at a URL */
  answers: (url: string) => Promise<boolean>
  /** where a URL redirects, or null where it does not or gives no answer */
  sends: (url: string) => Promise<string | null>
}

/** Put a connected domain's site on its zone, once the zone is active: each
 * hostname the domain has is attached and its proofs written, which changes
 * nothing a visitor sees. A name that shows nothing moves at once. Of those
 * still showing the old site, none moves until all would serve over HTTPS at
 * once, since one can be an alias of the other; then the name that serves moves
 * before the one that sends to it. `records` is what the zone holds. A
 * hostname whose site record already points at the origin is left alone, so
 * run again it goes on from where it was. Where the provider's bare names are
 * sent on by another host (`redirects`), a name that sends to another is
 * pointed at that host's addresses instead, once that host has a certificate
 * for it. Answers whether every hostname is in
 * place. */
export let settled = async (
  p: SettlePorts,
  { name, space }: { name: string; space: string },
  zone: Standing,
  records: Rec[],
  manual: string[] = [],
): Promise<boolean> => {
  let names = new Set(manual)
  let hosts = (await p.hosts(plain(name), space)).filter((h) => h.serves)
    .sort((a, b) => Number(!!a.to) - Number(!!b.to))
  let ours = (r: Rec, host: string) =>
    r.type == 'CNAME' && plain(r.name) == host &&
    plain(r.content) == plain(p.origin)
  let old = (host: string) =>
    records.filter((r) =>
      SITE.includes(r.type) && plain(r.name) == host && !ours(r, host)
    )
  let moving: { site: Rec[]; old: Rec[] }[] = []
  let addresses = await p.zones.redirects?.() ?? []
  let waits = false
  for (let h of hosts) {
    if (names.has(h.name)) continue
    if (h.to && addresses.length) {
      let site = sentTo(h.name, addresses)
      let ours = new Set(site.map(same))
      let at = records.filter((r) =>
        SITE.includes(r.type) && plain(r.name) == h.name
      )
      let was = at.filter((r) => !ours.has(same(r)))
      if (!was.length && at.length == site.length) continue
      let beside = await p.hold(h.name, h.serves ?? undefined, space)
      if (beside.records.length) await p.zones.write(zone.id, beside.records)
      // Nothing is pointed at a host with no certificate for it yet.
      if (!beside.ready) {
        waits = true
        continue
      }
      // The old site stays until the name it is sent on to serves ours: that
      // one moves now with its certificate, or moved before and answers.
      let next = h.to
      let there = moving.some((m) => m.site[0]?.name == next) ||
        records.some((r) => SITE.includes(r.type) && plain(r.name) == next) &&
          await p.answers(`https://${next}/`)
      if (was.length && !there) {
        waits = true
        continue
      }
      moving.push({ site, old: was })
      continue
    }
    if (records.some((r) => ours(r, h.name))) continue
    let was = old(h.name)
    let showing = was.length > 0
    let needed = await p.attach(h.name, h.serves ?? undefined, space, showing)
    // A name that shows nothing has nothing to keep up: all of it goes now.
    let now = showing ? needed.filter((r) => !ours(r, h.name)) : needed
    if (now.length) await p.zones.write(zone.id, now)
    if (showing) {
      moving.push({ site: needed.filter((r) => ours(r, h.name)), old: was })
    }
  }
  if (moving.some((a) => !a.site.length)) return false
  for (let { site, old } of moving) {
    if (old.length) await p.zones.unwrite(zone.id, old)
    // A name left with no record answers nobody, so the old ones go back.
    await p.zones.write(zone.id, site).catch(async (e) => {
      await p.zones.write(zone.id, old.map((r) => ({ ...r, proxied: false })))
      throw e
    })
  }
  return hosts.length > 0 && !waits
}

// `settled`, where the zone may be written. One that is its owner's is written
// only once they agree, and not again once every record was placed: what they
// change after that is theirs to change.
let placing = async (
  p: SettlePorts,
  of: { name: string; space: string },
  zone: Standing,
  records: Rec[],
  claim: Claim,
): Promise<boolean> => {
  if (!zone.active) return false
  if (!zone.theirs) {
    return await settled(p, of, zone, records, claim.manual_sites)
  }
  if (claim.placed) return true
  if (
    !claim.confirmed || !await settled(p, of, zone, records, claim.manual_sites)
  ) return false
  let [row] = await p.graph.read(line`.domain_zone.name=${plain(of.name)}`)
  if (row) {
    await p.graph.apply([{
      entity: { eid: row.entity.eid },
      domain_zone: { placed: new Date().toISOString() },
    }])
  }
  return true
}

// How many of a zone's mail records a look asks DNS about.
let ASKED = 30

/** A connected domain as a look found it: where it stands and that in a
 * sentence, the nameservers to set and the ones DNS answers now, its registrar
 * where known, whether its site answers at each name, and how many of the
 * zone's mail records DNS still answers, with the ones it does not (`gone`). */
export type Checked = {
  stands: Stands
  said: string
  nameservers: string[]
  seen: string[]
  registrar?: string
  /** when the nameservers may change, while DNSSEC's old record is held */
  until?: string
  site: { name: string; answers: boolean }[]
  /** whether the zone is its owner's, whose nameservers stay */
  theirs?: boolean
  mail: { kept: number; gone: Rec[] }
}

/** Look at a connected domain: read its zone, the nameservers DNS answers and
 * its live records, put its site on the zone once the zone is active
 * ({@link settled}), and ask whether the site answers over HTTPS at the bare
 * name and `www` and whether each MX, TXT and SRV record the zone holds
 * still answers. A domain with no zone stands at `prepare`. */
export let checked = async (
  p: SettlePorts,
  { name, space }: { name: string; space: string },
): Promise<Checked> => {
  let domain = plain(name)
  let [zone, survey, ns] = await Promise.all([
    p.zones.standing(domain),
    surveyed(p.resolve, domain),
    p.resolve(domain, 'NS'),
  ])
  let seen = read(ns, domain, 'NS').map((r) => r.content)
  if (!zone) {
    return {
      stands: 'prepare',
      said: said('prepare', { domain }),
      nameservers: [],
      seen,
      site: [],
      mail: { kept: 0, gone: [] },
    }
  }
  let records = await p.zones.list(zone.id)
  let claim = await noted(p.graph, domain, {
    records,
    active: zone.active,
    dnssec: signing(survey),
  })
  let placed = await placing(p, { name: domain, space }, zone, records, claim)
  let site = await Promise.all(
    [domain, `www.${domain}`].map(async (name) => ({
      name,
      answers: await p.answers(`https://${name}/`),
    })),
  )
  let mail = records
    .filter((r) => ['MX', 'TXT', 'SRV'].includes(r.type))
    .slice(0, ASKED)
  let asked = [...new Set(mail.map((r) => `${r.type} ${plain(r.name)}`))]
  let live = (await Promise.all(asked.map(async (key) => {
    let [type, at] = key.split(' ') as [Type, string]
    return read(await p.resolve(at, type), at, type)
  }))).flat()
  let has = new Set(live.map(same))
  let gone = mail.filter((r) => !has.has(same(r)))
  let now = stands({
    zone,
    live: seen,
    lacking: lacking(survey.records, records, domain),
    dnssec: survey.dnssec,
    host: placed && site.every((s) => s.answers),
    clearing: clearing(claim),
    confirmed: !!claim.confirmed,
  })
  return {
    ...untilOf(claim),
    stands: now,
    said: said(now, { domain, registrar: zone.registrar }),
    nameservers: zone.nameservers,
    ...zone.theirs ? { theirs: true } : {},
    seen,
    ...zone.registrar ? { registrar: zone.registrar } : {},
    site,
    mail: { kept: mail.length - gone.length, gone },
  }
}

/** What a space's owners are told when a domain's setup is put away. */
export type Note = { subject: string; body: string }

// What a note says of the domain's hostnames: `left` names the ones that stay.
let listed = (left: string[]) =>
  left.length
    ? `${left.join(' and ')} ${left.length > 1 ? 'are' : 'is'} still on your ` +
      'Domains page, where you can see what is needed there or remove ' +
      `${left.length > 1 ? 'them' : 'it'}.`
    : 'Nothing of that setup is left waiting on your Domains page.'

/** The note for a domain whose nameservers never changed. */
export let putAway = (domain: string, left: string[]): Note => ({
  subject: `${domain} was not connected`,
  body: `We got ${domain} ready to move to us 25 days ago, and its ` +
    'nameservers have not been changed to ours, so we have put that setup ' +
    `away. That changes nothing about ${domain}: it works as it did. ` +
    `${listed(left)}\n\nTo connect it, reply to this email or ask your ` +
    `Operator to connect ${domain} again.`,
})

/** The note for a domain whose zone the provider no longer has. A zone that
 * moved away and one never switched to are both dropped, and nothing here
 * tells them apart, so it says neither. */
export let dropped = (domain: string, left: string[]): Note => ({
  subject: `${domain} is no longer connected`,
  body: `The DNS setup we had for ${domain} is gone, so it is no longer ` +
    'connected. That usually follows a while without the domain using our ' +
    `nameservers. ${listed(left)}\n\nTo connect it again, reply to this ` +
    `email or ask your Operator to connect ${domain}. Set the nameservers ` +
    'you are given then, which may not be the ones from before.',
})

// How long a `domain_zone` with no zone is taken for one still being made.
let MAKING = 3_600_000

/** Keep one connected domain with nobody looking, at `now` (ms): put its site
 * on its zone once the zone is active. A zone never active that has waited 25
 * days for its nameservers is removed, unless the domain names them by now.
 * One that has been active is left for its provider to keep or drop. Once a
 * zone is gone, removed here or by its provider, remove its `domain_zone`.
 * Where every hostname the space holds at the domain is still pending and none
 * has been asked to prove it is theirs, they are only what {@link connected}'s
 * caller wrote, so they are deleted too; otherwise they stay and the note names
 * them. The owners are told where the space held a name of the domain. `since`
 * is when the row was written: one just written with no zone is left for
 * `connected` to make it. A detached domain's row (`trashed`) is left while its
 * zone stands, then removed with nobody told. Answers what it did. */
export let kept = async (
  p: SettlePorts & { tell: (space: string, note: Note) => Promise<void> },
  { eid, name, space, since, trashed, switched, signed, unsigned }: {
    eid: string
    name: string
    space: string
    since?: string
    trashed?: boolean
    switched?: string
    signed?: string
    unsigned?: string | null
  },
  now: number,
): Promise<'settled' | 'waiting' | 'removed'> => {
  let domain = plain(name)
  let zone = await p.zones.standing(domain)
  // A detached domain's row stays as long as its zone does, and goes quietly.
  if (trashed) {
    if (zone) return 'waiting'
    await p.graph.apply([{ entity: { eid }, domain_zone: null }])
    return 'removed'
  }
  // An owner's own zone is read only while something is left to write there.
  if (zone?.theirs) {
    let [row] = await p.graph.read(line`.domain_zone.name=${domain}`)
    let claim = (row?.domain_zone ?? {}) as Claim
    if (claim.placed) return 'settled'
    if (!claim.confirmed) return 'waiting'
  }
  if (zone?.active) {
    let records = await p.zones.list(zone.id)
    let claim = await noted(p.graph, domain, { records, active: true })
    await placing(p, { name: domain, space }, zone, records, claim)
    return 'settled'
  }
  if (zone?.theirs) return 'waiting'
  // One that was live is no setup that never finished.
  if (zone && (zone.activated || switched)) return 'waiting'
  // The day after DNSSEC goes off starts with nobody looking.
  if (zone && signed && !unsigned) {
    let ds = await p.resolve(domain, 'DS')
    if ([0, 3].includes(ds.Status)) {
      await noted(p.graph, domain, {
        records: [],
        active: false,
        dnssec: (ds.Answer ?? []).some((a) => a.type == NUMBER.DS),
      })
    }
  }
  if (zone && now - Date.parse(zone.made ?? '') <= STALE) return 'waiting'
  // A zone that does not say when it was made is not known to be stale.
  if (zone && !zone.made) return 'waiting'
  if (!zone && now - Date.parse(since ?? '') < MAKING) return 'waiting'
  if (zone) {
    // A domain can have switched before its provider sees it, and removing
    // the zone then takes it off the air. A failed lookup does not say it
    // hasn't.
    let ours = new Set(zone.nameservers.map(plain))
    let ns = await p.resolve(domain, 'NS')
    let named = read(ns, domain, 'NS').some((r) => ours.has(r.content))
    if (named || ![0, 3].includes(ns.Status)) return 'waiting'
    await p.zones.remove(zone.id)
  }
  let hosts = await p.hosts(domain, space)
  let unasked = hosts.every((h) =>
    h.stage == 'pending' && !h.verified && !h.verification?.value
  )
  let gone = unasked ? hosts.map((h) => h.eid) : []
  await p.graph.apply([
    ...gone.includes(eid) ? [] : [{ entity: { eid }, domain_zone: null }],
    ...gone.map((eid) => ({ entity: { eid }, tombstone: {} })),
  ])
  let left = unasked ? [] : hosts.map((h) => h.name)
  if (hosts.length) {
    await p.tell(space, (zone ? putAway : dropped)(domain, left))
  }
  return 'removed'
}

/** What an owner is told before a connected domain's zone is removed. */
export let unanswered = (domain: string): string =>
  `every DNS record we hold for ${domain}, its mail records included. Until ` +
  `its nameservers are changed where it was bought, no site or email at ` +
  `${domain} works, even one hosted elsewhere`

/** What an owner is told before our records are taken out of a zone that is its
 * owner's own (`./theirs`). */
export let takenOut = (name: string): string =>
  `the DNS records we added for ${name} where its owner keeps its DNS. Any ` +
  'they replaced are put back, and every other record stays'

/** The zone made for `space` that `name` is in, and whether another hostname
 * still uses it (`used`): any other at the domain or below it, whichever space
 * holds it, and one in the trash too, since it can be restored. Null where no
 * zone here was made for `space`, and for a bought domain, whose zone is the
 * registry's to keep. */
export let zoneAt = async (
  graph: ZonePorts['graph'],
  { name, space }: { name: string; space: string },
): Promise<
  { eid: string; domain: string; used: boolean; theirs: boolean } | null
> => {
  let host = plain(name)
  let labels = host.split('.')
  // The name and each one above it, down to two labels.
  let above = labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'))
  let [row] = (await graph.read(
    line`.domain_zone.name=${above}&.domain_zone.space=${space}&?trashed`,
  )).map((b) => ({
    eid: b.entity.eid,
    domain: plain((b.domain_zone as { name: string }).name),
    theirs: !!(b.domain_zone as { connection?: unknown }).connection,
  })).sort((a, b) => b.domain.length - a.domain.length)
  if (!row || (await buyers(graph, row.domain)).length) return null
  let held = await graph.read(line`.hostname.name~=${row.domain}&?trashed`)
  let used = held.some((b) => {
    let other = plain((b.hostname as { name: string }).name)
    return other != host &&
      (other == row.domain || other.endsWith(`.${row.domain}`))
  })
  return { ...row, used }
}

/** What releasing a name came to: the domain, and whether its zone is let go.
 * In a zone that is its owner's (`theirs`) only our records went, and they are
 * still there (`left`) where its account could no longer be reached. */
export type Unzoned = {
  domain: string
  gone: boolean
  theirs?: boolean
  left?: boolean
}

/** Take `name` out of the zone made for `space` as the space releases it for
 * good. While another hostname uses the zone ({@link zoneAt}) it stays, and
 * only `records`, the ones `name` was given, are removed: left behind, they
 * would point the name at whoever attached it next. With the last name goes
 * the zone and then its `domain_zone`, so a run cut off finishes on the next.
 * A space being erased (`closing`) takes the zone whichever names use it,
 * since a zone no `domain_zone` names is one nobody can connect again. Any
 * other zone is left. Answers the domain and whether its zone is gone. */
export let unzoned = async (
  p: Pick<ZonePorts, 'zones' | 'graph'>,
  { name, space, records, closing }: {
    name: string
    space: string
    records: Rec[]
    closing?: boolean
  },
): Promise<Unzoned | null> => {
  let at = await zoneAt(p.graph, { name, space })
  if (!at) return null
  let { domain, eid, used } = at
  let zone = await p.zones.standing(domain)
  if (zone?.theirs) {
    let gone = !used || !!closing
    let left =
      await (gone ? p.zones.remove(zone.id) : p.zones.leave!(zone.id, name))
        .then(() => false, (e) => {
          // An owner who took back the use of their account keeps what is there.
          if (e instanceof CallError && e.code == 'access') return true
          throw e
        })
    if (gone) {
      await p.graph.apply([{ entity: { eid }, domain_zone: null }])
    }
    return { domain, gone, theirs: true, ...left ? { left } : {} }
  }
  if (used && !closing) {
    let given = new Set(records.map(same))
    let old = zone
      ? (await p.zones.list(zone.id)).filter((r) => given.has(same(r)))
      : []
    if (old.length) await p.zones.unwrite(zone!.id, old)
    return { domain, gone: false }
  }
  if (zone) await p.zones.remove(zone.id)
  await p.graph.apply([{ entity: { eid }, domain_zone: null }])
  return { domain, gone: true }
}
