// An index that deletes have grown gives the space back, a window at a time,
// and still finds what is left.
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { col, type Driver, eq, insert, select, table, val } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { adopt, ahead, heal, indexed, manual, merge, thin } from './mod.ts'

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
// Crowded levels are merged first; then nothing is left below the bounds.
windows(db, { ...sizes, least: 1e6 })
let few = windows(db, { ...sizes, least: 1e6 })
// Once begun, a merge is finished even where what is left would not begin one.
let begun = merge(db, fields, sizes)
// What reading ahead of the next window reads.
let found: unknown[] = []
ahead(
  {
    ...db,
    query: (s) => {
      let rows = db.query(s)
      found.push(...rows.filter((r) => 'bytes' in r).map((r) => r.bytes))
      return rows
    },
  },
  fields,
  sizes,
)
// Enough small writes to set off FTS5's own merging, were it on.
let started = bytes(db)
for (let id = 61; id <= 160; id++) {
  db.query(insert('entity', { id, eid: `n${id}` }))
  db.query(insert('note', { entity: id, text: `wren${id}` }))
}
let written = bytes(db)
let took = windows(db, { ...sizes, least: 1e6 })
windows(db)
let again = windows(db)
let merged = bytes(db)
// A few small writes crowd the lowest level, far below what begins a merge of
// the whole index.
for (let id = 161; id <= 168; id++) {
  db.query(insert('entity', { id, eid: `n${id}` }))
  db.query(insert('note', { entity: id, text: `wren${id}` }))
}
let crowded = windows(db, { ...sizes, least: 1e6 })
let settled = windows(db, { ...sizes, least: 1e6 })
// More writes than FTS5's own limit of 16 segments on a level: how many of them
// left the index with fewer pages, having merged a level.
let count = () =>
  db.query(select({ cols: [col('id')], from: table('note_trigram_data') }))
    .length
let shrank = 0
for (let id = 169; id <= 208; id++) {
  let before = count()
  db.query(insert('entity', { id, eid: `n${id}` }))
  db.query(insert('note', { entity: id, text: `wren${id}` }))
  if (count() < before) shrank++
}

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

test('ordinary writes do not carry on a merge begun', () => {
  ok(written > started, `${written} > ${started}`)
})

test('a crowded level is merged without merging the whole index', () => {
  ok(crowded > 0, `${crowded} windows`)
  equal(settled, 0)
})

test('ordinary writes do not merge a level at sixteen segments', () => {
  equal(shrank, 0)
})

test('reading ahead finds pages of the segments a merge is reading', () => {
  ok(found.length > 1, `${found.length} segments`)
  ok(found.every((n) => Number(n) > 0), `${found}`)
})

// An index with a merge of the whole begun, then `small` writes of a segment
// each: the segments it holds before and after `thin` runs until it has no more
// to do, and how many windows that took.
let thinned = (small: number) => {
  let db = open(':memory:')
  let store = storage(db, vocab)
  store.install()
  store.raise()
  adopt(db, fields)
  manual(db, fields)
  let id = 0
  let write = (n: number, length: number) => {
    for (let i = 0; i < n; i++) {
      let text = Array.from({ length }, letter).join('')
      db.query(insert('entity', { id: ++id, eid: `n${id}` }))
      db.query(insert('note', { entity: id, text }))
    }
  }
  // FTS5 keeps a segment's pages from rowid `segment * 2 ** 37`.
  let segments = () =>
    new Set(
      db.query(select({ cols: [col('id')], from: table('note_trigram_data') }))
        .map((r) => Math.floor(Number(r.id) / 2 ** 37)).filter((n) => n > 0),
    ).size
  // A level above the lowest first, so the whole merge sits above the writes.
  write(10, 3000)
  windows(db, { ...sizes, least: 1e6 })
  write(20, 3000)
  merge(db, fields, sizes)
  let whole = segments()
  write(small, 300)
  let before = segments(), took = 0
  while (took < 1000 && thin(db, fields, sizes)) took++
  return {
    whole,
    before,
    after: segments(),
    took,
    left: windows(db, { ...sizes, least: 1e6 }),
    faults: heal(db, fields, { deep: true }),
  }
}

test('a level that fills is merged alone, leaving a merge of the whole begun', () => {
  let { whole, before, after, took, left, faults } = thinned(40)
  ok(took > 1, `${took} windows`)
  ok(before > whole + 32, `${before} segments, ${whole} before the writes`)
  equal(after, whole + 1)
  ok(left > 5, `${left} windows left of the whole merge`)
  equal(faults, [])
})

test('a level with room is left, and so is a merge of the whole', () => {
  let { before, after, took } = thinned(20)
  equal([took, after], [0, before])
})

test('a level that fills after a merge of it began is merged too', () => {
  let db = open(':memory:')
  let store = storage(db, vocab)
  store.install()
  store.raise()
  adopt(db, fields)
  manual(db, fields)
  let id = 0
  let write = (n: number, length: number) => {
    for (let i = 0; i < n; i++) {
      let text = Array.from({ length }, letter).join('')
      db.query(insert('entity', { id: ++id, eid: `n${id}` }))
      db.query(insert('note', { entity: id, text }))
    }
  }
  let run = () => {
    let took = 0
    while (took < 1000 && thin(db, fields, sizes)) took++
    return took
  }
  // One window begins a merge of ten segments and leaves it unfinished.
  write(10, 3000)
  merge(db, fields, { ...sizes, least: 1e6 })
  let few = run()
  write(28, 300)
  let many = run()
  equal(few, 0)
  ok(many > 1, `${many} windows`)
  equal(run(), 0)
  equal(heal(db, fields, { deep: true }), [])
})
