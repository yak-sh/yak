import { assertRejects } from '@std/assert'
import type { Model } from '@yaks/model'
import { ramVault } from '@yaks/secrets'
import { equal, ok, test, throws } from '@yaks/testing'
import { providers } from '@yaks/openai/provider'
import {
  artwork,
  draw,
  edition,
  manuscript,
  panels,
  photoKey,
  photoWriter,
  picture,
  references,
  sheet,
} from './printbound-make.ts'

let png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='
let sample = (label: string) =>
  picture(Uint8Array.from(atob(png), (c) => c.charCodeAt(0)), label)
let page = {
  scene: 'A mitten in the snow.',
  acting: { Nell: ['On tiptoes.', 'Looking down.'] },
  source: 'an-unsafe-draft.png',
}
let script = {
  cast: { Nell: 'One blue boot and one green boot.' },
  front: { ...page, words: 'Nell and Midge' },
  back: 'Falling snow.',
  pages: Array.from(
    { length: 32 },
    (_, i) => ({ ...page, words: 'Midge! ' + (i + 1) }),
  ),
}
let book = panels(script, '/book')

let checkBrief = async (idea: object, order = idea) => {
  let photo = sample('Photo 1')
  let text = await manuscript(
    ({ model, items }) => {
      equal(model, 'gpt-6.3-astra')
      equal(items.slice(1), [photo, {
        kind: 'user',
        text: JSON.stringify(idea),
      }])
      return Promise.resolve({
        id: 'book',
        model,
        items: [{ kind: 'assistant', text: JSON.stringify(script) }],
      })
    },
    { ...order, photos: ['private'], email: 'name@example.org' },
    [photo],
  )
  equal(panels(JSON.parse(text), '/book').title, script.front.words)
}

test('Astra receives the paid story idea and photos without contact details or private links', () =>
  checkBrief({
    recipient: 'Nell',
    idea: 'A lost mitten.',
    details: 'Her left hand is Midge.',
  }))

test('the paid writer gets the sample pages and revisions in order', async () => {
  let conversation = [
    { role: 'user', body: 'Nell calls her left hand Midge.' },
    { role: 'assistant', body: 'Page 2\nMidge!\nPicture: A blue mitten.' },
    { role: 'user', body: 'Keep the words but make the mitten red.' },
  ]
  await checkBrief({ conversation }, {
    conversation: conversation.map((line) => ({ ...line, id: 'private' })),
  })
})

test('the editor keeps photo conversations private after their originals expire', async () => {
  let vault = ramVault()
  let expired = { photos: [], zdr: true }
  let ordinary = (name: string) =>
    name === 'OPENAI_API_KEY' ? 'general' : undefined
  equal(await photoKey({ photos: [] }, vault, ordinary), undefined)
  for (
    let order of [expired, { photos: ['photo'] }, {
      photos: [],
      sheet: 'chosen',
    }]
  ) {
    await assertRejects(() => photoKey(order, vault, ordinary))
  }
  equal(
    await photoKey(
      expired,
      vault,
      (name) => name === 'OPENAI_ZDR_API_KEY' ? 'private' : 'general',
    ),
    'private',
  )
})

test('photo orders keep the writer on the private project without stored responses', async () => {
  let key = await photoKey(
    { photos: ['photo'] },
    ramVault(),
    (name) => name === 'OPENAI_ZDR_API_KEY' ? 'private' : 'general',
  )
  if (!key) throw Error('Missing the photo project key')
  let writer = photoWriter(key, (url, init) => {
    equal(String(url), 'https://api.openai.com/v1/responses')
    equal(new Headers(init?.headers).get('authorization'), 'Bearer private')
    let body = JSON.parse(String(init?.body))
    equal(body.store, false)
    ok(JSON.stringify(body.input).includes(png))
    let events = [
      {
        type: 'response.output_item.done',
        item: {
          type: 'message',
          content: [{ type: 'output_text', text: 'Story' }],
        },
      },
      {
        type: 'response.completed',
        response: { id: 'book', model: body.model, status: 'completed' },
      },
    ]
    return Promise.resolve(
      new Response(
        events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(
          '',
        ),
      ),
    )
  })
  equal(
    await manuscript(writer, { recipient: 'Nell', details: 'A mitten.' }, [
      sample('Photo 1'),
    ]),
    'Story',
  )
})

test('unavailable private photos stop drawing instead of falling back to a partial set', async () => {
  await assertRejects(
    () =>
      references({ photos: ['first', 'second'] }, (path) =>
        Promise.resolve(
          path === 'first'
            ? new Response(sample(path).bytes.slice())
            : new Response(null, { status: 403 }),
        )),
    Error,
    'Could not read Photo 2',
  )
})

