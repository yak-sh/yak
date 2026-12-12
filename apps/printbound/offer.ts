export let pricing = {
  margin: 2000,
  hardcover: 4900,
  paperback: 2300,
  wholeDollars: true,
}

export let money = (cents: number, currency = 'USD') =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    ...(cents % 100 === 0 && { minimumFractionDigits: 0 }),
  }).format(cents / 100)

export let printPrices = (copy: string) =>
  copy.replaceAll('__HARDCOVER_PRICE__', money(pricing.hardcover))
    .replaceAll('__PAPERBACK_PRICE__', money(pricing.paperback))

export let custom = {
  title: 'Custom 32-page picture book',
  product: 'hardcover',
  pages: 32,
  subtotal: 9900,
}
