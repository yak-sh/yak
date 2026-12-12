import { equal, ok, test } from '@yaks/testing'
import { mailDoc } from '@yaks/mail/vocab'
import { products } from '@yaks/print/products'
import { runtime } from '@yaks/print/runtime'
import { receiveCheckout } from '@yaks/print/shared-checkout'
import { appsDoc } from '@yaks/platform/app-vocab'
import { drawingFixture, png, upload } from './photos_fixture.ts'
import { sequencing } from '../../packages/session/append.ts'
import { referenceProbe } from '@yaks/platform/reference-probe'
import { seller } from './request.ts'
import { memory } from './storefront_fixture.ts'
import vocab from './vocab.json' with { type: 'json' }
import worker from './worker.ts'

let origin = 'https://printbound.net'
let ask = (path: string, init?: RequestInit) => new Request(origin + path, init)
let brief = {
  email: 'reader@example.com',
  idea: 'Pip collects red string.',
  answer: 'Could Pip make a kite?',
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
  g.use({ name: 'entry allocation', hooks: { precondition: sequencing } })
  let files = referenceProbe()
  let { APP, FILES, draw } = drawingFixture(db, binding, files)
  let env = { APP, FILES, STORE: binding }
  let editor = { 'x-yak-role': 'editor', 'x-yak-person': crypto.randomUUID() }
  let visit = async (path: string, init?: RequestInit) =>
    ok(await worker.fetch(ask(path, init), env))
  await db.apply([{
    entity: { eid: crypto.randomUUID() },
    print_service: { margin: 2000, contact: 'hello@printbound.net' },
  }, {
    entity: { eid: crypto.randomUUID() },
    tool: { name: 'print_step' },
    custom_photos: { ready: true },
  }])
  let ports = await runtime(env, seller(ask('/')))
  let app = crypto.randomUUID()
  let visitor = {
    origin,
    'x-yak-app-eid': app,
    'x-yak-via': crypto.randomUUID(),
  }
  let { attachment, group, draft, references } = await upload(
    visit,
    visitor,
    png,
  )
  let post = (fields: Record<string, string>, via = visitor['x-yak-via']) => {
    let body = new FormData()
    for (let [key, value] of Object.entries(fields)) body.set(key, value)
    return visit('/author', {
      method: 'POST',
      headers: { ...visitor, 'x-yak-via': via },
      body,
    })
  }
  let send = { message: brief.idea, references }
  equal(
    (await post({
      ...send,
      references: JSON.stringify({ draft, photos: [attachment] }),
    })).status,
    422,
  )
  ok(!(await post(send, crypto.randomUUID())).ok)
  let first = await post(send)
  if (!first.ok) throw Error(await first.text())
  let { book, lines } = await first.json()
  equal((await (await post(send)).json()).book, book)
  await db.apply([{
    entity: { eid: crypto.randomUUID() },
    entry: { session: book },
    output: { source: lines[0].id },
    content: { body: brief.answer },
  }])
  await draw(lines[0].id)
  let order = () => post({ book, action: 'checkout', email: brief.email })
  let reply = await order()
  if (!reply.ok) throw Error(await reply.text())
  let { checkout: location } = await reply.json()
  let id = new URL(location).searchParams.get('book')!
  let retrieve = () =>
    files.fetch('/pay/references/' + group + '/image/' + attachment)
  let discard = () =>
    visit('/service/custom_discard', {
      method: 'POST',
      headers: {
        'x-yak-command-call': crypto.randomUUID(),
        'x-yak-command-source': id,
      },
    })

  let quote = crypto.randomUUID(), payment = crypto.randomUUID()
  let refund = () =>
    g.apply([{ entity: { eid: payment }, order: { status: 'refunded' } }], {
      trusted: true,
    })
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
      entity: { eid: payment },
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
  return {
    db,
    visit,
    editor,
    id,
    pay,
    at,
    edition,
    publish,
    respond,
    retrieve,
    discard,
    order,
    location,
    refund,
  }
}

test('paid briefs are private and only the corrected edition goes to human review', async () => {
  let {
    db,
    visit,
    editor,
    id,
    pay,
    at,
    edition,
    publish,
    respond,
    retrieve,
    discard,
  } = await setup()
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
  equal(work.zdr, true)
  equal(
    (await visit(at, { headers: { ...editor, 'x-yak-role': 'viewer' } }))
      .status,
    403,
  )
  ok(work.references.sheet)
  ok(work.references.swatch)
  equal(work.references.photos.length, 1)
  equal(work.conversation, [{ role: 'user', body: brief.idea }, {
    role: 'assistant',
    body: brief.answer,
  }])
  for (let file of [work.sheet, work.swatch]) {
    equal((await visit('/' + file)).status, 403)
    equal(await (await visit('/' + file, { headers: editor })).bytes(), png)
  }
  let photos = work.photos
  equal(photos, [at.slice(1) + '&photo=0'])
  let source = '/' + photos[0]
  equal((await visit(source)).status, 403)
  equal((await visit(at + '&photo=1', { headers: editor })).status, 403)
  equal(await (await visit(source, { headers: editor })).bytes(), png)
  equal((await discard()).status, 400)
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
  equal((await visit(source, { headers: editor })).status, 403)
  equal((await discard()).status, 200)
  equal((await retrieve()).status, 404)
  let approved = await read()
  equal(approved.photos, [])
  equal(approved.references, undefined)
  let [order] = await db.query<{ print_order: { document: string } }>(
    '.print_order',
  )
  equal(order.print_order.document, final)
  equal(await db.query('.print_submission'), [])
  let letters = await db.query<{ doc: { body: string } }>('.mail&.deliver&.doc')
  equal(letters.length, 4)
  ok(letters.every((l) => !l.doc.body.includes('Pip')))
  equal(await db.query('.attachment'), [])
  equal(
    letters.filter((l) => l.doc.body.includes('checkout?book=' + id)).length,
    2,
  )
})

test('a lost checkout reply is safe to retry, and a refund retires its photos', async () => {
  let {
    order,
    location,
    db,
    pay,
    refund,
    retrieve,
    discard,
    visit,
    at,
    editor,
  } = await setup()
  equal((await (await order()).json()).checkout, location)
  equal((await db.query('.print_checkout')).length, 1)
  let read = () => visit(at + '&photo=0', { headers: editor })
  equal((await read()).status, 403)
  await pay()
  equal((await read()).status, 200)
  await refund()
  equal((await read()).status, 403)
  equal((await discard()).status, 200)
  equal((await retrieve()).status, 404)
})
