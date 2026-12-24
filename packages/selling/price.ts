// What a published app costs (D-464): whole cents, paid once, or each month
// or each year. It is stored on the offer as `published{price_cents,
// interval}`, with no `interval` for a one-time price and neither for a free
// app. The app's page, its gallery card and the checkout that sells it all
// say it through `priceTag`, so a buyer reads one price in all three; the
// button that buys it says `buyWords`, and the gallery's JSON-LD `offerLd`.
import type { Interval, Price } from '@yaks/platform/directory-types'
import { amount, priceTag } from '@yaks/text/money'

export let INTERVALS: Interval[] = ['month', 'year']

/** The price an offer's `published` row states, or null for a free app.
 *
 * ```ts
 * import { priceOf } from '@yaks/selling/price'
 * import { equal } from '@yaks/testing'
 * equal(priceOf({ price_cents: 500, interval: 'month' }), { cents: 500, interval: 'month' })
 * equal(priceOf({ price_cents: 4000 }), { cents: 4000, interval: null })
 * equal(priceOf({}), null)
 * equal(priceOf(null), null)
 * ```
 */
export let priceOf = (
  row?: { price_cents?: number | null; interval?: string | null } | null,
): Price | null =>
  row?.price_cents
    ? {
      cents: row.price_cents,
      interval: (INTERVALS as string[]).includes(row.interval ?? '')
        ? row.interval as Interval
        : null,
    }
    : null

/** What the button that buys a copy says: a price paid once is bought, a
 * recurring one subscribed to.
 *
 * ```ts
 * import { buyWords } from '@yaks/selling/price'
 * import { equal } from '@yaks/testing'
 * equal(buyWords({ cents: 4000, interval: null }), 'Buy for $40')
 * equal(buyWords({ cents: 500, interval: 'month' }), 'Subscribe for $5 per month')
 * ```
 */
export let buyWords = (price: Price): string =>
  price.interval
    ? `Subscribe for ${priceTag(price)}`
    : `Buy for ${amount(price.cents)}`

/** What a buyer's money brings them, in a sentence (D-464): a price paid
 * once brings every update; a subscription brings updates and support while
 * it is paid, and a lapsed one keeps its copy and its data.
 *
 * ```ts
 * import { bought } from '@yaks/selling/price'
 * import { equal } from '@yaks/testing'
 * equal(bought({ cents: 4000, interval: null }), 'Paid once, it brings every update its maker publishes.')
 * equal(
 *   bought({ cents: 500, interval: 'month' }),
 *   "$5 per month brings its maker's updates and support. Stop paying and your copy keeps running with all its data; only the updates stop.",
 * )
 * ```
 */
export let bought = (price: Price): string =>
  price.interval
    ? `${priceTag(price)} brings its maker's updates and support. ` +
      'Stop paying and your copy keeps running with all its data; only the updates stop.'
    : 'Paid once, it brings every update its maker publishes.'

let UNIT: Record<Interval, string> = { month: 'MON', year: 'ANN' }

/** A price as schema.org says an offer: a free app is offered at 0, and a
 * recurring price names its billing period.
 *
 * ```ts
 * import { offerLd } from '@yaks/selling/price'
 * import { equal } from '@yaks/testing'
 * equal(offerLd(null), { '@type': 'Offer', price: '0', priceCurrency: 'USD' })
 * equal(offerLd({ cents: 4050, interval: null }), { '@type': 'Offer', price: '40.50', priceCurrency: 'USD' })
 * equal(offerLd({ cents: 500, interval: 'month' }), {
 *   '@type': 'Offer',
 *   price: '5.00',
 *   priceCurrency: 'USD',
 *   priceSpecification: {
 *     '@type': 'UnitPriceSpecification',
 *     price: '5.00',
 *     priceCurrency: 'USD',
 *     billingDuration: 1,
 *     unitCode: 'MON',
 *   },
 * })
 * ```
 */
export let offerLd = (price: Price | null): Record<string, unknown> => {
  let said = {
    price: price ? (price.cents / 100).toFixed(2) : '0',
    priceCurrency: 'USD',
  }
  return {
    '@type': 'Offer',
    ...said,
    ...price?.interval
      ? {
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          ...said,
          billingDuration: 1,
          unitCode: UNIT[price.interval],
        },
      }
      : {},
  }
}

export type { Price } from '@yaks/platform/directory-types'
export type { Interval } from '@yaks/platform/directory-types'
