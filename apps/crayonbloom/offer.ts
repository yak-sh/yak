// What a printed CrayonBloom book costs a parent: one price for the first
// copy of any book, and a lower one for each extra copy, whether in the
// same order or every copy of a later one. Checkout, the pages and the financial model all read
// these terms. Shipping is added at Lulu's cost; Lulu's tax is part of
// printing, and Michigan sales tax is added where @yaks/print/tax says.
import type { Pricing } from '@yaks/print/pricing'

export let pricing = {
  margin: 0,
  paperback: 2400,
  extra: { margin: 300, paperback: 800 },
  wholeDollars: true,
} satisfies Pricing

/// money(2400) -> '$24'
/// money(1250) -> '$12.50'
export let money = (cents: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    ...(cents % 100 === 0 && { minimumFractionDigits: 0 }),
  }).format(cents / 100)

/// prices('__COPY_PRICE__, then __EXTRA_PRICE__') -> '$24, then $8'
export let prices = (copy: string) =>
  copy.replaceAll('__COPY_PRICE__', money(pricing.paperback))
    .replaceAll('__EXTRA_PRICE__', money(pricing.extra.paperback))
