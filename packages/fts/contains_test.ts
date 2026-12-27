// A `~=` test of a property that keeps a substring index (`contains: true`)
// reads the few rows its index finds for a rare needle, not every value, and
// answers what reading every value would.
import '../sqlite/sqlitepath.ts'
import { Database } from '@yaks/sqlite/testing'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import {
  catalogue,
  col,
  compile,
  type Driver,
  eq,
  insert,
  render,
  val,
} from '@yaks/sql'
import { parse } from '@yaks/query'
import { driver } from '../sqlite/ffi/driver.ts'
import { storage } from '../sqlite/mod.ts'
import { sqlitePath } from '../sqlite/sqlitepath.ts'
import {
  adopt,
  CUT,
  FEW_TEXTS,
  grams,
  heal,
  indexed,
  pieces,
  search,
  SPAN,
  unpiece,
} from './mod.ts'

let status = Deno.dlopen(sqlitePath, {
  sqlite3_stmt_status: {
    parameters: ['pointer', 'i32', 'i32'],
    result: 'i32',
  },
}).symbols.sqlite3_stmt_status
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

// N notes, each about a dragon, every third numbered. Notes 7 and 2,000 are
// about a wyrmling too, and a tenth of them about a hoard.
let N = 3_000
// Few enough texts that a couple of dozen are common.
let FEW = 20
let text = (i: number) =>
  `Dragon ${i}${i == 7 || i == 2_000 ? ' and a Wyrmling' : ''}${
    i % 10 ? '' : ' on its hoard'
  }`
let db = new Database(':memory:'), d = driver(db)
let store = storage(d, vocab)
store.install()
store.raise()
let ids = Array.from({ length: N }, (_, n) => n + 1)
d.query(insert(
  'entity',
  ...ids.map((i) => ({ id: i, eid: `n${i}`, num: i % 3 ? null : i })),
))
d.query(insert('note', ...ids.map((i) => ({ entity: i, text: text(i) }))))
let fields = grams(vocab)
adopt(d, fields)
d.query({ t: 'analyze' })

let read = (q: string, filling = false) => {
  let ext = search(fields, d, {
    pending: () => filling ? {} as never : undefined,
  })
  let s = render(compile(parse(q), vocab, { extend: [ext] }))
  let stmt = db.prepare(s.sql)
  try {
    let rows = stmt.all(...s.params) as { eid: string }[]
    return {
      eids: rows.map((r) => r.eid),
      steps: status(stmt.unsafeHandle, 4, 0),
    }
  } finally {
    stmt.finalize()
  }
}

test('a rare needle reads the rows its index finds', () => {
  let { eids, steps } = read('.note.text~=wyrmling .limit=5')
  equal(eids, ['n2000', 'n7'])
  ok(steps < 2_000, `${steps} VM instructions`)
})

test('a needle no row holds reads none of them', () => {
  let { eids, steps } = read('.note.text~=basilisk .limit=5')
  equal(eids, [])
  ok(steps < 500, `${steps} VM instructions`)
})

test('what the index finds is still tested', () => {
  // Each holds "ago" and "on " but not "agon on".
  equal(read('.note.text~="agon on" .limit=5').eids, [])
  equal(read('.note.text~="its hoard" .limit=3').eids, [
    'n3000',
    'n2970',
    'n2940',
  ])
})

test('an equality of a text reads the rows its substring index finds', () => {
  let { eids, steps } = read('.note.text="Dragon 7 and a Wyrmling" .limit=5')
  equal(eids, ['n7'])
  ok(steps < 2_000, `${steps} VM instructions`)
  equal(read('.note.text="a basilisk" .limit=5').eids, [])
  // Many hold "Dragon 1" and its trigrams; only one equals it.
  for (let q of ['Dragon 1', 'dragon 1', 'Dragon 10 on its hoard', 'Dr']) {
    let all = read(`.note.text="${q}" .limit=4`, true).eids
    equal(read(`.note.text="${q}" .limit=4`).eids, all, q)
  }
  equal(read('.note.text="Dragon 1"').eids, ['n1'])
})

test('a common needle, a short one, and an index still filling answer as a read of every value does', () => {
  ok(N / 10 < FEW_TEXTS)
  for (let q of ['dragon', 'Dr', 'hoard', 'wyrmling']) {
    let all = read(`.note.text~=${q} .limit=4`, true).eids
    equal(read(`.note.text~=${q} .limit=4`).eids, all, q)
  }
})

