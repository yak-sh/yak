import { each } from '@yaks/print/pricing'

let reserve = 0.05

// The first copy of a book carries its making; each further copy, in the
// same order or a later one, sells near what Lulu charges to print it. A
// custom book's price is our making with its first copy. The extra-copy
// margin is what keeps a 32-page hardcover's extra copy at the
// advertised floor where Lulu charges its tax, which is our printing cost.
export let pricing = {
  margin: 600,
  hardcover: 3400,
  softcover: 1900,
  paperback: 1200,
  coverage: { rate: 0.029, fixed: 30, reserve },
  extra: {
    margin: 450,
    paperbackMargin: 300,
    reserve,
    hardcover: 2500,
    paperback: 700,
  },
  wholeDollars: true,
}

export let money = (cents: number, currency = 'USD') =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    ...(cents % 100 === 0 && { minimumFractionDigits: 0 }),
  }).format(cents / 100)

/** The least an extra copy of a book in `product` sells for. */
export let extra = (product = 'hardcover') => each(pricing, 0, product)

export let printPrices = (copy: string) =>
  copy.replaceAll('__HARDCOVER_PRICE__', money(pricing.hardcover))
    .replaceAll('__SOFTCOVER_PRICE__', money(pricing.softcover))
    .replaceAll('__PAPERBACK_PRICE__', money(pricing.paperback))
    .replaceAll('__EXTRA_HARDCOVER_PRICE__', money(extra('hardcover')))
    .replaceAll('__EXTRA_PAPERBACK_PRICE__', money(extra('text')))
    .replaceAll('__CUSTOM_PRICE__', money(custom.subtotal))

/** A custom book: our making with its first copy. Each further copy sells
 * at the extra-copy price. */
export let custom = {
  title: 'Custom 32-page picture book',
  product: 'hardcover',
  pages: 32,
  subtotal: 9900,
}

/** Said under an order's ship and delivery dates. */
export let ESTIMATES = 'These dates are the printer’s estimates, not a promise.'
