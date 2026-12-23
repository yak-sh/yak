import { equal, ok, test } from '@yaks/testing'
import { extra, order } from '@yaks/print/economics'
import { crayonbloom } from './economics.ts'

test('the live models leave a margin on each offer, extra copy and reorder', () => {
  for (let offer of crayonbloom.offers) {
    let initial = order(crayonbloom, offer, 1)
    let repeat = order(crayonbloom, offer, 1, true)
    let added = extra(crayonbloom, offer)
    ok(initial.margin / initial.price >= 0.24, offer.name)
    ok(repeat.margin > 0 && added.margin > 0, offer.name)
    equal(repeat.price, added.price)
    equal(added.making, 0)
    ok(added.price + added.shipping < initial.price + initial.shipping)
  }
})
