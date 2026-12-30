// One bounded fulfillment step. Every decision uses graph facts; the shell
// supplies atomic writes, provider calls, fresh file URLs and refunds.
import { type Bundle } from '@yaks/graph'
import { InputError } from './refusal.ts'
import {
  type Dates,
  type Files,
  type Print,
  type Printer,
  type Receipt,
} from './lulu.ts'

export { expected, over, said, settled } from './status.ts'

export type Manifest = {
  revision: string
  interior: { blob: string; hash: string; pages: number }
  cover: { blob: string; hash: string; pages: number }
}
export type Order = {
  entity: { eid: string }
  print_order: {
    quote: string
    person: string
    document: string
    manifest: Manifest
    print: Print
    preview?: boolean
  }
  print_payment_blocked?: { at: string; reason: string }
  print_expired?: { at: string }
  print_paid?: {
    checkout: string
    payment: string
    total: number
    currency: string
  }
  print_submission?: { at: string; reference: string; attempt: string }
  print_retry?: { at: string; submission: string }
  print_approved?: { at: string; decision: string }
  print_receipt?: Receipt & { observed: string }
  print_cancel?: { at: string }
  print_cancelled?: { at: string }
  print_cancel_denied?: { at: string; status: string }
  print_refunded?: { at: string; id: string }
  print_refund_offer?: { key: string; at: string }
  print_refund_taken?: { at: string }
  print_refund_failed?: { at: string }
  print_absent?: { at: string }
}
export type Patch = {
  [K in keyof Omit<Order, 'entity' | 'print_order'>]?: Order[K] | null
}
export type Repository = {
  read: (id: string) => Promise<Order>
  /** `also` are rows written with it, or not at all. */
  patch: (id: string, patch: Patch, also?: Bundle[]) => Promise<void>
  receipt: (
    id: string,
    receipt: NonNullable<Order['print_receipt']>,
    previous?: Order['print_receipt'],
    /** Rows written with it, or not at all. */
    also?: Bundle[],
  ) => Promise<boolean>
  // Exactly one worker may add a submission intent to an order. A losing
  // worker reconciles the intent and never submits another job.
  claim: (
    id: string,
    intent: NonNullable<Order['print_submission']>,
    previous?: Order['print_submission'],
  ) => Promise<boolean>
}
/** The seller's look at a paid order before it goes to the printer: asked
 * once, answered by a person, read again on every step until it is. */
export type Review = {
  verdict: 'pending' | 'approved' | 'rejected'
  /** What the answer was given on: a decision row, or `preview`. */
  decision: string
}
export type Fulfillment = {
  orders: Repository
  authorize: (order: Order) => Promise<boolean>
  review: (order: Order) => Promise<Review>
  printer: Printer
  /** The rows that tell the buyer and the seller this order's books shipped. */
  shipped: (order: Order, receipt: Receipt) => Promise<Bundle[]>
  assets: (document: Manifest) => Promise<Files>
  /** The refund's id once the platform confirms it, null while it is on its
   * way; a {@link RefundFailed} when the provider could not send it. */
  refund: (order: Order, reference: string) => Promise<{ id: string } | null>
  /** The rows of a letter to the seller about `order`: a record, or with
   * `act` one that asks something of them. */
  record: (
    order: Order,
    letter: { title: string; body: string; act?: boolean },
  ) => Bundle[]
  report: (
    error: unknown,
    tags: { order: string; location: string },
  ) => Promise<void>
  now: () => string
}

/** The payment provider refused a refund, and trying again won't change it. */
export class RefundFailed extends Error {}

// A refund the buyer took that is neither confirmed nor failed.
let owed = (order: Order) =>
  !!order.print_refund_taken && !order.print_refunded &&
  !order.print_refund_failed

// A buyer who took a refund keeps the book, so an order still printing is
// followed until it ships.
let following = (order: Order) =>
  !!order.print_refund_taken && !order.print_cancelled &&
  !['SHIPPED', 'DELIVERED', 'REJECTED', 'CANCELED']
    .includes(order.print_receipt?.status ?? '')

/** Whether an order's steps are over: nothing is left to print, follow or
 * pay back. */
export let ended = (order: Order): boolean => {
  if (owed(order)) return false
  let status = progress(order)
  if (status === 'refunded') return !following(order)
  return ['shipped', 'delivered', 'payment_refunded', 'payment_lost']
    .includes(status) || (status === 'cancelled' && !order.print_paid)
}

export let progress = (order: Order): string => {
  if (order.print_refunded) return 'refunded'
  if (
    order.print_payment_blocked && !order.print_submission &&
    !order.print_receipt
  ) {
    return `payment_${order.print_payment_blocked.reason}`
  }
  if (order.print_cancelled) return 'cancelled'
  if (order.print_receipt) return order.print_receipt.status.toLowerCase()
  if (order.print_submission) return 'reconciling'
  return order.print_paid
    ? order.print_approved ? 'approved' : 'awaiting_review'
    : order.print_expired
    ? 'expired'
    : 'payment_pending'
}

