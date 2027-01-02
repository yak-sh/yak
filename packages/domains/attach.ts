// A domain a person already owns, on their space or one app of it: how a
// hostname is read, what a `hostname` row and its mail say, and what attaching
// one reaches. The tools over it are ./tools.ts. Which place a domain serves is
// a `hostname` row the host keeps; the custom hostname that serves it, its mail
// and its registry are reached through `Opened`, which the host fills for one
// call, so nothing here names a provider or a store.
import type { Bundle } from '@yaks/graph'
import { refuse, text } from '@yaks/tools/arguments'
import type { Links, Listed } from './connect.ts'
import type { Resolve } from './doh.ts'
import type { MailReach } from './mail.ts'
import type { Offer } from './mod.ts'
import { apex } from './setup.ts'
import type { SettlePorts, Zones } from './zone.ts'

/** A hostname's shape, and nothing about who owns it: labels of letters,
 * digits and dashes, at least two of them, 253 bytes at most. */
export let HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

export { apex }

/** The domain name a www hostname stands for, `herbusiness.com` for
 * `www.herbusiness.com`, or null for any other name. */
export let bareOf = (host: string): string | null =>
  host.startsWith('www.') && apex(host.slice(4)) ? host.slice(4) : null

/** A hostname as a person typed it (a scheme, a path or a trailing dot
 * taken off), or a refusal saying what one looks like. */
export let hostname = (v: unknown): string => {
  let s = text(v, 'hostname').trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/\.$/, '')
  if (!HOST.test(s)) {
    throw refuse(
      'arguments',
      'hostname: a domain like herbusiness.com or www.herbusiness.com',
    )
  }
  return s
}

/** A DNS record a person adds, and whether it has been seen yet. */
export type Line = {
  type: string
  name: string
  value: string
  priority?: number
  arrived?: boolean
  /** what its name points at now, which this one changes */
  now?: string
}

/** Where a hostname's mail is, the provider's name that carries it, and which
 * ways it is turned on: `sends` and `receives`, each on where it is left out.
 * `dmarc` says its sending adds a DMARC policy, the domain having had none. */
export type MailDomain = {
  name: string
  via: string
  sends?: boolean
  receives?: boolean
  dmarc?: boolean
}

/** A mail domain as its provider has it: its records, or why there are none:
 * the provider is `waiting` (a key not set), `failed` (it refused), or does
 * not hold the domain (`absent`). */
export type Mail = {
  records: Line[]
  waiting?: string
  failed?: string
  absent?: boolean
}

/** Whether every record has arrived, so mail flows both ways: the provider
 * holds the domain, and none of what it asked for is missing. A domain the
 * deploy's own account carries asks for no records. */
export let ready = (m: Mail): boolean =>
  !m.waiting && !m.failed && !m.absent && m.records.every((r) => r.arrived)

/** A domain as its `hostname` row keeps it: the place it `serves` (a space's
 * eid or an app's), where it sends its visitors instead (`to`), how far its
 * provisioning has come, and its mail domain. */
export type Attached = {
  eid: string
  name: string
  space?: string
  serves: string | null
  to: string | null
  stage: string | null
  /** the ownership challenge its custom hostname was given; a name never given
   * one has none */
  verification?: { value?: string } | null
  verified?: string | null
  trashed?: unknown
  mail: MailDomain | null
}

/** A bare name with evidence it has already served or was shown to be owned. */
export let established = (row: Pick<Attached, 'stage' | 'verified'>): boolean =>
  row.stage == 'active' || !!row.verified

/** How many domains already serve a space where attaching `name` makes one
 * more, or null where it makes none more: it serves already, or it only
 * forwards (`to`). A domain that forwards, serves nothing or is in the trash
 * counts as none, so a domain and the www name it forwards to are one.
 *
 * ```ts
 * import { others } from '@yaks/domains/attach'
 * import { equal } from '@yaks/testing'
 *
 * let rows = [
 *   { name: 'www.ada.com', serves: 'space', to: null },
 *   { name: 'ada.com', serves: 'space', to: 'www.ada.com' },
 *   { name: 'old.com', serves: 'space', to: null, trashed: {} },
 * ]
 * equal(others(rows, 'menu.com'), 1)
 * equal(others(rows, 'old.com'), 1)
 * equal(others(rows, 'www.ada.com'), null)
 * equal(others(rows, 'menu.com', 'www.ada.com'), null)
 * ```
 */
export let others = (
  rows: {
    name: string
    serves?: string | null
    to?: string | null
    trashed?: unknown
  }[],
  name: string,
  to: string | null = null,
): number | null => {
  let serving = rows.filter((r) => r.serves && !r.to && !r.trashed)
  return to || serving.some((r) => r.name == name) ? null : serving.length
}

// How long an attach has, from writing its row, to be given its hostname.
let ATTACHING = 60_000

