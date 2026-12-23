import { cleanup, equal, ok, test, throws } from '@yaks/testing'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { providers } from '@yaks/openai/provider'
import { inspectSpread, inspectWrap } from '@yaks/print/illustration'
import { png } from '@yaks/print/mockup'
import { pair, products, shown } from '@yaks/print/products'
import type { Spark } from '@yaks/print/spark'
import { sizeOf } from '@yaks/blob'
import { budget } from '@yaks/model/budget'
import { resolve } from '@std/path'
import {
  artwork,
  draw,
  edition,
  editorCommand,
  editorImage,
  editorSpark,
  faces,
  files,
  FULL,
  local,
  manuscript,
  MOCK,
  mockBook,
  panels,
  picture,
  proofing,
  sheet,
  TINY,
  world,
} from './printbound-make.ts'
import { editorModel, type Reference, sources } from './printbound-model.ts'
import type { Calls } from './printbound-story.ts'

let dot =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='
let sample = (label: string) =>
  picture(Uint8Array.from(atob(dot), (c) => c.charCodeAt(0)), label)
let page = {
  scene: 'Morning light. A mitten rests under the red gate.',
  acting: { Nell: ['On tiptoes.', 'Looking down.'] },
  source: 'an-unsafe-draft.png',
}
let script = {
  world:
    'A blue mitten with a white star. A red gate with a round brass latch.',
  cast: { Nell: 'One blue boot and one green boot.' },
  front: { ...page, words: 'Nell and Midge' },
  back: 'Falling snow.',
  pages: Array.from(
    { length: 32 },
    (_, i) => ({ ...page, words: 'Midge! ' + (i + 1) }),
  ),
}
// The cover's halves, small enough to join in a test.
let small = <T extends ReturnType<typeof panels>>(book: T): T => ({
  ...book,
  series: book.series.map((panel) =>
    panel.halves
      ? {
        ...panel,
        halves: {
          ...panel.halves,
          width: 340,
          height: 8,
          left: 300,
          right: 300,
          shared: 260,
        },
      }
      : panel
  ),
})
let half = picture(
  png({ width: 300, height: 8, data: new Uint8Array(300 * 8 * 4).fill(200) }),
  'half',
)
let book = small(panels(script, '/book'))
let { width, height } = pair(products.hardcover, shown(products.hardcover, 32))
let size = `${width}x${height}`
let workspace = async () => {
  let dir = await Deno.makeTempDir()
  cleanup(() => Deno.remove(dir, { recursive: true }))
  return dir
}
let verdict = (fix = ''): Calls<Reference> => ({ model }) =>
  Promise.resolve({
    id: 'review',
    model,
    items: [{ kind: 'assistant', text: JSON.stringify({ fix }) }],
  })
let artist =
  (render: (id: string) => Calls<Reference> | undefined) => (id: string) => {
    let model = render(id)
    return Promise.resolve(
      model && {
        paint: () => Promise.resolve(model),
        read: (_: number, part?: string) =>
          Promise.resolve(part ? half : sample(id)),
        keep: () => Promise.resolve(),
        accept: () => Promise.resolve(),
      },
    )
  }

let chosen = 'A child searches for a lost mitten.'
let spark: Spark = (args) => {
  if (args.chosen) {
    equal(args, { chosen })
    return Promise.resolve({ premise: chosen })
  }
  return Promise.resolve({ cues: 'A gust of wind.' })
}

