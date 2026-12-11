import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { type Book, revision } from './source.ts'
import worker, { type Environment } from './worker.ts'
import { released } from './storefront_fixture.ts'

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

let setup = () => {
  let [app, book, document, owner, share, quote, preview] = Array.from(
    { length: 7 },
    () => crypto.randomUUID(),
  )
  let shipping = { id: 'MAIL', name: 'Standard', cents: 500 }
  let offer = {
    document,
    preview,
    seller: app,
    manifest,
    subtotal: 4999,
    currency: 'usd',
    shippingOptions: [{
      ...shipping,
      cents: 650,
      estimate: { minimum: 12, maximum: 17 },
    }],
  }
  let price = {
    document,
    seller: app,
    revision: manifest.revision,
    quantity: 1,
    currency: 'usd',
    destination: { address: { country: 'US' } },
    shipping,
    tax: 150,
    subtotal: 4999,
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
    [share, { print_checkout: offer }],
    [document, { print_document: { manifest } }],
    [quote, { service_quote: { snapshot: JSON.stringify(price) } }],
  ])
  let status = {
    payment: undefined as 'paid' | 'refunded' | undefined,
    revoked: false,
  }
  let calls: string[] = []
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
      if (filter.startsWith('.order.quote=')) {
        return Response.json(
          status.payment
            ? [{
              order: { status: status.payment, email: 'private@example.net' },
            }]
            : [],
        )
      }
      if (filter === `.book_preview.key=${preview}&.book_source`) {
        return Response.json(status.revoked ? [] : [studio])
      }
      let row = rows.get(filter.split('=')[1].split('&')[0])
      return Response.json(row ? [row] : [])
    }
    if (url.pathname === '/apply') {
      for (let patch of JSON.parse(String(init!.body)).entities) {
        let id = patch.entity.eid
        let previous = rows.get(id)
        rows.set(id, {
          ...previous,
          ...patch,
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
      equal(body.cancel, `checkout?book=${share}`)
      equal(body.success, `checkout?book=${share}&returned=1`)
      return Response.json({ url: stripe })
    }
    return url.pathname === '/pay/artifacts/cover-preview'
      ? new Response('cover', { headers: { 'content-type': 'image/png' } })
      : new Response(null, { status: 404 })
  }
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
    status,
    book,
    document,
    quote,
    owner,
    calls,
    shareNewEdition,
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
  ok(dom.body.textContent?.includes('$49.99'))
  ok(dom.body.textContent?.includes('Standard$6.50'))
  ok(/Estimated arrival [A-Z][a-z]{2} \d+ – /.test(
    dom.querySelector('.Slip_Note')?.textContent ?? '',
  ))
  ok(
    dom.body.textContent?.includes(
      'Lulu’s estimate for a book paid for today, not a promise',
    ),
  )
  // The page's own address, since the platform gives every page a base.
  equal(
    dom.querySelector('.Desk_Jump')?.getAttribute('href'),
    `${place}checkout?book=${share}#buy`,
  )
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

test('only a same-origin form opens Stripe, and a return alone never confirms a payment', async () => {
  let { ask, share, status, calls } = setup(), at = `checkout?book=${share}`
  equal(
    (await ask(at, {
      method: 'POST',
      headers: { origin: 'https://elsewhere.example' },
    })).status,
    403,
  )
  let pay = () =>
    ask(at, { method: 'POST', headers: { origin: new URL(place).origin } })
  let redirected = await pay()
  equal(redirected.status, 303)
  equal(redirected.headers.get('location'), stripe)
  equal((await pay()).headers.get('location'), stripe)
  equal(calls.filter((path) => path === '/pay/checkout').length, 1)
  let waiting = await (await ask(at + '&returned=1')).text()
  ok(waiting.includes('Checking your payment'))
  ok(!waiting.includes('Payment received'))
  status.payment = 'paid'
  let paid = await (await ask(at + '&returned=1')).text()
  ok(paid.includes('Payment received'))
  ok(paid.includes('review the book before it goes to print'))
  ok(!paid.includes('private@example.net'))
  ok(!paid.includes('Continue to payment'))
})

test('a refunded checkout shows the refund and cannot start another payment', async () => {
  let { ask, share, status, calls } = setup(), at = `checkout?book=${share}`
  status.payment = 'refunded'
  let page = await ask(at + '&returned=1')
  equal(page.status, 200)
  let body = await page.text()
  ok(body.includes('Payment refunded'))
  ok(!body.includes('Payment received'))
  ok(!body.includes('Continue to payment'))
  ok(!body.includes('private@example.net'))
  equal(
    (await ask(at, {
      method: 'POST',
      headers: { origin: new URL(place).origin },
    })).status,
    200,
  )
  ok(!calls.includes('/pay/checkout'))
})

test('only an editor can share a prepared edition with its shipping quote', async () => {
  let { ask, book, document, quote, owner } = setup()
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
  ok(url.startsWith(place + 'checkout?book='))
  equal((await ask(url)).status, 200)
})

test('revoking the studio preview closes its checkout link and preview image', async () => {
  let { ask, share, status, calls } = setup(), at = `checkout?book=${share}`
  let dom = parseHTML(await (await ask(at)).text()).document
  let image = dom.querySelector<HTMLImageElement>('.Proof_Image')!.src
  status.revoked = true
  equal((await ask(at)).status, 410)
  equal((await ask(image)).status, 404)
  equal(
    (await ask(at, {
      method: 'POST',
      headers: { origin: new URL(place).origin },
    })).status,
    410,
  )
  ok(!calls.includes('/pay/checkout'))
})

test('sharing an updated studio edition does not change what an older checkout can sell', async () => {
  let { ask, share, shareNewEdition } = setup(), at = `checkout?book=${share}`
  let dom = parseHTML(await (await ask(at)).text()).document
  let image = dom.querySelector<HTMLImageElement>('.Proof_Image')!.src
  shareNewEdition()
  equal((await ask(at)).status, 410)
  equal((await ask(image)).status, 404)
})
