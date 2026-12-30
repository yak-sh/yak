import { whole } from '@yaks/query'
import { store as client } from '@yaks/store'
import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { idDoc } from '@yaks/id/vocab'
import { CallError, runner, toolEid } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { wakeDoc } from '@yaks/wake/vocab'
import { executionComputed } from '@yaks/tools/state'
import {
  commands,
  quoteStep,
  type ServicePorts,
  step as printStep,
} from './service.ts'
import { runtime } from './runtime.ts'
import { products } from './layout.ts'
import {
  checkCommission,
  completeCommission,
  createCheckout,
  createCommission,
  openCheckout,
  quoteCheckout,
  readCheckout,
  readShipping,
  receiveCheckout,
  reorderCheckout,
} from './shared-checkout.ts'
import type { Quote } from '@yaks/host/payments'
import { AccessError, InputError } from './refusal.ts'
import { type Print, ProviderError } from './lulu.ts'
import type { Pricing } from './pricing.ts'
import type { Registration } from './tax.ts'
import { printDoc, printRules } from './vocab.ts'

let manifest = { $defs: { ...printDoc.$defs, ...printRules.$defs } }

let seller = crypto.randomUUID()
let who = {
  person: crypto.randomUUID(),
  seller,
}
let address = {
  name: 'Ada',
  street1: '1 Elm St',
  city: 'Sturgis',
  state_code: 'MI',
  country_code: 'US',
  postcode: '49091',
  phone_number: '269-555-0142',
}

// The app's whole manifest with every rule it declares, as its store runs
// them, so a rule that cannot join refuses here as it does there. `order` is
// the platform's paid order, as the payment rule reads it.
let vocab = loadVocab([toolsDoc, kernelDoc, provenanceDoc, idDoc, wakeDoc, {
  $defs: {
    order: {
      component: true,
      properties: {
        quote: { type: 'string', ref: 'entity' },
        buyer: { type: 'string' },
        source: { type: 'string' },
        document: { type: 'string' },
        revision: { type: 'string' },
        session: { type: 'string' },
        intent: { type: 'string' },
        currency: { type: 'string' },
        total_cents: { type: 'integer' },
        status: { type: 'string' },
        shipping_cents: { type: 'integer' },
        shipping_level: { type: 'string' },
        destination: { type: 'object' },
      },
    },
    service_quote: {
      component: true,
      properties: { snapshot: { type: 'string' } },
    },
  },
}, manifest as VocabDoc], [kernelKeywords])
let declared = Object.entries(manifest.$defs).flatMap(([name, def]) =>
  'rule' in def && def.rule && 'match' in def
    ? [{ name, match: String(def.match) }]
    : []
)

// What the fixture printer charges to ship at each level it offers, and
// when it says each arrives.
let LEVELS: Record<string, [number, string, string]> = {
  MAIL: [569, '2026-12-18', '2026-12-22'],
  PRIORITY_MAIL: [899, '2026-12-16', '2026-12-19'],
  EXPEDITED: [1999, '2026-12-14', '2026-12-16'],
  EXPRESS: [3574, '2026-12-12', '2026-12-14'],
}

