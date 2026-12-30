import { equal, ok, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import type { Order } from './fulfillment.ts'
import { runtime } from './runtime.ts'

let order = (email?: string): Order => ({
  entity: { eid: '6f0c6c1e-order' },
  print_order: {
    quote: 'quote',
    person: 'buyer',
    document: 'document',
    manifest: {
      revision: 'r',
      interior: { blob: 'i', hash: 'i', pages: 32 },
      cover: { blob: 'c', hash: 'c', pages: 1 },
    },
    print: {
      title: 'The Fox’s Den',
      contact: 'hello@shop.example',
      pages: 32,
      package: 'sku',
      quantity: 1,
      shipping: 'MAIL',
      currency: 'USD',
      address: {
        name: 'Ada Lane',
        street1: '1 Elm St',
        city: 'Sturgis',
        state_code: 'MI',
        country_code: 'US',
        postcode: '49091',
        phone_number: '269-555-0142',
        ...email && { email },
      },
    },
  },
})

// The letters a shop writes when `sold` ships, to a buyer who paid as `paid`.
let ships = async (
  sold: Order,
  {
    paid,
    settings = {},
    arrival = { earliest: '2020-01-01', latest: '2020-01-02' },
  }: {
    paid?: string
    settings?: object
    arrival?: { earliest: string; latest: string }
  },
) => {
  let APP = {
    fetch: (path: string) => {
      let q = decodeURIComponent(path)
      return Promise.resolve(Response.json(
        q.includes('.print_service')
          ? [{
            print_service: {
              preview: false,
              product: 'hardcover',
              margin: 0,
              contact: 'hello@shop.example',
              ...settings,
            },
          }]
          : q.includes('.order.quote') && paid
          ? [{ entity: { eid: 'sale' }, order: { email: paid } }]
          : [],
      ))
    },
  }
  let ports = await runtime({ APP, LULU_KEY: 'k', LULU_SECRET: 's' }, {
    name: 'Fox Books',
    base: new URL('https://shop.example/'),
    success: () => '',
    cancel: '',
  })
  let rows = await ports.shipped(sold, {
    id: '1',
    reference: 'r',
    status: 'SHIPPED',
    changed: '',
    message: '',
    tracking: ['https://track.example/1'],
    arrival,
  })
  let to = new Map(
    rows.filter((r) => r.email).map((r) => [
      r.entity.eid,
      (r.email as { address: string }).address,
    ]),
  )
  return rows.filter((r) => r.mail).map((r: Bundle) => ({
    to: to.get((r.deliver as { to: string } | undefined)?.to ?? ''),
    mail: r.mail as { from: string; name?: string; reply_address?: string },
    body: (r.doc as { body: string }).body,
  }))
}

let paid = await ships(order(), { paid: 'ada@home.example' })
let placed = await ships(order('neil@home.example'), {
  paid: 'hello@shop.example',
})
let unknown = await ships(order(), {})
let unnamed = await ships(order(), { paid: 'Hello@shop.example' })
let sandbox = await ships(order(), {
  paid: 'ada@home.example',
  settings: { sandbox: true },
})
let later = await ships(order(), {
  paid: 'ada@home.example',
  arrival: { earliest: '2020-01-01', latest: '2999-01-02' },
})

test('a buyer hears from the shop, with the tracking link, at the email they paid with', () => {
  let [buyer] = paid
  equal(buyer.to, 'ada@home.example')
  equal(buyer.mail.name, 'Fox Books')
  equal(buyer.mail.from, 'hello@shop.example')
  equal(buyer.mail.reply_address, undefined)
  ok(buyer.body.includes('(https://track.example/1)'))
})

test('an order placed for someone tells them, not whoever paid', () => {
  equal(placed.map((l) => l.to), ['neil@home.example', 'hello@shop.example'])
})

test('the seller’s copy is a record its mailbox files no task for', () => {
  equal(paid[1].to, 'hello@shop.example')
  equal(paid[1].mail.reply_address, 'noreply@shop.example')
})

test('with no email on the order, only the seller is told, and can act on it', () => {
  equal(unknown.map((l) => l.to), ['hello@shop.example'])
  equal(unknown[0].mail.reply_address, undefined)
  equal(unnamed.map((l) => l.to), ['hello@shop.example'])
  equal(unnamed[0].mail.reply_address, undefined)
})

test('a sandbox shop sends neither letter', () => {
  equal(sandbox.map((l) => l.to), [undefined, undefined])
})

test('an arrival estimate that has passed is left out of both letters', () => {
  equal(paid.map((l) => /Estimated/.test(l.body)), [false, false])
  equal(later.map((l) => /Estimated/.test(l.body)), [true, true])
})