let checkBrief = async (idea: object, order = idea) => {
  let turn = 0
  let photo = sample('Photo 1')
  let draft = await manuscript(
    ({ model, items }) => {
      equal(model, 'gpt-6.3-astra')
      equal(items.slice(1), [photo, {
        kind: 'user',
        text: JSON.stringify(idea),
      }])
      return Promise.resolve({
        id: 'book',
        model,
        items: [{
          kind: 'assistant',
          text: JSON.stringify(turn++ ? script : { chosen }),
        }],
      })
    },
    spark,
    { ...order, photos: ['private'], email: 'name@example.org' },
    [photo],
  )
  equal(panels(draft, '/book').title, script.front.words)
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

test('the editor reopens a paid manuscript with the same cues and choice', async () => {
  let folder = await workspace(), id = mint()
  let calls = 0
  let start = () =>
    editorSpark(folder, id, (name, args) => {
      equal(name, 'spark')
      calls++
      return spark(args)
    })
  let first = start(), again = start()
  equal(await first({}), await again({}))
  equal(await first({ chosen }), await again({ chosen }))
  equal(calls, 2)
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
  let generated = mint(), places = mint(), candidate = mint()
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
      if (q.endsWith('&.cost')) {
        return Promise.resolve([{ cost: { dollars: .45 } }] as T[])
      }
      let turn = saved.findIndex(([row]) =>
        q.startsWith(`.entry.session=${row.entity.eid}&.output&`)
      )
      ok(turn >= 0)
      return Promise.resolve(
        (q.includes('.attachment.artifact')
          ? [{ attachment: { artifact: generated } }]
          : [{ reasoning: {}, content: { body: 'Thinking about the book.' } }, {
            content: {
              body: JSON.stringify([{ chosen }, script][turn] ?? { fix: '' }),
            },
          }]) as T[],
      )
    },
  }
  let keep = () => Promise.reject(Error('The original must stay in the app'))
  let written = await manuscript(
    editorModel(db, book, keep, undefined, wait),
    spark,
    order,
    refs.photos,
    refs.selected,
  )
  equal(
    await manuscript(
      editorModel(db, book, keep, undefined, wait),
      spark,
      order,
      refs.photos,
      refs.selected,
    ),
    written,
  )
  equal(saved.length, 2)
  let asked = editorModel(db, book, keep, undefined, wait)
  let spent = budget({ dollars: 1, say: () => {} })
  await manuscript(spent(asked), spark, order, refs.photos, refs.selected)
  equal(spent.spent?.() ?? 0, .9)
  let folder = await workspace()
  let parsed = panels(written, folder)
  let page = small({
    ...parsed,
    series: parsed.series.filter(({ id }) => id == '1' || id == 'wrap'),
  })
  let model = (output?: string) =>
    editorModel(
      db,
      book,
      ({ label }) =>
        Promise.resolve(label == 'Places and objects' ? places : candidate),
      output
        ? async (id) => {
          kept.push(id)
          let art = /(first|second)\.png$/.test(output) ? half : sample('Art')
          await Deno.writeFile(output, art.bytes, { createNew: true })
        }
        : undefined,
      wait,
    )
  await artwork('sheet', page, refs, folder, model)
  await artwork('draw', page, refs, folder, model)
  await artwork('draw', page, refs, folder, model)
  equal(
    saved.map((rows) =>
      rows.flatMap((row) =>
        row.attachment ? [(row.attachment as Comp).artifact] : []
      )
    ),
    [
      [sheet, photo],
      [sheet, photo],
      [swatch, sheet, photo],
      [swatch, sheet, places, photo],
      [swatch, sheet, places, photo, candidate],
      [swatch, sheet, places, photo],
      [candidate, places],
      [swatch, sheet, places, photo, candidate],
    ],
  )
  let [ideas, writing, reference, drawing, review, cover, back, coverReview] =
    saved
      .map((
        rows,
      ) => rows.at(-1)!)
  equal(writing.using, {
    provider: 'openai',
    model: 'gpt-6.3-astra',
    zdr: true,
  })
  equal(ideas.using, writing.using)
  equal(drawing.using, {
    provider: 'openai',
    model: 'gpt-image-2.6-sunburst',
    zdr: true,
  })
  equal(reference.using, drawing.using)
  equal(review.using, writing.using)
  equal((drawing.sending as Comp).input, {
    size: '2784x2176',
    quality: 'max',
    output_format: 'png',
  })
  equal(cover.using, drawing.using)
  equal(coverReview.using, review.using)
  equal(back.using, drawing.using)
  equal(
    [cover, back].map((row) => (row.sending as Comp).input),
    ['3808x2176', '2768x2176'].map((size) => ({
      size,
      quality: 'max',
      output_format: 'png',
    })),
  )
  equal(kept, Array(4).fill(generated))
})

