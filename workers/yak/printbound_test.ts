import { assert, assertEquals } from '@std/assert'
import { system } from '@yaks/fp'
import { test, until } from '@yaks/testing'
import { commands, parseTools } from '@yaks/tools/declared'
import { toolRow } from '@yaks/tools/result'
import printbound from '../../apps/printbound/worker.ts'
import manifest from '../../apps/printbound/vocab.json' with { type: 'json' }

let printboundPackage = Deno.readTextFileSync(
  new URL('../../apps/printbound/package.json', import.meta.url),
)
import { font } from '../../packages/print/font_fixture.ts'
import { preparedPlatform as platform } from './testing.ts'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, as, SECRET } from '../../packages/identity/testing.ts'
import { fetch as appFetch } from './apps.ts'
import { appStore } from './directory.ts'
import { declared } from './testing.ts'
import { stated } from './vocab.ts'
import { GRANT } from '@yaks/platform/routes'
import { SELF } from '@yaks/release/app-worker-shim'
import { sha256 } from '@yaks/graph/sha256'
import type { Env } from './env.ts'
import type { Preparation } from '../../packages/print/document.ts'

let answer = async <T = Record<string, unknown>>(
  response: Response,
): Promise<T> => {
  let text = await response.text()
  assert(response.ok, `${response.status}: ${text.slice(0, 500)}`)
  return JSON.parse(text || 'null') as T
}

let pixel =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='

// The shop with its customer's book prepared, built as the file loads: the
// case times what the buyer and the seller do with it.
let shop = async () => {
  // An order is looked at again on its wake, up to an hour later while it
  // prints (@yaks/print `cadence`), so a step moves the clock ahead past one.
  let ahead = 0
  let p = platform(SECRET, {
    CLOCK: {
      ...system,
      now: () => Date.now() + ahead,
      pause: () => Promise.resolve(),
    },
  })
  let step = async (ms = 0) => {
    ahead += ms
    await p.settled()
  }
  let { dir, space, app } = await seeded(p.env, 'private', p.dir)
  await dir.apply({
    entities: [{ entity: { eid: app.eid }, app: { worker: 'worker.js' } }],
  }, { ...ADA_OWNS, 'x-yak-kernel': '1' })
  app = (await dir.app(space, app.slug))!
  let customer = crypto.randomUUID(), other = crypto.randomUUID()
  await dir.apply({
    entities: [customer, other].map((eid) => ({ entity: { eid }, person: {} })),
  }, ADA_OWNS)
  let doc = stated(JSON.stringify(manifest), 'vocab.json', printboundPackage)
  let graph = appStore(p.env.STORE, space, app, p.env),
    tools = parseTools(manifest, [])
  let write = async (rows: unknown[]) =>
    answer(
      await graph('/apply', {
        method: 'POST',
        body: JSON.stringify(rows),
      }, { ...ADA_OWNS, 'x-yak-kernel': '1' }),
    )
  await answer(
    await graph('/vocab', {
      method: 'POST',
      // As a deploy states it: its words beside its platform
      // dependencies', @yaks/print's among them.
      body: JSON.stringify(doc),
    }, { 'x-yak-kernel': '1' }),
  )
  await answer(
    await graph(
      '/tools',
      { method: 'POST', body: JSON.stringify(tools) },
      ADA_OWNS,
    ),
  )
  await write(commands(tools).map(toolRow))
  await declared(p.env, space, app, { vocab: doc, tools })
  let cookies = new Map(
    await Promise.all(
      [ADA, customer, other].map(async (person) =>
        [person, await as(person)] as const
      ),
    ),
  )
  let ask = (path: string, person?: string, init: RequestInit = {}) =>
    appFetch(
      visit(`/${app.slug}/${path}`, {
        ...init,
        headers: {
          ...(person ? { cookie: cookies.get(person)! } : {}),
          ...init.headers,
        },
      }),
      p.env,
    )
  let post = <T = Record<string, unknown>>(
    path: string,
    value: unknown,
    person = customer,
  ) =>
    ask(path, person, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(value),
    }).then(answer<T>)
  let uploaded = await answer<{ eid: string }>(
    await ask(`api/pay/artifacts?buyer=${customer}`, ADA, {
      method: 'POST',
      headers: { 'content-type': 'font/ttf' },
      body: new Uint8Array(font),
    }),
  )
  await write([{
    entity: { eid: crypto.randomUUID() },
    print_service: {
      preview: true,
      product: 'text',
      margin: 0,
      contact: 'fixture@example.invalid',
      font: uploaded.eid,
    },
  }])
  let calls: number[] = [], renders = 0
  p.env.RASTER = {
    fetch: async (req: Request) => {
      let url = new URL(req.url)
      assertEquals([req.method, url.pathname, url.searchParams.get('render')], [
        'POST',
        '/pdf',
        '1',
      ])
      let page = Number(url.searchParams.get('page'))
      assert(Number.isInteger(page) && page >= 1 && page <= 32)
      let reader = req.body!.getReader()
      try {
        let { value } = await reader.read()
        assertEquals(new TextDecoder().decode(value?.subarray(0, 5)), '%PDF-')
      } finally {
        await reader.cancel()
      }
      renders++
      return Response.json({ image: pixel, color: false })
    },
  } as Env['RASTER']
  p.env.DISPATCH = {
    get: () => ({
      fetch: async (request: Request) => {
        let operations = 0
        let binding = (grant: string) => ({
          fetch: (path: string, init: RequestInit = {}) => {
            operations++
            return appFetch(
              visit(`/${app.slug}/api/${path.replace(/^\//, '')}`, {
                ...init,
                headers: { ...init.headers, [GRANT]: grant },
              }),
              p.env,
            )
          },
        })
        let headers = new Headers(request.headers)
        headers.delete(GRANT)
        headers.delete(SELF)
        try {
          return await printbound.fetch(new Request(request, { headers }), {
            APP: binding(request.headers.get(SELF)!),
            STORE: binding(request.headers.get(GRANT)!),
            FILES: {
              fetch: () =>
                Promise.resolve(new Response('Public storefront fixture')),
            },
          })
        } finally {
          calls.push(operations)
        }
      },
    }),
  } as Env['DISPATCH']
  let read = <T>(q: string) =>
    graph('/query?q=' + encodeURIComponent(q), {}, ADA_OWNS).then(answer<T[]>)
  let privacy = (await ask('privacy')).status
  let rows = (await ask('api/query?q=.doc', customer)).status
  let source = await post<{ entity: { eid: string } }>('studio/save', {
    title: 'ABC',
    author: 'DEF',
    markdown: '# ABC\n\nA complete book.',
  })
  let id = source.entity.eid
  let others = (await ask(`studio/book?id=${id}`, other)).status
  type Document = {
    id: string
    pending?: boolean
    revision?: string
    pages: { blob: string }[]
    interior: { blob: string; pages: number }
  }
  let document = await post<Document>('studio/prepare', { id })
  let begun = { pending: document.pending, revision: document.revision }
  // The first page is drawn through the app's worker. Drawing the other 32 is
  // packages/print/preparation_test.ts's, so the finished document is recorded
  // here from what this preparation made, and its next step finds it done.
  let state = await until(async () => {
    let [row] = await read<{ print_preparation: { state: Preparation } }>(
      `.entity.eid=${document.id}&.print_preparation`,
    )
    return row.print_preparation.state.pages.length
      ? row.print_preparation.state
      : null
  }, { timeout: 10_000 })
  let { specification, draft, interior, cover, pages: [page] } = state!
  await write([{
    entity: { eid: document.id },
    print_document: {
      manifest: {
        revision: sha256(JSON.stringify([interior, cover])),
        specification,
        title: draft.title,
        interior,
        cover,
        pages: Array.from({ length: 33 }, () => page),
      },
    },
  }])
  await step()
  document = await post<Document>('studio/preparation', { id })
  return {
    p,
    ask,
    post,
    read,
    step,
    customer,
    other,
    id,
    begun,
    document,
    statuses: { privacy, rows, others },
    renders,
    calls,
  }
}
let prepared = await shop()

