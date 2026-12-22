// What the log says was written since a seq: each entity once, however many
// rows name it, and nothing at all where rows it needs are gone.
import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { col, eq, lit, lt, val } from '@yaks/sql'
import { storage } from './mod.ts'
import { open } from './db.ts'
import { newest, since, WRITTEN, wrote } from './written.ts'

let vocab = loadVocab([{
  $defs: {
    note: {
      component: true,
      type: 'object',
      properties: { body: { type: 'string' } },
    },
  },
}])

let db = open(`${Deno.makeTempDirSync()}/graph.db`)
let store = storage(db, vocab)
db.query({ t: 'pragma', name: 'synchronous', value: 'off' })
store.install()
store.raise(['note'])
let write = (eid: string, body: string) =>
  store.tx((tx) => tx.patch([{ entity: { eid }, note: { body } }]))

test('an entity written many times is named once, with the newest seq', () => {
  let a = mint(), b = mint()
  write(mint(), 'before')
  let at = newest(db)
  equal(since(db, at), { at, moved: new Map() })
  equal(wrote(db, at), new Set())
  for (let body of ['1', '2', '3']) write(a, body)
  write(b, '1')
  write(a, '4')
  let { at: read, moved } = ok(since(db, at))
  equal(read, newest(db))
  equal([...moved.values()].sort(), [a, b].sort())
  equal(wrote(db, at), new Set(moved.keys()))
})

test('a seq the log does not hold is refused', () => {
  let at = newest(db)
  equal(since(db, at + 1), undefined)
  equal(wrote(db, at + 1), undefined)
  write(mint(), 'after')
  db.query({ t: 'delete', from: WRITTEN, where: lt(col('seq'), lit(at + 1)) })
  equal(since(db, at), undefined)
  equal(wrote(db, at), undefined)
})

test('an entity since pruned is named by id, and has no eid to name', () => {
  let gone = mint()
  write(mint(), 'kept')
  let at = newest(db)
  write(gone, 'soon pruned')
  let [id] = ok(wrote(db, at))
  db.query({ t: 'delete', from: 'note', where: eq(col('entity'), val(id)) })
  db.query({ t: 'delete', from: 'entity', where: eq(col('id'), val(id)) })
  equal(wrote(db, at), new Set([id]))
  equal(since(db, at), { at: newest(db), moved: new Map([[id, null]]) })
})

test('an eid that moved is refused', () => {
  let was = mint()
  write(was, 'here')
  let at = newest(db)
  db.query({
    t: 'update',
    table: 'entity',
    set: { eid: val(mint()) },
    where: eq(col('eid'), val(was)),
  })
  equal(since(db, at), undefined)
})
