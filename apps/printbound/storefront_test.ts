import { equal, test } from '@yaks/testing'
import { broken } from '@yaks/tracker/report'
import { type Service } from './source.ts'
import { storefront } from './storefront.ts'
import { memory } from './storefront_fixture.ts'
import manifest from './storefront-vocab.json' with { type: 'json' }

let door = (service: Service) => {
  let { binding } = memory(manifest)
  let reports: ReturnType<typeof broken> = [], blob = 'e'.repeat(64)
  let APP = {
    fetch(path: string, init?: RequestInit) {
      let at = new URL(path, 'https://app.test')
      if (at.pathname === '/report') {
        reports.push(...broken(String(init?.body)))
        return Promise.resolve(new Response(null, { status: 204 }))
      }
      if (at.pathname === '/pay/artifacts') {
        return Promise.resolve(Response.json({ eid: blob }))
      }
      return binding.fetch(path, init)
    },
  }
  let via = crypto.randomUUID()
  let send = async (route: string, value: object | string) => {
    let request = new Request('https://printbound.test/studio/' + route, {
      method: 'POST',
      headers: { 'x-yak-via': via },
      body: typeof value === 'string' ? value : JSON.stringify(value),
    })
    return (await storefront(
      request,
      { APP, STORE: APP, FILES: APP },
      service,
    ))!
  }
  return { send, reports, blob }
}

let prepared = {
  id: crypto.randomUUID(),
  revision: 'a'.repeat(64),
  pages: [{ number: 1, role: 'interior', blob: 'b'.repeat(64) }],
}
let queued = { id: prepared.id, pending: true }
let calls: Parameters<Service>[] = []
let pdf = door((...args) => {
  calls.push(args)
  return Promise.resolve(args[0] === 'prepare' ? queued : prepared)
})

test('a title-only studio draft can recover from refusal by attaching a finished PDF', async () => {
  let title = 'A finished book'
  let saved = await (await pdf.send('save', { title })).json()
  let id = saved.entity.eid
  let refusal = await pdf.send('prepare', { id })
  equal(refusal.status, 422)
  equal(
    (await refusal.json()).error.includes('Upload your finished PDF'),
    true,
  )
  equal(calls.length, 0)
  equal(pdf.reports.map(({ request, message }) => [request, message]), [
    ['worker /studio/prepare', 'Studio preparation needs a PDF or text (422)'],
  ])

  equal(
    (await pdf.send(`upload?role=pdf&id=${id}&name=book.pdf`, '%PDF-1.7'))
      .status,
    200,
  )
  equal(await (await pdf.send('prepare', { id })).json(), queued)
  equal(calls[0][1], {
    title,
    pdf: pdf.blob,
    front: pdf.blob,
    frontPage: 1,
    lettered: true,
    product: 'hardcover',
  })
  equal(await (await pdf.send('preparation', { id })).json(), prepared)
  equal(pdf.reports.length, 1)
})

let composing = door((name) =>
  Promise.resolve(
    name === 'prepare' ? queued : {
      id: queued.id,
      pending: false,
      error: 'Use a sharper picture on page 2.',
    },
  )
)

test('a refusal discovered while polling keeps the customer’s reason and reaches the tracker', async () => {
  let saved = await (await composing.send('save', {
    title: 'An illustrated book',
    markdown: '# Hello',
  })).json()
  let id = saved.entity.eid
  await composing.send('prepare', { id })
  let refusal = await composing.send('preparation', { id })
  equal(refusal.status, 422)
  equal((await refusal.json()).error, 'Use a sharper picture on page 2.')
  equal(composing.reports.map(({ request, message }) => [request, message]), [
    [
      'worker /studio/preparation',
      'Studio composition refused a preparation (422)',
    ],
  ])
})
