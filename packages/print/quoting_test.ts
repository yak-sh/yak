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
import { toolEid } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { wakeDoc } from '@yaks/wake/vocab'
import { executionComputed } from '@yaks/tools/state'
import { commands, quoteStep, type ServicePorts } from './service.ts'
import {
  createCheckout,
  openCheckout,
  readCheckout,
  receiveCheckout,
} from './shared-checkout.ts'
import { AccessError, InputError } from './refusal.ts'
import { type Print, ProviderError } from './lulu.ts'
import type { Pricing } from './pricing.ts'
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
    tax = 150,
    pricing = { margin: 2000, hardcover: 4999 } as Pricing,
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
        specification: { id: product, sku: `${product}-sku` },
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
    contact: 'printbound@yaks.app',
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
  let ask = commands(ports)
  return { ask, ports, document, g, step }
}

let order = (document: string, extra = {}) => ({
  document,
  quantity: 1,
  shipping: 'MAIL',
  address,
  ...extra,
})

test('a shared quote reuses its checkout, then materializes only the verified Stripe delivery', async () => {
  let { ask, ports, document, g } = await fixture(() => Promise.resolve(1860))
  let quoted = await ask('quote', order(document, { shipping: '' }), who) as {
    levels: { id: string }[]
  }
  let preview = crypto.randomUUID()
  let { id } = await createCheckout(
    ports,
    document,
    quoted.levels.map((level) => level.id),
    who,
    preview,
  )
  equal(
    (await readCheckout(ports, id))?.shippingOptions.map((rate) => rate.cents),
    [719, 1049, 2149, 3724],
  )
  // Lulu's dates fix how many days each takes, so a later reader of the link
  // is shown dates as many days after it reads them.
  let shown = await readCheckout(ports, id)
  equal(shown?.shippingOptions.map((rate) => rate.estimate), [
    { minimum: 9, maximum: 13 },
    { minimum: 7, maximum: 10 },
    { minimum: 5, maximum: 7 },
    { minimum: 3, maximum: 5 },
  ])
  equal(
    shown?.shippingOptions.map((rate) => rate.arrival),
    Object.values(LEVELS).map(([, earliest, latest]) => ({ earliest, latest })),
  )
  equal(
    (await readCheckout({ ...ports, now: () => '2026-12-11T09:00:00Z' }, id))
      ?.shippingOptions[3].arrival,
    { earliest: '2026-12-14', latest: '2026-12-16' },
  )
  let opens = 0, quote = ''
  ports.checkout = (q) => {
    opens++
    quote = q.id
    return Promise.resolve({ url: 'https://pay.invalid/session' })
  }
  let urls = { success: 'checkout?returned=1', cancel: 'checkout' }
  equal(
    await openCheckout(ports, id, { seller }, urls),
    await openCheckout(ports, id, { seller }, urls),
  )
  equal(opens, 1)
  equal(await g.read(whole('.print_order')), [])
  let destination = {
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
  }
  await g.apply([{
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
      total_cents: 4999 + 3724,
      shipping_cents: 3724,
      shipping_level: 'EXPRESS',
      destination,
    },
  }])
  await receiveCheckout(ports, quote)
  let paid = await ports.orders.read(quote)
  equal(paid.print_order.print.shipping, 'EXPRESS')
  equal(paid.print_order.print.address, {
    name: destination.name,
    street1: destination.address.line1,
    street2: destination.address.line2,
    city: 'Denver',
    state_code: 'CO',
    postcode: '80203',
    country_code: 'US',
    phone_number: destination.phone,
  })
  equal(paid.print_paid?.total, 8723)
  equal(paid.print_approved, undefined)
  equal((await readCheckout(ports, id))?.status, 'paid')
  await assertRejects(
    () => openCheckout(ports, id, { seller }, urls),
    InputError,
  )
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
    5499 + 569 + 150,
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
    equal([quote.subtotal, quote.total], [subtotal, subtotal + 569 + 150])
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
    5499 + 569 + 150,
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
      ['Standard', 5499 + 569 + 150],
      ['Priority mail', 5499 + 899 + 150],
      ['Expedited', 5499 + 1999 + 150],
      ['Express (fastest)', 5499 + 3574 + 150],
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

test('a seller who prices at cost passes Lulu’s book price, shipping and tax through to the cent', async () => {
  let { ask, document } = await fixture(() => Promise.resolve(414), {
    product: 'coloring',
    tax: 20,
    pricing: { margin: 0, exact: true },
  })
  let quote = await ask('quote', order(document), who) as {
    subtotal: number
    shipping: { cents: number }
    tax: number
    total: number
  }
  equal([quote.subtotal, quote.shipping.cents, quote.tax, quote.total], [
    414,
    569,
    20,
    1003,
  ])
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
