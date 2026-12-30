import { assertEquals, assertRejects, assertThrows } from '@std/assert'
import { Refusal } from '@yaks/store'
import { test } from '@yaks/testing'
import type { Quote } from '@yaks/host/payments'
import { APPROVE, REJECT, runtime } from './runtime.ts'
import type { Order } from './fulfillment.ts'
import { front, products } from './layout.ts'
import { AccessError } from './refusal.ts'

// What a live seller's checkout fails with when the platform refuses it.
let refusedCheckout = async (
  status: number,
  error: { code: string; message: string },
) => {
  let reported: string[] = []
  let APP = {
    fetch: (path: string, init?: RequestInit) => {
      if (path == '/report') {
        reported.push(JSON.parse(String(init?.body)).message)
        return Promise.resolve(new Response(null, { status: 204 }))
      }
      return Promise.resolve(
        path.startsWith('/query')
          ? Response.json([{
            print_service: {
              preview: false,
              product: 'text',
              margin: 0,
              contact: 'a@b.c',
            },
          }])
          : Response.json({ error }, { status }),
      )
    },
  }
  let ports = await runtime(
    { APP, LULU_KEY: 'k', LULU_SECRET: 's' },
    {
      name: 'PrintBound',
      base: new URL('https://print.example/'),
      success: (order) => `receipt?order=${order}`,
      cancel: 'studio',
    },
  )
  let failed = await assertRejects(
    () => ports.checkout({ id: 'q' } as Quote, { seller: 's' }),
    Error,
  )
  return { error: failed, reported }
}

// The platform's reason is written for the seller: the tracker hears it, and
// the buyer is told plainly.
test('a refused checkout reports the platform’s reason and tells the buyer plainly', async () => {
  let { error, reported } = await refusedCheckout(409, {
    code: 'not_selling',
    message: 'printbound has not connected a Stripe account',
  })
  assertEquals(error instanceof Refusal, true)
  assertEquals(
    error.message,
    "PrintBound can't take your payment right now. You haven't been charged, and your book is saved. We've been told and are looking into it.",
  )
  assertEquals(reported, [
    'PrintBound platform /pay/checkout failed (409): printbound has not connected a Stripe account',
  ])
})

test('a checkout the platform fails is a failure, not a refusal', async () => {
  let { error, reported } = await refusedCheckout(502, {
    code: 'checkout_failed',
    message: 'try again in a minute',
  })
  assertEquals(error instanceof Refusal || error instanceof AccessError, false)
  assertEquals(
    error.message,
    'PrintBound platform /pay/checkout failed (502): try again in a minute',
  )
  // It is thrown on to the worker's own reporter, so not reported twice.
  assertEquals(reported, [])
})

test('a draft with no test payments is told so, not failed', async () => {
  let message = 'A draft takes test payments only'
  let { error, reported } = await refusedCheckout(409, {
    code: 'test_only',
    message,
  })
  assertEquals(reported, [])
  assertEquals(error instanceof AccessError, true)
  assertEquals(error.message, message)
})

// A seller missing part of its print setup: the tracker hears what is
// missing, and the buyer is told plainly that printing is down. Preparing
// needs no Lulu connection, so only a call to Lulu finds that one missing.
let unready = async (
  settings: Record<string, unknown> | undefined,
  lulu: boolean,
  call: (ports: Awaited<ReturnType<typeof runtime>>) => Promise<unknown>,
) => {
  let reported: string[] = []
  let APP = {
    fetch: (path: string, init?: RequestInit) => {
      if (path == '/report') {
        reported.push(JSON.parse(String(init?.body)).message)
        return Promise.resolve(new Response(null, { status: 204 }))
      }
      return Promise.resolve(
        Response.json(settings ? [{ print_service: settings }] : []),
      )
    },
  }
  let seller = {
    name: 'CrayonBloom',
    base: new URL('https://cb.example/'),
    success: () => 'studio',
    cancel: 'studio',
  }
  let error = await assertRejects(async () =>
    call(
      await runtime(
        lulu ? { APP, LULU_KEY: 'k', LULU_SECRET: 's' } : { APP },
        seller,
      ),
    )
  ) as Refusal
  assertEquals(error.status, 503)
  assertEquals(
    error.message,
    "CrayonBloom can't print books right now. We've been told and are fixing it.",
  )
  return reported
}
let live = { preview: false, product: 'coloring', margin: 0, contact: 'a@b.c' }
let none = () => Promise.resolve()

