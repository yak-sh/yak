// What a book seller keeps from each sale, from what each sale costs: the
// one financial model every venture selling through @yaks/print fills with
// its own measured costs, so their margins compare line for line.
import { each, price, type Pricing, unit } from './pricing.ts'

/** A cost or price with where its number came from. */
export type Sourced = { cents: number; source: string }

/** One book a venture sells, with what it costs to make and print. */
export type Offer = {
  name: string
  /** The product id in @yaks/print/products. */
  product: string
  pages: number
  /** The first copy's fixed price, where the seller sets it (a custom
   * book's making and copy); a later order of more copies is priced by the
   * venture's terms alone. */
  first?: number
  /** Writing and drawing it, per book sold: generation spent on every book
   * made, paid or not, divided by the books sold. */
  making: Sourced
  /** Lulu's charge per order (fulfillment) and per copy printed. */
  print: { order: number; copy: number; source: string }
  /** What Lulu charges to ship 1, 2, 3… copies in one parcel at the
   * cheapest level; the buyer pays it at cost. */
  shipping: { cents: number[]; source: string }
}

/** A venture's terms and costs: its pricing as checkout applies it, the
 * share of Lulu's charge Lulu adds in tax, part of printing outside a state
 * the venture collects sales tax in (@yaks/print/tax), the card fee on each
 * charge and the platform's share in basis points (none for a house
 * space), the share of sales held for refunds and reprints, and what it
 * pays each month whatever it sells. */
export type Venture = {
  name: string
  pricing: Pricing
  printerTax: { rate: number; source: string }
  fee: { rate: number; fixed: number; bps?: number; source: string }
  reserve: { rate: number; source: string }
  monthly: (Sourced & { name: string })[]
  offers: Offer[]
}

/** One order's money, in cents. `margin` is what the venture keeps. */
export type Order = {
  copies: number
  price: number
  shipping: number
  making: number
  print: number
  fee: number
  reserve: number
  margin: number
}

/** Stripe's fee and the platform's share of a charge of `cents`. */
/// fee({ rate: 0.029, fixed: 30 }, 2000) -> 88
/// fee({ rate: 0.029, fixed: 30, bps: 100 }, 2000) -> 108
export let fee = (
  terms: { rate: number; fixed: number; bps?: number },
  cents: number,
): number =>
  Math.round(cents * terms.rate) + terms.fixed +
  Math.floor(cents * (terms.bps ?? 0) / 10000)

/** The `copies`-th entry of a shipping table, extending its last step for
 * parcels larger than the table. */
let postage = (cents: number[], copies: number) => {
  let last = cents.length - 1
  let step = last > 0 ? cents[last] - cents[last - 1] : 0
  return copies <= cents.length
    ? cents[copies - 1]
    : cents[last] + step * (copies - cents.length)
}

/** An order of `copies` of `offer`. A first order carries the making and
 * any fixed first-copy price; a later "order more copies" of the same book
 * sells every copy at the extra-copy price, as checkout does. */
export let order = (
  venture: Venture,
  offer: Offer,
  copies: number,
  later = false,
): Order => {
  let shipping = postage(offer.shipping.cents, copies)
  // Lulu's tax on its whole charge is part of printing, which the price is
  // made from, as checkout makes it.
  let charge = offer.print.order + offer.print.copy * copies
  let print = charge + Math.round((charge + shipping) * venture.printerTax.rate)
  let sale = price(
    venture.pricing,
    print,
    offer.product,
    copies,
    later
      ? each(
        venture.pricing,
        unit(print, offer.print.order, copies),
        offer.product,
      )
      : offer.first,
    offer.print.order,
    shipping,
  )
  let making = later ? 0 : offer.making.cents
  let card = fee(venture.fee, sale + shipping)
  let reserve = Math.round(sale * venture.reserve.rate)
  return {
    copies,
    price: sale,
    shipping,
    making,
    print,
    fee: card,
    reserve,
    margin: sale - making - print - card - reserve,
  }
}

/** What one more copy adds to an order of `copies`. */
export let extra = (venture: Venture, offer: Offer, copies = 1): Order => {
  let [a, b] = [
    order(venture, offer, copies),
    order(venture, offer, copies + 1),
  ]
  return {
    copies: 1,
    price: b.price - a.price,
    shipping: b.shipping - a.shipping,
    making: 0,
    print: b.print - a.print,
    fee: b.fee - a.fee,
    reserve: b.reserve - a.reserve,
    margin: b.margin - a.margin,
  }
}

/** Monthly fixed costs, and the one-copy first orders of the venture's
 * leading offer (its first) a month that cover them. */
