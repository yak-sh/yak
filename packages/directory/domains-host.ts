// What the domains of a directory's spaces ask of the host they run on: its
// settings at Cloudflare, and the directory, mail and payments it lends.
import type { Plans } from '@yaks/host/payments'
import type { Renewing } from '@yaks/domains/renewing'
import type { Clock } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import type { Attached } from '@yaks/mail/domains'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type { Line } from '@yaks/query'
import type { Outbox } from './erasure-outbox.ts'

/** What looking a name up in DNS takes. */
export type Resolving = {
  /** the DNS-over-HTTPS server asked, a public one when unset */
  DNS_API?: string
  /** where the list of registries is read (@yaks/domains/rdap), IANA's when
   * unset */
  RDAP_LIST?: string
  CLOCK?: Clock
}

/** The Cloudflare settings domains are served, connected and bought with. A
 * missing one is refused where it is needed. */
export type DomainSettings = Host & Resolving & {
  /** the zone custom hostnames are made on, and the token that edits them */
  CF_ZONE?: string
  CF_HOSTNAMES_TOKEN?: string
  /** a token that edits that zone's DNS */
  CF_DNS_TOKEN?: string
  /** the account names are bought on, and its registrar's token */
  CF_ACCOUNT?: string
  CF_REGISTRAR_TOKEN?: string
  /** the tenant unit each connected domain gets an account in */
  CF_TENANT_UNIT?: string
  CF_TENANT_TOKEN?: string
  HOSTNAMES_API?: string
  /** the DNS provider a newly connected domain's zone goes to: `bunny`, or
   * Cloudflare's tenant accounts when unset */
  DOMAIN_DNS?: string
  /** Bunny's API, when not its own */
  BUNNY_API?: string
  /** the two nameservers, in names of our own, a domain at Bunny is given,
   * comma separated, and the contact address its zone says */
  DNS_NAMESERVERS?: string
  DNS_CONTACT?: string
  /** the addresses of the host that sends a bare name on (@yaks/redirect),
   * comma separated */
  REDIRECT_ADDRESSES?: string
  /** the bearer that host fetches its list of names with */
  REDIRECT_KEY?: string
  WORKERS_API?: string
  /** what looks at a customer's own site, `fetch` when unset */
  SITE_FETCH?: typeof fetch
}

/** A letter the platform owes one person. */
export type Letter = {
  to: string
  person: string
  subject: string
  body: string
}

/** The host a directory's domains run on. */
export type DomainsHost = DomainSettings & {
  /** read the directory as the platform */
  read: (q: Line) => Promise<Bundle[]>
  /** write the directory as the platform */
  stamp: (
    mutation: { entities: Bundle[] },
    opts?: { actor?: import('@yaks/graph').Actor },
  ) => Promise<Bundle[]>
  directory: () => Directory
  /** the key of the Bunny account zones are made in */
  bunnyKey: () => Promise<string | undefined>
  /** the private key links to a DNS provider are signed with
   * (@yaks/domains/connect), as PKCS #8 text */
  domainConnectKey: () => Promise<string | undefined>
  /** the accounts a space connected at a service, ones it refused last */
  accounts: (space: string, integration: string) => Promise<string[]>
  /** send a request through a connection of `space`'s own */
  through: (
    space: string,
    connection: string,
    req: Request,
  ) => Promise<Response>
  /** where a space connects a service */
  connectAt: (space: Space, integration: string) => string
  /** the mail of domains people attach */
  mail: Attached
  plans: () => Promise<Plans>
  /** tell a space's owner, through their Operator */
  recordEvent: Renewing['recordEvent']
  /** send a letter the platform owes a person of `space` */
  owe: (space: Space, letter: Letter) => Promise<unknown>
  /** where erasures are recorded for backups, when they are */
  erasures: (dir: Directory) => Outbox | undefined
  /** everything recorded as erased for `of` is gone */
  erased: (dir: Directory, of: string) => Promise<void>
}
