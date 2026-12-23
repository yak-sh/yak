// The first copy pays for making the edition; later copies only pay for print.
import type { Pricing } from '@yaks/print/pricing'

export let pricing = {
  margin: 0,
  paperback: 2900,
  extra: { margin: 300, reserve: 0.05, paperback: 1000 },
  wholeDollars: true,
} satisfies Pricing

export let included = 6
export let perPage = 300

/** The first-copy floor depends on illustrated scenes, not activity pages. */
export let first = (drawn: number) =>
  pricing.paperback + Math.max(0, drawn - included) * perPage

/// money(2400) -> '$24'
/// money(1250) -> '$12.50'
export let money = (cents: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    ...(cents % 100 === 0 && { minimumFractionDigits: 0 }),
  }).format(cents / 100)

/// prices('__COPY_PRICE__, then __EXTRA_PRICE__') -> '$29, then $10'
export let prices = (copy: string) =>
  copy.replaceAll('__COPY_PRICE__', money(pricing.paperback))
    .replaceAll('__EXTRA_PRICE__', money(pricing.extra.paperback))
    .replaceAll('__PAGE_PRICE__', money(perPage))
    .replaceAll('__INCLUDED_PAGES__', String(included))
