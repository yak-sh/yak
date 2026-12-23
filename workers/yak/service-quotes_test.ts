import type { Line } from '@yaks/query'
import { equal, match, test, throws } from '@yaks/testing'
import { session } from '@yaks/stripe/shops'
import type { Paid, Quote } from '@yaks/host/payments'
import { graph } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { ram } from '@yaks/ram'
import { appVocab } from './vocab.ts'
import {
  checkedQuote,
  checkoutQuote,
  issueQuote,
  quotedLetter,
  quotedOrder,
  quotedSale,
  readQuote,
  validQuote,
} from '@yaks/platform/service-quotes'
import type { Meta } from '@yaks/platform/meta'

let now = Date.parse('2026-11-10T00:00:00Z')
let id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let quote: Quote = {
  id: id(1),
  buyer: id(2),
  source: id(3),
  seller: id(4),
  document: id(5),
  revision: 'a'.repeat(64),
  specification: 'paperback-letter',
  name: 'My book',
  quantity: 2,
  currency: 'usd',
  destination: {
    name: 'Ana',
    address: {
      line1: '1 Main St',
      city: 'Austin',
      postal_code: '78701',
      country: 'US',
    },
  },
  shipping: { id: 'ground', name: 'Ground', cents: 500 },
  subtotal: 2000,
  tax: 200,
  total: 2700,
  expires: '2026-11-10T01:00:00Z',
}
let who = { buyer: quote.buyer, source: quote.source, seller: quote.seller }
let vocab = appVocab()
let g = graph({ vocab, storage: ram(vocab) })
let store: Meta = {
  query: async (q) => await g.read(q as Line),
  apply: async (bs) => await g.apply(bs, { trusted: true }),
}
await issueQuote(store, quote)

test('a physical quote binds the buyer, caller, document, destination and quantity', () => {
  equal(checkedQuote(quote, who, {}, now), quote)
  for (
    let changed of [
      { buyer: id(9) },
      { source: id(9) },
      { seller: id(9) },
    ]
  ) throws(() => checkedQuote(quote, { ...who, ...changed }, {}, now))
  for (
    let changed of [
      { quantity: 3 },
      { destination: { ...quote.destination, name: 'Someone else' } },
    ]
  ) throws(() => checkedQuote(quote, who, changed, now))
  throws(() => checkedQuote(quote, who, {}, now + 3600_000))
  throws(() => checkedQuote({ ...quote, total: 2600 }, who, {}, now))
  for (
    let estimate of [
      { minimum: 3, maximum: 2 },
      { minimum: 1.5, maximum: 2 },
      { minimum: 1, maximum: 400 },
    ]
  ) {
    throws(() =>
      checkedQuote(
        { ...quote, shipping: { ...quote.shipping, estimate } },
        who,
        {},
        now,
      )
    )
  }
})

test('a persisted quote retries unchanged and refuses a new price under its identity', async () => {
  equal(await readQuote(store, quote.id), quote)
  equal(await issueQuote(store, quote), quote)
  let caught = false
  try {
    await issueQuote(store, { ...quote, subtotal: 2200, total: 2900 })
  } catch {
    caught = true
  }
  equal(caught, true)
  equal((await readQuote(store, quote.id)).total, 2700)
})

let sale = quotedSale(quote, {
  space: id(6),
  app: 'printbound',
  bps: 250,
  done: 'https://seller/ok',
  cancel: 'https://seller/back',
})
let paid: Paid = {
  paid: true,
  status: 'paid',
  checkout: 'cs_quote',
  payment: 'pi_quote',
  total: quote.total,
  currency: quote.currency,
  email: 'ana@example.com',
  tags: sale.tags,
}

test('Stripe receives the first and extra copy prices from the frozen subtotal, with one shipment', () => {
  let first = { ...quote, copies: { first: 1500, extra: 500 } }
  let reorder = { ...quote, copies: { extra: 1000 } }
  let at = {
    space: id(6),
    app: 'crayonbloom',
    bps: 0,
    done: 'https://seller/ok',
    cancel: 'https://seller/back',
  }
  let lines = (q: Quote) =>
    Object.values(
      session(quotedSale(validQuote(q), at)).line_items as Record<
        number,
        { price_data: { unit_amount: number }; quantity: number }
      >,
    )
      .map((line) => [line.price_data.unit_amount, line.quantity])
  equal(lines(first), [[1500, 1], [500, 1], [200, 1]])
  equal(lines(reorder), [[1000, 2], [200, 1]])
  equal(quotedSale(first, at).shipping?.cents, 500)
  throws(() => validQuote({ ...first, copies: { first: 1500, extra: 499 } }))
})

