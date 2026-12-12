import { equal, ok, test } from '@yaks/testing'
import { mailDoc } from '@yaks/mail/vocab'
import { products } from '@yaks/print/products'
import { runtime } from '@yaks/print/runtime'
import { receiveCheckout } from '@yaks/print/shared-checkout'
import { appsDoc } from '@yaks/platform/app-vocab'
import { begin } from './custom.ts'
import { seller } from './request.ts'
import { memory, released } from './storefront_fixture.ts'
import vocab from './vocab.json' with { type: 'json' }
import worker from './worker.ts'

let origin = 'https://printbound.net'
let ask = (path: string, init?: RequestInit) => new Request(origin + path, init)
let brief = {
  email: 'reader@example.com',
  conversation: [
    { role: 'user' as const, body: 'Pip collects red string.' },
    { role: 'assistant' as const, body: 'Could Pip make a kite?' },
    { role: 'user' as const, body: 'Yes, a kite that wants to come home.' },
  ],
  photos: ['a'.repeat(64)],
}

let setup = async () => {
  let { db, binding, g } = memory({
    $defs: {
      ...vocab.$defs,
      ...mailDoc.$defs,
      order: appsDoc.$defs!.order,
      service_quote: appsDoc.$defs!.service_quote,
    },
  })
  let APP = {
    fetch: (path: string, init?: RequestInit) =>
      path === '/pay/artifacts/' + brief.photos[0] + '/link'
        ? Promise.resolve(Response.json({ url: 'temporary-photo-url' }))
        : binding.fetch(path, init),
  }
  let env = { APP, FILES: released, STORE: binding }
  let editor = { 'x-yak-role': 'editor', 'x-yak-person': crypto.randomUUID() }
  let visit = async (path: string, init?: RequestInit) =>
    ok(await worker.fetch(ask(path, init), env))
  await db.apply([{
    entity: { eid: crypto.randomUUID() },
    print_service: { margin: 2000, contact: 'hello@printbound.net' },
  }, {
    entity: { eid: crypto.randomUUID() },
    tool: { name: 'print_step' },
  }])
  let ports = await runtime(env, seller(ask('/')))
  let app = crypto.randomUUID()
  let id = await begin(ports, { seller: app }, brief)
  let quote = crypto.randomUUID()
  let [offer] = await db.query<
    {
      print_checkout: { manifest: { revision: string; specification: object } }
    }
  >('.print_checkout')
  let manifest = offer.print_checkout.manifest
  let sale = {
    document: id,
    buyer: id,
    source: app,
    revision: manifest.revision,
    currency: 'usd',
  }
  let pay = async () => {
    let snapshot = {
      ...sale,
      id: quote,
      quantity: 1,
      total: 10500,
      name: 'Custom picture book',
      shipping: { id: 'MAIL', name: 'Standard', cents: 600 },
      specification: products.hardcover.sku,
    }
    await g.apply([{
      entity: { eid: quote },
      print_quote: { checkout: id, manifest, print: { title: 'Custom book' } },
      service_quote: { snapshot: JSON.stringify(snapshot) },
    }, {
      entity: { eid: crypto.randomUUID() },
      order: { ...sale, quote, status: 'paid', total_cents: snapshot.total },
    }], { trusted: true })
    await receiveCheckout(ports, quote)
    return visit('/service/custom_paid', {
      method: 'POST',
      headers: {
        'x-yak-command-call': crypto.randomUUID(),
        'x-yak-command-source': id,
      },
    })
  }
  let edition = async (title: string) => {
    let document = crypto.randomUUID()
    await db.apply([{
      entity: { eid: document },
      print_document: {
        manifest: {
          title,
          revision: document,
          specification: manifest.specification,
          pages: [],
          interior: { pages: 32 },
        },
      },
    }])
    return document
  }
  let at = '/commissions?book=' + id
  let publish = (document: string) =>
    visit(at, {
      method: 'POST',
      headers: { ...editor, origin },
      body: JSON.stringify({ document }),
    })
  let respond = (document: string, fixes?: string) =>
    visit('/checkout?book=' + id, {
      method: 'POST',
      headers: { origin },
      body: new URLSearchParams({
        document,
        action: fixes ? 'fixes' : 'approve',
        fixes: fixes ?? '',
      }),
    })
  return { db, visit, editor, id, pay, at, edition, publish, respond }
}

test('paid briefs are private and only the corrected edition goes to human review', async () => {
  let { db, visit, editor, id, pay, at, edition, publish, respond } =
    await setup()
  let first = await edition('Kite')
  equal((await publish(first)).status, 400)
  equal((await pay()).status, 200)
  equal((await visit(at)).status, 403)
  equal((await visit('/service/custom_paid', { method: 'POST' })).status, 403)
  let list = () =>
    visit('/commissions', { headers: editor }).then((r) => r.json())
  equal(await list(), [{ id, status: 'paid' }])
  let read = () =>
    visit('/service/custom_books', {
      method: 'POST',
      headers: { ...editor, 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    }).then((r) => r.json())
  let work = await read()
  equal(work.photos, ['temporary-photo-url'])
  equal(work.conversation, brief.conversation)
  equal((await publish(first)).status, 200)
  equal(
    (await db.query<{ print_order: { document: string } }>('.print_order'))
      .length,
    0,
  )
  let key = (await read()).preview
  let preview = '/preview?book=' + key + '&edition='
  equal((await visit(preview + first)).status, 200)
  equal((await respond(first, 'A blue kite, please.')).status, 303)
  equal((await read()).requested, 'A blue kite, please.')
  equal((await respond(first)).status, 409)
  let final = await edition('The Blue Kite')
  equal((await publish(final)).status, 200)
  equal((await visit(preview + first)).status, 410)
  equal((await visit(preview + final)).status, 200)
  equal((await respond(final, 'Again')).status, 409)
  equal((await respond(first)).status, 409)
  equal((await respond(final)).status, 303)
  equal(await list(), [])
  let [order] = await db.query<{ print_order: { document: string } }>(
    '.print_order',
  )
  equal(order.print_order.document, final)
  equal(await db.query('.print_submission'), [])
  let letters = await db.query<{ doc: { body: string } }>('.mail&.deliver&.doc')
  equal(letters.length, 4)
  ok(letters.every((l) => !l.doc.body.includes('Pip')))
  equal(
    letters.filter((l) => l.doc.body.includes('checkout?book=' + id)).length,
    2,
  )
})