test('a needle more texts hold the trigrams of tests only those texts', () => {
  // Each decoy holds every trigram of "on the hoard" but not the phrase.
  let decoys = FEW + 5, plain = 100
  let db = new Database(':memory:'), d = driver(db)
  let store = storage(d, vocab)
  store.install()
  store.raise()
  let texts = [
    'a wyrm sat on the hoard',
    ...Array.from({ length: decoys }, (_, i) => `${i}: on the end; he hoard`),
    ...Array.from({ length: plain }, (_, i) => `Dragon ${i}`),
  ]
  let ids = texts.map((_, n) => n + 1)
  d.query(insert('entity', ...ids.map((i) => ({ id: i, eid: `n${i}` }))))
  d.query(
    insert('note', ...ids.map((i) => ({ entity: i, text: texts[i - 1] }))),
  )
  adopt(d, fields)
  let tested = 0
  db.function('like', (pattern: string, value: string, _escape: string) => {
    tested++
    let needle = pattern.slice(1, -1).replace(/\\(.)/g, '$1')
    return Number(value.toLowerCase().includes(needle.toLowerCase()))
  })
  let read = (filling: boolean) => {
    tested = 0
    let ext = search(fields, d, {
      pending: () => filling ? {} as never : undefined,
    }, FEW)
    let q = parse('.note.text~="on the hoard" .limit=5')
    let s = render(compile(q, vocab, { extend: [ext] }))
    let eids = db.prepare(s.sql).all(...s.params).map((r) => String(r.eid))
    return { eids, tested }
  }
  equal(read(true), { eids: ['n1'], tested: texts.length })
  let { eids, tested: n } = read(false)
  equal(eids, ['n1'])
  ok(n <= decoys + 1, `${n} texts tested`)
})

test('the index follows writes', () => {
  d.query({
    t: 'update',
    table: 'note',
    set: { text: val('a basilisk') },
    where: eq(col('entity'), val(7)),
  })
  equal(read('.note.text~=basilisk').eids, ['n7'])
  equal(read('.note.text~=wyrmling').eids, ['n2000'])
})

test('a needle past the text an index holds is still found', () => {
  d.query(insert('entity', { id: N + 1, eid: 'long' }))
  d.query(
    insert('note', { entity: N + 1, text: `${'.'.repeat(CUT)} a wyvern` }),
  )
  equal(read('.note.text~=wyvern').eids, ['long'])
  equal(read('.note.text~=basilisk').eids, ['n7'])
})

// A store of one short note and one long one, three pieces past what the
// substring index holds: a wyvern in the first piece, a griffin across the
// end of the first CUT, a cockatrice across where the first piece ends, and a
// manticore in the last. And what a test of a needle reads of its texts.
let long = () => {
  let db = driver(new Database(':memory:'))
  let store = storage(db, vocab)
  store.install()
  store.raise()
  db.query(insert('entity', { id: 1, eid: 'short' }, { id: 2, eid: 'long' }))
  let dots = (n: number) => '.'.repeat(n)
  let text = `${dots(CUT - 3)}griffin${dots(CUT - 2 * SPAN)} a wyvern ` +
    `${dots(2 * SPAN - 23)}cockatrice${dots(CUT)} a manticore`
  db.query(insert('note', { entity: 1, text: 'a hydra' }, { entity: 2, text }))
  adopt(db, fields)
  let ext = search(fields, db)
  let reads = (needle: string) => {
    ext.begin?.({} as never, { kind: 'and', clauses: [] })
    let { owners } = ext.contains!('note', 'text', needle)!
    if (!owners) throw new Error('no owners')
    return db.query(owners).map((r) => Number(Object.values(r)[0])).sort()
  }
  return { db, reads }
}

// Every piece owed, made a window at a time: how many windows it took.
let made = (db: Driver) => {
  let n = 0
  while (pieces(db, fields)) n++
  return n
}

let tailed = long()
let tails = (db: Driver) =>
  catalogue(db).filter((o) => /_trigram_(tail|piece)/.test(o.name))

