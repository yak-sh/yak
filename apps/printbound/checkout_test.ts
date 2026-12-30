import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { type Book, revision } from './source.ts'
import worker, { type Environment } from './worker.ts'
import { released } from './storefront_fixture.ts'
import { custom } from './offer.ts'

let place = 'https://printbound.net/'
let stripe = 'https://checkout.stripe.com/c/pay/fixture'
let manifest = {
  title: 'A Christmas Snow Day',
  revision: 'a'.repeat(64),
  specification: { id: 'hardcover', sku: '0900X0700.FC.PRE.CW.080CW444.GXX' },
  pages: [
    { role: 'interior', number: 1, blob: 'page-preview' },
    { role: 'cover', number: 1, blob: 'cover-preview' },
  ],
  interior: { blob: 'interior-pdf', pages: 32 },
  cover: { blob: 'cover-pdf', pages: 1 },
}

let setup = (commission = false) => {
  let subtotal = commission ? custom.subtotal : 3400
  let [app, book, document, owner, share, quote, preview, paidQuote] = Array
    .from(
      { length: 8 },
      () => crypto.randomUUID(),
    )
  let shipping = { id: 'MAIL', name: 'Standard', cents: 500 }
  let offer = {
    document: commission ? share : document,
    ...!commission && { preview },
    seller: app,
    manifest: commission
      ? {
        commission: true,
        title: custom.title,
        specification: manifest.specification,
        interior: { pages: 32 },
        revision: share,
      }
      : manifest,
    subtotal,
    currency: 'usd',
  }
  // What the app's step prices a request on this link at: Standard and
  // Express to the buyer's address.
  let expires = new Date(Date.now() + 60 * 60 * 1000).toISOString()
  let levels = [
    ['MAIL', 'Standard', 569, '2026-12-18', '2026-12-22'],
    ['EXPRESS', 'Express (fastest)', 3574, '2026-12-12', '2026-12-14'],
  ].map(([level, name, cents, earliest, latest]) => ({
    id: crypto.randomUUID(),
    shipping: { id: level, name, cents },
    tax: 150,
    total: subtotal + Number(cents) + 150,
    arrival: { earliest, latest },
  }))
  let price = {
    document: offer.document,
    seller: app,
    revision: offer.manifest.revision,
    quantity: 1,
    currency: 'usd',
    destination: { address: { country: 'US' } },
    shipping,
    tax: 150,
    subtotal,
    expires: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  }
  let studio: Book = {
    entity: { eid: book },
    doc: { title: manifest.title },
    book_source: { owner, author: '', markdown: '', dedication: '' },
    book_prepared: {
      source: '',
      document: {
        ...manifest,
        id: document,
        pages: manifest.pages.map((p) => ({ ...p, hash: p.blob })),
      },
    },
    book_preview: { key: preview, document },
  }
  studio.book_prepared!.source = revision(studio)
  let rows = new Map<string, Record<string, unknown>>([
    [book, studio],
    [share, {
      entity: { eid: share },
      print_checkout: offer,
      ...commission && {
        custom_book: {
          brief: {
            recipient: 'Private name',
            idea: 'Private story',
            email: 'private@example.net',
            details: 'Private details',
            photos: [],
          },
        },
        print_commission: { paid: paidQuote },
      },
    }],
    [document, { print_document: { manifest } }],
    [quote, { service_quote: { snapshot: JSON.stringify(price) } }],
    ['print_quote_step', { entity: { eid: crypto.randomUUID() } }],
    ['print_step', { entity: { eid: crypto.randomUUID() } }],
    // The quote a paid order was paid on, Standard estimated 5 to 9 days.
    [paidQuote, {
      print_quote: { checkout: share, manifest: offer.manifest },
      service_quote: {
        snapshot: JSON.stringify({
          ...price,
          id: paidQuote,
          source: app,
          buyer: share,
          total: levels[0].total,
          specification: manifest.specification.sku,
          shipping: { ...shipping, estimate: { minimum: 5, maximum: 9 } },
        }),
      },
    }],
    ...levels.map((l): [string, Record<string, unknown>] => [l.id, {
      service_quote: {
        snapshot: JSON.stringify({
          ...price,
          id: l.id,
          buyer: share,
          source: app,
          shipping: l.shipping,
          tax: l.tax,
          total: l.total,
          expires,
        }),
      },
      print_quote: { checkout: share, manifest, first: subtotal },
    }]),
  ])
  let status = {
    payment: undefined as 'paid' | 'refunded' | undefined,
    paidTotal: levels[0].total,
    revoked: false,
  }
  let calls: string[] = [], opened: string[] = []
  let env = {
    FILES: released,
    APP: {
      fetch: (path: string, init?: RequestInit): Promise<Response> =>
        Promise.resolve(answer(path, init)),
    },
  } as Environment
  let answer = (path: string, init?: RequestInit): Response => {
    let url = new URL(path, place)
    calls.push(url.pathname)
    if (url.pathname === '/query') {
      let filter = url.searchParams.get('q') ?? ''
      if (filter.startsWith('.print_service')) {
        return Response.json([{
          print_service: { contact: 'hello@printbound.net', margin: 2000 },
        }])
      }
      if (filter.startsWith('.print_checkout.preview=')) {
        let key = filter.split('=')[1]
        return Response.json(
          [...rows].flatMap(([eid, row]) =>
            (row.print_checkout as { preview?: string })?.preview === key
              ? [{ entity: { eid }, ...row }]
              : []
          ),
        )
      }
      if (filter.startsWith('.print_quote.checkout=')) {
        let link = filter.split('=')[1].split('&')[0]
        return Response.json(
          [...rows].flatMap(([eid, row]) =>
            (row.print_quote as { checkout?: string })?.checkout === link &&
              row.service_quote
              ? [{ entity: { eid }, ...row }]
              : []
          ),
        )
      }
      if (
        filter === '.order.buyer=' + share ||
        filter === '.order.quote=' + paidQuote
      ) {
        return Response.json(
          status.payment
            ? [{
              order: {
                status: status.payment,
                buyer: share,
                source: app,
                document: offer.document,
                revision: offer.manifest.revision,
                email: 'private@example.net',
                quote: paidQuote,
                total_cents: status.paidTotal,
                currency: 'usd',
                shipping_level: 'MAIL',
                destination: {
                  name: 'Maya Chen',
                  address: {
                    line1: '123 Oak Street',
                    city: 'Kalamazoo',
                    state: 'MI',
                    postal_code: '49007',
                    country: 'US',
                  },
                },
              },
              created: { at: '2026-12-11T15:00:00.000Z' },
            }]
            : [],
        )
      }
      if (filter.startsWith(`.book_preview.key=${preview}`)) {
        return Response.json(
          status.revoked ? [] : [commission ? rows.get(share) : studio],
        )
      }
      let row = rows.get(filter.split('=')[1].split('&')[0])
      return Response.json(row ? [row] : [])
    }
    if (url.pathname === '/apply') {
      for (let patch of JSON.parse(String(init!.body)).entities) {
        let id = patch.entity.eid
        let previous = rows.get(id)
        let asked = patch.print_quoting?.args.address
        rows.set(id, {
          ...previous,
          ...patch,
          ...(asked ? { print_quoted: { quote: { levels, expires } } } : {}),
          ...(patch.custom_book
            ? {
              custom_book: {
                ...previous?.custom_book as object,
                ...patch.custom_book,
              },
            }
            : {}),
          ...(patch.print_checkout
            ? {
              print_checkout: {
                ...previous?.print_checkout as object,
                ...patch.print_checkout,
              },
            }
            : {}),
        })
      }
      return Response.json({ bundles: [] })
    }
    if (url.pathname === '/pay/quotes') {
      return Response.json({ quote: JSON.parse(String(init!.body)) })
    }
    if (url.pathname === '/pay/checkout') {
      let body = JSON.parse(String(init!.body))
      ok(body.cancel.startsWith(`checkout?book=${share}&shipping=`))
      equal(body.success, `checkout?book=${share}&returned=1`)
      if (refused) return Response.json({ error: refused }, { status: 409 })
      opened.push(body.quote)
      return Response.json({ url: stripe })
    }
    if (url.pathname === '/report') return new Response(null, { status: 204 })
    return url.pathname === '/pay/artifacts/cover-preview'
      ? new Response('cover', { headers: { 'content-type': 'image/png' } })
      : new Response(null, { status: 404 })
  }
  let refused: { code: string; message: string } | undefined
  let refuse = (error: typeof refused) => void (refused = error)
  let ask = async (at: string, init: RequestInit = {}) =>
    ok(
      await worker.fetch(
        new Request(new URL(at, place), {
          ...init,
          headers: { 'x-yak-app-eid': app, ...init.headers },
        }),
        env,
      ),
    )
  let shareNewEdition = () => {
    let next = crypto.randomUUID()
    rows.set(next, { print_document: { manifest } })
    studio.book_preview!.document = next
  }
  return {
    ask,
    share,
    preview,
    levels,
    opened,
    rows,
    status,
    book,
    document,
    quote,
    owner,
    calls,
    shareNewEdition,
    refuse,
  }
}

