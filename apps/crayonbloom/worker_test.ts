import { equal, test, throws } from '@yaks/testing'
import { discard } from './discard.ts'
import type { Book } from './model.ts'
import { memory } from '../printbound/storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }
import { fetchApp } from './worker.ts'

// The worker over a store in memory, asked as the book's owner.
let fixture = async () => {
  let { db, binding } = memory(manifest)
  let owner = crypto.randomUUID(),
    book = crypto.randomUUID(),
    page = crypto.randomUUID(),
    storybook = crypto.randomUUID(),
    glass = crypto.randomUUID()
  await db.apply([
    {
      entity: { eid: crypto.randomUUID() },
      coloring_runtime: { preview: false },
    },
    ...[[storybook, 'Classic storybook'], [glass, 'Stained glass']].map((
      [eid, name],
    ) => ({
      entity: { eid },
      doc: { title: name },
      coloring_style: { prompt_modifier: name },
    })),
    {
      entity: { eid: book },
      doc: { title: 'Cookie dragon', body: '' },
      coloring_book: {
        owner,
        prompt: 'A dragon who bakes cookies',
        age: '4-8',
        style: storybook,
        character: '',
        mode: 'story',
        personalization: '',
        dedication: '',
      },
      drawing: { prompt: 'The sheet', input: 'sheet', attempt: 0 },
    },
    {
      entity: { eid: page },
      coloring_page: {
        book,
        position: 1,
        prompt: 'Baking',
        caption: '',
        activity: '',
        seed: 1,
      },
    },
  ])
  let env = { APP: binding, STORE: binding, FILES: binding }
  let post = (
    action: string,
    body: Record<string, unknown> = {},
    person = owner,
  ) =>
    fetchApp(
      new Request('https://crayonbloom.test/studio/' + action, {
        method: 'POST',
        headers: { 'x-yak-person': person, 'x-yak-mount': '/' },
        body: JSON.stringify({ id: book, ...body }),
      }),
      env,
    )
  // What a row asks its drawing builders to draw.
  let drawing = async (id: string) =>
    (await db.query(`.entity.eid=${id}&?drawing`))[0]?.drawing as
      | { input: string; attempt: number; prompt: string }
      | undefined
  let answer = async (action: string, body: Record<string, unknown> = {}) =>
    await (await post(action, body)).json()
  let style = async (id: string) =>
    ((await db.query(`.entity.eid=${id}&?coloring_book`))[0]
      .coloring_book as { style: string }).style
  // The drawing workflow's first step, run as its call runs it.
  let briefed = async (id = book) => {
    let [row] = await db.query(`.entity.eid=${id}&?draw_ask`)
    let { id: ask } = row.draw_ask as { id: string }
    let response = await fetchApp(
      new Request('https://crayonbloom.test/studio/brief', {
        method: 'POST',
        headers: { 'x-yak-command-call': crypto.randomUUID() },
        body: JSON.stringify({ book: id, ask }),
      }),
      env,
    )
    equal(await response.json(), { asked: true })
  }
  return {
    db,
    app: binding,
    post,
    answer,
    drawing,
    briefed,
    style,
    book,
    page,
    storybook,
    glass,
  }
}

test('only a workflow step may brief the illustrator', async () => {
  let f = await fixture()
  equal((await f.post('brief', { book: f.book, ask: f.book })).status, 403)
})

test('redrawing a page asks for it as it says now', async () => {
  let f = await fixture()
  equal(await f.drawing(f.page), undefined)
  equal((await f.post('retry', { page: f.page })).status, 200)
  await f.briefed()
  equal(typeof (await f.drawing(f.page))?.input, 'string')
})

test('redrawing the character sheet asks for a new attempt', async () => {
  let f = await fixture()
  equal((await f.post('retry_character')).status, 200)
  equal((await f.drawing(f.book))?.attempt, 1)
})

