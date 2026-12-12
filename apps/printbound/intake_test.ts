import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import worker from './worker.ts'
import { memory, released } from './storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }

let base = 'https://checks.yaks.app/book/'
let brief = {
  recipient: 'Nell',
  details: 'She calls her grandpa Pops.',
  idea: 'A lost mitten.',
  email: 'parent@example.org',
}
type Placed = {
  entity: { eid: string }
  custom_book: { brief: typeof brief & { photos: string[] } }
  print_checkout: { subtotal: number }
}
let form = (fields: Record<string, string> = {}) => {
  let data = new FormData()
  for (let [name, value] of Object.entries({ ...brief, ...fields })) {
    data.set(name, value)
  }
  return data
}

let visit = async () => {
  let { db, binding } = memory(manifest)
  let via = crypto.randomUUID(), app = crypto.randomUUID()
  await db.apply([{
    entity: { eid: crypto.randomUUID() },
    print_service: {
      sandbox: true,
      margin: 2000,
      contact: 'hello@printbound.net',
    },
  }])
  let saved: string[] = [], blob = 'b'.repeat(64)
  let APP = {
    fetch: (path: string, init?: RequestInit) => {
      if (!path.startsWith('/pay/artifacts?')) return binding.fetch(path, init)
      equal(new URL(path, base).searchParams.get('via'), via)
      saved.push(new Headers(init?.headers).get('content-type')!)
      return Promise.resolve(Response.json({ eid: blob }))
    },
  }
  let ask = async (body?: FormData, origin = new URL(base).origin) =>
    ok(
      await worker.fetch(
        new Request(base + 'make-your-book', {
          method: body ? 'POST' : 'GET',
          headers: {
            'x-yak-app': 'book',
            'x-yak-app-eid': app,
            'x-yak-via': via,
            origin,
          },
          body,
        }),
        { APP, STORE: binding, FILES: released },
      ),
    )
  return { ask, db, saved, blob }
}

test('a guest can order a custom book from words at the advertised price', async () => {
  let { ask, db, saved } = await visit()
  let doc = parseHTML(await (await ask()).text()).document
  let sheet = doc.querySelector('form')!
  equal(sheet.getAttribute('action'), base + 'make-your-book')
  equal(sheet.getAttribute('enctype'), 'multipart/form-data')
  let data = new FormData()
  for (let [name, value] of Object.entries(brief)) {
    let input = sheet.querySelector<HTMLInputElement>(`[name="${name}"]`)!
    input.value = value
    data.append(input.name, input.value)
  }
  data.append('subtotal', '1')
  let sent = await ask(data)
  equal(sent.status, 303)
  let [order] = await db.query<Placed>('.custom_book&.print_checkout')
  equal(
    sent.headers.get('location'),
    base + 'checkout?book=' + order.entity.eid,
  )
  equal(order.custom_book.brief, { ...brief, photos: [] })
  equal(order.print_checkout.subtotal, 9900)
  ok(
    doc.querySelector('main')!.textContent!.includes(
      '$' + order.print_checkout.subtotal / 100,
    ),
  )
  equal(saved, [])
})

test('a photo can supply the idea, kept for the visitor as a private artifact', async () => {
  let { ask, db, saved, blob } = await visit()
  let data = form({ idea: '' })
  let png = Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    ),
    (c) => c.charCodeAt(0),
  )
  data.append('photos', new File([png], 'photo.jpg', { type: 'image/jpeg' }))
  equal((await ask(data)).status, 422)
  equal(saved, [])
  data.set('consent', 'yes')
  let sent = await ask(data)
  equal(sent.status, 303)
  equal(saved, ['image/png'])
  let [order] = await db.query<Placed>('.custom_book&.print_checkout')
  equal(order.custom_book.brief.photos, [blob])
})

test('a refused form keeps the words, saves no photos and opens no checkout', async () => {
  let { ask, db, saved, blob } = await visit()
  equal((await ask(form(), 'https://other.example')).status, 403)
  for (
    let input of [
      form({ details: '' }),
      form({ idea: '' }),
      form({ photos: blob }),
      form({ email: 'no email' }),
    ]
  ) {
    equal((await ask(input)).status, 422)
  }
  let data = form({ consent: 'yes' })
  data.append('photos', new File(['bad'], 'a.jpg', { type: 'image/jpeg' }))
  let response = await ask(data)
  equal(response.status, 422)
  equal(response.headers.get('cache-control'), 'private, no-store')
  let page = parseHTML(await response.text()).document
  equal(
    page.querySelector<HTMLTextAreaElement>('[name=idea]')!.value,
    brief.idea,
  )
  equal(saved, [])
  equal(await db.query('.print_checkout'), [])
})