test('the checkout link gives a guest the selected edition and previews only', async () => {
  let { ask, share, calls } = setup(), at = `checkout?book=${share}`
  let res = await ask(at)
  equal(res.status, 200)
  equal(res.headers.get('cache-control'), 'private, no-store')
  equal(res.headers.get('referrer-policy'), 'same-origin')
  ok(res.headers.get('x-robots-tag')?.includes('noindex'))
  let dom = parseHTML(await res.text()).document
  equal(dom.querySelector('h1')?.textContent, manifest.title)
  ok(dom.body.textContent?.includes('$34'))
  equal(
    [...dom.querySelectorAll<HTMLInputElement>('form input')].map((i) =>
      i.name
    ),
    [
      'quantity',
      'name',
      'street1',
      'street2',
      'city',
      'state_code',
      'postcode',
      'phone_number',
    ],
  )
  // On a phone the bar's one button sends the address form, whose own
  // button gives way to it.
  equal(
    dom.querySelector('.Desk_Bar button')?.getAttribute('form'),
    'where',
  )
  ok(dom.querySelector('form#where .Desk_Act button[type=submit]'))
  equal(dom.querySelector('[data-bar-total]')?.textContent, '$34')
  let images = [...dom.querySelectorAll<HTMLImageElement>('.Proof_Image')]
  equal(images.map((image) => image.alt), ['Cover', 'Page 1'])
  equal((await ask(images[0].src)).headers.get('content-type'), 'image/png')
  let image = new URL(images[0].src)
  equal(image.pathname, '/preview')
  equal(
    image.searchParams.get('edition'),
    new URL(images[1].src).searchParams.get('edition'),
  )
  image.searchParams.set('page', '2')
  equal((await ask(image.href)).status, 404)
  image.searchParams.set('page', 'interior-pdf')
  equal((await ask(image.href)).status, 404)
  equal((await ask(`checkout?book=${crypto.randomUUID()}`)).status, 410)
  equal(calls.filter((path) => path.startsWith('/pay/')), [
    '/pay/artifacts/cover-preview',
  ])
})