test('a seller with no print settings reports it and says printing is down', async () =>
  assertEquals(await unready(undefined, true, none), [
    'CrayonBloom has no print_service row',
  ]))

test('a seller with no contact reports incomplete settings', async () =>
  assertEquals(await unready({ ...live, contact: '' }, true, none), [
    'CrayonBloom has incomplete print_service settings',
  ]))

// The cover package locked on 2026-07-08 (M-12527): a picture book's cover
// is drawn, its front with the title in the art and its back a wordless
// motif, and the seller's name is set at the back's bottom-right.
test('a picture book is begun only with a drawn front and a wordless back, 2026-07-08', async () => {
  let APP = {
    fetch: () =>
      Promise.resolve(Response.json([{
        print_service: {
          ...live,
          product: 'hardcover',
          font: 'f',
        },
      }])),
  }
  let ports = await runtime({ APP, LULU_KEY: 'k', LULU_SECRET: 's' }, {
    name: 'PrintBound',
    base: new URL('https://print.example/'),
    success: () => 'studio',
    cancel: 'studio',
  })
  let who = {} as Parameters<typeof ports.begin>[1]
  let begin = (draft: Record<string, unknown>) => ports.begin(draft, who)
  let book = { title: 'Pip', images: ['a', 'b'], front: 'f', back: 'm' }
  let full = await begin({
    title: 'Pip',
    images: book.images,
    wrap: 'panorama',
  })
  assertEquals(full.draft.wrap, 'panorama')
  let begun = await begin(book)
  assertEquals(begun.draft.colophon, 'PrintBound')
  assertEquals(begun.draft.lettered, true)
  for (let without of [{ front: undefined }, { back: undefined }]) {
    assertThrows(() => begin({ ...book, ...without }), Error, 'drawn')
  }
  assertThrows(
    () => begin({ ...book, back_text: 'Once upon a time' }),
    Error,
    'no words',
  )
})

test('a seller with no Lulu connection finds out at its first Lulu call', async () =>
  assertEquals(
    await unready(live, false, (ports) => ports.printer.status('job')),
    ['CrayonBloom has no Lulu connection under LULU'],
  ))

