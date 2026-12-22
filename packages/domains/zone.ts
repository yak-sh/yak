/**
 * Connecting a domain a person already owns by its nameservers: yaks.app makes
 * a zone for it, copies the records the domain answers today into that zone,
 * and the person's one action is to switch the nameservers at their registrar.
 * This is the pure core of that. It reaches no network: DNS lookups come in as
 * the `Resolve` of `./doh`, and the DNS provider that holds the zone as a
 * {@link Zones} port, which @yaks/cloudflare/zones fills.
 *
 * `domain_zone{name, space}` on the domain's row says yaks.app answers the
 * domain's DNS. Whether the zone is pending or live, and its nameservers, are
 * read from the port by name and never stored.
 *
 * @module
 */

import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph/mint'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import { hasMx, plain, type Reply, type Resolve, type Type } from './doh.ts'
import type { Rec } from './mod.ts'

/** A zone as its provider holds it: whether the provider has seen the
 * domain's nameservers change to its own (`active`), the `nameservers` it gave
 * for the domain, the registrar the domain is held at, where it knows, and
 * when the zone was `made`. */
export type Standing = {
  id: string
  active: boolean
  nameservers: string[]
  registrar?: string
  /** when the zone was made */
  made?: string
}

/** What making a zone answers for a domain another account holds and will not
 * release. */
export type Held = { held: true }

/** A zone still waiting for its nameservers, and when it was made. */
export type Pending = { id: string; name: string; made: string }

/** How many zones the account has of each standing. */
export type Counts = { active: number; pending: number }

/** The DNS provider that holds the zones, on the host's account. */
export type Zones = {
  /** the zone for a domain, or undefined where the account has none */
  standing: (name: string) => Promise<Standing | undefined>
  /** make a zone for a domain */
  make: (name: string) => Promise<Standing | Held>
  /** how many zones the account has, active and pending */
  counts: () => Promise<Counts>
  /** the account's pending zones */
  pending: () => Promise<Pending[]>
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
}

// The DNS type number an answer of each type carries.
let NUMBER: Record<Type, number> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  MX: 15,
  TXT: 16,
  AAAA: 28,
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
      let named = type == 'CNAME' || type == 'NS'
      return { type, name, content: named ? plain(a.data) : a.data }
    })

// Names below the domain that mail programs and the site use.
let HOSTS = ['www', 'autodiscover', 'autoconfig']

// The DKIM selectors the common mail providers use, under `_domainkey`.
let DKIM = [
  'default',
  'google',
  'selector1',
  'selector2',
  'k1',
  's1',
  's2',
  'resend',
]

/** What a domain answers today that is worth keeping. */
export type Survey = { records: Rec[]; email: boolean; dnssec: boolean }

/** The live records of `domain` worth keeping, asked through `resolve`: at the
 * bare name its MX, TXT, A, AAAA and CAA; `www`, `mail`, `autodiscover` and
 * `autoconfig`; `_dmarc`; and the common DKIM names. `email` says whether the
 * domain takes mail, and `dnssec` whether its registry holds a DS record, so
 * DNSSEC is on. */
export let surveyed = async (
  resolve: Resolve,
  domain: string,
): Promise<Survey> => {
  let d = plain(domain)
  let at = async (name: string, ...types: Type[]): Promise<Rec[]> =>
    (await Promise.all(
      types.map(async (t) => read(await resolve(name, t), name, t)),
    )).flat()
  // A name that is an alias holds nothing else.
  let below = async (name: string, ...types: Type[]): Promise<Rec[]> => {
    let all = await at(name, 'CNAME', ...types)
    let alias = all.filter((r) => r.type == 'CNAME')
    return alias.length ? alias : all
  }
  let [mx, ds, bare, rest] = await Promise.all([
    resolve(d, 'MX'),
    resolve(d, 'DS'),
    at(d, 'TXT', 'A', 'AAAA', 'CAA'),
    Promise.all([
      ...HOSTS.map((h) => below(`${h}.${d}`, 'A', 'AAAA')),
      below(`mail.${d}`, 'A', 'AAAA', 'MX', 'TXT'),
      below(`_dmarc.${d}`, 'TXT'),
      ...DKIM.map((s) => below(`${s}._domainkey.${d}`, 'TXT')),
    ]),
  ])
  return {
    records: [...read(mx, d, 'MX'), ...bare, ...rest.flat()],
    email: hasMx(mx),
    dnssec: (ds.Answer ?? []).some((a) => a.type == NUMBER.DS),
  }
}

// A record as DNS compares it: a TXT's text without its quotes, any other
// content as a name. An MX's priority is not part of it: the same server at
// another priority is the same server.
let same = (r: Rec): string =>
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
// Past this many zones, an account with more pending zones than active ones
// may add no more.
let FULL = 50

