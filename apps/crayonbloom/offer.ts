// The first copy pays for making the edition; later copies only pay for print.
import type { Pricing } from '@yaks/print/pricing'

export let pricing = {
  margin: 0,
  paperback: 1900,
  extra: { margin: 0, paperback: 700 },
  fixed: true,
  wholeDollars: true,
} satisfies Pricing

export let storyPages = 24

/// money(2400) -> '$24'
/// money(1250) -> '$12.50'
export let money = (cents: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    ...(cents % 100 === 0 && { minimumFractionDigits: 0 }),
  }).format(cents / 100)

/// prices('__COPY_PRICE__, then __EXTRA_PRICE__') -> '$19, then $7'
export let prices = (copy: string) =>
  copy.replaceAll('__COPY_PRICE__', money(pricing.paperback))
    .replaceAll('__EXTRA_PRICE__', money(pricing.extra.paperback))
    .replaceAll('__STORY_PAGES__', String(storyPages))
