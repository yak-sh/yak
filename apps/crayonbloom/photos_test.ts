import { equal, test } from '@yaks/testing'
import { uploading } from '@yaks/blob/browser'
import { referenceProbe } from '@yaks/platform/reference-probe'
import { readPhoto } from '@yaks/print/photos'
import { encode } from 'fast-png'
import { parseHTML } from 'linkedom'
import { memory } from '../printbound/storefront_fixture.ts'
import { APPROVE } from './approve.ts'
import manifest from './vocab.json' with { type: 'json' }
import { fetchApp } from './worker.ts'

let fixture = (ready = true) => {
  let { db, binding } = memory({
    $defs: {
      ...manifest.$defs,
      decided: {
        component: true,
        type: 'object',
        properties: { choice: { type: 'string' } },
      },
    },
  })
  let files = referenceProbe('studio', ready)
  let app = {
    fetch: (path: string, init?: RequestInit) =>
      path.startsWith('/pay/references/')
        ? files.fetch(path, init)
        : binding.fetch(path, init),
  }
  let person = crypto.randomUUID(), draft = crypto.randomUUID()
  let request = (path: string, init: RequestInit = {}, as = person) => {
    let headers = new Headers(init.headers)
    headers.set('x-yak-person', as)
    headers.set('origin', 'https://studio.test')
    if (init.body instanceof Blob) {
      headers.set('content-length', String(init.body.size))
    }
    return fetchApp(
      new Request('https://studio.test/' + path, { ...init, headers }),
      { APP: app, STORE: binding, FILES: binding },
    )
  }
  let post = (name: string, value: unknown, as = person) =>
    request(
      'studio/' + name,
      { method: 'POST', body: JSON.stringify(value) },
      as,
    )
  return { db, app, request, post, draft }
}

test('a photo can start a coloring book from home without typing an idea', async () => {
  for (let ready of [true, false]) {
    let { request } = fixture(ready)
    let { document } = parseHTML(await (await request('')).text())
    let form = document.querySelector('#start')!
    equal(form.getAttribute('action'), ready ? '/studio/new' : '/studio')
    equal(form.querySelector('textarea')!.hasAttribute('required'), !ready)
    equal(/photo/i.test(form.textContent!), ready)
  }
})

test('without a private image connection the studio offers no photo uploads', async () => {
  let { request, draft } = fixture(false)
  equal((await (await request('studio/settings')).json()).photos, false)
  equal((await request('photos/' + draft + '/scope')).status, 503)
})

test('a saved book claims only approved uploads and deletes the originals on approval', async () => {
  let { request, app, db, draft, post } = fixture()
  let id = (await (await post('save', {
    style: crypto.randomUUID(),
    prompt: 'A cat catches a kite.',
  })).json()).entity.eid
  let root = 'photos/' + draft + '/'
  let { group } = await (await request(root + 'scope')).json()
  let send = uploading(async (path, init) => {
    let headers = new Headers(init.headers)
    headers.set('x-photo-group', group)
    headers.set('x-photo-consent', 'yes')
    let response = await request(root + path, { ...init, headers })
    equal(response.status, 200)
    return response.json()
  })
  let png = encode({
    data: new Uint8Array([0, 255, 0]),
    width: 1,
    height: 1,
    channels: 3,
    depth: 8,
  })
  let { attachment } = await send(
    new Blob([new Uint8Array(png)], { type: 'image/png' }),
    { parts: true },
  )
  let references = { draft, photos: [attachment], consent: true }
  equal(
    (await post('photos', {
      id,
      references: { ...references, consent: false },
    })).status,
    422,
  )
  equal(
    (await post('photos', { id, references }, crypto.randomUUID())).status,
    403,
  )
  for (let _ of [1, 2]) {
    let book = await (await post('photos', { id, references })).json()
    equal(book.photos, { count: 1 })
    equal(book.book_photos, undefined)
  }
  equal((await readPhoto(app, group, attachment)).status, 200)
  let revision = crypto.randomUUID(), decision = crypto.randomUUID()
  await db.apply([{
    entity: { eid: id },
    book_print_review: { revision, document: { id: revision } },
  }, {
    entity: { eid: decision },
    print_approval: { book: id, revision },
    built: { current: true },
  }])
  equal((await post('approve', { id, decision, choice: APPROVE })).status, 200)
  equal((await readPhoto(app, group, attachment)).status, 404)
  let data = await (await request('studio/book?id=' + id)).json()
  equal(data.book.photos, { count: 0 })
  equal(data.book.approval.choice, APPROVE)
})
