// How an order stands, said to the person who bought it: the order's own
// steps (@yaks/print/fulfillment `progress`) and the printer's, lowercased.

let WAITING = 'At the printer, waiting its turn to print'

let SAID: Record<string, string> = {
  payment_pending: 'Waiting for your payment',
  awaiting_review: 'Paid. We’re checking your book before it prints.',
  approved: 'Checked and on its way to the printer',
  reconciling: 'On its way to the printer',
  created: WAITING,
  unpaid: WAITING,
  payment_in_progress: WAITING,
  production_delayed: WAITING,
  production_ready: WAITING,
  in_production: 'Printing',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Canceled',
  canceled: 'Canceled',
  refunded: 'Refunded',
  rejected: 'The printer couldn’t print these files',
  expired: 'This quote expired before it was paid',
  payment_lost: 'Printing stopped after a payment dispute',
  payment_refunded: 'Your payment was refunded before printing',
  payment_disputed: 'Your payment is disputed, so printing is on hold',
}

/** An order's status in the buyer's words. */
export let said = (status: string): string =>
  SAID[status] ?? status.replaceAll('_', ' ')

/** Whether an order is past being canceled. */
export let settled = (status: string): boolean =>
  [
    'refunded',
    'cancelled',
    'canceled',
    'shipped',
    'delivered',
    'expired',
    'payment_lost',
    'payment_refunded',
    'rejected',
    'in_production',
    'production_ready',
    'payment_in_progress',
  ]
    .includes(status)

/** Whether nothing more is left to follow: the book has left the printer, or
 * the order ended without printing it. */
export let over = (status: string): boolean =>
  [
    'shipped',
    'delivered',
    'cancelled',
    'canceled',
    'refunded',
    'expired',
    'payment_lost',
    'payment_refunded',
  ]
    .includes(status)