/** The pending zones to remove before making one more, at `now` (ms): every
 * one older than 25 days, and then, once the account is past 50 zones, the
 * oldest until fewer are pending than active. */
export let room = (
  counts: Counts,
  pending: Pending[],
  now: number,
): Pending[] => {
  let oldest = [...pending].sort((a, b) =>
    Date.parse(a.made) - Date.parse(b.made)
  )
  let stale = oldest.filter((z) => now - Date.parse(z.made) > STALE).length
  let left = counts.pending - stale
  let more = 0
  while (
    stale + more < oldest.length &&
    counts.active + left - more >= FULL &&
    left - more >= counts.active
  ) more++
  return oldest.slice(0, stale + more)
}

/** Where connecting a domain stands. */
export type Stands =
  | 'prepare'
  | 'dnssec'
  | 'switch'
  | 'finishing'
  | 'live'
  | 'held'

/** Where connecting a domain stands, from what was read: its `zone` at the
 * provider, the nameservers DNS answers for it now (`live`), the records the
 * zone still lacks, whether DNSSEC is on at its registry, and whether the
 * site answers at it (`host`). DNSSEC comes before the switch: left on, the
 * domain stops answering once its nameservers change. */
export let stands = (
  { zone, live, lacking, dnssec, host }: {
    zone?: Standing | Held
    live: string[]
    lacking: Rec[]
    dnssec: boolean
    host: boolean
  },
): Stands => {
  if (zone && 'held' in zone) return 'held'
  if (!zone || lacking.length) return 'prepare'
  if (dnssec) return 'dnssec'
  let ours = new Set(zone.nameservers.map(plain))
  let switched = zone.active ||
    live.length > 0 && live.every((n) => ours.has(plain(n)))
  if (!switched) return 'switch'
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
  p: Pick<ZonePorts, 'resolve' | 'zones'>,
  name: string,
  host = false,
): Promise<Glanced> => {
  let domain = plain(name)
  let [zone, ns, ds, mx] = await Promise.all([
    p.zones.standing(domain),
    p.resolve(domain, 'NS'),
    p.resolve(domain, 'DS'),
    p.resolve(domain, 'MX'),
  ])
  let now = stands({
    zone,
    live: read(ns, domain, 'NS').map((r) => r.content),
    lacking: [],
    dnssec: (ds.Answer ?? []).some((a) => a.type == NUMBER.DS),
    host,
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
 * registrar where known, whether it has email, the live records the zone
 * could not be given, and the stale pending zones removed to make room. */
export type Connected = {
  stands: Stands
  nameservers: string[]
  registrar?: string
  email: boolean
  lacking: Rec[]
  removed: string[]
}

/** Prepare `name` for its nameservers to be switched, at `now` (ms): make room
 * and make its zone where the account has none, write `domain_zone` (on `eid`,
 * the domain's own row, where there is one), have the provider scan, and write
 * the live records the zone lacks. Run again it makes nothing twice. A domain
 * another space connected is refused. */
export let connected = async (
  p: ZonePorts,
  { name, space, eid }: { name: string; space: string; eid?: string },
  now: number,
): Promise<Connected> => {
  let domain = plain(name)
  let [row] = await p.graph.read(line`.domain_zone.name=${domain}`)
  let owner = (row?.domain_zone as { space?: string } | undefined)?.space
  if (owner && owner != space) {
    throw new CallError(
      'conflict',
      `${domain} is already connected in another space`,
    )
  }
  let [survey, ns, had] = await Promise.all([
    surveyed(p.resolve, domain),
    p.resolve(domain, 'NS'),
    p.zones.standing(domain),
  ])
  let removed: string[] = []
  let zone: Standing | Held | undefined = had
  if (!zone) {
    let [counts, pending] = await Promise.all([
      p.zones.counts(),
      p.zones.pending(),
    ])
    for (let z of room(counts, pending, now)) {
      await p.zones.remove(z.id)
      removed.push(z.name)
    }
    zone = await p.zones.make(domain)
  }
  if ('held' in zone) {
    return {
      stands: 'held',
      nameservers: [],
      email: survey.email,
      lacking: [],
      removed,
    }
  }
  if (!row) {
    await p.graph.apply([{
      entity: { eid: eid ?? mint() },
      domain_zone: { name: domain, space },
    }])
  }
  if (!had) await p.zones.scan(zone.id)
  let missing = lacking(survey.records, await p.zones.list(zone.id), domain)
  if (missing.length) {
    await p.zones.write(zone.id, missing)
    missing = lacking(survey.records, await p.zones.list(zone.id), domain)
  }
  return {
    stands: stands({
      zone,
      live: read(ns, domain, 'NS').map((r) => r.content),
      lacking: missing,
      dnssec: survey.dnssec,
      host: false,
    }),
    nameservers: zone.nameservers,
    ...zone.registrar ? { registrar: zone.registrar } : {},
    email: survey.email,
    lacking: missing,
    removed,
  }
}

/** A hostname of a connected domain, and the place it serves. */
export type Served = { name: string; serves?: string | null }

/** What looking after a connected domain reaches beyond preparing it. */
export type SettlePorts = ZonePorts & {
  /** the name a site record points at, `origin.saas.<platform>` */
  origin: string
  /** the live hostnames the host keeps at a domain and its `www` */
  hosts: (domain: string) => Promise<Served[]>
  /** attach a hostname to the place it serves, as a bought one is, and answer
   * the records its DNS needs */
  attach: (
    name: string,
    serves: string | undefined,
    space: string,
  ) => Promise<Rec[]>
  /** whether a site answers at a URL */
  answers: (url: string) => Promise<boolean>
}

let SITE = ['A', 'AAAA', 'CNAME']

/** Put a connected domain's site on its zone, once the zone is active: each
 * hostname the domain has is attached, the addresses its name answered before
 * are taken out of the zone, and its own records written. `records` is what
 * the zone holds. A hostname whose site record already points at the origin is
 * left alone, so run again it does nothing. Answers whether every hostname is
 * in place. */
export let settled = async (
  p: SettlePorts,
  { name, space }: { name: string; space: string },
  zone: Standing,
  records: Rec[],
): Promise<boolean> => {
  let hosts = (await p.hosts(plain(name))).filter((h) => h.serves)
  let ours = (r: Rec, host: string) =>
    r.type == 'CNAME' && plain(r.name) == host &&
    plain(r.content) == plain(p.origin)
  for (let h of hosts) {
    if (records.some((r) => ours(r, h.name))) continue
    let needed = await p.attach(h.name, h.serves ?? undefined, space)
    await p.zones.unwrite(
      zone.id,
      records.filter((r) =>
        SITE.includes(r.type) && plain(r.name) == h.name && !ours(r, h.name)
      ),
    )
    await p.zones.write(zone.id, needed)
  }
  return hosts.length > 0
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
  site: { name: string; answers: boolean }[]
  mail: { kept: number; gone: Rec[] }
}

/** Look at a connected domain: read its zone, the nameservers DNS answers and
 * its live records, put its site on the zone once the zone is active
 * ({@link settled}), and ask whether the site answers over HTTPS at the bare
 * name and `www` and whether each MX and TXT record the zone holds still
 * answers. A domain with no zone stands at `prepare`. */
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
  let placed = zone.active &&
    await settled(p, { name: domain, space }, zone, records)
  let site = await Promise.all(
    [domain, `www.${domain}`].map(async (name) => ({
      name,
      answers: await p.answers(`https://${name}/`),
    })),
  )
  let mail = records
    .filter((r) => r.type == 'MX' || r.type == 'TXT')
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
  })
  return {
    stands: now,
    said: said(now, { domain, registrar: zone.registrar }),
    nameservers: zone.nameservers,
    seen,
    ...zone.registrar ? { registrar: zone.registrar } : {},
    site,
    mail: { kept: mail.length - gone.length, gone },
  }
}

