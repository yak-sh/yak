import { h } from 'preact'
import { Button, Card, Notice } from '@yaks/ui/parts'
import { expected, said, settled } from '@yaks/print/fulfillment'
import { Desk } from '../look/parts/Desk.ts'
import { press } from './kit.ts'
import type { Receipt as Order } from './rows.ts'

/** The order is for the book as it went to print, even after a parent
 * changes the draft. Older orders have one tracking link and no actions. */
export let Receipt = ({ receipt: r }: { receipt?: Order }) => {
  if (!r) return null
  let status = r.status.toLowerCase()
  let tracking = typeof r.tracking === 'string'
    ? [r.tracking]
    : r.tracking ?? []
  let payment = r.payment
  let total = payment && Number.isInteger(payment.total) &&
      /^[a-z]{3}$/i.test(payment.currency)
    ? new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: payment.currency,
    }).format(payment.total / 100)
    : null
  let details = [
    r.quantity && `${r.quantity} ${r.quantity === 1 ? 'copy' : 'copies'}`,
    r.shipping && `${r.shipping} shipping`,
    total && `${total} total`,
  ].filter(Boolean)
  let dates = expected(r)
  let cancel = !r.historical && !r.cancellation && !r.canceling &&
    !settled(status)
  return h(
    Card,
    { 'aria-label': 'Your print order' },
    h(
      Card.Head,
      {},
      h(
        Card.Title,
        {},
        r.title ? `Your order for “${r.title}”` : 'Your print order',
      ),
    ),
    r.preview &&
      h(
        Notice,
        {},
        'This is a test order. Nothing was charged or sent to the printer.',
      ),
    details.length > 0 && h(Card.Sub, {}, details.join(' · ')),
    h('strong', { role: 'status' }, said(status)),
    dates.map(([name, days]) => h(Card.Sub, {}, `${name}: ${days}`)),
    dates.length > 0 &&
      h(
        Card.Sub,
        {},
        'These dates are the printer’s estimates, not a promise.',
      ),
    r.canceling && h(Card.Sub, {}, 'We’ve received your request to cancel.'),
    r.cancellation &&
      h(
        Card.Sub,
        {},
        'The printer had already started your book, so we couldn’t cancel it.',
      ),
    h(
      Desk.Row,
      {},
      cancel && status === 'payment_pending' && r.checkout && !r.preview &&
        h(Button, { href: r.checkout, mod: 'go' }, 'Return to checkout'),
      tracking.filter((href) => /^https?:\/\//i.test(href)).map((href) =>
        h(Button, { href, rel: 'noreferrer', mod: 'go' }, 'Track shipment')
      ),
      !r.historical && press('progress', 'Check again'),
      cancel &&
        press('cancel', 'Request cancellation', {
          mod: 'danger',
          'data-order': r.id,
        }),
    ),
  )
}