// A prepared book belonging to `who`, and a printer that ships it by Standard
// for $5.69.
// The printer answers only the app's own scheduled step, as Lulu's connection
// does live (`visitors: never`); `sleep` is the platform running that step.
let fixture = async (
  price: () => Promise<number>,
  {
    product = 'hardcover',
    sku = '',
    tax = 0,
    pricing = { margin: 2000, hardcover: 4999 } as Pricing,
    registrations = [] as Registration[],
  } = {},
) => {
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
    plugins: [{ name: 'printbound', declared }],
  })
  g.install()
  let document = crypto.randomUUID()
  await g.apply([{
    entity: { eid: toolEid('print_quote_step') },
    tool: { name: 'print_quote_step' },
  }, {
    entity: { eid: toolEid('print_step') },
    tool: { name: 'print_step' },
  }, {
    entity: { eid: document },
    print_preparation: { person: who.person },
    print_document: {
      manifest: {
        title: 'Amelia’s Christmas Ballet',
        revision: 'r',
        specification: { id: product, sku: sku || `${product}-sku` },
        interior: { blob: 'i', hash: 'i', pages: 32 },
        cover: { blob: 'c', hash: 'c', pages: 1 },
        pages: [{ blob: 'p' }],
      },
    },
  }])
  let store = {
    async fetch(path: string, init?: RequestInit) {
      let url = new URL(path, 'https://fixture.invalid')
      return Response.json(
        url.pathname === '/query'
          ? await g.read(whole(url.searchParams.get('q')!))
          : await g.apply(JSON.parse(String(init?.body)).entities),
      )
    },
  }
  let app = false
  let asApp = <T>(work: () => Promise<T>) => {
    if (!app) {
      return Promise.reject(
        new AccessError('yaks.app refused this call: not a member'),
      )
    }
    return work()
  }
  let step = async (request: string) => {
    app = true
    try {
      return await quoteStep(ports, request)
    } finally {
      app = false
    }
  }
  let ports = {
    store: client(store),
    sleep: async () => {
      for (let { entity } of await g.read(whole('.print_quoting'))) {
        await step((entity as { eid: string }).eid)
      }
    },
    preview: false,
    pricing,
    registrations,
    contact: 'printbound@yaks.app',
    // The seller's words for a receipt, with the shared book's cover.
    receipt: (_: unknown, shared?: { preview: string }) => ({
      format: '9×7 premium hardcover, full color, gloss cover',
      ...shared && { image: `cover of ${shared.preview}` },
    }),
    now: () => '2026-12-09T15:00:00Z',
    issue: async (quote: { id: string }) => {
      await g.apply([{
        entity: { eid: quote.id },
        service_quote: { snapshot: JSON.stringify(quote) },
      }])
      return quote
    },
    file: (blob: string) =>
      Promise.resolve({ mime: 'image/png', base64: blob }),
    link: (blob: string) =>
      Promise.resolve({
        url: `https://files.invalid/${blob}`,
        expires: Date.parse('2026-12-09T15:15:00Z'),
      }),
    checkout: (quote: { id: string }) =>
      Promise.resolve({ url: `https://pay.invalid/${quote.id}` }),
    orders: {
      read: async (eid: string) =>
        (await g.read(whole(`.entity.eid=${eid}`)))[0],
    },
    printer: {
      quote: (print: { quantity: number; shipping: string }) =>
        asApp(async () => {
          let print_cost = await price() * print.quantity,
            [shipping] = LEVELS[print.shipping]
          return {
            currency: 'USD',
            subtotal: print_cost + shipping,
            shipping,
            tax,
            total: print_cost + shipping + tax,
          }
        }),
      levels: () =>
        asApp(() =>
          Promise.resolve(
            Object.entries(LEVELS).map(([level, [, earliest, latest]]) => ({
              level,
              arrival: { earliest, latest },
            })),
          )
        ),
    },
  } as unknown as ServicePorts
  // The checkouts the app asked the platform to close, by quote.
  let closed: string[] = []
  ports.close = (id) => {
    closed.push(id)
    return Promise.resolve({ closed: 1, paid: false })
  }
  let ask = commands(ports)
  return { ask, ports, document, g, step, closed, store }
}

let order = (document: string, extra = {}) => ({
  document,
  quantity: 1,
  shipping: 'MAIL',
  address,
  ...extra,
})

// A link to the fixture's book, priced from a studio quote at every level.
let share = async (
  { ask, ports, document }: Awaited<ReturnType<typeof fixture>>,
  preview = crypto.randomUUID(),
) => {
  let quoted = await ask('quote', order(document, { shipping: '' }), who) as {
    levels: { id: string }[]
  }
  let references = quoted.levels.map((level) => level.id)
  return (await createCheckout(ports, document, references, who, preview)).id
}

let urls = { success: 'checkout?returned=1', cancel: 'checkout' }
let denver = {
  name: 'Delivery Recipient',
  street1: '800 Lincoln St',
  street2: 'Apt 5',
  city: 'Denver',
  state_code: 'co',
  postcode: '80203',
  phone_number: '303-555-0101',
}

