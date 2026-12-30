// A full refund the seller offers on an order already with its printer: a
// private link the buyer may press or ignore. The book is theirs either way.
import { token } from '@yaks/graph/sha256'
import { root } from '@yaks/store/request'
import type { Order } from './fulfillment.ts'
import { scheduled } from './orders.ts'
import { InputError } from './refusal.ts'
import type { ServicePorts } from './service.ts'

/** Where an app serves the page a refund offer links to, under its root. */
export let REFUND = 'your-refund'

let UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i

let read = async (ports: ServicePorts, match: string) =>
  (await ports.store.query<Order>(
    `${match}&.print_order&?print_paid&?print_receipt&?print_cancel&?print_cancel_denied&?print_cancelled&?print_refunded&?print_refund_offer&?print_refund_taken&?print_refund_failed`,
  ))[0] as Order | undefined

// How the payment stands with the platform. A preview's was pretend.
let payment = async (ports: ServicePorts, order: Order) =>
  ports.preview
    ? 'paid'
    : (await ports.store.query<{ order: { status: string } }>(
      `.order.quote=${order.print_order.quote}`,
    ))[0]?.order.status

/** Where an offer stands: `open` to be taken, `sent` once it was (or the
 * payment was refunded some other way), `failed` when the provider could not
 * send it, `closed` when there is no longer a whole payment to give back. */
export type Standing = 'open' | 'sent' | 'failed' | 'closed'

let standing = (order: Order, paid?: string): Standing =>
  order.print_refunded || paid === 'refunded'
    ? 'sent'
    : order.print_refund_taken
    ? order.print_refund_failed ? 'failed' : 'sent'
    : order.print_paid && order.print_receipt && !order.print_cancelled &&
        (!order.print_cancel || order.print_cancel_denied) &&
        ['paid', 'restored'].includes(paid ?? '')
    ? 'open'
    : 'closed'

/** The seller offers a full refund of `id`, or withdraws the offer. Asked
 * again, an offer keeps its link. */
export let offerRefund = async (
  ports: ServicePorts,
  id: string,
  withdraw = false,
): Promise<{ key: string } | { withdrawn: true }> => {
  let order = await read(ports, `.entity.eid=${id}`)
  if (!order) throw new InputError('There is no print order with this id')
  let key = order.print_refund_offer?.key
  if (order.print_refund_taken) {
    throw new InputError('The buyer has already taken this refund')
  }
  if (withdraw) {
    if (
      key && !await ports.store.guarded([{
        entity: order.entity,
        print_refund_offer: null,
        $was: { print_refund_taken: { at: null } },
      }])
    ) throw new InputError('The buyer has already taken this refund')
    return { withdrawn: true }
  }
  if (standing(order, await payment(ports, order)) !== 'open') {
    throw new InputError(
      'A refund can be offered on an order that is paid in full and with the printer. Cancel an order the printer does not have yet.',
    )
  }
  if (key) return { key }
  key = crypto.randomUUID()
  if (
    await ports.store.guarded([{
      entity: order.entity,
      print_refund_offer: { key, at: ports.now() },
      $was: { print_refund_offer: { key: null } },
    }])
  ) return { key }
  return offerRefund(ports, id)
}

/** What the page of an offer says, in the buyer's words. */
export type Offer = {
  standing: Standing
  title: string
  book?: string
  amount?: string
  lines: string[]
  /** The button that takes the refund, while it can be taken. */
  press?: string
  preview: boolean
}