/** How often an unfinished order is looked at again, as `wake.every` says it,
 * by what it waits for: a payment or a submission is moments away, a seller's
 * review minutes, and Lulu printing and shipping a book takes days. Each look
 * writes rows (the firing, its call, the wake), so a book in production for a
 * week is looked at hourly, not every minute. A command (a cancel) or a
 * payment starts the step again at once, whatever the cadence. */
export let cadence = (order: Order): string => {
  let status = order.print_receipt?.status
  if (owed(order)) return '1m'
  if (status && PRINTING.includes(status)) return '1h'
  if (status || progress(order) === 'awaiting_review') return '10m'
  return '1m'
}

/** Lulu's statuses that last hours or days before anything changes. */
let PRINTING = ['PRODUCTION_DELAYED', 'PRODUCTION_READY', 'IN_PRODUCTION']

/** `cadence` in milliseconds, for the first firing at the new pace. */
export let CADENCE_MS: Record<string, number> = {
  '1m': 60_000,
  '10m': 600_000,
  '1h': 3_600_000,
}

// Whether an answer's estimate says anything new: one with none leaves the
// stored one.
let same = (kept?: Dates, given?: Dates) =>
  !given ||
  (kept?.earliest === given.earliest && kept?.latest === given.latest)

// The receipt is written guarded on the one `order` holds: written, it is the
// order's now; lost, another step wrote first, and the order is read again.
let received = async (
  ports: Fulfillment,
  order: Order,
  value: Receipt,
): Promise<Order> => {
  let id = order.entity.eid, previous = order.print_receipt
  if (
    previous?.changed && value.changed &&
    Date.parse(value.changed) < Date.parse(previous.changed)
  ) return order
  // What Lulu said again is no news: nothing is written.
  if (
    previous && previous.status === value.status &&
    previous.changed === value.changed && previous.message === value.message &&
    JSON.stringify(previous.tracking) === JSON.stringify(value.tracking) &&
    same(previous.dispatch, value.dispatch) &&
    same(previous.arrival, value.arrival)
  ) return order
  let print_receipt = { ...value, observed: ports.now() }
  // The buyer and seller hear of a shipment in the write that records it: the order's
  // steps end there, so a letter written afterwards could be lost for good.
  let news = value.status === 'SHIPPED' && previous?.status !== 'SHIPPED'
    ? await ports.shipped(order, value)
    : []
  return await ports.orders.receipt(id, print_receipt, previous, news)
    ? { ...order, print_receipt }
    : ports.orders.read(id)
}

let refund = async (ports: Fulfillment, order: Order) => {
  if (!order.print_paid || order.print_refunded) return order
  let result = await ports.refund(order, order.entity.eid)
  if (!result) return order
  await ports.orders.patch(order.entity.eid, {
    print_refunded: { at: ports.now(), id: result.id },
  })
  return ports.orders.read(order.entity.eid)
}

// The refund a buyer took from the seller's offer (./refund-offer.ts). One the
// provider can't send is the seller's to put right, and they are told once.
let repay = async (ports: Fulfillment, order: Order): Promise<Order> => {
  try {
    return await refund(ports, order)
  } catch (error) {
    if (!(error instanceof RefundFailed)) throw error
    if (order.print_refund_failed) return order
    let id = order.entity.eid, { title, address } = order.print_order.print
    await ports.orders.patch(
      id,
      { print_refund_failed: { at: ports.now() } },
      ports.record(order, {
        title: `Refund failed: “${title}” for ${address.name}`,
        body:
          `The buyer took the refund you offered, and the payment provider could not send it. Their page says it didn’t go through and that you will put it right.\n\nRefund payment ${order.print_paid?.payment} in Stripe, or pay them back another way, then write to them.\n\nOrder ${id}.`,
        act: true,
      }),
    )
    return ports.orders.read(id)
  }
}

let reconcile = async (ports: Fulfillment, order: Order): Promise<Order> => {
  let lookup = await ports.printer.find(order.entity.eid)
  if ('found' in lookup) return received(ports, order, lookup.found)
  // external_id is a search reference. Absence after a lost POST is not an
  // exactly-once guarantee: keep the intent for an operator to investigate.
  return order
}

