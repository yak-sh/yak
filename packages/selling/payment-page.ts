/**
 * A space's Selling page as the server sends it, drawn from the space's rows
 * as the browser draws it again (./payment-view.ts), over its donation funds.
 *
 * @module
 */
import { type Drawn, drawnView } from '@yaks/dashboard/drawn-view'
import type { ReactNode } from 'react'
import {
  donationFunds,
  paymentOf,
  type PaymentView,
  paymentView,
} from './payment-view.ts'

/** What the page holds. */
export let sellingPage = (
  view: PaymentView,
  at: Drawn & { donation?: ReactNode },
): ReactNode[] => {
  let rows = paymentOf(at.drawn ?? [])
  return [
    drawnView('payment', view, at, rows ? paymentView(view, rows) : null),
    at.donation ? donationFunds(at.donation) : null,
  ]
}