let origin = { origin: new URL(place).origin }
let address = {
  name: 'Neal Reader',
  street1: '800 Lincoln St',
  city: 'Denver',
  state_code: 'CO',
  postcode: '80203',
  phone_number: '303-555-0101',
}
let posted = (fields: Record<string, string>): RequestInit => ({
  method: 'POST',
  headers: origin,
  body: new URLSearchParams(fields),
})

test('the buyer’s address is priced live, and Stripe opens at the level chosen with it', async () => {
  let { ask, share, levels, opened, calls } = setup()
  let at = `checkout?book=${share}`
  equal(
    (await ask(at, {
      ...posted(address),
      headers: { origin: 'https://elsewhere.example' },
    })).status,
    403,
  )
  let priced = await ask(at, posted(address))
  equal(priced.status, 303)
  let here = new URL(priced.headers.get('location')!)
  ok(here.searchParams.get('shipping'))
  // The buyer lands at the shipping just priced, not the top of the book.
  equal(here.hash, '#buy')
  let dom = parseHTML(await (await ask(here.href)).text()).document
  let text = dom.body.textContent ?? ''
  ok(
    text.includes('Shipping to Neal Reader, 800 Lincoln St, Denver, CO 80203'),
  )
  ok(text.includes('Standard · $41.19'))
  ok(text.includes('Estimated delivery Fri, Dec 18 to Tue, Dec 22'))
  ok(text.includes('Express (fastest) · $71.24'))
  ok(text.includes('not a promise'))
  equal(
    [...dom.querySelectorAll<HTMLInputElement>('input[name=quote]')].map((
      i,
    ) => i.value),
    levels.map((l) => l.id),
  )
  // The phone's bar shows the chosen total and sends this form.
  equal(
    [
      dom.querySelector('[data-bar-total]')?.textContent,
      dom.querySelector('.Desk_Bar button')?.getAttribute('form'),
      dom.querySelector('form#levels')?.querySelectorAll('.Desk_Act').length,
    ],
    ['$41.19', 'levels', 1],
  )
  let paying = await ask(here.href, posted({ quote: levels[1].id }))
  equal(paying.status, 303)
  equal(paying.headers.get('location'), stripe)
  equal(opened, [levels[1].id])
  equal(calls.filter((path) => path === '/pay/checkout').length, 1)
})

