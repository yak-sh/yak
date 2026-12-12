import { each } from '@yaks/print/pricing'

// The first copy of a book carries its making; each further copy, in the
// same order or a later one, sells near what Lulu charges to print it. A
// custom book's making is our own work, priced apart from its copies. The
// extra-copy margin is what keeps a 32-page hardcover's extra copy at the
// advertised floor where Lulu charges its tax, which is our printing cost.
export let pricing = {
  margin: 2000,
  hardcover: 4900,
  paperback: 2300,
  extra: { margin: 450, reserve: 0.05, hardcover: 2500, paperback: 900 },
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
    .replaceAll('__PAPERBACK_PRICE__', money(pricing.paperback))
    .replaceAll('__EXTRA_HARDCOVER_PRICE__', money(extra('hardcover')))
    .replaceAll('__EXTRA_PAPERBACK_PRICE__', money(extra('text')))
    .replaceAll('__MAKING_PRICE__', money(custom.making))

/** A custom book: our making, and its first copy at the extra-copy price. */
export let custom = {
  title: 'Custom 32-page picture book',
  product: 'hardcover',
  pages: 32,
  making: 9900,
  subtotal: 9900 + extra('hardcover'),
}
