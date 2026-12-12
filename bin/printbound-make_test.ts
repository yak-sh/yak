import { equal, ok, test, throws } from '@yaks/testing'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { providers } from '@yaks/openai/provider'
import { wrapSize } from '@yaks/print/illustration'
import { products } from '@yaks/print/products'
import {
  artwork,
  draw,
  edition,
  editorCommand,
  editorImage,
  local,
  manuscript,
  panels,
  picture,
  sheet,
} from './printbound-make.ts'
import { editorModel, type Reference, sources } from './printbound-model.ts'
import type { Calls } from './printbound-story.ts'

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
let size = wrapSize(products.hardcover, script.pages.length)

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

test('the paid editor sends the app command arguments and reads the worker’s answer', async () => {
  let id = mint()
  let brief = { photos: [], conversation: [{ role: 'user', body: 'A kite.' }] }
  let command = editorCommand((path, body) => {
    equal(path, 'api/command')
    equal(body, { name: 'custom_books', args: { id } })
    return Promise.resolve(Response.json({
      ok: true,
      value: { answer: JSON.stringify(brief) },
    }))
  })
  equal(await command('custom_books', { id }), brief)
})

test('the editor follows the blob alias to the generated artwork', async () => {
  let artifact = 'a'.repeat(64)
  let bytes = Uint8Array.of(8, 9)
  let send = (path: string, { redirect }: RequestInit) => {
    equal(path, 'api/blob/' + artifact)
    return Promise.resolve(
      redirect === 'follow' ? new Response(bytes) : new Response(null, {
        status: 302,
        headers: { location: path + '?version=1' },
      }),
    )
  }
  equal(await editorImage(send, artifact), bytes)
})

test('the editor cannot substitute a missing private original or chosen sheet', () => {
  throws(() =>
    sources(true, { photos: ['first', 'second'] }, {
      photos: [mint()],
    }), 'The book’s references are unavailable.')
  throws(() =>
    sources(true, { photos: [], sheet: 'chosen' }, {
      photos: [],
      sheet: mint(),
    }), 'The chosen references are incomplete.')
})

test('the paid writer and artist use the platform model with the chosen sheet and originals', async () => {
  let book = mint(), swatch = mint(), sheet = mint(), photo = mint()
  let order = {
    conversation: [{ role: 'user', body: 'Keep the striped coat.' }],
    photos: ['photo'],
    swatch: 'sample',
    sheet: 'second sheet',
  }
  let refs = sources(true, order, { photos: [photo], swatch, sheet })
  if (!refs.selected) throw Error('Missing the chosen sheet')
  let generated = mint()
  let kept: string[] = []
  let saved: Bundle[][] = []
  let settled = false
  let wait = () => {
    settled = true
    return Promise.resolve()
  }
  let db = {
    guarded: (rows: Bundle[]) => {
      saved.push(rows)
      settled = false
      return Promise.resolve(true)
    },
    query: <T>(q: string) => {
      if (q.startsWith('.entity.eid=')) {
        let state = settled ? 'settled' : 'running'
        return Promise.resolve(
          (saved.some(([row]) => q.includes(row.entity.eid))
            ? [{ session: { status: state } }]
            : []) as T[],
        )
      }
      ok(settled)
      let [transcript] = saved.at(-1)!
      ok(q.startsWith(`.entry.session=${transcript.entity.eid}&.output&`))
      return Promise.resolve(
        (q.includes('.attachment.artifact')
          ? [{ attachment: { artifact: generated } }]
          : [{ reasoning: {}, content: { body: 'Thinking about the book.' } }, {
            content: { body: JSON.stringify(script) },
          }]) as T[],
      )
    },
  }
  let keep = () => Promise.reject(Error('The original must stay in the app'))
  let written = await manuscript(
    editorModel(db, book, keep, undefined, wait),
    order,
    refs.photos,
    refs.selected,
  )
  equal(
    await manuscript(
      editorModel(db, book, keep, undefined, wait),
      order,
      refs.photos,
      refs.selected,
    ),
    written,
  )
  equal(saved.length, 1)
  let parsed = panels(JSON.parse(written), '/book')
  let artist = (id: string) =>
    Promise.resolve(
      id === '1' || id === 'wrap'
        ? editorModel(db, book, keep, (id) => {
          kept.push(id)
          return Promise.resolve()
        }, wait)
        : undefined,
    )
  await artwork('sheet', parsed, refs, artist)
  await artwork('draw', parsed, refs, artist)
  equal(
    saved.map((rows) =>
      rows.flatMap((row) =>
        row.attachment ? [(row.attachment as Comp).artifact] : []
      )
    ),
    [
      [sheet, photo],
      [swatch, sheet, photo],
      [swatch, sheet, photo],
    ],
  )
  let [writing, drawing, cover] = saved.map((rows) => rows.at(-1)!)
  equal(writing.using, {
    provider: 'openai',
    model: 'gpt-6.3-astra',
    zdr: true,
  })
  equal(drawing.using, {
    provider: 'openai',
    model: 'gpt-image-2.6-sunburst',
    zdr: true,
  })
  equal((drawing.sending as Comp).input, {
    size: '2784x2176',
    quality: 'max',
    output_format: 'png',
  })
  equal(cover.using, drawing.using)
  equal((cover.sending as Comp).input, {
    size,
    quality: 'max',
    output_format: 'png',
  })
  equal(kept, [generated, generated])
})