/** Whether domain_attach is still at work on `row`. It writes the row before it
 * asks the provider for the hostname, so one written moments ago with no
 * challenge yet is not one the provider dropped, and a look that asked for it
 * would take it from under the attach. A row left that way for longer was cut
 * off, and the next look finishes it. */
export let attaching = (
  row: {
    stage: string | null
    at?: string | null
    verification?: { value?: string } | null
  },
  now: number,
): boolean =>
  row.stage == 'pending' && !row.verification?.value &&
  now - Date.parse(row.at ?? '') < ATTACHING

/** A space or an app of it. */
export type Named = { eid: string; slug: string; trashed?: unknown }

/** How far a custom hostname has come, as the host read it from its
 * provider: its setup as lines (null when the attachment was gone by then),
 * its stage, the records a person adds, each `found` once it has arrived, and
 * whether the one that moves the name is `held` back for now. */
export type Reading = {
  read: string | null
  stage: string
  records: (Line & { found?: boolean })[]
  held?: boolean
  /** whether another record is still being prepared */
  coming?: boolean
}

/** The account a domain's owner keeps it in at another provider, as the host
 * can use it for them. */
export type Their = {
  /** the provider, as a person knows it */
  title: string
  /** whether the domain's DNS is answered there */
  here: boolean
  /** where the space connects such an account */
  connect: string
  /** whose account it is, once one that holds the domain is connected */
  account?: string
  /** what the domain's claim records of it */
  where?: { provider: string; connection: string }
  /** why it cannot be used yet, and what a person does about it */
  problem?: string
  /** its zone, where the DNS is there */
  zones?: Zones
  /** change the domain's nameservers, where it is registered there */
  point?: (nameservers: string[]) => Promise<void>
  /** where the host would answer its DNS instead, and the name a claim gives
   * that provider */
  ours?: { provider: string; zones: () => Promise<Zones> }
}

/** What one call reaches, opened for the space (and app) it names at the
 * standing it asked for. `K` is the provider's custom hostname. */
export type Opened<
  S extends Named,
  A extends Named,
  K,
  R extends Attached = Attached,
> = {
  space: S
  app: A | null
  hosts: () => Promise<R[]>
  apps: () => Promise<A[]>
  /** whether any space holds `host` already */
  taken: (host: string) => Promise<boolean>
  /** write as the caller */
  apply: (bundles: Bundle[]) => Promise<void>
  /** Write private DNS audit records as this caller. */
  dnsApply?: (bundles: Bundle[]) => Promise<unknown>
  /** `host` is in the trash: what to tell the caller */
  trash: (row: R) => Promise<string>
  /** an owner's confirmation page to release `row` for good */
  purge: (row: R) => Promise<string>
  /** the platform's own hostname `host` is on, or null for a domain
   * someone owns elsewhere */
  ours: (host: string) => string | null
  /** where the space answers on the platform */
  spaceHost: string
  /** the space's Domains page */
  manage: string
  /** why the space's plan has no room for this domain, or null: `held` is
   * how many serve the space already ({@link others}) */
  gated: (held: number | null) => string | null
  /** refuse unless the provider can be reached */
  reachable: () => void
  /** whether `name` was bought through the host, which holds its DNS: there is
   * nothing for its owner to change */
  bought: (name: string) => Promise<boolean>
  /** the platform's own domain name, which a record's line names */
  platform: string
  /** the type of record the DNS provider of the bare name `name` takes at it
   * (./dns-hosts `bare`), or undefined where it takes none or is not known.
   * `A` is one sent on to its www (`to`) by the host's own redirect host, which
   * needs no custom hostname */
  bareType: (name: string, to?: string | null) => Promise<string | undefined>
  /** where the owner of `domain` approves the records `listed` for it, at a DNS
   * provider that can add them itself (./connect.ts) */
  links: (domain: string, listed: Listed) => Promise<Links | undefined>
  custom: (host: string) => Promise<K | null>
  provision: (host: string) => Promise<K>
  /** the ownership challenge `k` was given */
  challenge: (k: K) => Record<string, unknown>
  /** read `row` from its provider, `k` as just read, keeping its stage and
   * setting up again one the provider dropped */
  refresh: (row: R, k: K | null) => Promise<Reading>
  mail: MailReach
  offers: (query: string) => Promise<Offer[]>
  /** the DNS provider for a domain, scoped to its account */
  zones: (domain: string) => Zones
  /** the account its owner keeps a domain in, where the host can set it up
   * there for them */
  their: (domain: string) => Promise<Their | null>
  /** what DNS answers for a name and type */
  resolve: Resolve
  /** the rest of what connecting a domain by its nameservers reaches: the
   * graph that keeps `domain_zone`, the origin a site record points at, the
   * hostnames at a domain, attaching one as a bought one is, and whether a
   * site answers */
  connecting: Omit<SettlePorts, 'zones' | 'resolve'>
  /** a failure caught and answered past, for the tracker */
  caught: (error: unknown, about: Record<string, string>) => void
  /** what a domain bought with a plan's renewal says */
  renewal: string
}
