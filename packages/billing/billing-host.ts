/** What a host lends @yaks/billing to sell a space its plan and its domains
 * (./plan-billing.ts, ./domain-billing.ts): its payment provider's plans, the
 * directory, the registrar, and where what happened is told. */
import type { Registry } from '@yaks/domains'
import type { Bundle } from '@yaks/graph'
import type { PayerName } from '@yaks/host/payments'
import type {
  BillingDirectory,
  Crediting,
  Renewing,
} from '@yaks/platform/billing-host'
import type { Step } from '@yaks/platform/funnel'
import type { Host } from '@yaks/platform/host'
import type { News, Row } from '@yaks/platform/owner-news'
import type { Address } from '@yaks/platform/person-location'

/** What selling a space its plan takes. */
export type Billing = Host & Crediting & {
  directory: () => BillingDirectory
  stamp: (patch: { entities: Bundle[] }) => Promise<unknown>
  /** the person signed in at the web page; never an agent's bearer */
  buyer: (req: Request) => Promise<string | null>
  /** count one step of the funnel */
  step: (
    name: Step,
    req?: Request,
    about?: { who?: string | null | readonly (string | null)[] },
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