test('a draft with no test payments says so on the page', async () => {
  let { ask, share, levels, refuse } = setup()
  let priced = await ask(`checkout?book=${share}`, posted(address))
  let message = 'A draft takes test payments only'
  refuse({ code: 'test_only', message })
  let res = await ask(
    priced.headers.get('location')!,
    posted({ quote: levels[1].id }),
  )
  equal(res.status, 409)
  let dom = parseHTML(await res.text()).document
  ok(dom.body.textContent?.includes(message))
  // The levels stay, so the buyer keeps their place.
  equal(dom.querySelectorAll('input[name=quote]').length, levels.length)
})

test('a seller who can’t take payments yet is explained to the buyer on the page', async () => {
  let { ask, share, levels, refuse, calls } = setup()
  let priced = await ask(`checkout?book=${share}`, posted(address))
  let message = 'printbound has not connected a Stripe account'
  refuse({ code: 'not_selling', message })
  let res = await ask(
    priced.headers.get('location')!,
    posted({ quote: levels[1].id }),
  )
  equal(res.status, 409)
  let dom = parseHTML(await res.text()).document
  let text = dom.body.textContent ?? ''
  ok(text.includes("can't take your payment right now"))
  ok(!text.includes(message))
  ok(calls.includes('/report'))
  // The levels stay, so the buyer can try again.
  equal(dom.querySelectorAll('input[name=quote]').length, levels.length)
})

test('an incomplete address is refused on the page with what was typed kept', async () => {
  let { ask, share, calls } = setup(), at = `checkout?book=${share}`
  let res = await ask(at, posted({ ...address, phone_number: '' }))
  equal(res.status, 409)
  let dom = parseHTML(await res.text()).document
  ok(dom.body.textContent?.includes('Enter the full shipping address'))
  equal(
    dom.querySelector<HTMLInputElement>('input[name=street1]')?.value,
    address.street1,
  )
  ok(!calls.includes('/pay/checkout'))
})

test('a return from Stripe alone never confirms a payment', async () => {
  let { ask, share, status } = setup(), at = `checkout?book=${share}`
  let waiting = await (await ask(at + '&returned=1')).text()
  ok(waiting.includes('Checking your payment'))
  ok(!waiting.includes('Payment received'))
  status.payment = 'paid'
  status.paidTotal = 5718
  let paid = parseHTML(await (await ask(at + '&returned=1')).text()).document
  let main = paid.querySelector('main')!
  // The confirmation leads the page, the book below it.
  equal(
    main.firstElementChild?.querySelector('.Card_Title')?.textContent,
    'Payment received',
  )
  let said = main.firstElementChild!.textContent!
  ok(said.includes('checks every page'))
  ok(said.includes('Estimated delivery: Wed, Dec 16 to Sun, Dec 20'))
  ok(said.includes('not a promise'))
  ok(said.includes('$57.18'))
  ok(said.includes('Standard'))
  ok(said.includes('Maya Chen, 123 Oak Street, Kalamazoo, MI 49007'))
  ok(!paid.querySelector('.Desk_Bar'))
  let text = paid.documentElement.outerHTML
  ok(!text.includes('private@example.net'))
  ok(!text.includes('Continue to payment'))
  ok(!text.includes('Get shipping prices'))
})

test('a paid link shows when the printer expects the book to ship and arrive', async () => {
  let { ask, share, status, rows } = setup()
  status.payment = 'paid'
  let [, paid] = [...rows].find(([, row]) =>
    (row.print_quote as { checkout?: string })?.checkout === share
  )!
  paid.print_receipt = {
    status: 'IN_PRODUCTION',
    dispatch: { earliest: '2026-12-25', latest: '2026-12-25' },
    arrival: { earliest: '2026-12-28', latest: '2026-12-30' },
  }
  let page = await (await ask(`checkout?book=${share}`)).text()
  let said = parseHTML(page).document.querySelector('main')!.firstElementChild!
    .textContent!
  ok(said.includes('Expected to shipFri, Dec 25'))
  ok(said.includes('Estimated deliveryMon, Dec 28 to Wed, Dec 30'))
  ok(said.includes('not a promise'))
  // The quote's own estimate gives way to the job's.
  ok(!said.includes('Dec 16'))
})

test('a refunded checkout shows the refund and cannot start another payment', async () => {
  let { ask, share, status, calls } = setup(), at = `checkout?book=${share}`
  status.payment = 'refunded'
  let page = await ask(at + '&returned=1')
  equal(page.status, 200)
  let body = await page.text()
  ok(body.includes('Payment refunded'))
  ok(!body.includes('Payment received'))
  ok(!body.includes('Get shipping prices'))
  ok(!body.includes('private@example.net'))
  equal((await ask(at, posted(address))).status, 200)
  ok(!calls.includes('/pay/checkout'))
})