test('a shared link prices every level live at the buyer’s address and opens Stripe at the one chosen, with that address', async () => {
  let built = await fixture(() => Promise.resolve(1860))
  let { ports, g } = built, id = await share(built)
  equal((await readCheckout(ports, id))?.subtotal, 4999)
  await assertRejects(
    () => quoteCheckout(ports, id, { ...denver, phone_number: '' }),
    InputError,
  )
  let shipping = await quoteCheckout(ports, id, denver)
  equal(shipping.address.state_code, 'CO')
  equal(shipping.address.country_code, 'US')
  equal(
    shipping.levels?.map((
      l,
    ) => [l.shipping.name, l.total, l.shipping.estimate]),
    [
      ['Standard', 4999 + 569, { minimum: 9, maximum: 13 }],
      ['Priority mail', 4999 + 899, { minimum: 7, maximum: 10 }],
      ['Expedited', 4999 + 1999, { minimum: 5, maximum: 7 }],
      ['Express (fastest)', 4999 + 3574, { minimum: 3, maximum: 5 }],
    ],
  )
  equal(await readShipping(ports, id, shipping.id), shipping)
  await assertRejects(
    () => readShipping(ports, crypto.randomUUID(), shipping.id),
    InputError,
  )
  let express = shipping.levels!.at(-1)!
  let opened: Quote[] = []
  ports.checkout = (q) => {
    opened.push(q)
    return Promise.resolve({ url: `https://pay.invalid/${q.id}` })
  }
  equal(
    await openCheckout(ports, id, { seller }, urls, express.id),
    { url: `https://pay.invalid/${express.id}` },
  )
  let link = (await readCheckout(ports, id))!
  equal(opened[0].receipt, {
    format: '9×7 premium hardcover, full color, gloss cover',
    image: `cover of ${link.preview}`,
  })
  equal(opened[0].destination, {
    name: 'Delivery Recipient',
    phone: '303-555-0101',
    address: {
      line1: '800 Lincoln St',
      line2: 'Apt 5',
      city: 'Denver',
      state: 'CO',
      postal_code: '80203',
      country: 'US',
    },
  })
  equal(opened[0].total, 4999 + 3574)
  await assertRejects(
    () =>
      openCheckout(ports, crypto.randomUUID(), { seller }, urls, express.id),
    InputError,
  )
  equal(await g.read(whole('.print_order')), [])
  await g.apply([{
    entity: { eid: crypto.randomUUID() },
    order: {
      quote: express.id,
      buyer: id,
      source: seller,
      document: opened[0].document,
      revision: 'r',
      session: 'paid-session',
      intent: 'paid-intent',
      currency: 'usd',
      status: 'paid',
      total_cents: express.total,
      shipping_cents: 3574,
    },
  }])
  await receiveCheckout(ports, express.id)
  let paid = await ports.orders.read(express.id)
  equal(paid.print_order.print.shipping, 'EXPRESS')
  equal(paid.print_order.print.address, shipping.address)
  equal((await readCheckout(ports, id))?.status, 'paid')
  await assertRejects(() => quoteCheckout(ports, id, denver), InputError)
  await assertRejects(
    () => openCheckout(ports, id, { seller }, urls, express.id),
    InputError,
  )
})

// PrintBound's terms: $49 for a hardcover's first copy, $25 for each more.
let copies = {
  margin: 2000,
  hardcover: 4900,
  extra: { margin: 300, hardcover: 2500 },
  wholeDollars: true,
} as Pricing

test('a link sells extra copies in one parcel, and a paid book sells more at the extra price', async () => {
  let built = await fixture(() => Promise.resolve(1860), { pricing: copies })
  let { ports, g, document } = built, preview = crypto.randomUUID()
  let id = await share(built, preview)
  await assertRejects(
    () => quoteCheckout(ports, id, { ...denver, quantity: '21' }),
    InputError,
  )
  let three = await quoteCheckout(ports, id, { ...denver, quantity: '3' })
  equal([three.quantity, three.subtotal], [3, 4900 + 2 * 2500])
  let [standard] = three.levels!
  equal(standard.total, 4900 + 2 * 2500 + 569)
  await openCheckout(ports, id, { seller }, urls, standard.id)
  await assertRejects(
    () => reorderCheckout(ports, id, { document, preview }),
    InputError,
  )
  await g.apply([{
    entity: { eid: crypto.randomUUID() },
    order: {
      quote: standard.id,
      buyer: id,
      source: seller,
      document,
      revision: 'r',
      session: 'paid-session',
      intent: 'paid-intent',
      currency: 'usd',
      status: 'paid',
      total_cents: standard.total,
      shipping_cents: 569,
    },
  }])
  await receiveCheckout(ports, standard.id)
  equal((await ports.orders.read(standard.id)).print_order.print.quantity, 3)
  let more = await reorderCheckout(ports, id, { document, preview })
  equal(await reorderCheckout(ports, id, { document, preview }), more)
  let link = (await readCheckout(ports, more.id))!
  equal([link.status, link.subtotal, link.preview], [
    'available',
    undefined,
    preview,
  ])
  let two = await quoteCheckout(ports, more.id, { ...denver, quantity: '2' })
  equal(two.subtotal, 2 * 2500)
  equal(
    await openCheckout(ports, more.id, { seller }, urls, two.levels![0].id),
    { url: `https://pay.invalid/${two.levels![0].id}` },
  )
})

