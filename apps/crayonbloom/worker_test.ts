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
    step = crypto.randomUUID()
  await db.apply([
    { entity: { eid: step }, tool: { name: 'coloring_step' } },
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
  let continuation = async () => {
    let [row] = await db.query(`.entity.eid=${book}&?call&?wake`)
    return (row?.call as { to?: string } | undefined)?.to
  }
  return { post, continuation, page, step }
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
