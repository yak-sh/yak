// `.order=queue`: hand-ranked work first, then priority, blocking and age.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { loadVocab, type PropSchema } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { extend } from './queue.ts'

let at: PropSchema = { type: 'string', format: 'date-time' }
let comp = (properties: Record<string, PropSchema>): PropSchema => ({
  component: true,
  type: 'object',
  properties,
})
let vocab = loadVocab({
  $defs: {
    doc: comp({ title: { type: 'string' } }),
    created: comp({ at }),
    completed: comp({ at }),
    cancelled: comp({ at }),
    filed: comp({ priority: { type: 'number' }, rank: { type: 'number' } }),
    edge: comp({
      from: { type: 'string', ref: 'entity' },
      to: { type: 'string', ref: 'entity' },
    }),
    requires: comp({}),
  },
})

let day = (d: number) => new Date(Date.UTC(2026, 11, d)).toISOString()

test('.order=queue: ranked first, then priority, blocking work, oldest', () => {
  let db = open(':memory:')
  using _close = { [Symbol.dispose]: () => db.close() }
  let store = storage(db, vocab, { extend: extend() })
  store.install()
  let ask = (eid: string, d: number, filed: Record<string, number> = {}) => ({
    entity: { eid },
    doc: { title: eid },
    created: { at: day(d) },
    ...Object.keys(filed).length ? { filed } : {},
  })
  let needs = (eid: string, from: string, to: string) => ({
    entity: { eid },
    edge: { from, to },
    requires: {},
  })
  store.tx((tx) =>
    tx.patch([
      ask('none', 1),
      ask('p1-new', 10, { priority: 1 }),
      ask('p1-old', 2, { priority: 1 }),
      ask('p1-blocking', 12, { priority: 1 }),
      ask('p1-blocks-done', 11, { priority: 1 }),
      ask('p0', 15, { priority: 0 }),
      ask('pinned', 16, { priority: 3, rank: 1 }),
      ask('second', 3, { priority: 2, rank: 2 }),
      ask('open-work', 5),
      { ...ask('done-work', 5), completed: { at: day(6) } },
      needs('e1', 'open-work', 'p1-blocking'),
      needs('e2', 'done-work', 'p1-blocks-done'),
    ])
  )
  let found = (line: string) => store.read(line).map((b) => b.entity.eid)
  let order = [
    'pinned',
    'second',
    'p0',
    'p1-blocking',
    'p1-old',
    'p1-new',
    'p1-blocks-done',
    'none',
  ]
  let asks = '.doc !completed .entity.eid!=open-work'
  assertEquals(found(`${asks} .order=queue`), order)
  assertEquals(found(`${asks} .order=queue .limit=3`), order.slice(0, 3))
  assertEquals(
    found(`${asks} .order=queue .limit=3 .after=p0`),
    order.slice(3, 6),
  )
})