test('a buyer who has the book pays the extra-copy price for every copy they order again', async () => {
  let { ask, document, g } = await fixture(() => Promise.resolve(1860), {
    pricing: copies,
  })
  let price = async () =>
    (await ask('quote', order(document, { quantity: 2 }), who) as {
      subtotal: number
    }).subtotal
  equal(await price(), 4900 + 2500)
  await g.apply([{
    entity: { eid: crypto.randomUUID() },
    print_order: {
      quote: crypto.randomUUID(),
      person: who.person,
      document,
      manifest: {},
      print: {},
    },
    print_paid: { checkout: 's', payment: 'p', total: 7400, currency: 'usd' },
  }])
  equal(await price(), 2 * 2500)
})

test('a commission waits for its paid edition, then sends only the accepted book to review', async () => {
  let { ports, g, store, document } = await fixture(
    () => Promise.resolve(1860),
    {
      sku: products.hardcover.sku,
    },
  )
  let review: string[] = []
  let live = await runtime({
    APP: {
      fetch: (path, init) => {
        if (path.startsWith('/query?q=.print_service')) {
          return Promise.resolve(Response.json([{
            print_service: {
              preview: false,
              product: 'hardcover',
              margin: 2000,
              contact: ports.contact,
            },
          }]))
        }
        if (path === '/apply') {
          let [first] = JSON.parse(String(init?.body)).entities
          if (first.decision) {
            review.push(first.decision.question)
            return Promise.resolve(Response.json({}))
          }
        }
        if (decodeURIComponent(path).includes('?decision')) {
          return Promise.resolve(Response.json([]))
        }
        return store.fetch(path, init)
      },
    },
  }, {
    name: 'PrintBound',
    base: new URL('https://print.example/'),
    success: () => 'receipt',
    cancel: 'studio',
  })
  ports.receipt = live.receipt
  let { id } = await createCommission(ports, who, {
    title: 'Custom picture book',
    product: 'hardcover',
    pages: 32,
    subtotal: 9900,
  }, crypto.randomUUID())
  equal((await readCheckout(ports, id))?.commission, true)
  let shipping = await quoteCheckout(ports, id, denver)
  let [level] = shipping.levels!
  equal(level.total, 9900 + 569)
  equal(level.shipping.estimate, undefined)
  await openCheckout(ports, id, who, urls, level.id)
  await assertRejects(
    () => completeCommission(ports, id, document),
    InputError,
  )
  let [row] = await ports.store.query<{ service_quote: { snapshot: string } }>(
    `.entity.eid=${level.id}`,
  )
  let q: Quote = JSON.parse(row.service_quote.snapshot)
  equal(/^[a-f0-9]{64}$/.test(q.revision), true)
  equal(q.receipt?.image, undefined)
  equal(q.shipping?.estimate, undefined)
  let payment = crypto.randomUUID()
  await g.apply([{
    entity: { eid: payment },
    order: {
      quote: q.id,
      buyer: q.buyer,
      source: q.source,
      document: q.document,
      revision: q.revision,
      status: 'paid',
      session: 'session',
      intent: 'intent',
      currency: q.currency,
      total_cents: q.total,
    },
  }])
  let commissioned = await printStep(live, q.id)
  equal(commissioned.status, 'commissioned')
  equal([
    commissioned.title,
    commissioned.quantity,
    commissioned.shipping,
    commissioned.payment,
  ], [
    'Custom picture book',
    1,
    level.shipping.name,
    { total: level.total, currency: 'usd' },
  ])
  equal(await g.read(whole('.print_order')), [])
  equal(await g.read(whole('.wake')), [])
  equal(review, [])
  let prepared = await checkCommission(live, id, document)
  let other = crypto.randomUUID()
  await g.apply([{
    entity: { eid: other },
    print_document: { manifest: { ...prepared, interior: { pages: 36 } } },
  }])
  await assertRejects(() => completeCommission(live, id, other), InputError)
  await assertRejects(() =>
    completeCommission(live, id, document, {
      print_checkout: { seller: null },
    })
  )
  equal(await g.read(whole('.print_order')), [])
  await completeCommission(live, id, document)
  await completeCommission(live, id, document)
  let accepted = await printStep(live, q.id)
  equal(accepted.status, 'awaiting_review')
  equal([accepted.title, accepted.shipping, accepted.payment], [
    prepared.title,
    commissioned.shipping,
    commissioned.payment,
  ])
  let order = await live.orders.read(q.id)
  equal(order.print_order.document, document)
  equal(order.print_order.print.address, shipping.address)
  equal(order.print_submission, undefined)
  equal(review.length, 1)
  equal(review[0].includes(prepared.title), true)
  equal(review[0].includes('Lulu expects'), false)
})

