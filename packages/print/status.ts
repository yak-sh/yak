// How an order stands, said to the person who bought it: the order's own
// steps (@yaks/print/fulfillment `progress`) and the printer's, lowercased.
import type { Dates } from './lulu.ts'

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

// A date the printer gave, as a buyer reads one: "Fri, Dec 25".
let day = (iso: string) =>
  new Date(iso.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
let span = ({ earliest, latest }: Dates) =>
  earliest === latest ? day(earliest) : `${day(earliest)} to ${day(latest)}`

/** The printer's estimates for an order, each a label and its days: when the
 * book ships, until it has, and when it arrives. A book arrives no earlier
 * than it ships, so delivery days before the first ship date are left out.
 *
 * ```ts
 * import { expected } from '@yaks/print/fulfillment'
 * import { assertEquals } from '@std/assert'
 *
 * let dispatch = { earliest: '2026-12-25', latest: '2026-12-25' }
 * let arrival = { earliest: '2026-12-23', latest: '2026-12-28' }
 * assertEquals(expected({ status: 'IN_PRODUCTION', dispatch, arrival }), [
 *   ['Expected to ship', 'Fri, Dec 25'],
 *   ['Estimated delivery', 'Fri, Dec 25 to Mon, Dec 28'],
 * ])
 * ```
 */
export let expected = (
  { status, dispatch, arrival }: {
    status: string
    dispatch?: Dates
    arrival?: Dates
  },
): [string, string][] => {
  let state = status.toLowerCase(), shipped = state === 'shipped'
  if (state === 'rejected' || (over(state) && !shipped)) return []
  let first = dispatch?.earliest ?? ''
  let lines: [string, string][] = []
  if (dispatch && !shipped) lines.push(['Expected to ship', span(dispatch)])
  if (arrival && arrival.latest >= first) {
    let earliest = arrival.earliest < first ? first : arrival.earliest
    lines.push(['Estimated delivery', span({ ...arrival, earliest })])
  }
  return lines
}