test('a photo conversation with expired originals still uses the private writer', async () => {
  let order = {
    conversation: [{ role: 'user', body: 'A kitten calls for a kite.' }],
    photos: [],
  }
  let refs = sources(true, order)
  let saved: Bundle[] = [], turn = 0
  let write = editorModel(
    {
      guarded: (rows: Bundle[]) => {
        saved = rows
        return Promise.resolve(true)
      },
      query: <T>(q: string) => {
        let result = q.startsWith('.entity.eid=')
          ? (saved.length && q.includes(saved[0].entity.eid)
            ? [{ session: { status: 'settled' } }]
            : [])
          : [{
            content: { body: JSON.stringify(turn++ ? script : { chosen }) },
          }]
        return Promise.resolve(result as T[])
      },
    },
    mint(),
    () => Promise.reject(Error('No artwork to upload')),
  )
  await manuscript(write, spark, order, refs.photos, refs.selected)
  ok(saved.every((row) => !row.attachment))
  equal((saved.at(-1)?.using as Comp).zdr, true)
})

test('the sheets, scenes and whole wrap draw from the same originals', async () => {
  let style = sample('Style'), card = sample('Card'), places = sample('World')
  let portraits = sample('Portraits')
  let photos = [sample('cat'), sample('den')]
  let saved: string[] = []
  let paint = (id: string): Calls<Reference> => ({ model, items, input }) => {
    let cast = id == 'faces' || id == 'sheet'
    let expected = id == 'faces'
      ? [style, ...photos]
      : id == 'sheet'
      ? [style, portraits, ...photos]
      : id == 'world'
      ? [style, card, ...photos]
      : [style, card, places, ...photos]
    let prompt = items.at(-1)
    if (saved.includes('wrap')) {
      equal(items.length, 3)
      equal(items[1], places)
      saved.push('back')
      return Promise.resolve({ id, model, items: [] })
    }
    equal(items.slice(0, -1), expected)
    if (cast) {
      ok(prompt?.kind === 'user' && prompt.text.includes(script.cast.Nell))
    }
    if (!cast) {
      ok(prompt?.kind === 'user' && prompt.text.includes(script.world))
    }
    equal(input?.quality, 'max')
    saved.push(id)
    return Promise.resolve({ id, model, items: [] })
  }
  await faces(book, style, photos, paint('faces'))
  await sheet(book, style, portraits, photos, paint('sheet'))
  await world(book, [style, card, ...photos], paint('world'))
  await draw(
    book,
    [style, card, places, ...photos],
    artist(paint),
    verdict(),
  )
  equal(saved, [
    'faces',
    'sheet',
    'world',
    ...script.pages.map((_, i) => String(i + 1)),
    'wrap',
    'back',
  ])
})