export let fixed = (
  venture: Venture,
): { cents: number; breakeven: number } => {
  let cents = venture.monthly.reduce((sum, cost) => sum + cost.cents, 0)
  let each = order(venture, venture.offers[0], 1).margin
  return { cents, breakeven: each > 0 ? Math.ceil(cents / each) : Infinity }
}

/** Every sale that loses money: an order of up to `most` copies, first or
 * later, priced below what it costs. */
export let losses = (
  venture: Venture,
  most = 5,
): (Order & { offer: string; later: boolean })[] =>
  venture.offers.flatMap((offer) =>
    [false, true].flatMap((later) =>
      Array.from(
        { length: most },
        (_, i) => order(venture, offer, i + 1, later),
      ).filter((o) => o.margin < 0).map((o) => ({
        offer: offer.name,
        later,
        ...o,
      }))
    )
  )

/// dollars(1234) -> '$12.34'
/// dollars(-500) -> '−$5'
export let dollars = (cents: number): string =>
  `${cents < 0 ? '−' : ''}$${
    Math.abs(cents) % 100
      ? (Math.abs(cents) / 100).toFixed(2)
      : Math.abs(cents) / 100
  }`

let percent = (rate: number) => `${+(rate * 100).toFixed(2)}%`

let row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`
let table = (head: string[], rows: (string | number)[][]) =>
  [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n')

let money = (o: Order) =>
  [o.price, o.shipping, o.making, o.print, o.fee, o.reserve, o.margin].map(
    dollars,
  )
let columns = [
  'Price',
  'Shipping (buyer pays)',
  'Making',
  'Printing',
  'Fees',
  'Refund reserve',
  'Margin',
]
let copies = (n: number) => `${n} ${n === 1 ? 'copy' : 'copies'}`

/** One offer's section: orders of each count in `counts`, first and later,
 * what each extra copy adds, and where its costs came from. */
let section = (venture: Venture, offer: Offer, counts: number[]) =>
  [
    `## ${offer.name}`,
    table(['Order', ...columns], [
      ...counts.map((n) => [copies(n), ...money(order(venture, offer, n))]),
      ...counts.map((n) => [
        `${copies(n)} more, later`,
        ...money(order(venture, offer, n, true)),
      ]),
      ['Each extra copy', ...money(extra(venture, offer))],
    ]),
    [
      `- Making: ${offer.making.source}`,
      `- Printing: ${dollars(offer.print.order)} an order plus ${
        dollars(offer.print.copy)
      } a copy (${offer.product}, ${offer.pages} pages); ${offer.print.source}`,
      `- Shipping: ${
        offer.shipping.cents.map(dollars).join(', ')
      } for 1, 2, 3… copies in one parcel; ${offer.shipping.source}`,
    ].join('\n'),
  ].join('\n\n')

/** The model as Markdown: each offer's orders, monthly fixed costs, the
 * first orders a month that cover them, and every order that loses money. */
export let markdown = (venture: Venture, counts = [1, 2, 3]): string => {
  let { cents, breakeven } = fixed(venture)
  let { fee, reserve } = venture
  let bad = losses(venture)
  return [
    `# ${venture.name} financial model`,
    `Every amount is per order, in US dollars. Margin is the price less making, printing, the fees on the whole charge and the refund reserve; the buyer pays shipping at cost. Printing includes the tax Lulu charges on printing and shipping, ${
      percent(venture.printerTax.rate)
    }, ${venture.printerTax.source}: everywhere but Michigan it is our cost and the buyer sees no tax. A Michigan buyer pays Michigan's 6% sales tax on the books, which we collect and remit, from the day Lulu stops charging its tax there; the back office's Sales tax page gives each month's figures for the return.`,
    `Fees: ${percent(fee.rate)} + ${dollars(fee.fixed)}${
      fee.bps ? ` and the platform's ${percent(fee.bps / 10000)}` : ''
    }, ${fee.source}. Refund reserve: ${
      percent(reserve.rate)
    } of the price, ${reserve.source}.`,
    ...venture.offers.map((offer) => section(venture, offer, counts)),
    '## Monthly fixed costs',
    table(['Cost', 'Monthly', 'Source'], [
      ...venture.monthly.map((m) => [m.name, dollars(m.cents), m.source]),
      ['Total', dollars(cents), ''],
    ]),
    `One-copy first orders of the ${
      venture.offers[0].name.toLowerCase()
    } a month that cover them: ${breakeven}.`,
    bad.length
      ? `## Orders that lose money\n\n${
        bad.map((o) =>
          `- ${o.offer}, ${copies(o.copies)}${o.later ? ' later' : ''}: ${
            dollars(o.margin)
          }`
        ).join('\n')
      }`
      : 'No order of up to five copies, first or later, loses money.',
  ].join('\n\n') + '\n'
}