test('quoted checkout charges shipping and tax once, and its receipt points to the caller', () => {
  equal(
    sale.lines.reduce((n, l) => n + l.cents * l.qty, 0) + sale.shipping!.cents,
    quote.total,
  )
  equal(sale.bps, 250)
  equal(sale.destination, quote.destination)
  equal(sale.key, quote.id)
  let estimate = { minimum: 3, maximum: 5 }
  equal(
    quotedSale({ ...quote, shipping: { ...quote.shipping, estimate } }, {
      space: 's',
      app: 'a',
      bps: 0,
      done: 'd',
      cancel: 'c',
    }).shipping,
    { name: 'Ground', cents: 500, estimate },
  )
  let order = quotedOrder(quote, paid)
  equal([order.source, order.quote, order.document, order.revision], [
    quote.source,
    quote.id,
    quote.document,
    quote.revision,
  ])
  for (
    let changed of [
      { total: paid.total + 1 },
      { currency: 'eur' },
      { tags: { ...paid.tags, quote_hash: 'old' } },
    ]
  ) throws(() => quotedOrder(quote, { ...paid, ...changed }))
  equal(quotedOrder(quote, paid), order)
})

test('a checkout retry keeps the original fee and provider parameters', async () => {
  let at = {
    space: id(6),
    app: 'printbound',
    bps: 250,
    done: 'https://seller/ok',
    cancel: 'https://seller/back',
  }
  let first = await checkoutQuote(store, quote, at)
  let next = await checkoutQuote(store, quote, {
    ...at,
    bps: 500,
    done: 'https://seller/changed',
    email: 'changed@example.com',
  })
  equal(next, first)
  equal(next.bps, 250)
})

let options: Extract<Quote, { shippingOptions: unknown }> = {
  ...quote,
  id: mint(),
  destination: undefined,
  shipping: undefined,
  tax: undefined,
  total: undefined,
  shippingOptions: [
    { id: 'ground', name: 'Ground', cents: 500 },
    {
      id: 'air',
      name: 'Air',
      cents: 1250,
      estimate: { minimum: 3, maximum: 5 },
    },
  ],
}
let hosted = {
  space: id(6),
  app: 'printbound',
  bps: 0,
  done: 'https://seller/ok',
  cancel: 'https://seller/back',
}
let collected = quotedSale(options, hosted)
let destination = {
  ...quote.destination,
  address: { ...quote.destination.address, state: 'TX' },
  phone: '+15125550100',
}
let shipped: Paid = {
  ...paid,
  total: 3250,
  tags: collected.tags,
  delivery: { destination, level: 'air', cents: 1250 },
}

test('a hosted collected quote charges for the selected rate and records the verified delivery', () => {
  equal(collected.lines, [{ name: 'My book × 2', cents: 2000, qty: 1 }])
  equal(collected.destination, undefined)
  equal(collected.shippingOptions, options.shippingOptions)
  match(quotedOrder(options, shipped), {
    shipping_level: 'air',
    shipping_cents: 1250,
    tax_cents: 0,
    destination,
  })
  for (
    let changed of [
      { total: 2500 },
      { delivery: undefined },
      { delivery: { ...shipped.delivery!, cents: 500 } },
      { delivery: { ...shipped.delivery!, level: 'unquoted' } },
      {
        delivery: {
          ...shipped.delivery!,
          destination: { ...destination, phone: undefined },
        },
      },
    ]
  ) throws(() => quotedOrder(options, { ...shipped, ...changed }))
  throws(() =>
    validQuote({
      ...options,
      shippingOptions: [options.shippingOptions[0], options.shippingOptions[0]],
    })
  )
  for (
    let estimate of [{ minimum: 5, maximum: 3 }, { minimum: -1, maximum: 3 }]
  ) {
    throws(() =>
      validQuote({
        ...options,
        shippingOptions: [{ ...options.shippingOptions[0], estimate }],
      })
    )
  }
})