let words = (order: Order | undefined, stands: Standing): Offer => {
  let preview = order?.print_order.preview === true
  if (!order?.print_paid || stands === 'closed') {
    return {
      standing: 'closed',
      title: 'This refund link isn’t available.',
      lines: ['Write to us and we’ll help.'],
      preview,
    }
  }
  let { total, currency } = order.print_paid
  let { title: book, quantity } = order.print_order.print
  let amount = new Intl.NumberFormat('en-US', { style: 'currency', currency })
    .format(total / 100)
  let keep = quantity === 1
    ? 'The book is yours to keep'
    : 'The books are yours to keep'
  let shared = { standing: stands, book, amount, preview }
  if (stands === 'sent') {
    return {
      ...shared,
      title: 'Your refund is on its way.',
      lines: [
        `${amount} is going back to the card you paid with. Banks usually take 5 to 10 days to show it.`,
        `${keep}.`,
      ],
    }
  }
  if (stands === 'failed') {
    return {
      ...shared,
      title: 'Your refund didn’t go through.',
      lines: [
        `We couldn’t send ${amount} back to the card you paid with. We’ve been told, and we’ll put it right with you.`,
        `${keep}.`,
      ],
    }
  }
  return {
    ...shared,
    title: 'A full refund, if you’d like one.',
    lines: [
      `We’ll refund everything you paid: ${amount}, shipping and tax included.`,
      `${keep} either way, and you don’t need to give a reason.`,
    ],
    press: `Refund my ${amount}`,
  }
}

let offered = async (ports: ServicePorts, key: string) => {
  let order = UUID.test(key)
    ? await read(ports, `.print_refund_offer.key=${key}`)
    : undefined
  return {
    order,
    stands: order
      ? standing(order, await payment(ports, order))
      : 'closed' as Standing,
  }
}

// One press wins: it is recorded with the step that sends the money and the
// seller's record of it, or not at all.
let take = async (ports: ServicePorts, order: Order, key: string) => {
  let { title, address } = order.print_order.print
  let { amount } = words(order, 'open')
  await ports.store.guarded([
    {
      ...await scheduled(ports, order.entity.eid),
      print_refund_taken: { at: ports.now() },
      $was: {
        print_refund_offer: { key: token(key) },
        print_refund_taken: { at: null },
      },
    },
    ...ports.record(order, {
      title: `Refund taken: “${title}” for ${address.name}`,
      body:
        `The buyer took the full refund you offered: ${amount}, shipping and tax included. They keep the book.\n\nIt goes back to the card they paid with. Nothing is needed from you.\n\nOrder ${order.entity.eid}.`,
    }),
  ])
}

let headers = {
  'cache-control': 'private, no-store',
  // A form's origin is only sent where a referrer may be.
  'referrer-policy': 'same-origin',
  'x-robots-tag': 'noindex, nofollow, noarchive',
}

/** The page at {@link REFUND}: reading it changes nothing, since mail
 * scanners and previews open links, and its button posts back to it. `draw`
 * is the app's page around the offer. */
export let refundPage = async (
  request: Request,
  ports: ServicePorts,
  draw: (offer: Offer, contact: string) => string,
): Promise<Response> => {
  let home = root(request)
  let key = new URL(request.url).searchParams.get('offer') ?? ''
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) {
    return new Response(null, { status: 405, headers })
  }
  if (request.method === 'POST') {
    if (request.headers.get('origin') !== home.origin) {
      return new Response(null, { status: 403, headers })
    }
    let { order, stands } = await offered(ports, key)
    if (order && stands === 'open') await take(ports, order, key)
    return new Response(null, {
      status: 303,
      headers: { ...headers, location: refundLink(home, key) },
    })
  }
  let { order, stands } = await offered(ports, key)
  return new Response(
    request.method === 'HEAD'
      ? null
      : draw(words(order, stands), ports.contact),
    {
      status: stands === 'closed' ? 410 : 200,
      headers: { ...headers, 'content-type': 'text/html; charset=utf-8' },
    },
  )
}

/// refundLink(new URL('https://shop.example/'), 'k') -> 'https://shop.example/your-refund?offer=k'
/** The private address of the offer `key`. */
export let refundLink = (home: URL, key: string): string =>
  new URL(`${REFUND}?offer=${encodeURIComponent(key)}`, home).href