test('shipping prices too close to expiry, or for an earlier edition, are priced again', async () => {
  let built = await fixture(() => Promise.resolve(1860))
  let { ports, g } = built, preview = crypto.randomUUID()
  let id = await share(built, preview)
  let quoted = (await quoteCheckout(ports, id, denver)).levels!
  let [first] = quoted
  let now = ports.now
  ports.now = () => '2026-12-09T15:40:00Z'
  await assertRejects(
    () => openCheckout(ports, id, { seller }, urls, first.id),
    InputError,
  )
  ports.now = now
  let { manifest } = (await readCheckout(ports, id))!
  let next = crypto.randomUUID()
  await g.apply([{
    entity: { eid: next },
    print_preparation: { person: who.person },
    print_document: { manifest: { ...manifest, revision: 's' } },
  }])
  equal(await share({ ...built, document: next }, preview), id)
  equal((await readCheckout(ports, id))?.document, next)
  // Whatever Stripe page the buyer still has open for the earlier edition
  // can no longer be paid.
  equal(built.closed.toSorted(), quoted.map((l) => l.id).toSorted())
  await assertRejects(
    () => openCheckout(ports, id, { seller }, urls, first.id),
    InputError,
  )
  // A page paid in that moment keeps the link as it was paid for.
  ports.close = () => Promise.resolve({ closed: 0, paid: true })
  await quoteCheckout(ports, id, denver)
  await assertRejects(() => share(built, preview), InputError)
  equal((await readCheckout(ports, id))?.document, next)
})

test('a link Stripe collected the address for still becomes the print order Stripe delivered', async () => {
  let built = await fixture(() => Promise.resolve(1860))
  let { ports, g, document } = built, id = await share(built)
  let quote = crypto.randomUUID()
  let manifest = (await readCheckout(ports, id))!.manifest
  await g.apply([{
    entity: { eid: quote },
    service_quote: {
      snapshot: JSON.stringify({
        id: quote,
        buyer: id,
        source: seller,
        seller,
        document,
        revision: 'r',
        specification: 'hardcover-sku',
        name: manifest.title,
        quantity: 1,
        currency: 'usd',
        subtotal: 4999,
        shippingOptions: [{ id: 'EXPRESS', name: 'Express', cents: 3724 }],
        expires: '2026-12-10T14:00:00Z',
      }),
    },
    print_quote: { manifest, checkout: id },
  }, {
    entity: { eid: crypto.randomUUID() },
    order: {
      quote,
      buyer: id,
      source: seller,
      document,
      revision: 'r',
      session: 'paid-session',
      intent: 'paid-intent',
      currency: 'usd',
      status: 'paid',
      total_cents: 4999 + 3724,
      shipping_cents: 3724,
      shipping_level: 'EXPRESS',
      destination: {
        name: 'Delivery Recipient',
        phone: '303-555-0101',
        address: {
          line1: '800 Lincoln St',
          city: 'Denver',
          state: 'CO',
          postal_code: '80203',
          country: 'US',
        },
      },
    },
  }])
  await receiveCheckout(ports, quote)
  let paid = await ports.orders.read(quote)
  equal(paid.print_order.print.address, {
    name: 'Delivery Recipient',
    street1: '800 Lincoln St',
    city: 'Denver',
    state_code: 'CO',
    postcode: '80203',
    country_code: 'US',
    phone_number: '303-555-0101',
  })
  equal(paid.print_paid?.total, 8723)
  equal(paid.print_approved, undefined)
})

test('a studio quote is priced by the scheduled step and read back with its delivery dates', async () => {
  let { ask, step, document } = await fixture(() => Promise.resolve(3421))
  let asked = await ask('quote_request', order(document), who) as {
    id: string
  }
  equal(await ask('quote_status', { request: asked.id }, who), {
    id: asked.id,
    pending: true,
  })
  await step(asked.id)
  let quote = await ask('quote_status', { request: asked.id }, who) as {
    total: number
    document: string
    arrival: object
  }
  equal([quote.total, quote.document, quote.arrival], [
    5499 + 569,
    document,
    {
      earliest: '2026-12-18',
      latest: '2026-12-22',
      estimated_by: 'the printer',
    },
  ])
  await assertRejects(
    () => ask('quote_status', { request: asked.id }, { ...who, person: 'b' }),
    InputError,
  )
})