test('only an editor shares a prepared edition, on the link the book already has', async () => {
  let { ask, book, document, quote, owner, share } = setup()
  let create = (role: string) =>
    ask('service/share_checkout', {
      method: 'POST',
      headers: { 'x-yak-role': role, 'x-yak-person': owner },
      body: JSON.stringify({ book, document, references: [quote] }),
    })
  equal((await create('viewer')).status, 403)
  let res = await create('editor')
  equal(res.status, 200)
  let { url } = await res.json()
  equal(url, place + `checkout?book=${share}`)
  equal((await ask(url)).status, 200)
})

test('revoking the studio preview closes its checkout link and preview image', async () => {
  let { ask, share, status, calls } = setup(), at = `checkout?book=${share}`
  let dom = parseHTML(await (await ask(at)).text()).document
  let image = dom.querySelector<HTMLImageElement>('.Proof_Image')!.src
  status.revoked = true
  equal((await ask(at)).status, 410)
  equal((await ask(image)).status, 404)
  equal((await ask(at, posted(address))).status, 410)
  ok(!calls.includes('/pay/checkout'))
})

test('a link closes when its book moves to an edition not yet shared', async () => {
  let { ask, share, shareNewEdition } = setup(), at = `checkout?book=${share}`
  let dom = parseHTML(await (await ask(at)).text()).document
  let image = dom.querySelector<HTMLImageElement>('.Proof_Image')!.src
  shareNewEdition()
  equal((await ask(at)).status, 410)
  equal((await ask(image)).status, 404)
})

test('a custom checkout sells the making with its first copy before the book exists and quotes shipping without dates', async () => {
  let { ask, share, levels, status } = setup(true)
  let at = 'checkout?book=' + share
  let page = async (here: string) =>
    parseHTML(await (await ask(here)).text()).document
  let form = await page(at)
  equal(form.querySelector('[data-bar-total]')?.textContent, '$99')
  ok(form.querySelector('form#where'))
  ok(!form.querySelector('.Proof_Image'))
  ok(!form.body.textContent?.includes('Private'))
  let priced = (await ask(at, posted(address))).headers.get('location')!
  let prices = await page(priced)
  equal(prices.querySelector('[data-bar-total]')?.textContent, '$106.19')
  ok(!prices.body.textContent?.includes('Dec 18'))
  let pay = await ask(priced, posted({ quote: levels[0].id }))
  equal(pay.headers.get('location'), stripe)
  status.payment = 'paid'
  let received = await page(at + '&returned=1')
  ok(received.body.textContent?.includes('$106.19'))
  ok(received.body.textContent?.includes('preview'))
  ok(!received.body.textContent?.includes('Dec 16'))
  ok(!received.querySelector('form'))
})

test('a paid preview takes one list of fixes, then only approval for the revised edition', async () => {
  let { ask, share, status, rows, preview, document } = setup(true)
  let at = 'checkout?book=' + share
  let order = rows.get(share)!
  let show = async () => parseHTML(await (await ask(at)).text()).document
  status.payment = 'paid'
  order.book_preview = { key: preview, document }
  let proof = await show()
  equal(proof.querySelectorAll('.Proof_Image').length, 2)
  equal(
    proof.querySelector('input[name=document]')?.getAttribute('value'),
    document,
  )
  ok(proof.querySelector('textarea[name=fixes]'))
  let reply = (fixes: string) =>
    ask(at, posted({ action: 'fixes', document, fixes }))
  equal((await reply(' ')).status, 409)
  equal(
    (await ask(
      at,
      posted({ action: 'approve', document: crypto.randomUUID() }),
    )).status,
    409,
  )
  equal((await reply('Page 9: red boots.')).status, 303)
  ok(!(await show()).querySelector('#review'))
  equal((await reply('Page 8: blue boots.')).status, 409)
  let current = rows.get(share)!
  let next = crypto.randomUUID()
  rows.set(next, { print_document: { manifest } })
  current.book_preview = { key: preview, document: next }
  Object.assign(current.custom_book!, { revised: true })
  let revised = await show()
  ok(!revised.querySelector('textarea[name=fixes]'))
  ok(revised.querySelector('input[value=approve]'))
  let approve = (document: string) =>
    ask(at, posted({ action: 'approve', document }))
  equal((await approve(document)).status, 409)
  equal((await approve(next)).status, 303)
  ok(!(await show()).querySelector('#review'))
})
