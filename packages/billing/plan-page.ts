/**
 * A space's Billing page as the server sends it: its plan, drawn from the
 * space's rows as the browser draws it again (./plan-view.ts), a support
 * contract's card, and its domains' renewals.
 *
 * @module
 */
import { type Drawn, drawnView } from '@yaks/dashboard/drawn-view'
import { type Domain, domainRenewals } from '@yaks/domains/pages'
import { managePath } from '@yaks/platform/routes'
import type { ReactNode } from 'react'
import { billingOf, type BillingView, billingView } from './plan-view.ts'

/** What the page holds. A member who does not own the space is shown only its
 * support contract. */
export let billingPage = (
  view: BillingView,
  at: Drawn & { member?: boolean; support?: ReactNode; renewals?: Domain[] },
): ReactNode[] => {
  if (at.member) return [at.support]
  let rows = billingOf(at.drawn ?? [])
  return [
    drawnView('billing', view, at, rows ? billingView(view, rows) : null),
    at.support,
    domainRenewals(managePath('domains', view.space.slug), at.renewals ?? []),
  ]
}
