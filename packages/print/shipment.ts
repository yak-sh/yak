// What is written when an order ships: a letter to its buyer with the tracking
// link, and the seller's own record of it.
import type { Bundle } from '@yaks/graph'
import type { Order } from './fulfillment.ts'
import { letter } from './letter.ts'
import type { Arrival } from './lulu.ts'
import { arriving } from './status.ts'

/** The letters of one shipment. `buyer` is the email on the order; without one
 * only the seller hears, in a letter that asks for someone to pass it on. A
 * record that needs nothing done gives a no-reply address to answer, so the
 * seller's mailbox files no task for it (@yaks/mail `automated`). */
export let shipment = (
  order: Pick<Order, 'entity' | 'print_order'>,
  { shop, contact, buyer, tracking, arrival, now, send }: {
    /** The shop's name, which the buyer's letter is from and signed with. */
    shop: string
    /** The shop's address: both letters leave from it. */
    contact: string
    buyer?: string
    tracking: string[]
    arrival?: Arrival
    now: string
    send: boolean
  },
): Bundle[] => {
  let { title, quantity, address } = order.print_order.print
  let about = order.entity.eid
  let links = tracking.filter((url) => /^https?:\/\//i.test(url))
  let when = arriving(arrival, now)
  let copies = `${quantity} ${quantity === 1 ? 'copy' : 'copies'} of “${title}”`
  let words = (...lines: (string | false | undefined)[]) =>
    lines.filter(Boolean).join('\n\n')
  let told = buyer
    ? letter({
      about,
      name: shop,
      from: contact,
      to: buyer,
      title: `“${title}” is on its way`,
      body: words(
        `Good news! ${
          quantity === 1 ? `“${title}” has` : `${copies} have`
        } shipped to ${address.name} in ${address.city}.`,
        ...links.map((url, n) =>
          `[Track your package${
            links.length > 1 ? ` (${n + 1} of ${links.length})` : ''
          }](${url})`
        ),
        !links.length &&
          'The printer didn’t give us a tracking link for this one.',
        when &&
          `Estimated delivery: ${when}. That’s an estimate, not a promise.`,
        'If anything looks wrong with the delivery, or with the book when it ' +
          'arrives, just reply to this email and we’ll make it right.',
        `Warmly,\n${shop}`,
      ),
      send,
    })
    : []
  let record = letter({
    about,
    from: contact,
    to: contact,
    ...buyer && { reply: `noreply@${contact.split('@').pop()}` },
    title: `Shipped: “${title}” to ${address.name}`,
    body: words(
      `${copies} shipped to ${address.name} in ${address.city}.`,
      ...links.map((url) => `Tracking: ${url}`),
      !links.length && 'The printer gave no tracking link.',
      when && `Estimated arrival: ${when}.`,
      buyer
        ? `We wrote to the buyer at ${buyer}. Nothing is needed from you.`
        : 'The order has no email address, so the buyer has not been told. ' +
          'Please pass this on to them.',
      `Order ${about}.`,
    ),
    send,
  })
  return [...told, ...record]
}
