import { equal, test } from '@yaks/testing'
import { routes } from './routes.ts'

let page = {
  entity: { eid: 'page' },
  document_page: {
    document: 'file',
    blob: 'b1',
    page: 1,
    location: 'Document',
    text: 'Lemon tart',
  },
}
let file = {
  entity: { eid: 'file' },
  attachment: { blob: 'b1', name: 'tart.html' },
}

test('a question is answered by the lent model, citing its pages', async () => {
  let asked = routes({
    graph: {
      get: (ids: string[]) =>
        [page, file].filter((b) => ids.includes(b.entity.eid)),
    } as never,
    who: () => null,
    matches: () => [{ entity: 'page' }],
  }, {
    // What a Chat Completions server says.
    answer: () =>
      Promise.resolve({
        choices: [{
          message: { content: '{"answer":"A tart.","citations":[1]}' },
        }],
      }),
  }).find((r) => r.path == '/api/documents/ask')!
  let res = await asked.handle(
    new Request('http://host/api/documents/ask', {
      method: 'POST',
      body: JSON.stringify({ words: 'what is it?' }),
    }),
  )
  equal(await res.json(), {
    answer: 'A tart.',
    citations: [{
      eid: 'page',
      document: {
        eid: 'file',
        name: 'tart.html',
        url: 'http://host/api/blob/b1',
      },
      page: 1,
      location: 'Document',
    }],
  })
})

test('a PDF page is drawn where a rasterizer is lent', async () => {
  let host = { graph: {} as never, who: () => null }
  equal(routes(host).some((r) => r.path == '/api/pdf'), false)
  let drawn = routes(host, {
    raster: { fetch: (req) => Promise.resolve(new Response(req.url)) },
  }).find((r) => r.path == '/api/pdf')!
  let res = await drawn.handle(
    new Request('http://host/api/pdf?page=2', { method: 'POST', body: 'pdf' }),
  )
  equal(await res.text(), 'https://raster/pdf?page=2')
})