test('a long text is read whole until its pieces are made, then only what they hold', () => {
  let { db, reads } = tailed
  equal(tails(db), [])
  equal(reads('basilisk'), [2])
  equal(reads('wyvern'), [2])
  equal(made(db), 3)
  equal(made(db), 0)
  equal(
    ['basilisk', 'hydra', 'wyvern', 'griffin', 'cockatrice', 'manticore']
      .map(reads),
    [[], [1], [2], [2], [2], [2]],
  )
  let before = tails(db)
  ok(before.length > 0)
  equal(adopt(db, fields, {}, { heal: false }).recut, [])
  equal(tails(db), before)
  equal(reads('basilisk'), [])
})

test('a tail index that drifted is emptied, its texts owed again', () => {
  let { db, reads } = tailed
  made(db)
  db.query({ t: 'delete', from: 'note_trigram_piece' })
  equal(heal(db, fields), ['note_trigram_tail'])
  equal([reads('basilisk'), made(db), reads('basilisk')], [[2], 3, []])
})

test('a long text that changes is owed its pieces again, and one that goes takes them', () => {
  let { db, reads } = long()
  made(db)
  let write = (text: string) =>
    db.query({
      t: 'update',
      table: 'note',
      set: { text: val(text) },
      where: eq(col('entity'), val(2)),
    })
  write(`${'.'.repeat(CUT)} a basilisk`)
  equal([reads('wyvern'), reads('chimera')], [[2], [2]])
  equal(made(db), 1)
  equal([reads('wyvern'), reads('basilisk'), reads('chimera')], [[], [2], []])
  write('a chimera')
  equal([reads('basilisk'), reads('chimera')], [[], [2]])
  db.query({ t: 'delete', from: 'note', where: eq(col('entity'), val(2)) })
  equal([reads('chimera'), made(db)], [[], 0])
  // An eager install leaves the same empty tail for a store of short texts.
  ok(tails(db).length > 0)
  equal(adopt(db, fields, {}, { heal: false }).recut, [])
  equal(tails(db), [])
  equal([reads('hydra'), made(db)], [[1], 0])
})

test('a long text about to be cleared leaves its tail index a piece at a time', () => {
  let { db, reads } = long()
  made(db)
  let n = 0
  while (unpiece(db, fields, ['short', 'long'])) n++
  equal([n, made(db)], [3, 0])
  equal(heal(db, fields, { deep: true }), [])
  db.query({
    t: 'update',
    table: 'note',
    set: { text: val('a chimera') },
    where: eq(col('entity'), val(2)),
  })
  equal([reads('manticore'), reads('chimera')], [[], [2]])
  equal(heal(db, fields, { deep: true }), [])
})

test('a file not holding the index yet reads every value', () => {
  let bare = new Database(':memory:'), b = driver(bare)
  let store = storage(b, vocab)
  store.install()
  store.raise()
  b.query(insert('entity', { id: 1, eid: 'n1' }))
  b.query(insert('note', { entity: 1, text: 'a wyrmling' }))
  let ext = search(fields, b)
  equal(
    b.query(compile(parse('.note.text~=wyrmling'), vocab, { extend: [ext] }))
      .map((r) => r.eid),
    ['n1'],
  )
})

test('an indexed property still finds Unicode matches the tokenizer can miss', () => {
  let db = driver(new Database(':memory:'))
  let store = storage(db, vocab)
  store.install()
  store.raise()
  db.query(insert('entity', { id: 1, eid: 'n1' }))
  db.query(insert('note', { entity: 1, text: 'İzmir' }))
  adopt(db, fields)
  equal(
    db.query(compile(parse('.note.text~=i̇zmir'), vocab, {
      extend: [search(fields, db)],
    })).map((r) => r.eid),
    ['n1'],
  )
})

