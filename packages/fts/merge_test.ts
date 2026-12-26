// An index that deletes have grown gives the space back, a window at a time,
// and still finds what is left.
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { col, type Driver, eq, insert, select, table, val } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { adopt, heal, indexed, merge } from './mod.ts'

let vocab = loadVocab([{
  $defs: {
    entity: {
      component: true,
      properties: { num: { type: 'number', stamped: true } },
    },
    note: {
      component: true,
      properties: { text: { type: 'string', contains: true } },
    },
    tombstone: { component: true },
  },
}])
let fields = indexed(vocab)
let sizes = { step: 2, least: 4, share: 0.25 }

let bytes = (db: Driver) =>
  db.query(select({ cols: [col('block')], from: table('note_trigram_data') }))
    .reduce((n, r) => n + (r.block as Uint8Array).length, 0)
let windows = (db: Driver, by = sizes) => {
  let n = 0
  while (n < 1000 && merge(db, fields, by)) n++
  return n
}

let db = open(':memory:')
let store = storage(db, vocab)
store.install()
store.raise()
adopt(db, fields)
// Texts that share few trigrams, from a fixed sequence.
let seed = 7
let letter = () => {
  seed = (seed * 48271) % 2147483647
  return String.fromCharCode(97 + seed % 26)
}
let ids = Array.from({ length: 60 }, (_, i) => i + 1)
for (let id of ids) {
  let text = Array.from({ length: 300 }, letter).join('')
  db.query(insert('entity', { id, eid: `n${id}` }))
  db.query(insert('note', { entity: id, text: `${text} griffin${id}` }))
}
windows(db)
let full = bytes(db)
for (let id of ids.filter((id) => id % 2)) {
  db.query({ t: 'delete', from: 'note', where: eq(col('entity'), val(id)) })
}
let grown = bytes(db)
let few = windows(db, { ...sizes, least: 1e6 })
// Once begun, a merge is finished even where what is left would not begin one.
let begun = merge(db, fields, sizes)
let took = windows(db, { ...sizes, least: 1e6 }), again = windows(db)
let merged = bytes(db)

test('merging gives back what deletes left in an index, over several windows', () => {
  ok(grown > full, `${grown} > ${full}`)
  ok(merged < full * 0.75, `${merged} < ${full} * 0.75`)
  ok(begun && took > 1, `${took} windows after the first`)
})

test('an index is left alone once merged, or while it has little to merge', () => {
  equal([few, again], [0, 0])
})

test('a merged index passes its integrity check', () => {
  equal(heal(db, fields, { deep: true }), [])
})