test('a paid shared checkout is reviewed at its destination and cannot approve a large shortfall', async () => {
  let orderId = crypto.randomUUID(), reviewer = crypto.randomUUID()
  let choices: { label: string }[] = [], received: string[] = []
  let status: { choice?: string } = {}
  let total = 5768
  let APP = {
    fetch: (path: string, init?: RequestInit) => {
      if (path === '/apply') {
        let [row] = JSON.parse(String(init?.body)).entities
        assertEquals(row.filed.assignee, reviewer)
        choices = row.decision.choices
        return Promise.resolve(Response.json({}))
      }
      let query = new URL(path, 'https://store.invalid').searchParams.get('q')!
      if (query.startsWith('.print_service')) {
        return Promise.resolve(Response.json([{
          print_service: {
            ...live,
            reviewer,
            product: 'hardcover',
            hardcover: 4999,
            margin: 2000,
          },
        }]))
      }
      if (query.includes('?decided')) {
        return Promise.resolve(Response.json(
          choices.length ? [{ decision: { choices }, decided: status }] : [],
        ))
      }
      return Promise.resolve(Response.json([{
        service_quote: {
          snapshot: JSON.stringify({ currency: 'usd', shippingOptions: [{}] }),
        },
        print_quote: { manifest: { specification: { id: 'hardcover' } } },
      }]))
    },
  }
  let provider: typeof fetch = (input, init) => {
    let path = new URL(String(input)).pathname
    if (path.endsWith('/token')) {
      return Promise.resolve(Response.json({ access_token: 'wire' }))
    }
    let { shipping_address } = JSON.parse(String(init?.body))
    received.push(shipping_address.postcode)
    if (path === '/shipping-options/') {
      return Promise.resolve(Response.json([{
        level: 'MAIL',
        min_delivery_date: '2026-12-18',
        max_delivery_date: '2026-12-22',
      }]))
    }
    assertEquals(path, '/print-job-cost-calculations/')
    return Promise.resolve(Response.json({
      currency: 'USD',
      total_cost_excl_tax: '31.20',
      total_tax: '2.00',
      total_cost_incl_tax: '33.20',
      shipping_cost: { total_cost_excl_tax: '12.60' },
    }))
  }
  let ports = await runtime({ APP, LULU_KEY: 'k', LULU_SECRET: 's' }, {
    name: 'PrintBound',
    base: new URL('https://printbound.example/'),
    success: () => '',
    cancel: '',
  }, provider)
  let manifest = {
    revision: 'r',
    interior: { blob: 'i', hash: 'i', pages: 32 },
    cover: { blob: 'c', hash: 'c', pages: 1 },
  }
  let order: Order = {
    entity: { eid: orderId },
    print_order: {
      quote: orderId,
      person: crypto.randomUUID(),
      document: crypto.randomUUID(),
      manifest,
      print: {
        title: 'A prepared story',
        pages: 32,
        package: 'hardcover',
        quantity: 1,
        shipping: 'MAIL',
        currency: 'USD',
        contact: 'support@example.com',
        address: {
          name: 'Buyer',
          street1: '1 Elm St',
          city: 'Denver',
          state_code: 'CO',
          postcode: '80203',
          country_code: 'US',
          phone_number: '303-555-0101',
        },
      },
    },
    print_paid: {
      checkout: 'stripe-checkout',
      payment: 'stripe-payment',
      total,
      currency: 'usd',
    },
  }
  assertEquals((await ports.review(order)).verdict, 'pending')
  assertEquals(received, ['80203', '80203'])
  assertEquals(choices.map((choice) => choice.label), ['Keep on hold', REJECT])
  status.choice = APPROVE
  assertEquals((await ports.review(order)).verdict, 'pending')
  status.choice = REJECT
  assertEquals((await ports.review(order)).verdict, 'rejected')
})

test('a shared book’s receipt says what it is, shows its cover and says what happens next', async () => {
  let APP = {
    fetch: () =>
      Promise.resolve(Response.json([{
        print_service: {
          preview: true,
          product: 'hardcover',
          margin: 0,
          contact: 'hello@printbound.net',
        },
      }])),
  }
  let ports = await runtime({ APP }, {
    name: 'PrintBound',
    base: new URL('https://printbound.net/'),
    success: (order) => `receipt?order=${order}`,
    cancel: 'studio',
    picture: (preview, edition, page, region) =>
      `${preview}/${edition}/${page}/${Object.values(region!)}`,
  })
  let manifest = {
    specification: { id: 'hardcover' },
    interior: { pages: 32 },
    pages: [...Array(32).fill({ role: 'interior' }), { role: 'cover' }],
  } as unknown as Parameters<typeof ports.receipt>[0]
  let next = 'PrintBound checks every page of your book by hand. ' +
    'Then the printer prints and binds it, and ships it to you.'
  assertEquals(ports.receipt(manifest, { preview: 'k', document: 'd' }), {
    format: '9×7 premium hardcover, full color, gloss cover',
    image: `k/d/32/${Object.values(front(products.hardcover, 32))}`,
    next,
    contact: 'hello@printbound.net',
  })
  // A book bought in the studio has no shared preview to show.
  assertEquals(ports.receipt(manifest), {
    format: '9×7 premium hardcover, full color, gloss cover',
    next,
    contact: 'hello@printbound.net',
  })
})

test('a seller charges sales tax where it is registered only once its settings name the day', async () => {
  let ports = (settings: Record<string, unknown>) =>
    runtime({
      APP: {
        fetch: () =>
          Promise.resolve(Response.json([{ print_service: settings }])),
      },
    }, {
      name: 'PrintBound',
      base: new URL('https://print.example/'),
      success: () => 'studio',
      cancel: 'studio',
    })
  assertEquals((await ports(live)).registrations, [])
  assertEquals(
    (await ports({ ...live, sales_tax_from: '2027-01-04' })).registrations,
    [{ state: 'MI', bps: 600, from: '2027-01-04' }],
  )
})
