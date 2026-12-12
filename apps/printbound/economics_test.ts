import { equal, test } from '@yaks/testing'
import { order } from '@yaks/print/economics'
import { printbound } from './economics.ts'
import { extra } from './offer.ts'

let [hardcover] = printbound.offers

test('an extra 32-page hardcover sells at the advertised price with Lulu’s tax in its printing', () => {
  for (let copies of [1, 2, 3, 5]) {
    let later = order(printbound, hardcover, copies, true)
    equal(later.price, extra('hardcover') * copies)
  }
})
