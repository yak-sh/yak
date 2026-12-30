import { equal, ok, test } from '@yaks/testing'
import { order } from '@yaks/print/economics'
import { printbound, stock } from './economics.ts'
import { extra } from './offer.ts'

let [hardcover] = printbound.offers

test('an extra 32-page hardcover sells at the advertised price with Lulu’s tax in its printing', () => {
  for (let copies of [1, 2, 3, 5]) {
    let later = order(printbound, hardcover, copies, true)
    equal(later.price, extra('hardcover') * copies)
  }
})

test('short stock books start at the advertised prices and longer books cost more', () => {
  for (
    let [product, length, first, later] of [
      ['hardcover', 100, 3400, 2500],
      ['picture', 120, 1900, undefined],
      ['text', 300, 1200, 700],
    ] as const
  ) {
    let offer = printbound.offers.find((o) =>
      o.product === product && o.pages === 32
    )!
    equal(order(printbound, offer, 1).price, first)
    if (later !== undefined) {
      equal(order(printbound, offer, 1, true).price, later)
    }
    ok(order(printbound, stock(product, product, length), 1).price > first)
  }
})

test('the modeled first orders and reorders cover printing, fees and refunds', () => {
  for (let offer of printbound.offers) {
    for (let quantity of [1, 2, 5]) {
      for (let later of [false, true]) {
        ok(order(printbound, offer, quantity, later).margin >= 0, offer.name)
      }
    }
  }
})