test('a private PrintBound storefront prepares a book and fulfills only its buyer’s reviewed edition', async () => {
  await using _p = prepared.p
  let { ask, post, read, step, customer, other, id, begun, document } = prepared
  let { statuses, renders, calls } = prepared
  assertEquals(statuses, { privacy: 200, rows: 403, others: 403 })
  assertEquals(begun, { pending: true, revision: undefined })
  assertEquals(document.pending, false)
  assertEquals(document.interior.pages, 32)
  assertEquals(document.pages.length, 33)
  assert(renders >= 1 && renders < 33)
  assert(Math.max(...calls) <= 20)
  let preview = await ask(
    `studio/file?id=${id}&blob=${document.pages[0].blob}`,
    customer,
  )
  assertEquals(preview.status, 200)
  await preview.body?.cancel()
  assertEquals(
    (await ask(`api/pay/artifacts/${document.interior.blob}`, other)).status,
    404,
  )
  let quote = await post<{ document?: string; pending?: boolean }>(
    'studio/quote',
    {
      id,
      quantity: 1,
      address: {
        name: 'Ana',
        street1: '1 Sample St',
        city: 'Sample',
        state_code: 'NY',
        country_code: 'US',
        postcode: '10001',
        phone_number: '5555555555',
        email: 'ana@example.com',
      },
    },
  )
  assertEquals(quote.pending, true)
  for (let n = 0; quote.pending && n < 10; n++) {
    await step()
    quote = await post('studio/quoting', { id })
  }
  assertEquals(quote.document, document.id)
  let receipt = await post<{ id: string; status: string; checkout: string }>(
    'studio/purchase',
    { id, shipping: 'EXPRESS' },
  )
  assert(receipt.checkout)
  assertEquals(receipt.status, 'payment_pending')
  let status = receipt.status
  for (let n = 0; status != 'shipped' && n < 6; n++) {
    await step(3_600_000)
    ;({ status } = await post<{ status: string }>('studio/progress', { id }))
  }
  assertEquals(status, 'shipped')
  // The buyer hears of the shipment once, and the seller keeps a record.
  let letters = await read<{ doc?: { title: string } }>('.mail&?doc')
  let titled = (words: string) =>
    letters.filter((l) => l.doc?.title.includes(words)).length
  assertEquals([titled('is on its way'), titled('Shipped: ')], [1, 1])
  assertEquals(
    (await ask(`receipt?order=${receipt.id}`, customer)).status,
    200,
  )
  assertEquals((await ask(`receipt?order=${receipt.id}`, other)).status, 403)
})