// An assistant told a quote is pending holds only the request's id, and buys
// with it once quote_status says it is priced.
test('a quote answered pending is bought by the id it was answered with', async () => {
  let { ask, step, document } = await fixture(() => Promise.resolve(3421))
  let asked = await ask('quote_request', order(document), who) as {
    id: string
  }
  await step(asked.id)
  let quote = await ask('quote_status', { request: asked.id }, who) as {
    id: string
  }
  let bought = await ask('purchase', { quote: asked.id, document }, who) as {
    checkout: string
  }
  equal(bought.checkout, `https://pay.invalid/${quote.id}`)
})

// A preview is paid as its checkout opens, and the scheduled step may send it
// to the printer before the purchase answers.
test('a purchase answers the order as it stood when its checkout opened', async () => {
  let { ask, document, ports, g } = await fixture(() => Promise.resolve(3421))
  let quote = await ask('quote', order(document), who) as {
    id: string
    total: number
  }
  let checkout = ports.checkout
  ports.checkout = async (...args) => {
    await g.apply([{
      entity: { eid: quote.id },
      print_paid: {
        checkout: 'cs',
        payment: 'pi',
        total: quote.total,
        currency: 'usd',
      },
    }])
    return checkout(...args)
  }
  let bought = await ask('purchase', { quote: quote.id, document }, who)
  equal(bought.status, 'payment_pending')
})

// The fixture seller adds $20 an order and sells a hardcover for no less
// than $49.99 a copy; shipping and tax pass through at cost.
test('a quote prices the book as print cost plus the margin, at .99, above the hardcover floor', async () => {
  for (
    let [cost, quantity, subtotal] of [
      [3421, 1, 5499],
      [3499, 1, 5499],
      [3500, 1, 5599],
      [1860, 1, 4999],
      [1860, 2, 9998],
      [4000, 2, 10099],
    ]
  ) {
    let { ask, step, document } = await fixture(() => Promise.resolve(cost))
    let asked = await ask(
      'quote_request',
      order(document, { quantity }),
      who,
    ) as {
      id: string
    }
    await step(asked.id)
    let quote = await ask('quote_status', { request: asked.id }, who) as {
      subtotal: number
      total: number
    }
    equal([quote.subtotal, quote.total], [subtotal, subtotal + 569])
  }
})

test('whole-dollar book prices carry through checkout while shipping keeps its cents', async () => {
  let pricing = {
    margin: 2000,
    hardcover: 4900,
    paperback: 2300,
    wholeDollars: true,
  }
  for (
    let [product, cost, subtotal] of [
      ['hardcover', 1860, 4900],
      ['hardcover-portrait', 3421, 5400],
      ['text', 397, 2300],
      ['text', 299, 2300],
    ] as const
  ) {
    let { ask, document, ports } = await fixture(() => Promise.resolve(cost), {
      product,
      pricing,
    })
    let quote = await ask('quote', order(document), who) as {
      id: string
      subtotal: number
      total: number
    }
    equal([quote.subtotal, quote.total], [subtotal, subtotal + 569])
    let checkout = ports.checkout
    ports.checkout = (selected, ...args) => {
      equal([selected.subtotal, selected.total], [
        subtotal,
        subtotal + 569,
      ])
      return checkout(selected, ...args)
    }
    let bought = await ask('purchase', { quote: quote.id, document }, who) as {
      checkout: string
    }
    equal(bought.checkout, `https://pay.invalid/${quote.id}`)
  }
})

test('a buyer’s assistant gets the priced quote and Lulu’s delivery estimate in one call, priced as the app', async () => {
  let { ask, document } = await fixture(() => Promise.resolve(3421))
  let quote = await ask('quote', order(document), who) as {
    id: string
    total: number
    arrival: object
    expires: string
  }
  equal([quote.total, quote.arrival, quote.expires], [
    5499 + 569,
    {
      earliest: '2026-12-18',
      latest: '2026-12-22',
      estimated_by: 'the printer',
    },
    '2026-12-09T16:00:00.000Z',
  ])
})

