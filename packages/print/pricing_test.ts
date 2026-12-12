import { equal, ok, test } from '@yaks/testing'
import { each, price, type Pricing } from './pricing.ts'

let terms: Pricing = {
  margin: 2000,
  hardcover: 4900,
  paperback: 2300,
  extra: { margin: 300, hardcover: 2900, paperback: 1200 },
  wholeDollars: true,
}

test('each further copy costs its floor, or Lulu and Stripe plus the margin', () => {
  for (
    let [product, unit, cents] of [
      ['hardcover', 1300, 2900],
      ['hardcover', 2600, 3000],
      ['text', 400, 1200],
      ['text', 1100, 1500],
      ['picture', 500, 1200],
    ] as const
  ) equal(each(terms, unit, product), cents, `${product} at ${unit}`)
})

test('a reserve raises only the part of an extra copy above its floor', () => {
  let reserved = { ...terms, extra: { ...terms.extra!, reserve: 0.05 } }
  equal(each(reserved, 1300, 'hardcover'), 2900)
  for (let unit of [2600, 6130, 40000]) {
    let cents = each(reserved, unit, 'hardcover')
    let kept = cents * (1 - 0.029) - unit - 0.05 * (cents - 2900)
    ok(kept >= 300 && kept < 400, `hardcover at ${unit}: ${cents}`)
  }
})

test('an order is its first copy and each further copy', () => {
  for (
    let [product, cost, quantity, first, cents] of [
      ['hardcover', 1300, 1, undefined, 4900],
      ['hardcover', 3900, 3, undefined, 4900 + 2 * 2900],
      ['hardcover', 3900, 3, 12800, 12800 + 2 * 2900],
      ['text', 1200, 3, undefined, 2400 + 2 * 1200],
      ['hardcover', 9000, 2, undefined, 6500 + 5000],
    ] as const
  ) {
    equal(price(terms, cost, product, quantity, first), cents)
  }
})

test('without extra-copy terms the floors are per copy and the margin per order', () => {
  let old: Pricing = { margin: 2000, hardcover: 4999 }
  equal(price(old, 1860, 'hardcover', 2), 9998)
  equal(price(old, 8000, 'hardcover', 2), 10099)
})

test('a first copy carries Lulu’s once-an-order fee, whatever the number of copies', () => {
  let alone = price(terms, 449 + 75, 'text', 1, undefined, 75)
  equal(alone, 2500)
  equal(
    price(terms, 3 * 449 + 75, 'text', 3, undefined, 75),
    alone + 2 * each(terms, 449, 'text'),
  )
})
