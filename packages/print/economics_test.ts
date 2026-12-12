import { equal, ok, test } from '@yaks/testing'
import {
  extra,
  fixed,
  losses,
  markdown,
  order,
  type Venture,
} from './economics.ts'

let source = 'measured'
let venture = (making = 300, monthly = 1000): Venture => ({
  name: 'Books',
  pricing: {
    margin: 0,
    paperback: 2000,
    extra: { margin: 300, paperback: 800 },
    wholeDollars: true,
  },
  printerTax: { rate: 0, source },
  fee: { rate: 0.029, fixed: 30, source },
  reserve: { rate: 0.05, source },
  monthly: [{ name: 'Hosting', cents: monthly, source }],
  offers: [{
    name: 'Coloring book',
    product: 'coloring',
    pages: 32,
    making: { cents: making, source },
    print: { order: 100, copy: 400, source },
    shipping: { cents: [500, 600, 700], source },
  }],
})
let [book] = venture().offers

test('an order keeps its price less making, printing, the fees on the whole charge and the reserve', () => {
  // $20 first copy over $5 of printing; $25 charged with shipping.
  equal(order(venture(), book, 1), {
    copies: 1,
    price: 2000,
    shipping: 500,
    making: 300,
    print: 500,
    fee: 103,
    reserve: 100,
    margin: 997,
  })
})

test('a later order of more copies sells every copy at the extra price with no making, and an extra copy adds only its own costs', () => {
  let later = order(venture(), book, 2, true)
  equal([later.price, later.making], [1600, 0])
  let one = extra(venture(), book)
  equal([one.price, one.print, one.shipping], [800, 400, 100])
  ok(one.margin > 300 - one.reserve - one.fee)
})

test('a fixed first-copy price holds for the first order only, and the platform takes its share of the whole charge', () => {
  let custom = { ...book, first: 9900 }
  equal(order(venture(), custom, 2).price, 9900 + 800)
  equal(order(venture(), custom, 2, true).price, 1600)
  let shared = {
    ...venture(),
    fee: { rate: 0.029, fixed: 30, bps: 100, source },
  }
  equal(order(shared, book, 1).fee - order(venture(), book, 1).fee, 25)
})

test('Lulu’s tax on printing and shipping is part of printing, out of the margin at a floor price', () => {
  let taxed = { ...venture(), printerTax: { rate: 0.1, source } }
  let [plain, paid] = [order(venture(), book, 1), order(taxed, book, 1)]
  equal([paid.price, paid.print, plain.margin - paid.margin], [2000, 600, 100])
})

test('shipping past the quoted parcels grows by its last step', () => {
  equal(order(venture(), book, 5).shipping, 900)
})

test('fixed costs say how many first orders a month cover them, and losses name every order below cost', () => {
  equal(fixed(venture()), { cents: 1000, breakeven: 2 })
  equal(losses(venture()), [])
  let costly = losses(venture(2500))
  equal(
    costly.map((o) => [o.copies, o.later]),
    [1, 2, 3, 4].map((n) => [n, false]),
  )
})

test('the model reads as Markdown with its sources', () => {
  let text = markdown(venture(2500))
  ok(text.includes('| 1 copy | $20 | $5 | $25 | $5 | $1.03 | $1 | −$12.03 |'))
  ok(text.includes('## Orders that lose money'))
  ok(text.includes('- Making: measured'))
})
