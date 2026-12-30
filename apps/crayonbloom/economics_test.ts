import { equal, ok, test } from '@yaks/testing'
import { extra, order } from '@yaks/print/economics'
import { crayonbloom } from './economics.ts'

test('one book price covers the estimated drawing, printing, fees and reserve', () => {
  for (let offer of crayonbloom.offers) {
    let initial = order(crayonbloom, offer, 1)
    let repeat = order(crayonbloom, offer, 1, true)
    let added = extra(crayonbloom, offer)
    equal(initial.price, 1900)
    equal(added.price, 700)
    ok(initial.margin >= 640 && initial.margin <= 670, offer.name)
    ok(added.margin >= 260 && added.margin <= 280, offer.name)
    ok(repeat.margin > 0 && added.margin > 0, offer.name)
    equal(repeat.price, added.price)
    equal(added.making, 0)
    ok(added.price + added.shipping < initial.price + initial.shipping)
  }
})