test('an assistant sends the illustrator each scene and the parent the words alongside it', async () => {
  let f = await fixture()
  let story = [
    {
      caption: 'Hold on!',
      prompt:
        'At dawn on the pier, the kite lifts a startled crab by one claw.',
    },
    {
      caption: 'Off we go.',
      prompt: 'The crab waves down to the boats from the tail of the kite.',
    },
  ]
  let made = await f.answer('make', {
    id: undefined,
    title: 'The Kite Day',
    idea: 'A kite that wants to see the sea',
    story,
    style: 'stained glass',
  })
  equal(made.title, 'The Kite Day')
  await f.briefed(made.book)
  for (let [i, page] of story.entries()) {
    let { caption, prompt, page: id } = made.pages[i]
    equal({ caption, prompt }, page)
    let drawing = await f.drawing(id)
    equal(drawing?.prompt.includes(page.prompt), true)
    equal(drawing?.prompt.includes(page.caption), false)
  }
  let saved = await f.answer('book?id=' + made.book)
  equal(saved.book.doc.body, 'Hold on!\n\nOff we go.')
  await f.answer('outline', { id: made.book })
  equal(made.studio, 'https://crayonbloom.test/studio/book/' + made.book)
  equal(typeof (await f.drawing(made.book))?.input, 'string')
  let read = await f.answer('status', { id: made.book })
  equal(read.pages[1].prompt, story[1].prompt)
  equal(read.pages.map((p: { state: string }) => p.state), [
    'drawing',
    'drawing',
  ])
  let books = await f.answer('books')
  equal(books.map((b: { title: string }) => b.title).sort(), [
    'Cookie dragon',
    'The Kite Day',
  ])
})

test('the editor gets saved words and drawing progress without carrying builder prompts', async () => {
  let f = await fixture()
  await f.answer('draw')
  await f.briefed()
  let { book, pages: [page] } = await f.answer('book?id=' + f.book)
  equal(book.doc.title, 'Cookie dragon')
  equal(book.page_drawing, true)
  equal(page.coloring_page.prompt, 'Baking')
  equal(page.page_drawing, true)
  equal([book.drawing, page.drawing], [undefined, undefined])
  equal(typeof (await f.drawing(f.page))?.input, 'string')
  await f.answer('edit', { page: f.page, prompt: 'Mixing the dough' })
  let edited = await f.answer('book?id=' + f.book)
  equal(edited.pages[0].coloring_page.prompt, 'Mixing the dough')
  equal(edited.pages[0].page_drawing, undefined)
})

test('a style is named in words, and the house style stands in for one not known', async () => {
  let f = await fixture()
  let styled = async (style?: string) => {
    let { book } = await f.answer('make', {
      id: undefined,
      title: 'Kites',
      idea: 'Kites',
      story: [{ caption: 'A kite.', prompt: 'A kite drifting over the pier.' }],
      style,
    })
    return await f.style(book)
  }
  equal(await styled('Stained glass'), f.glass)
  equal(await styled('glass'), f.glass)
  equal(await styled('Cubist'), f.storybook)
  equal(await styled(), f.storybook)
})

test("a refusal reaches an assistant in the worker's own words", async () => {
  let f = await fixture()
  let refused = await f.answer('status', { id: crypto.randomUUID() })
  equal(refused, { error: { message: 'That saved book is not available.' } })
})

test('a deleted book leaves the shelf with its pages and approval', async () => {
  let f = await fixture()
  await f.db.apply([{
    entity: { eid: crypto.randomUUID() },
    print_approval: { book: f.book, revision: 'first' },
  }])
  equal((await f.post('delete')).status, 200)
  equal(await f.answer('books'), [])
  equal(await f.db.query('.coloring_page'), [])
  equal(await f.db.query('.print_approval'), [])
  equal((await f.post('status')).status, 403)
})

test("only the book's owner can delete it", async () => {
  let f = await fixture()
  equal((await f.post('delete', {}, crypto.randomUUID())).status, 403)
  equal((await f.db.query('.coloring_book')).length, 1)
})

test('a book stays until its print order is over', async () => {
  let f = await fixture()
  let [book] = await f.db.query<Book>(`.entity.eid=${f.book}&?coloring_book`)
  let remove = (status: string) =>
    discard(f.db, f.app, book, () => Promise.resolve({ status }))
  await throws(() => remove('in_production'), 'open print order')
  await throws(() => remove('payment_pending'), 'open print order')
  equal((await f.db.query('.coloring_book')).length, 1)
  await remove('Delivered')
  equal(await f.db.query('.coloring_book'), [])
})
