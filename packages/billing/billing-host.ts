/** What a host lends @yaks/billing to sell a space its plan and its domains
 * (./plan-billing.ts, ./domain-billing.ts): its payment provider's plans, the
 * directory, the registrar, and where what happened is told. */
import type { Purchase, Registry } from '@yaks/domains'
import type { Crediting, Renewing } from '@yaks/domains/renewing'
import type { Bundle } from '@yaks/graph'
import type { PayerName } from '@yaks/host/payments'
import type { Stepper } from '@yaks/platform/directory-client'
import type { Role, Space } from '@yaks/platform/directory-types'
import type { Line } from '@yaks/query'
import type { Step } from '@yaks/visits/funnel'
import type { Host } from '@yaks/platform/host'
import type { News, Row } from '@yaks/mail/owner-news'
import type { Address } from '@yaks/member/person-location'

export type DomainPurchase = Purchase

/** A domain attached to a space, as registering a wallet reads it. */
export type SpaceDomain = {
  name: string
  serves: string | null
  stage: string | null
  to: string | null
  trashed?: unknown
}

/** The directory reads and writes billing decides over. */
export type BillingDirectory = {
  at: (eid: string) => Promise<Space | null>
  /** the space that pays as this payer */
  payer: (customer: string) => Promise<Space | null>
  /** a person's own space, made if they have none */
  own: (person: string) => Promise<Space>
  /** a person's own space, or null */
  owned: (person: string) => Promise<Space | null>
  owners: (space: Space) => Promise<string[]>
  role: (space: Space, person: string) => Promise<Role | null>
  emailAt: (person: string) => Promise<string | null>
  stepper: (person: string) => Promise<Stepper>
  read: (query: Line) => Promise<Bundle[]>
  stamp: (
    patch: { entities: Bundle[] },
    headers?: Record<string, string>,
  ) => Promise<unknown>
  /** what a plan's building credit writes */
  granting: (
    space: Space,
    on: { subscribed: boolean; pro: boolean },
  ) => Promise<Bundle[]>
  hosts: (space: Pick<Space, 'eid'>) => Promise<SpaceDomain[]>
  hostname: (name: string) => Promise<unknown>
  domainOrders: (space: Pick<Space, 'eid'>) => Promise<DomainPurchase[]>
  domainName: (order: string) => Promise<string | undefined>
  renewalPaid: (receipt: string) => Promise<boolean>
  renewalRefused: (receipt: string) => Promise<boolean>
}

/** What selling a space its plan takes. */
export type Billing = Host & Crediting & {
  directory: () => BillingDirectory
  stamp: (patch: { entities: Bundle[] }) => Promise<unknown>
  /** the person signed in at the web page; never an agent's bearer */
  buyer: (req: Request) => Promise<string | null>
  /** count one step of the funnel */
  step: (
    name: Step | 'plan_payment',
    req?: Request,
    about?: {
      who?: string | null | readonly (string | null)[]
      person?: string
      test?: boolean
      at?: string
    },
  ) => void
  /** tell the platform's owners, after the request is answered */
  told: (
    people: string[],
    of: (rows: Map<string, Row>) => News | null | Promise<News | null>,
  ) => unknown
  /** keep the name a payer gave the provider */
  named: (person: string, payer: PayerName) => Promise<unknown>
  /** note the home a billing address names */
  billedAt: (person: string, address: Address) => Promise<unknown>
}

/** {@link Billing} with the registrar domains are bought through. */
export type DomainBilling = Billing & Renewing & {
  registry: () => Pick<Registry, 'check'>
}