test('a photo conversation with expired originals still uses the private writer', async () => {
  let order = {
    conversation: [{ role: 'user', body: 'A kitten calls for a kite.' }],
    photos: [],
  }
  let refs = sources(true, order)
  let saved: Bundle[] = []
  let write = editorModel(
    {
      guarded: (rows: Bundle[]) => {
        saved = rows
        return Promise.resolve(true)
      },
      query: <T>(q: string) => {
        let result = q.startsWith('.entity.eid=')
          ? (saved.length ? [{ session: { status: 'settled' } }] : [])
          : [{ content: { body: JSON.stringify(script) } }]
        return Promise.resolve(result as T[])
      },
    },
    mint(),
    () => Promise.reject(Error('No artwork to upload')),
  )
  await manuscript(write, order, refs.photos, refs.selected)
  ok(saved.every((row) => !row.attachment))
  equal((saved.at(-1)?.using as Comp).zdr, true)
})

test('the sheet, scenes and whole wrap draw from the same originals', async () => {
  let style = sample('Style'), card = sample('Card')
  let photos = [sample('cat'), sample('den')]
  let saved: string[] = []
  let artist = (id: string): Calls<Reference> => ({ model, items, input }) => {
    let expected = id == 'sheet' ? [style, ...photos] : [style, card, ...photos]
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
    'wrap',
  ])
})

test('one print-quality pass from the two fixed references, resuming past completed images', async () => {
  let saved: string[] = []
  await draw(
    book,
    [sample('Style swatch'), sample('Character card')],
    (id) =>
      Promise.resolve(
        id === '1' ? undefined : local(
          providers({
            env: (name) => name === 'OPENAI_API_KEY' ? 'test' : undefined,
            key: () => Promise.resolve(undefined),
            refresh: () => Promise.resolve(undefined),
            fetch: async (url, init) => {
              let body = await new Request(url, init).formData()
              equal(String(url), 'https://api.openai.com/v1/images/edits')
              equal(
                ['model', 'quality', 'size', 'n'].map((key) => body.get(key)),
                [
                  'gpt-image-2.6-sunburst',
                  'max',
                  id == 'wrap' ? size : '2784x2176',
                  '1',
                ],
              )
              equal(body.getAll('image[]').length, 2)
              let prompt = String(body.get('prompt'))
              ok(!prompt.includes(page.source))
              if (id == 'wrap') {
                ok(prompt.includes(script.front.words))
                ok(prompt.includes(script.back))
                ok(prompt.includes(script.front.scene))
                ok(prompt.includes(script.cast.Nell))
              } else ok(prompt.includes(script.pages[Number(id) - 1].words))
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
      ),
  )
  equal(saved, [
    ...script.pages.map((_, i) => String(i + 1)).slice(1),
    'wrap',
  ])
  for (let item of book.series) {
    equal(
      item.page.referenced_image_paths,
      ['/book/swatch.png', '/book/card.png'],
    )
  }
})

test('prepare takes 32 full-bleed pages in reading order and one wrap', async () => {
  equal(
    await edition(book, (id, expected) => {
      equal(expected, id == 'wrap' ? size : '2784x2176')
      return Promise.resolve(id + '.jpg')
    }),
    {
      product: 'hardcover',
      title: script.front.words,
      images: script.pages.map((_, i) => i + 1 + '.jpg'),
      wrap: 'wrap.jpg',
    },
  )
  throws(() => panels({ ...script, pages: script.pages.slice(1) }, '/book'))
})