// Asked for no level, the quote shows the customer every level side by
// side, each with Lulu's estimate, and they buy the one they choose.
test('a quote asking no level lists each level Lulu ships the book at, and buys the one chosen', async () => {
  let { ask, step, g, document } = await fixture(() => Promise.resolve(3421))
  let asked = await ask(
    'quote_request',
    order(document, { shipping: undefined }),
    who,
  ) as { id: string }
  await step(asked.id)
  let quote = await ask('quote_status', { request: asked.id }, who) as {
    levels: {
      id: string
      shipping: { name: string }
      total: number
      arrival: object
    }[]
  }
  equal(
    quote.levels.map((l) => [l.shipping.name, l.total, l.arrival]),
    [
      ['Standard', 5499 + 569],
      ['Priority mail', 5499 + 899],
      ['Expedited', 5499 + 1999],
      ['Express (fastest)', 5499 + 3574],
    ].map((row, n) => {
      let [, earliest, latest] = Object.values(LEVELS)[n]
      return [...row, { earliest, latest, estimated_by: 'the printer' }]
    }),
  )
  await assertRejects(
    () => ask('purchase', { quote: asked.id, document }, who),
    InputError,
    'Choose a shipping level',
  )
  let express = quote.levels[3].id
  let bought = await ask('purchase', { quote: express, document }, who) as {
    checkout: string
  }
  let [{ print_order }] = await g.read(whole(`.entity.eid=${express}`))
  equal(
    [bought.checkout, (print_order as { print: Print }).print.shipping],
    [`https://pay.invalid/${express}`, 'EXPRESS'],
  )
})

test('a buyer’s quote the app has not priced in time answers pending, for quote_status', async () => {
  let { ask, ports, step, document } = await fixture(() => Promise.resolve(1))
  let slept = 0, at = Date.parse(ports.now())
  ports.now = () => new Date(at).toISOString()
  ports.sleep = (ms: number) => (slept++, at += ms, Promise.resolve())
  let pending = await ask('quote', order(document), who) as { id: string }
  equal([pending, slept > 0], [{ id: pending.id, pending: true }, true])
  await step(pending.id)
  equal(
    (await ask('quote_status', { request: pending.id }, who) as {
      document: string
    }).document,
    document,
  )
})

test('a seller who prices at cost passes Lulu’s book price, its tax in it, and shipping through to the cent', async () => {
  let { ask, document, g } = await fixture(() => Promise.resolve(414), {
    product: 'coloring',
    tax: 20,
    pricing: { margin: 0, exact: true },
  })
  let quote = await ask('quote', order(document), who) as {
    id: string
    subtotal: number
    shipping: { cents: number }
    tax: number
    total: number
  }
  equal([quote.subtotal, quote.shipping.cents, quote.tax, quote.total], [
    434,
    569,
    0,
    1003,
  ])
  await ask('purchase', { quote: quote.id, document }, who)
  await g.apply([{
    entity: { eid: quote.id },
    print_paid: {
      checkout: 'cs',
      payment: 'pi',
      total: quote.total,
      currency: 'usd',
    },
  }])
  let receipt = await ask('order_status', { order: quote.id }, who)
  equal([receipt.title, receipt.quantity, receipt.shipping, receipt.payment], [
    'Amelia’s Christmas Ballet',
    1,
    'Standard',
    { total: 1003, currency: 'usd' },
  ])
  await assertRejects(
    () =>
      ask('order_status', { order: quote.id }, {
        ...who,
        person: crypto.randomUUID(),
      }),
    InputError,
  )
})

// Lulu's own tax is part of printing: the book's price takes it in, here at
// the hardcover floor, and the buyer sees no tax for it.
test('Michigan books carry 6% sales tax, shipping left out, from the day the seller collects it there', async () => {
  for (
    let [from, state, printer, tax] of [
      ['2026-12-01', 'MI', 0, 294],
      ['2026-12-10', 'MI', 150, 0],
      [undefined, 'MI', 150, 0],
      ['2026-12-01', 'OH', 150, 0],
    ] as const
  ) {
    let { ask, document } = await fixture(() => Promise.resolve(1860), {
      tax: printer,
      pricing: { margin: 0, hardcover: 4900 },
      registrations: [{ state: 'MI', bps: 600, from }],
    })
    let quote = await ask(
      'quote',
      order(document, {
        address: { ...address, state_code: state },
      }),
      who,
    ) as { subtotal: number; tax: number; total: number }
    equal([quote.subtotal, quote.tax, quote.total], [
      4900,
      tax,
      4900 + 569 + tax,
    ])
  }
})

test('a studio quote refuses an incomplete address before anything is scheduled', async () => {
  let { ask, document } = await fixture(() => Promise.resolve(1))
  await assertRejects(
    () =>
      ask('quote_request', order(document, { address: { name: 'Ada' } }), who),
    InputError,
  )
})