test('one print-quality pass from the fixed references, resuming past completed images', async () => {
  let saved: string[] = []
  await draw(
    book,
    [sample('Style swatch'), sample('Character card'), sample('Places')],
    artist((id) =>
      id === '1' ? undefined : local(
        providers({
          env: (name) => name === 'OPENAI_API_KEY' ? 'test' : undefined,
          key: () => Promise.resolve(undefined),
          refresh: () => Promise.resolve(undefined),
          fetch: async (url, init) => {
            let body = await new Request(url, init).formData()
            equal(String(url), 'https://api.openai.com/v1/images/edits')
            let back = saved.includes('wrap')
            equal(
              ['model', 'quality', 'size', 'n'].map((key) => body.get(key)),
              [
                'gpt-image-2.6-sunburst',
                'max',
                back ? '2768x2176' : id == 'wrap' ? '3808x2176' : '2784x2176',
                '1',
              ],
            )
            equal(body.getAll('image[]').length, back ? 2 : 3)
            let prompt = String(body.get('prompt'))
            ok(!prompt.includes(page.source))
            if (back) ok(prompt.includes(script.back))
            else if (id == 'wrap') {
              ok(prompt.includes(script.front.words))
              ok(prompt.includes(script.back))
              ok(prompt.includes(script.front.scene))
              ok(prompt.includes(script.cast.Nell))
            } else ok(prompt.includes(script.pages[Number(id) - 1].words))
            return Promise.resolve(Response.json({
              data: [{ b64_json: dot }],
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
      )
    ),
    verdict(),
  )
  equal(saved, [
    ...script.pages.map((_, i) => String(i + 1)).slice(1),
    'wrap',
    'wrap',
  ])
  for (let item of book.series) {
    equal(
      item.page.referenced_image_paths,
      ['/book/swatch.png', '/book/card.png', '/book/world.png'],
    )
  }
})

test('a drifted scene gets a fresh full-quality drawing from its originals, then a second review', async () => {
  let first = { ...book, series: book.series.slice(0, 1) }
  let fix = 'Bring back the morning light and the star on the mitten.'
  let style = sample('Style'), cast = sample('Cast'), world = sample('Places')
  let prompts: string[] = [], accepted: number[] = [], checked: number[] = []
  let paint: Calls<Reference> = ({ items, input, model }) => {
    equal(items.slice(0, -1), [style, cast, world])
    equal(input?.quality, 'max')
    let prompt = items.at(-1)
    if (prompt?.kind !== 'user') throw Error('Missing brief')
    prompts.push(prompt.text)
    return Promise.resolve({ id: 'art', model, items: [] })
  }
  let inspect: Calls<Reference> = (req) => {
    let n = checked.length + 1
    equal(req.items.slice(0, -1), [style, cast, world, sample('Page ' + n)])
    let prompt = req.items.at(-1)
    ok(
      prompt?.kind == 'user' && prompt.text.includes(script.world) &&
        prompt.text.includes(page.scene),
    )
    checked.push(n)
    return verdict(n == 1 ? fix : '')(req)
  }
  await draw(first, [style, cast, world], () =>
    Promise.resolve({
      paint: () => Promise.resolve(paint),
      read: (n) => Promise.resolve(sample('Page ' + n)),
      keep: () => Promise.resolve(),
      accept: (n) => {
        accepted.push(n)
        return Promise.resolve()
      },
    }), inspect)
  equal(checked, [1, 2])
  equal(accepted, [2])
  equal(prompts.length, 2)
  ok(!prompts[0].includes(fix))
  ok(prompts[1].includes(fix) && prompts[1].includes(prompts[0]))
})

test('the cover is reviewed with its cuts marked and the pages without', async () => {
  let seen: [string, string][] = []
  let check: Calls<Reference> = (req) => {
    let last = req.items.at(-2)!, text = req.items.at(-1)!
    seen.push([
      last.kind == 'image' ? last.label : '',
      'text' in text ? text.text : '',
    ])
    return verdict()(req)
  }
  let cover = { ...book, series: [book.series[0], book.series.at(-1)!] }
  await draw(
    cover,
    [sample('Style'), sample('Cast'), sample('Places')],
    artist(() => verdict()),
    check,
  )
  equal(seen.map(([label]) => label), [
    '1',
    'Finished cover, marked where it is cut',
  ])
  ok(!seen[0][1].includes(inspectWrap) && seen[1][1].includes(inspectWrap))
})

test('an interrupted review keeps the candidate and repeated drift stays out of originals', async () => {
  let folder = await workspace()
  let first = { ...book, series: book.series.slice(0, 1) }
  let painted = 0
  let render = files(folder, (output) => async ({ model }) => {
    painted++
    await Deno.writeFile(output, sample('Page').bytes, { createNew: true })
    return { id: 'art', model, items: [] }
  })
  let run = (check: Calls<Reference>) =>
    draw(
      first,
      [
        sample('Style'),
        sample('Cast'),
        sample('Places'),
      ],
      render,
      check,
    )
  await throws(() =>
    run(({ model }) =>
      Promise.resolve({
        id: 'review',
        model,
        items: [],
      })
    ), /Incomplete/)
  equal(painted, 1)
  await throws(() => run(verdict('Restore the missing star.')), /panel 1.*star/)
  equal(painted, 2)
  await throws(() => Deno.stat(folder + '/originals/1.png'))
  await Deno.copyFile(folder + '/drafts/1-2.png', folder + '/originals/1.png')
  await run(verdict('Restore the missing star.'))
  equal(painted, 2)
  for (let n of [1, 2]) ok(await Deno.stat(folder + '/drafts/1-' + n + '.png'))
})

test('an older manuscript gets a reference from its scenes without rewriting the story', async () => {
  let folder = await workspace()
  let saved = panels({ ...script, world: undefined }, folder)
  equal(
    await edition(saved, (id) => Promise.resolve(id)),
    await edition(book, (id) => Promise.resolve(id)),
  )
  let prompts: string[] = []
  let make = (output?: string): Calls<Reference> => async (req) => {
    if (!output) return verdict()(req)
    let prompt = req.items.at(-1)
    if (prompt?.kind != 'user') throw Error('Missing brief')
    prompts.push(prompt.text)
    await Deno.writeFile(output, sample('Art').bytes)
    return { id: 'drawing', model: req.model, items: [] }
  }
  await artwork(
    'draw',
    { ...saved, series: saved.series.slice(0, 1) },
    { selected: [sample('Style'), sample('Cast')], photos: [] },
    folder,
    make,
  )
  equal(prompts.length, 2)
  ok(prompts[0].includes(page.scene))
  ok(prompts[1].includes(script.pages[0].words))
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

test('a sample draws its whole book tiny or a few panels in full', async () => {
  equal(proofing([]), TINY)
  equal(proofing(['wrap', '1', '2']), FULL)
  await throws(() => proofing(['1', '2', '3', '4']), 'at most 3 panels')
})

test('the mock draws a whole book into mock/ for nothing', async () => {
  let folder = await workspace()
  let parsed = panels(script, folder)
  let one = { ...parsed, series: parsed.series.filter(({ id }) => id == '1') }
  let said: string[] = []
  let held = budget({ dollars: 0.01, say: (line) => said.push(line) })
  await artwork(
    'draw',
    one,
    { selected: [sample('Style'), sample('Cast')], photos: [] },
    folder,
    mockBook,
    MOCK,
    held,
  )
  let drawn = await Deno.readFile(resolve(folder, 'mock/originals/1.png'))
  equal(sizeOf(drawn), { w: 2784, h: 2176 })
  equal(said, [
    'gpt-image-2.6-sunburst: $0.00 (budget $0.00 of $0.01)',
    'gpt-image-2.6-sunburst: $0.00 (budget $0.00 of $0.01)',
  ])
})

test('a spread is drawn as two halves, reviewed at its fold and prepared as one picture', async () => {
  let pages = script.pages.map((p, i) =>
    i == 7
      ? { ...p, spread: true }
      : i == 8
      ? { ...p, words: 'Found!', acting: {} }
      : p
  )
  let spread = small(panels({ ...script, pages }, '/book'))
  let only = { ...spread, series: spread.series.filter(({ id }) => id == '8') }
  let style = sample('Style'), cast = sample('Cast'), world = sample('Places')
  let photo = sample('Photo')
  let given: string[][] = [], text = ''
  let named = (items: readonly object[]) =>
    items.flatMap((i) => 'label' in i ? [String(i.label)] : [])
  await draw(only, [style, cast, world, photo], () =>
    Promise.resolve({
      paint: () =>
        Promise.resolve<Calls<Reference>>((req) => {
          given.push(named(req.items))
          return verdict()(req)
        }),
      read: () => Promise.resolve(half),
      keep: () => Promise.resolve(),
      accept: () => Promise.resolve(),
    }), (req) => {
    given.push(named(req.items))
    let last = req.items.at(-1)!
    text = 'text' in last ? String(last.text) : ''
    return verdict()(req)
  })
  equal(given, [
    ['Style', 'Cast', 'Places', 'Photo'],
    ['Unfinished picture', 'Cast', 'Places', 'Photo'],
    [
      'Style',
      'Cast',
      'Places',
      'Photo',
      'Finished spread, marked at its fold',
    ],
  ])
  ok(text.includes(inspectSpread) && text.includes('Found!'))
  let made = await edition(spread, (id) => Promise.resolve(id))
  equal(made.images.length, 31)
  equal(made.images.slice(6, 9), ['7', '8', '10'])
  equal(made.spreads, [8])
})
