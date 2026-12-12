import { graph, mint, type Plugin } from '@yaks/graph'
import { insert } from '@yaks/sql'
import { equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { open } from './db.ts'
import { type GroupImport, importDoc, importGroups } from './import.ts'
import { storage } from './mod.ts'

let vocab = loadVocab([importDoc, {
  $defs: {
    created: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
      },
    },
    item: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])

let dir = Deno.makeTempDirSync(), path = dir + '/old.db'
let original = open(path, { wal: false })
let table = (name: string, ...columns: string[]) =>
  original.query({
    t: 'create table',
    name,
    cols: columns.map((name) => ({ name })),
  })
table('books', 'id')
table('titles', 'book', 'title')
original.query(insert('books', { id: 2 }, { id: 1 }))
original.query(
  insert('titles', { book: 1, title: 'a' }, { book: 1, title: 'b' }, {
    book: 2,
    title: 'c',
  }),
)
original.close()
let old = Deno.readFileSync(path)
let target = open(':memory:')
let store = storage(target, vocab)
store.install()
let connect = (...plugins: Plugin[]) =>
  graph({ storage: store, vocab, plugins })
let ids = [mint(), mint(), mint()]
let interrupted = connect({
  name: 'interrupted',
  hooks: {
    commit: (batch) => {
      if (batch.some((b) => b.entity.eid == ids[2])) {
        throw new Error('interrupted')
      }
      return batch
    },
  },
})
let calls: number[] = []
let at = '2020-02-01T01:02:03.000Z'
let plan: GroupImport = {
  name: 'library',
  table: 'books',
  key: 'id',
  count: ['titles'],
  before: (db) => {
    calls.push(0)
    return [{
      entity: { eid: ids[0] },
      item: { title: db.rows('titles', { book: 2 })[0].title },
    }]
  },
  map: (db, row) => {
    let id = Number(row.id)
    calls.push(id)
    let title = db.group('titles', 'book', id).map((x) => x.title).join('')
    return [{ entity: { eid: ids[id] }, item: { title }, $at: at }]
  },
}

test('a failed group rolls back with its checkpoint, and a finished source is never reopened', async () => {
  try {
    await throws(() => importGroups(interrupted, path, plan), 'interrupted')
    let g = connect()
    await throws(() => importGroups(g, path + '.missing', plan))
    equal(await g.get([ids[2]]), [])
    let [first] = await g.get([ids[1]])
    equal(first.item, { title: 'ab' })
    equal(first.created, { at })
    await g.apply([{ entity: first.entity, item: { title: 'edited' } }])
    await importGroups(g, path, plan)
    equal(calls, [0, 1, 2, 2])
    equal((await g.read('.imported'))[0].imported, {
      source: 'library',
      counts: { books: 2, titles: 3 },
    })
    equal(Deno.readFileSync(path), old)
    Deno.writeTextFileSync(path, 'no longer SQLite')
    await g.apply([{ entity: { eid: ids[2] }, item: { title: 'later' } }])
    await importGroups(g, path, plan)
    equal((await g.get(ids)).map((b) => b.item), [{ title: 'c' }, {
      title: 'edited',
    }, { title: 'later' }])
  } finally {
    target.close()
    Deno.removeSync(dir, { recursive: true })
  }
})
