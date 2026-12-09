import { equal, test } from '@yaks/testing'
import { memory } from '../printbound/storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }
import { fetchApp } from './worker.ts'

// The worker over a store in memory, asked as the book's owner.
let fixture = async () => {
  let { db, binding } = memory({
    $defs: {
      ...manifest.$defs,
      tool: {
        component: true,
        type: 'object',
        properties: { name: { type: 'string' } },
      },
      call: {
        component: true,
        type: 'object',
        properties: { to: { type: 'string' }, args: { type: 'object' } },
      },
      wake: {
        component: true,
        type: 'object',
        properties: { at: { type: 'string' }, every: { type: 'string' } },
      },
    },
  })
  let owner = crypto.randomUUID(),
    book = crypto.randomUUID(),
    page = crypto.randomUUID(),
    step = crypto.randomUUID(),
    storybook = crypto.randomUUID(),
    glass = crypto.randomUUID()
  await db.apply([
    { entity: { eid: step }, tool: { name: 'coloring_step' } },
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
        style: crypto.randomUUID(),
        character: '',
        mode: 'story',
        personalization: '',
        dedication: '',
      },
      page_failed: { message: 'The character sheet was interrupted.' },
    },
    {
      entity: { eid: page },
      coloring_page: { book, position: 1, prompt: 'Baking', seed: 1 },
      page_failed: { message: 'This artwork attempt was interrupted.' },
    },
  ])
  let env = { APP: binding, STORE: binding, FILES: binding }
  let post = (action: string, body: Record<string, unknown> = {}) =>
    fetchApp(
      new Request('https://crayonbloom.test/studio/' + action, {
        method: 'POST',
        headers: { 'x-yak-person': owner, 'x-yak-mount': '/' },
        body: JSON.stringify({ id: book, ...body }),
      }),
      env,
    )
  let continuation = async (id = book) => {
    let [row] = await db.query(`.entity.eid=${id}&?call&?wake`)
    return (row?.call as { to?: string } | undefined)?.to
  }
  let answer = async (action: string, body: Record<string, unknown> = {}) =>
    await (await post(action, body)).json()
  let style = async (id: string) =>
    ((await db.query(`.entity.eid=${id}&?coloring_book`))[0]
      .coloring_book as { style: string }).style
  return { post, answer, continuation, style, page, step, storybook, glass }
}

test('redrawing a failed page draws it again', async () => {
  let f = await fixture()
  equal(await f.continuation(), undefined)
  equal((await f.post('retry', { page: f.page })).status, 200)
  equal(await f.continuation(), f.step)
})

test('redrawing a failed character sheet draws it again', async () => {
  let f = await fixture()
  equal((await f.post('retry_character')).status, 200)
  equal(await f.continuation(), f.step)
})

test('an assistant makes a whole book in one call: a page a paragraph, drawing at once', async () => {
  let f = await fixture()
  let made = await f.answer('make', {
    id: undefined,
    title: 'The Kite Day',
    idea: 'A kite that wants to see the sea',
    story: ['The kite tugs at its string.', 'The wind carries it to the sea.'],
    style: 'stained glass',
  })
  equal(made.title, 'The Kite Day')
  equal(made.pages.map((p: { caption: string }) => p.caption), [
    'The kite tugs at its string.',
    'The wind carries it to the sea.',
  ])
  equal(made.studio, 'https://crayonbloom.test/studio/book/' + made.book)
  equal(await f.continuation(made.book), f.step)
  let read = await f.answer('status', { id: made.book })
  equal(read.pages.map((p: { state: string }) => p.state), [
    'waiting to draw',
    'waiting to draw',
  ])
  let books = await f.answer('books')
  equal(books.map((b: { title: string }) => b.title).sort(), [
    'Cookie dragon',
    'The Kite Day',
  ])
})

test('a style is named in words, and the house style stands in for one not known', async () => {
  let f = await fixture()
  let styled = async (style?: string) => {
    let { book } = await f.answer('make', {
      id: undefined,
      title: 'Kites',
      idea: 'Kites',
      story: ['A kite.'],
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
