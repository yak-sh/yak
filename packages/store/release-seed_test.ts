import { equal, test, throws } from '@yaks/testing'
import type { App } from '@yaks/platform/directory-types'
import type { Bundle } from '@yaks/graph'
import type { Door } from '@yaks/durable-object/door'
import { applying, type Lent, seeding } from './release-seed.ts'
import { load } from './seed.ts'

test('a batch the store kept to apply later is pending, not written', async () => {
  let store = {
    consume: (_path: string, read: (r: Response) => unknown) =>
      Promise.resolve(read(new Response('kept', { status: 202 }))),
  } as unknown as Door
  await throws(() => applying(store, {})([], false), 'kept')
})

test('a refusal that says its bundle is not searched for, and names the row the caller sent', async () => {
  let app = { eid: 'app', slug: 'copy' } as App
  let row = (eid: string, comps: object) =>
    ({ entity: { eid }, ...comps }) as unknown as Bundle
  let asks = 0
  let store = {
    consume: (_path: string, read: (r: Response) => unknown) => {
      asks++
      return Promise.resolve(read(Response.json(
        { error: 'Denied', message: 'no', index: 1 },
        { status: 403 },
      )))
    },
  } as unknown as Door
  let rows = [
    row('lent', { step: { match: '.book' } }),
    row('first', { doc: { title: 'A' } }),
    row('second', { doc: { title: 'B' } }),
  ]
  let apply = seeding(
    (_homes, entities) => Promise.resolve([{ app, entities }]),
    app,
    [],
    { book: 'library' },
    store,
    {},
    'vocab.json',
  )
  await throws(
    () =>
      load(
        rows.map((bundle, index) => ({ file: 'seed.json', index, bundle })),
        apply,
      ),
    'seed.json[2] was refused: no',
  )
  equal(asks, 1)
})

test('a seed leaves out what runs over a word another app keeps', async () => {
  let app = { eid: 'app', slug: 'copy' } as App
  let wrote: Bundle[] = [], lent: Lent[] = []
  let store = {
    consume: (
      _path: string,
      read: (r: Response) => unknown,
      init: RequestInit,
    ) => {
      wrote.push(...JSON.parse(String(init.body)))
      return Promise.resolve(read(Response.json({ ok: true })))
    },
  } as unknown as Door
  let row = (eid: string, comps: object) =>
    ({ entity: { eid }, ...comps }) as unknown as Bundle
  let seed = seeding(
    (_homes, entities) => Promise.resolve([{ app, entities }]),
    app,
    [],
    { sheet: 'shop', book: 'library' },
    store,
    {},
    'vocab.json',
    undefined,
    (left) => lent.push(left),
  )
  await seed([
    row('draws', {
      builder: { query: '$t .doc; $s .sheet.of=$t, !sheet.old' },
    }),
    row('edge', { edge: { from: 'flow', to: 'lends' } }),
    row('lends', { step: { match: '$l .loan, !book' } }),
    row('flow', { workflow: {} }),
    row('own', { builder: { query: '$l .loan, loan.to=$to' } }),
    row('view', { board: { query: '.book' } }),
  ], false)
  equal(wrote.map((b) => b.entity.eid), ['flow', 'own', 'view'])
  equal(lent, [
    { home: 'library', eids: ['lends', 'edge'], words: ['book'], reads: true },
    { home: 'shop', eids: ['draws'], words: ['sheet'], reads: true },
  ])
})