test('the writer and final pages use the customer’s chosen revision and original photos', async () => {
  let order = {
    conversation: [{ role: 'user', body: 'Keep the striped coat.' }],
    photos: ['photo'],
    swatch: 'sample',
    sheet: 'second sheet',
  }
  let source = (path: string) =>
    new Uint8Array([...sample(path).bytes, path.length])
  let { selected, photos } = await references(
    order,
    (path) => Promise.resolve(new Response(source(path))),
  )
  if (!selected) throw Error('Missing the chosen sheet')
  let saved: Uint8Array[][] = []
  let render: Model = ({ model, items }) => {
    saved.push(
      items.filter((item) => item.kind == 'image').map((item) => item.bytes),
    )
    return Promise.resolve({
      id: 'page',
      model,
      items: [{ kind: 'assistant', text: JSON.stringify(script) }],
    })
  }
  let text = await manuscript(render, order, photos, selected)
  let chosen = panels(JSON.parse(text), '/book')
  let artist = (id: string) =>
    Promise.resolve(id === '1' || id === 'card' ? render : undefined)
  await artwork('sheet', chosen, { selected, photos }, artist)
  await artwork('draw', chosen, { selected, photos }, artist)
  equal(saved, [
    [order.sheet, ...order.photos].map(source),
    [order.swatch, order.sheet, ...order.photos].map(source),
  ])
  await assertRejects(
    () =>
      references(order, (path) =>
        Promise.resolve(
          path === order.sheet
            ? new Response(null, { status: 403 })
            : new Response(source(path)),
        )),
    Error,
    'Character card',
  )
})

test('the sheet, scenes and title draw from the same originals while the motif takes only the swatch', async () => {
  let style = sample('Style'), card = sample('Card')
  let { photos } = await references(
    { photos: ['cat', 'den'] },
    (path) => Promise.resolve(new Response(sample(path).bytes.slice())),
  )
  let saved: string[] = []
  let artist = (id: string): Model => ({ model, items, input }) => {
    let expected = id == 'back'
      ? [style]
      : id == 'sheet'
      ? [style, ...photos]
      : [style, card, ...photos]
    equal(items.slice(0, -1), expected)
    let prompt = items.at(-1)
    if (id == 'sheet') {
      ok(prompt?.kind === 'user' && prompt.text.includes(script.cast.Nell))
    }
    equal(input?.quality, 'max')
    saved.push(id)
    return Promise.resolve({ id, model, items: [] })
  }
  await sheet(book, style, photos, artist('sheet'))
  await draw(
    book,
    [style, card, ...photos],
    (id) => Promise.resolve(artist(id)),
  )
  equal(saved, [
    'sheet',
    ...script.pages.map((_, i) => String(i + 1)),
    'front',
    'back',
  ])
})

test('one print-quality pass from the two fixed references, resuming past completed images', async () => {
  let saved: string[] = []
  await draw(
    book,
    [sample('Style swatch'), sample('Character card')],
    (id) =>
      Promise.resolve(
        id === '1' ? undefined : providers({
          env: (name) => name === 'OPENAI_API_KEY' ? 'test' : undefined,
          key: () => Promise.resolve(undefined),
          refresh: () => Promise.resolve(undefined),
          fetch: (url, init) => {
            let body = JSON.parse(String(init?.body))
            equal(String(url), 'https://api.openai.com/v1/images/edits')
            equal([body.model, body.quality, body.size, body.n], [
              'gpt-image-2.6-sunburst',
              'max',
              '2784x2176',
              1,
            ])
            equal(body.images.length, id == 'back' ? 1 : 2)
            ok(!body.prompt.includes(page.source))
            if (id == 'front') ok(body.prompt.includes(script.front.words))
            else if (id == 'back') ok(body.prompt.includes(script.back))
            else ok(body.prompt.includes(script.pages[Number(id) - 1].words))
            return Promise.resolve(Response.json({
              data: [{ b64_json: png }],
              usage: { output_tokens: 42 },
            }))
          },
          store: (bytes, media_type) => {
            saved.push(id)
            return Promise.resolve({
              address: id,
              size: bytes.length,
              media_type,
            })
          },
        }).openai,
      ),
  )
  equal(saved, [
    ...script.pages.map((_, i) => String(i + 1)).slice(1),
    'front',
    'back',
  ])
  for (let item of book.series) {
    equal(
      item.page.referenced_image_paths,
      item.id == 'back'
        ? ['/book/swatch.png']
        : ['/book/swatch.png', '/book/card.png'],
    )
  }
})

test('prepare takes 32 full-bleed pages in reading order and both covers', async () => {
  equal(await edition(book, (id) => Promise.resolve(id + '.jpg')), {
    product: 'hardcover',
    title: script.front.words,
    images: script.pages.map((_, i) => i + 1 + '.jpg'),
    front: 'front.jpg',
    back: 'back.jpg',
  })
  throws(() => panels({ ...script, pages: script.pages.slice(1) }, '/book'))
})