let submit = async (ports: Fulfillment, order: Order): Promise<Order> => {
  let id = order.entity.eid
  order = await reconcile(ports, order)
  if (
    order.print_receipt || (order.print_submission &&
      order.print_retry?.submission !== order.print_submission.attempt)
  ) return order
  let files = await ports.assets(order.print_order.manifest)
  if (
    !await ports.orders.claim(id, {
      at: ports.now(),
      reference: id,
      attempt: crypto.randomUUID(),
    }, order.print_submission)
  ) {
    return reconcile(ports, await ports.orders.read(id))
  }
  // Re-read cancellation after the claim. A persisted intent may be left
  // uncertain by a crash; no subsequent worker blindly repeats this POST.
  order = await ports.orders.read(id)
  if (order.print_cancel) {
    await ports.orders.patch(id, { print_cancelled: { at: ports.now() } })
    return ports.orders.read(id)
  }
  return received(
    ports,
    order,
    await ports.printer.submit(id, order.print_order.print, files),
  )
}

let cancel = async (ports: Fulfillment, order: Order): Promise<Order> => {
  let id = order.entity.eid
  if (!order.print_receipt && order.print_submission) {
    order = await reconcile(ports, order)
  }
  if (!order.print_receipt) {
    if (order.print_submission && !order.print_absent) return order
  } else {
    order = await received(
      ports,
      order,
      await ports.printer.status(order.print_receipt.id),
    )
    let status = order.print_receipt!.status
    if (
      !['CREATED', 'UNPAID', 'PRODUCTION_DELAYED', 'CANCELED', 'REJECTED']
        .includes(status)
    ) {
      await ports.orders.patch(id, {
        print_cancel_denied: { at: ports.now(), status },
      })
      return ports.orders.read(id)
    }
    if (!['CANCELED', 'REJECTED'].includes(status)) {
      // The provider decides whether cancellation is still possible. A refusal
      // leaves the request recoverable and never starts a premature refund.
      await ports.printer.cancel(order.print_receipt!.id)
      order = await received(
        ports,
        order,
        await ports.printer.status(order.print_receipt!.id),
      )
      if (order.print_receipt!.status !== 'CANCELED') return order
    }
  }
  await ports.orders.patch(id, { print_cancelled: { at: ports.now() } })
  return refund(ports, await ports.orders.read(id))
}

/** One step of order `id`, from `current` when the caller has just read it. */
export let fulfill = async (
  ports: Fulfillment,
  id: string,
  current?: Order,
): Promise<Order> => {
  try {
    let order = current ?? await ports.orders.read(id)
    if (order.print_refunded && !following(order)) return order
    if (!order.print_paid) {
      if (order.print_cancel && !order.print_cancelled) {
        await ports.orders.patch(id, { print_cancelled: { at: ports.now() } })
        return ports.orders.read(id)
      }
      return order
    }
    if (!await ports.authorize(order)) return ports.orders.read(id)
    if (order.print_cancelled) return refund(ports, order)
    if (order.print_refund_taken) {
      order = await repay(ports, order)
      if (!following(order)) return order
    }
    if (order.print_cancel && !order.print_cancel_denied) {
      return cancel(ports, order)
    }
    // Nothing reaches the printer until the seller has looked at it (M-12528).
    if (
      !order.print_receipt && !order.print_submission && !order.print_approved
    ) {
      let review = await ports.review(order)
      if (review.verdict === 'pending') return order
      if (review.verdict === 'rejected') {
        await ports.orders.patch(id, { print_cancel: { at: ports.now() } })
        return cancel(ports, await ports.orders.read(id))
      }
      await ports.orders.patch(id, {
        print_approved: { at: ports.now(), decision: review.decision },
      })
      order = await ports.orders.read(id)
    }
    if (!order.print_receipt) order = await submit(ports, order)
    else {
      order = await received(
        ports,
        order,
        await ports.printer.status(order.print_receipt.id),
      )
    }
    if (['REJECTED', 'CANCELED'].includes(order.print_receipt?.status ?? '')) {
      return refund(ports, order)
    }
    return order
  } catch (error) {
    await ports.report(error, { order: id, location: 'print.fulfill' })
    throw error
  }
}

/** Callbacks are hints: read authenticated provider state, never trust a
 * posted status or repeat payment/rendering work from a callback body. */
export let refresh = fulfill

/** An operator's explicit retry after investigating a lost submission. Search
 * absence alone never authorizes an automatic repeat of an uncertain POST. */
export let retryAbsent = async (
  ports: Fulfillment,
  id: string,
): Promise<Order> => {
  let order = await ports.orders.read(id)
  if (!order.print_submission || order.print_receipt || order.print_cancel) {
    throw new InputError('Only an uncertain, active submission can be retried')
  }
  let lookup = await ports.printer.find(id)
  if ('found' in lookup) return received(ports, order, lookup.found)
  await ports.orders.patch(id, {
    print_retry: {
      at: ports.now(),
      submission: order.print_submission.attempt,
    },
  })
  return ports.orders.read(id)
}
