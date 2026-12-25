/** The directory reads and writes billing decides over
 * (@yaks/billing/billing-host adds what selling a plan takes). */
import type { Purchase } from '@yaks/domains'
import type { Bundle } from '@yaks/graph'
import type { Line } from '@yaks/query'
import type { Role, Space } from './directory-types.ts'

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