/** What a space's owners are told when a domain's setup is put away. */
export type Note = { subject: string; body: string }

/** The note for a domain whose nameservers never changed. */
export let putAway = (domain: string): Note => ({
  subject: `${domain} was not connected`,
  body: `We got ${domain} ready to move to us 25 days ago, and its ` +
    'nameservers have not been changed since, so we have put that setup ' +
    `away. Nothing about ${domain} has changed: it works as it did.\n\n` +
    `To connect it, reply to this email or ask your Operator to connect ` +
    `${domain} again.`,
})

/** Keep one connected domain with nobody looking, at `now` (ms): put its site
 * on its zone once the zone is active; and where the zone has waited 25 days
 * for its nameservers, or the provider no longer has it, remove it, take
 * `domain_zone` off the row and `tell` the space's owners. Answers what it
 * did. */
export let kept = async (
  p: SettlePorts & { tell: (space: string, note: Note) => Promise<void> },
  { eid, name, space }: { eid: string; name: string; space: string },
  now: number,
): Promise<'settled' | 'waiting' | 'removed'> => {
  let domain = plain(name)
  let zone = await p.zones.standing(domain)
  if (zone?.active) {
    await settled(p, { name: domain, space }, zone, await p.zones.list(zone.id))
    return 'settled'
  }
  if (zone && now - Date.parse(zone.made ?? '') <= STALE) return 'waiting'
  // A zone that does not say when it was made is not known to be stale.
  if (zone && !zone.made) return 'waiting'
  if (zone) await p.zones.remove(zone.id)
  await p.graph.apply([{ entity: { eid }, domain_zone: null }])
  await p.tell(space, putAway(domain))
  return 'removed'
}
