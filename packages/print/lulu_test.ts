import { equal, ok, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { type Clock, system } from '@yaks/fp'
import type { Observation } from '@yaks/outside'
import {
  type Address,
  lulu,
  type Print,
  ProviderError,
  validPrint,
} from './lulu.ts'
import { AccessError } from './refusal.ts'

let print: Print = {
  title: 'Book',
  contact: 'preview@example.invalid',
  pages: 40,
  package: 'sku',
  quantity: 3,
  address: {
    name: 'Buyer',
    street1: '1 A St',
    city: 'City',
    country_code: 'US',
    postcode: '10001',
    phone_number: '5555555555',
  },
  shipping: 'EXPRESS',
  currency: 'USD',
}
let job = (id: number, reference: string) => ({
  id,
  external_id: reference,
  status: { name: 'CREATED' },
  line_items: [],
})
// A clock whose retries ask again at once.
let quick: Clock = { ...system, pause: () => Promise.resolve() }
let json = (body: unknown, status = 200) => Response.json(body, { status })
let adapter = (
  read: (url: URL, init?: RequestInit) => Response | Promise<Response>,
  statusWait?: number,
  observe?: (event: Observation) => void,
) =>
  lulu({
    clock: quick,
    observe,
    key: 'sentinel-key',
    secret: 'sentinel-secret',
    base: 'https://api.sandbox.lulu.com',
    statusWait,
    // As a Worker's fetch does, refuse a call that hands it a `this`.
    fetch: function (this: unknown, url: string, init?: RequestInit) {
      if (this !== undefined) throw new TypeError('Illegal invocation')
      return String(url).endsWith('/token')
        ? Promise.resolve(json({ access_token: 'token' }))
        : Promise.resolve(read(new URL(String(url)), init))
    } as typeof fetch,
  })
let failed = async (body: () => Promise<unknown>) => {
  try {
    await body()
  } catch {
    return
  }
  throw new Error('Expected failure')
}

let slowBody = (signal: AbortSignal) =>
  new Response(
    new ReadableStream({
      start: (body) => {
        signal.addEventListener('abort', () => body.error(signal.reason), {
          once: true,
        })
      },
    }),
  )

test('Lulu retries a job status whose response body stalled', async () => {
  let reads = 0
  let printer = adapter((url, init) => {
    equal([url.pathname, init?.method], ['/print-jobs/1/', 'GET'])
    return reads++ == 0 ? slowBody(ok(init?.signal)) : json(job(1, 'order'))
  }, 1)
  equal((await printer.status('1')).reference, 'order')
  equal(reads, 2)
})

test('Lulu reports a provider failure after two stalled status reads', async () => {
  let reads = 0
  let printer = adapter((_, init) => {
    reads++
    return slowBody(ok(init?.signal))
  }, 1)
  await assertRejects(
    () => printer.status('1'),
    ProviderError,
    'Lulu did not answer its print job status read',
  )
  equal(reads, 2)
})

test('Lulu quotes bind quantity, full shipping address and selected shipping level', async () => {
  let printer = adapter((url, init) => {
    equal(url.pathname, '/print-job-cost-calculations/')
    equal(JSON.parse(String(init?.body)), {
      line_items: [{ page_count: 40, pod_package_id: 'sku', quantity: 3 }],
      shipping_address: print.address,
      shipping_level: 'EXPRESS',
      currency: 'USD',
    })
    return json({
      currency: 'USD',
      total_cost_excl_tax: '32.00',
      total_tax: '2.00',
      total_cost_incl_tax: '34.00',
      shipping_cost: { total_cost_excl_tax: '4.00' },
      fulfillment_cost: { total_cost_excl_tax: '0.75' },
    }, 201)
  })
  equal(await printer.quote(print), {
    currency: 'USD',
    subtotal: 3200,
    tax: 200,
    total: 3400,
    shipping: 400,
    fee: 75,
  })
})

test('Lulu says when each level it ships the book at arrives, slowest first', async () => {
  let printer = adapter((url, init) => {
    equal(url.pathname, '/shipping-options/')
    equal(JSON.parse(String(init?.body)).shipping_address, {
      street1: '1 A St',
      city: 'City',
      postcode: '10001',
      country: 'US',
    })
    return json([
      {
        level: 'EXPRESS',
        min_delivery_date: '2026-12-17T00:00:00Z',
        max_delivery_date: '2026-12-19',
      },
      { level: 'GROUND_HD' },
      {
        level: 'MAIL',
        min_delivery_date: '2026-12-28',
        max_delivery_date: '2027-01-04',
      },
    ])
  })
  equal(await printer.levels(print), [
    {
      level: 'MAIL',
      arrival: { earliest: '2026-12-28', latest: '2027-01-04' },
    },
    {
      level: 'EXPRESS',
      arrival: { earliest: '2026-12-17', latest: '2026-12-19' },
    },
  ])
})

test('Lulu signs in with the key and secret as one Basic credential', async () => {
  let sent: RequestInit | undefined
  let printer = lulu({
    clock: quick,
    key: 'sentinel-key',
    secret: 'sentinel-secret',
    base: 'https://api.sandbox.lulu.com',
    fetch: ((url: string, init?: RequestInit) => {
      if (!url.endsWith('/token')) return Promise.resolve(json({}, 503))
      sent = init
      return Promise.resolve(json({ access_token: 'token' }))
    }) as typeof fetch,
  })
  await failed(() => printer.find('order'))
  equal(
    new Headers(sent?.headers).get('authorization'),
    `Basic ${btoa('sentinel-key:sentinel-secret')}`,
  )
  equal(String(sent?.body), 'grant_type=client_credentials')
})

test('Lulu signs in once while its token lasts, and again once it expires', async () => {
  let signIns = 0, at = 0
  let printer = () =>
    lulu({
      key: 'k-reuse',
      secret: 's',
      base: 'https://api.sandbox.lulu.com',
      clock: { ...quick, now: () => at },
      fetch: ((url: string) => {
        if (!url.endsWith('/token')) {
          return Promise.resolve(json({ count: 0, results: [] }))
        }
        signIns++
        return Promise.resolve(json({ access_token: 't', expires_in: 3600 }))
      }) as typeof fetch,
    })
  await Promise.all([printer().find('a'), printer().find('b')])
  await printer().find('c')
  equal(signIns, 1)
  at = 3600 * 1000
  await printer().find('d')
  equal(signIns, 2)
})

test('Lulu asks a sign-in it was too busy for once more, and fails on a second no', async () => {
  for (
    let [answers, ok] of [[[429], true], [[500], true], [[500, 503], false], [[
      401,
    ], false]] as const
  ) {
    let left = [...answers], waits: number[] = []
    let printer = lulu({
      key: `k-busy-${answers.join('-')}`,
      secret: 's',
      base: 'https://api.sandbox.lulu.com',
      clock: { ...system, pause: (ms) => Promise.resolve(void waits.push(ms)) },
      fetch: ((url: string) => {
        if (!url.endsWith('/token')) {
          return Promise.resolve(json({ count: 0, results: [] }))
        }
        let status = left.shift()
        return Promise.resolve(
          status
            ? json({}, status)
            : json({ access_token: 't', expires_in: 3600 }),
        )
      }) as typeof fetch,
    })
    let found = await printer.find('a').then(() => true, () => false)
    equal([found, waits], [ok, answers[0] == 401 ? [] : [1000]])
  }
})

test('Lulu rejects malformed quote costs instead of silently quoting zero', async () => {
  let printer = adapter(() =>
    json({
      currency: 'USD',
      total_cost_excl_tax: '',
      total_tax: '0',
      total_cost_incl_tax: '0',
    })
  )
  await failed(() => printer.quote(print))
})

test('a job keeps when Lulu expects it to ship and to arrive', async () => {
  let printer = adapter(() =>
    json({
      ...job(1, 'order'),
      estimated_shipping_dates: {
        dispatch_min: '2026-12-25',
        dispatch_max: '2026-12-25',
        arrival_min: '2026-12-23',
        arrival_max: '2026-12-28',
      },
    })
  )
  let { dispatch, arrival } = await printer.status('1')
  equal([dispatch, arrival], [
    { earliest: '2026-12-25', latest: '2026-12-25' },
    { earliest: '2026-12-23', latest: '2026-12-28' },
  ])
})

test('Lulu reconciles exact references through every search page', async () => {
  let pages = 0
  let printer = adapter((url) => {
    equal(url.searchParams.get('search'), 'order')
    pages++
    return json({
      count: 101,
      results: pages === 1
        ? Array.from({ length: 100 }, (_, i) => job(i, 'other'))
        : [job(101, 'order')],
    })
  })
  let found = await printer.find('order')
  equal('found' in found && found.found.id, '101')
  equal(pages, 2)
})

test('Lulu rejects partial lookup pages and duplicate exact references', async () => {
  let partial = adapter(() => json({ count: 2, results: [] }))
  await failed(() => partial.find('order'))
  let duplicate = adapter(() =>
    json({ count: 2, results: [job(1, 'order'), job(2, 'order')] })
  )
  await failed(() => duplicate.find('order'))
})

test('Lulu only confirms absence from a valid complete search', async () => {
  equal(await adapter(() => json({ count: 0, results: [] })).find('order'), {
    absent: true,
  })
  await failed(() => adapter(() => json({}, 503)).find('order'))
})

test('Lulu submits the selected immutable files and complete shipping phone', async () => {
  let printer = adapter((url, init) => {
    equal(url.pathname, '/print-jobs/')
    let body = JSON.parse(String(init?.body))
    equal(body.external_id, 'order')
    equal(body.line_items[0].quantity, 3)
    equal(body.shipping_address.phone_number, '5555555555')
    equal(body.contact_email, print.contact)
    equal(body.shipping_address.email, print.contact)
    equal(
      body.line_items[0].printable_normalization.interior.source_url,
      'https://files.example/interior',
    )
    return json(job(1, 'order'), 201)
  })
  equal(
    (await printer.submit('order', print, {
      interior: 'https://files.example/interior',
      cover: 'https://files.example/cover',
    })).status,
    'CREATED',
  )
})

test("a linen hardcover's spine is stamped with its title, and only a linen one's", async () => {
  let stamped: unknown[] = []
  let printer = adapter((_, init) => {
    stamped.push(
      JSON.parse(String(init?.body)).line_items[0].printable_normalization
        .foil_stamp_title_text,
    )
    return json(job(1, 'order'), 201)
  })
  let files = { interior: 'https://f/i', cover: 'https://f/c' }
  for (let pkg of ['0600X0900.BW.STD.LW.060UC444.MNG', 'sku']) {
    await printer.submit('order', { ...print, package: pkg }, files)
  }
  equal(stamped, ['Book', undefined])
  await failed(() =>
    printer.submit('order', {
      ...print,
      title: 'Пожар',
      package: '0600X0900.BW.STD.LW.060UC444.MNG',
    }, files)
  )
  equal(stamped.length, 2)
})

test('Lulu cancellation uses the documented status update and requires confirmation', async () => {
  let printer = adapter((url, init) => {
    equal(url.pathname, '/print-jobs/123/status/')
    equal(init?.method, 'PUT')
    equal(JSON.parse(String(init?.body)), { name: 'CANCELED' })
    return json({ name: 'CANCELED' })
  })
  await printer.cancel('123')
  await failed(() =>
    adapter(() => json({ name: 'IN_PRODUCTION' })).cancel('123')
  )
})

test("an address is fitted to Lulu's fields, or refused naming the field and its limit", () => {
  let fitted = (address: Partial<Address>) => {
    try {
      return validPrint({ ...print, address: { ...print.address, ...address } })
        .address
    } catch (e) {
      return (e as Error).message
    }
  }
  let long = '1234 North Lakeshore Drive Unit 1207B'
  let cases: [Partial<Address>, Partial<Address> | string][] = [
    [{ street1: '1 A St' }, { street1: '1 A St' }],
    [{ street1: long }, {
      street1: '1234 North Lakeshore Drive',
      street2: 'Unit 1207B',
    }],
    [{ street1: 'Lucky Garden, 11, West Gate, Wetherby' }, {
      street1: 'Lucky Garden, 11, West Gate',
      street2: 'Wetherby',
    }],
    [
      { street1: long, street2: 'Rear' },
      'The street address (street1) is 37 characters; it can be at most 30. Shorten it.',
    ],
    [
      { street1: 'A'.repeat(31) },
      'The street address (street1) is 31 characters; it can be at most 30. Shorten it.',
    ],
    [
      { street2: 'Building C, Floor 4, Suite 4120' },
      'The apartment or unit line (street2) is 31 characters; it can be at most 30. Shorten it.',
    ],
    [
      { name: 'Bartholomew Montgomery-Fitzwilliams' + 'X' },
      'The name (name) is 36 characters; it can be at most 35. Shorten it.',
    ],
    [
      { city: 'Llanfairpwllgwyngyllgogerychwyrn' },
      'The city (city) is 32 characters; it can be at most 30. Shorten it.',
    ],
    [
      { country_code: 'USA' },
      "The country (country_code) must be the country's two-letter code, such as US.",
    ],
  ]
  for (let [address, expected] of cases) {
    equal(
      fitted(address),
      typeof expected == 'string'
        ? expected
        : { ...print.address, ...expected },
    )
  }
})

test('missing shipping phone fails before a provider call', async () => {
  let printer = adapter(() => {
    throw new Error('should never call')
  })
  await failed(() =>
    printer.quote({ ...print, address: { ...print.address, phone_number: '' } })
  )
})

test("yaks.app refusing the caller is a refusal to say to them, and Lulu's own 403 a failure", async () => {
  let thrown = async (answer: Response) => {
    try {
      await adapter(() => answer).quote(print)
    } catch (e) {
      return e as Error
    }
    throw new Error('Expected failure')
  }
  let refused = await thrown(
    new Response(
      'yaks.app refused this call: the caller may not call out through lulu',
      { status: 403 },
    ),
  )
  equal(refused instanceof AccessError, true)
  equal(
    refused.message,
    'The printer cannot be reached for you: yaks.app refused this call: the caller may not call out through lulu',
  )
  let lulus = await thrown(new Response('Forbidden', { status: 403 }))
  equal(lulus instanceof ProviderError, true)
})

test('Lulu asks a sign-in that stalled once more', async () => {
  let asks = 0
  let printer = lulu({
    key: 'k-stalled-sign-in',
    secret: 's',
    base: 'https://api.sandbox.lulu.com',
    statusWait: 1,
    clock: quick,
    fetch: ((url: string, init?: RequestInit) => {
      if (!url.endsWith('/token')) {
        return Promise.resolve(json({ count: 0, results: [] }))
      }
      return Promise.resolve(
        asks++ == 0
          ? slowBody(ok(init?.signal))
          : json({ access_token: 't', expires_in: 3600 }),
      )
    }) as typeof fetch,
  })
  equal(await printer.find('a'), { absent: true })
  equal(asks, 2)
})

let files = { interior: 'https://f/i', cover: 'https://f/c' }
let asks = {
  quote: (p: ReturnType<typeof adapter>) => p.quote(print),
  levels: (p: ReturnType<typeof adapter>) => p.levels(print),
  find: (p: ReturnType<typeof adapter>) => p.find('order'),
  status: (p: ReturnType<typeof adapter>) => p.status('1'),
  submit: (p: ReturnType<typeof adapter>) => p.submit('order', print, files),
  cancel: (p: ReturnType<typeof adapter>) => p.cancel('1'),
}

for (let [name, act] of Object.entries(asks)) {
  let once = name == 'submit' || name == 'cancel'
  test(`Lulu is sent a failing ${name} ${once ? 'once' : 'twice'}`, async () => {
    for (
      let answer of [
        () => Promise.resolve(json({}, 503)),
        () => Promise.resolve(json({}, 429)),
        () => Promise.reject(new TypeError('connection lost')),
      ]
    ) {
      let sent = 0
      await failed(() => act(adapter(() => (sent++, answer()))))
      equal(sent, once ? 1 : 2)
    }
  })
}

test('Lulu refusing a print is said once, and counts as no outage', async () => {
  let sent = 0, heard: Observation[] = []
  let printer = adapter(
    () => (sent++, json({ detail: 'bad address' }, 400)),
    undefined,
    (event) => void heard.push(event),
  )
  let refused = await assertRejects(
    () => printer.quote(print),
    ProviderError,
    'Lulu POST /print-job-cost-calculations/ failed (400)',
  )
  equal([sent, refused.status, refused.counted], [1, 400, false])
  equal(heard.every((event) => event.kind == 'answered'), true)
})

test('a Lulu outage its observer heard of is counted, not reported again', async () => {
  let heard: Observation[] = []
  let printer = adapter(
    () => json({}, 503),
    undefined,
    (event) => void heard.push(event),
  )
  let error = await assertRejects(() => printer.find('order'), ProviderError)
  equal([error.status, error.counted, error.name], [503, true, 'Unanswered'])
  equal(
    heard.filter((event) => event.kind == 'attempt-failed').map((event) => [
      event.service,
      event.operation,
    ]),
    [['lulu', 'find a print job'], ['lulu', 'find a print job']],
  )
})

test("a busy Lulu's own Retry-After is waited, up to five seconds", async () => {
  for (let [after, waited] of [['3', 3000], ['60', 1000]] as const) {
    let waits: number[] = [], sent = 0
    let printer = lulu({
      key: `k-after-${after}`,
      secret: 's',
      base: 'https://api.sandbox.lulu.com',
      clock: { ...system, pause: (ms) => Promise.resolve(void waits.push(ms)) },
      fetch: ((url: string) =>
        Promise.resolve(
          url.endsWith('/token')
            ? json({ access_token: 't', expires_in: 3600 })
            : sent++
            ? json({ count: 0, results: [] })
            : Response.json({}, {
              status: 429,
              headers: { 'retry-after': after },
            }),
        )) as typeof fetch,
    })
    equal(await printer.find('a'), { absent: true })
    equal([sent, waits], [2, [waited]])
  }
})