// Both readers see the empty slot before either gets to write it.
let together = (store: Meta): Meta => {
  let access = Promise.withResolvers<void>(), readers = 0
  return {
    ...store,
    query: async (q, opts) => {
      let read = await store.query(q, opts)
      readers += 1
      if (readers === 2) access.resolve()
      await access.promise
      return read
    },
  }
}

test('concurrent opens keep one immutable quote and one frozen provider request', async () => {
  let saved = { ...options, id: mint() }
  let issuing = together(store)
  equal(
    await Promise.all([issueQuote(issuing, saved), issueQuote(issuing, saved)]),
    [saved, saved],
  )
  let opening = together(store)
  let [first, second] = await Promise.all([
    checkoutQuote(opening, saved, hosted),
    checkoutQuote(opening, saved, { ...hosted, email: 'changed@example.com' }),
  ])
  equal(first, second)
  equal(first.key, saved.id)
})

test("a quoted sale's receipt reads as a receipt: the book, each amount, where it goes and what's next, with no ids", () => {
  let told = {
    ...options,
    name: 'The Little Lighthouse',
    quantity: 1,
    receipt: {
      format: '9×7 premium hardcover',
      image: 'preview?book=k&page=0&width=480',
      next: 'We check every page by hand. Then it is printed and shipped.',
      contact: 'hello@printbound.net',
    },
  }
  let air = { ...shipped, tags: quotedSale(told, hosted).tags }
  let letter = (page?: string) =>
    quotedLetter('PrintBound', told, {
      ...quotedOrder(told, air),
      total_cents: air.total,
    }, { paid: '2026-12-11T22:00:00Z', page })
  let page = 'https://printbound.net/checkout?link=x&returned=1'
  equal(letter(page), {
    title: 'Your order from PrintBound: The Little Lighthouse',
    body: [
      'Thank you for your order. Your payment went through, and this is your receipt.',
      '![The Little Lighthouse](https://printbound.net/preview?book=k&page=0&width=480)',
      '**The Little Lighthouse**\n9×7 premium hardcover',
      '| The Little Lighthouse × 1 | $20.00 |\n' +
      '| Shipping: Air | $12.50 |\n' +
      '| **Total paid** | **$32.50** |',
      '**Ships to**\nAna\n1 Main St\nAustin, TX 78701',
      '**What happens next**\n' +
      'We check every page by hand. Then it is printed and shipped.\n' +
      'Estimated delivery: Mon, Dec 14 to Wed, Dec 16. That’s an estimate, ' +
      'not a promise.',
      `[See your order](${page})`,
      'Questions, or need to change something? Write to ' +
      'hello@printbound.net, or reply to this email.',
    ].join('\n\n'),
  })
  // Without the order's page, a relative picture has nowhere to be read from.
  equal(letter().body.includes('!['), false)
  throws(() => validQuote({ ...told, receipt: { contact: 'nobody' } }))
  throws(() => validQuote({ ...told, receipt: { image: 'javascript:x' } }))
})

test('a stored quote can omit zero cents from the book line without changing any paid amounts', async () => {
  for (
    let [subtotal, book, total] of [
      [4900, '$49', '$56.00'],
      [2300, '$23', '$30.00'],
      [4999, '$49.99', '$56.99'],
    ] as const
  ) {
    let at = { paid: '2026-12-11T22:00:00Z' }
    let offered: Quote = {
      ...quote,
      id: mint(),
      subtotal,
      total: subtotal + quote.shipping.cents + quote.tax,
      receipt: { subtotalFormat: 'omit-zero-cents' },
    }
    await issueQuote(store, offered)
    let saved = await readQuote(store, offered.id)
    let sale = quotedSale(saved, hosted)
    let settled = {
      ...paid,
      tags: sale.tags,
      total: offered.total,
    }
    let order = { ...quotedOrder(saved, settled), total_cents: settled.total }
    equal(sale.lines[0].cents, subtotal)
    equal(
      quotedLetter('PrintBound', saved, order, at).body.split('\n').filter(
        (line) => line.startsWith('| '),
      ),
      [
        `| My book × 2 | ${book} |`,
        '| Shipping: Ground | $5.00 |',
        '| Sales tax | $2.00 |',
        `| **Total paid** | **${total}** |`,
      ],
    )
  }
})