// Entries whose notes are found by their words (`search`) and their
// substrings: two that hold "sat on the hoard", the second on no entry, and
// more than FEW decoy entries, each `decoy(i)`. What a read finds, and
// how many texts it tested.
let hoards = (decoy: (i: number) => string) => {
  let vocab = loadVocab([{
    $defs: {
      entity: { component: true },
      entry: { component: true, search: ['note.text'] },
      note: {
        component: true,
        properties: { text: { type: 'string', contains: true } },
      },
      tombstone: { component: true },
    },
  }])
  let texts = [
    'a wyrm sat on the hoard',
    'a drake sat on the hoard',
    ...Array.from({ length: FEW + 5 }, (_, i) => decoy(i)),
  ]
  let db = new Database(':memory:'), d = driver(db)
  let store = storage(d, vocab)
  store.install()
  store.raise()
  let ids = texts.map((_, n) => n + 1)
  d.query(insert('entity', ...ids.map((i) => ({ id: i, eid: `n${i}` }))))
  d.query(
    insert('entry', ...ids.filter((i) => i != 2).map((entity) => ({ entity }))),
  )
  d.query(
    insert('note', ...ids.map((i) => ({ entity: i, text: texts[i - 1] }))),
  )
  let fields = indexed(vocab)
  adopt(d, fields)
  let tested = 0
  db.function('like', (pattern: string, value: string, _escape: string) => {
    tested++
    let needle = pattern.slice(1, -1).replace(/\\(.)/g, '$1')
    return Number(value.toLowerCase().includes(needle.toLowerCase()))
  })
  return (q: string) => {
    tested = 0
    let s = render(
      compile(parse(q), vocab, {
        extend: [search(fields, d, undefined, FEW)],
      }),
    )
    let eids = db.prepare(s.sql).all(...s.params).map((r) => String(r.eid))
    return { eids, tested }
  }
}

test('a needle whose trigrams more texts hold reads the texts its words are in, in order', () => {
  // Each decoy holds every trigram of "sat on the hoard" and its words, but
  // never "on" and "the" one after the other.
  let decoys = FEW + 5
  let read = hoards((i) => `${i}: sat on a hoard, then the hoard on it`)
  // Only entries are in the word index, so only a read of entries asks it.
  equal(read('.entry & .note.text~="sat on the hoard"'), {
    eids: ['n1'],
    tested: 1,
  })
  let { eids, tested: n } = read('.note.text~="sat on the hoard"')
  equal(eids.sort(), ['n1', 'n2'])
  ok(n > decoys, `${n} texts tested`)
})

test('a needle that ends inside a word reads the texts its words begin', () => {
  // Each decoy holds "on the" and every trigram of "on the hoa", never
  // "on the hoa" itself: the word the needle cuts still narrows its texts.
  let read = hoards((i) => `${i}: sat on the ice, the hoarder`)
  equal(read('.entry & .note.text~="t on the hoa"'), {
    eids: ['n1'],
    tested: 1,
  })
})

test('words beside a rare needle rank only the texts holding it', () => {
  // Every decoy says "limit"; two texts hold "wyrm" too.
  let vocab = loadVocab([{
    $defs: {
      entity: { component: true },
      entry: { component: true, search: ['note.text'] },
      note: {
        component: true,
        properties: { text: { type: 'string', contains: true } },
      },
      tombstone: { component: true },
    },
  }])
  let texts = [
    'a wyrm past its limit',
    'a wyrm at rest',
    ...Array.from({ length: 500 }, (_, i) => `${i}: the limit of a drake`),
  ]
  let db = new Database(':memory:'), plain = driver(db)
  let store = storage(plain, vocab)
  store.install()
  store.raise()
  let ids = texts.map((_, n) => n + 1)
  plain.query(insert('entity', ...ids.map((i) => ({ id: i, eid: `n${i}` }))))
  plain.query(insert('entry', ...ids.map((entity) => ({ entity }))))
  plain.query(
    insert('note', ...ids.map((i) => ({ entity: i, text: texts[i - 1] }))),
  )
  let fields = indexed(vocab)
  adopt(plain, fields)
  let steps = 0
  let run = (sql: string, params: unknown[]) => {
    let stmt = db.prepare(sql)
    try {
      return stmt.all(...params as never[])
    } finally {
      steps += status(stmt.unsafeHandle, 4, 0)
      stmt.finalize()
    }
  }
  let d: Driver = {
    ...plain,
    file: true,
    query: (s) => {
      let { sql, params } = render(s)
      return run(sql, params)
    },
  }
  let s = render(
    compile(parse('.entry .note.text~=wyrm limit .limit=5'), vocab, {
      extend: [search(fields, d)],
    }),
  )
  equal(run(s.sql, s.params).map((r) => String(r.eid)), ['n1'])
  ok(steps < 2_000, `${steps} VM instructions`)
})