test("a street too long for Lulu's line is quoted on two, and a city too long is refused before anything is scheduled", async () => {
  let { ask, step, document } = await fixture(() => Promise.resolve(3421))
  let street1 = '1234 North Lakeshore Drive Unit 1207B'
  let asked = await ask(
    'quote_request',
    order(document, { address: { ...address, street1 } }),
    who,
  ) as { id: string }
  await step(asked.id)
  let quote = await ask('quote_status', { request: asked.id }, who) as {
    destination: { address: object }
  }
  equal(quote.destination.address, {
    line1: '1234 North Lakeshore Drive',
    line2: 'Unit 1207B',
    city: 'Sturgis',
    state: 'MI',
    postal_code: '49091',
    country: 'US',
  })
  await assertRejects(
    () =>
      ask(
        'quote_request',
        order(document, { address: { ...address, city: 'C'.repeat(31) } }),
        who,
      ),
    InputError,
    'The city (city) is 31 characters; it can be at most 30. Shorten it.',
  )
})

test('a printer refusal ends the studio quote with its reason', async () => {
  let { ask, step, document } = await fixture(() =>
    Promise.reject(new ProviderError('Lulu could not reach that address'))
  )
  let asked = await ask('quote_request', order(document), who) as {
    id: string
  }
  await step(asked.id)
  await assertRejects(
    () => ask('quote_status', { request: asked.id }, who),
    InputError,
    'Lulu could not reach that address',
  )
})

test('a level Lulu does not ship the book at ends the quote naming the levels it does', async () => {
  let { ask, step, ports, document } = await fixture(() => Promise.resolve(1))
  ports.printer.levels = () =>
    Promise.resolve(['MAIL', 'EXPRESS'].map((level) => ({
      level,
      arrival: { earliest: '2026-12-18', latest: '2026-12-22' },
    })))
  let asked = await ask(
    'quote_request',
    order(document, { shipping: 'GROUND' }),
    who,
  ) as { id: string }
  await step(asked.id)
  await assertRejects(
    () => ask('quote_status', { request: asked.id }, who),
    InputError,
    "Lulu doesn't ship this book to this address by Ground. Choose Standard or Express (fastest).",
  )
})

test('a pricing step that fails unexpectedly ends the studio quote with words to retry', async () => {
  let { ask, g, document } = await fixture(() => Promise.resolve(1))
  let asked = await ask('quote_request', order(document), who) as {
    id: string
  }
  let [{ print_quoting }] = await g.read(whole(`.entity.eid=${asked.id}`))
  await g.apply([{
    entity: { eid: crypto.randomUUID() },
    output: { source: (print_quoting as { call: string }).call },
    exception: { type: 'Error', value: 'Worker exceeded CPU time limit.' },
  }], { trusted: true })
  await assertRejects(
    () => ask('quote_status', { request: asked.id }, who),
    InputError,
    'This could not be priced just now. Request the quote again.',
  )
})

test('a refused pricing step ends the studio quote with words to retry', async () => {
  let { ask, g, document } = await fixture(() => Promise.resolve(1))
  let asked = await ask('quote_request', order(document), who) as {
    id: string
  }
  let [{ print_quoting }] = await g.read(whole(`.entity.eid=${asked.id}`))
  let native = runner(g, {
    tools: [{
      name: 'print_quote_step',
      description: 'Fixture refusal',
      inputSchema: { type: 'object', properties: {} },
      run: () => {
        throw new CallError('Denied', 'someone signed out may not read the app')
      },
    }],
  })
  await native.call({
    entity: { eid: (print_quoting as { call: string }).call },
    call: { to: toolEid('print_quote_step'), source: asked.id, args: {} },
  })
  await assertRejects(
    () => ask('quote_status', { request: asked.id }, who),
    InputError,
    'This could not be priced just now. Request the quote again.',
  )
})

test('a pricing step cut off before it answers ends the studio quote with words to retry', async () => {
  let { ask, g, document } = await fixture(() => Promise.resolve(1))
  let asked = await ask('quote_request', order(document), who) as {
    id: string
  }
  let [{ print_quoting }] = await g.read(whole(`.entity.eid=${asked.id}`))
  await g.apply([{
    entity: { eid: (print_quoting as { call: string }).call },
    interrupted: { code: 'signal' },
  }], { trusted: true })
  await assertRejects(
    () => ask('quote_status', { request: asked.id }, who),
    InputError,
    'This could not be priced just now. Request the quote again.',
  )
})

// A page is a picture to show; a whole book's PDF is too big to hand over,
// so it is a link the customer opens.
test('document_file hands a page as a picture and a PDF as a link', async () => {
  let { ask, document } = await fixture(() => Promise.resolve(3421))
  let file = (blob: string) => ask('document_file', { document, blob }, who)
  equal(await file('p'), { mime: 'image/png', base64: 'p' })
  for (let blob of ['i', 'c']) {
    equal(await file(blob), {
      mime: 'application/pdf',
      url: `https://files.invalid/${blob}`,
      expires: '2026-12-09T15:15:00.000Z',
    })
  }
})
