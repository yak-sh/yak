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
 * for the domain, and the registrar the domain is held at, where it knows. */
export type Standing = {
  id: string
  active: boolean
  nameservers: string[]
  registrar?: string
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
  /** whether the zone signs its answers */
  dnssec: (id: string) => Promise<boolean>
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

// The provider deletes a pending zone at 28 days; ours go at 25.
let STALE = 25 * 86_400_000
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
