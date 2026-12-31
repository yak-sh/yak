/// <reference lib="deno.ns" />
// The defining test: the same corpus, the same queries, two evaluators.
//
// One side loads the bundles into a SQLite database through @yaks/sqlite and
// answers each query with the statement @yaks/sql compiles. The other holds the
// same bundles in an array and answers with this package. Every query must
// select the same entities, in the same order — that agreement is the whole
// promise: a filter written once means one thing wherever the data lives.

import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert'
import { open } from '@yaks/sqlite/db'
import type { Bundle } from './read.ts'
import { storage } from '@yaks/sqlite'
import { fields, schema as ftsSchema, search } from '@yaks/fts'
import { compile, type Derived, type Extension, Unsupported } from '@yaks/sql'
import { taskDoc } from '@yaks/task'
import { kernelDoc } from '@yaks/kernel'
import { projectDoc } from '@yaks/project'
import { edgeDoc, edgeKeywords, link, traverse } from '@yaks/edge'
import {
  loadVocab,
  pick,
  Unknown,
  type Vocab,
  type VocabDoc,
} from '@yaks/vocab'
import {
  and,
  batch,
  bundles as bundlesOf,
  count,
  parse,
  WALK_LIMIT,
} from '@yaks/query'
import { matcher, rows } from './match.ts'
import { bundles, corpus, DEAD, NOW, QUERIES, shop } from './testing.ts'

// Bundles in a fresh in-memory database, read through the vocabulary they were
// written under and whatever computed properties it declares.
//
// Straight into storage: this test is about reads, so it skips the graph's
// apply() and puts the rows where the two evaluators can be held against each
// other.
let loaded = (
  v: Vocab,
  rows: Bundle[],
  derived: Derived = {},
  extend: Extension[] = [],
) => {
  let db = open(':memory:')
  // Match the in-memory evaluator's doc-only text policy explicitly.
  let text = fields(v).filter((f) => f.comp == 'doc')
  let indexes = ftsSchema(text)
  let s = storage(
    db,
    v,
    {
      now: NOW,
      number: true,
      derived,
      extend: [...extend, search(text)],
      over: () => indexes,
    },
  )
  s.install()
  s.tx((tx) => tx.patch(rows))
  return s
}

// The corpus, with the deleted entity deleted — `remove` tombstones it (it is a
// review nothing points at, so there is no cascade to decide).
let sql = () => {
  let s = loaded(shop, corpus)
  s.tx((tx) => tx.remove([{ eid: DEAD }]))
  return s
}

let eids = (bs: { entity: { eid: string } }[]) => bs.map((b) => b.entity.eid)

// A failure from the database side names the query that caused it — otherwise a
// broken statement arrives as a bare SQLite message with no way back to the line
// that produced it.
let fromSql = (s: ReturnType<typeof sql>, q: string) => {
  try {
    return s.read(q)
  } catch (e) {
    throw new Error(`@yaks/sql on ${q || '(empty)'}: ${(e as Error).message}`)
  }
}

// A query that names no ordering leaves the order to the evaluator: a database
// hands back whatever its plan yields, this package hands back the order it was
// given. Membership is what both promise there; order is compared for the
// queries that ask for one.
let asks = (q: string) => /\.order=|\.limit=|\.after=/.test(q)

test('every query selects the same entities', () => {
  let s = sql()
  for (let q of QUERIES) {
    let mine = eids(matcher(q, shop, { now: NOW })(bundles))
    let theirs = eids(fromSql(s, q))
    let label = `query: ${q || '(empty)'}`
    if (asks(q)) assertEquals(mine, theirs, label)
    else assertEquals(mine.sort(), theirs.sort(), label)
  }
})

test('a human id names its number in its own series, a bare number any', () => {
  let s = sql()
  let cases: [string, string[]][] = [
    ['.entity.eid=B-3', ['b1']],
    ['.entity.eid=b2,D-1', ['a1', 'b2']],
    ['.entity.eid=3', ['b1']],
    // a letter nothing is numbered with, or one numbering elsewhere, names
    // nothing even though something holds the number
    ['.entity.eid=J-3', []],
    ['.entity.eid=D-3', []],
    ['.entity.eid=J-3,b2', ['b2']],
  ]
  for (let [q, want] of cases) {
    assertEquals(eids(matcher(q, shop, { now: NOW })(bundles)).sort(), want, q)
    assertEquals(eids(fromSql(s, q)).sort(), want, q)
  }
})

test('epoch millisecond properties resolve the same time bounds in both evaluators', () => {
  let bs: Bundle[] = [
    { entity: { eid: 'old' }, book: { price: NOW - 30_001 } },
    { entity: { eid: 'boundary' }, book: { price: NOW - 30_000 } },
    { entity: { eid: 'recent' }, book: { price: NOW - 29_999 } },
    { entity: { eid: 'future' }, book: { price: NOW + 1 } },
    { entity: { eid: 'missing' }, book: {} },
  ]
  let s = loaded(shop, bs)
  let iso = new Date(NOW - 30_000).toISOString()
  let cases: [string, string[]][] = [
    ['.book.price<="30s ago"', ['boundary', 'old']],
    ['.book.price<"30s ago"', ['old']],
    ['.book.price>"30s ago"', ['future', 'recent']],
    ['.book.price="30s ago"', ['boundary', 'recent']],
    ['.book.price!="30s ago"', ['future', 'missing', 'old']],
    [`.book.price>=${iso}`, ['boundary', 'future', 'recent']],
    ['.book.price="30s ago"...now', ['boundary', 'recent']],
    ['.book.price="30s ago",now', ['boundary', 'recent']],
    [`.book.price<=${NOW - 30_000}`, ['boundary', 'old']],
    [`.book.price=${NOW - 30_000}`, ['boundary']],
  ]
  for (let [q, want] of cases) {
    assertEquals(eids(matcher(q, shop, { now: NOW })(bs)).sort(), want, q)
    assertEquals(eids(fromSql(s, q)).sort(), want, q)
  }
})

// A component whose plural is its own name (`_lens` names a `_namespace`)
// gets its association by the property, so "a namespace no lens names" is a
// line.
test('an association whose plural is taken is named by its property', () => {
  let v = loadVocab({
    $defs: {
      pkg: { component: true, type: 'object', properties: {} },
      lens: {
        component: true,
        type: 'object',
        properties: { pkg: { type: 'string', ref: 'pkg', death: 'cascade' } },
      },
    },
  })
  let bs: Bundle[] = [
    { entity: { eid: 'named' }, pkg: {} },
    { entity: { eid: 'loose' }, pkg: {} },
    { entity: { eid: 'l1' }, lens: { pkg: 'named' } },
  ]
  let s = loaded(v, bs)
  for (
    let [q, want] of [
      ['.pkg !lens_pkg', ['loose']],
      ['.pkg .lens_pkg', ['named']],
    ] as [string, string[]][]
  ) {
    assertEquals(eids(matcher(q, v, { now: NOW })(bs)).sort(), want, q)
    assertEquals(eids(fromSql(s, q)).sort(), want, q)
  }
})

// A kind of two components, neither of them a kind on its own: what lacks
// either one is the next kind it is, and what has both is only the couple, which sorts first.
test('a kind of two components is named only where both are worn', () => {
  let tag = { component: true, type: 'object', properties: {} } as const
  let v = loadVocab({
    $defs: { doc: { ...tag, kind: true }, left: tag, right: tag },
    kinds: { couple: { is: ['left', 'right'] } },
  })
  let bs: Bundle[] = [
    { entity: { eid: 'plain' }, doc: {} },
    { entity: { eid: 'l' }, doc: {}, left: {} },
    { entity: { eid: 'r' }, doc: {}, right: {} },
    { entity: { eid: 'both' }, doc: {}, left: {}, right: {} },
    { entity: { eid: 'bare' }, left: {}, right: {} },
  ]
  let s = loaded(v, bs)
  for (
    let [q, want] of [
      ['.kind=couple', ['bare', 'both']],
      ['.kind=couples', ['bare', 'both']],
      ['.kind=doc', ['l', 'plain', 'r']],
    ] as [string, string[]][]
  ) {
    assertEquals(eids(matcher(q, v, { now: NOW })(bs)).sort(), want, q)
    assertEquals(eids(fromSql(s, q)).sort(), want, q)
  }
})

test('a window cuts the whole alternation, on both sides', () => {
  let s = sql()
  let sides = [
    (q: string) => eids(matcher(q, shop, { now: NOW })(bundles)),
    (q: string) => eids(fromSql(s, q)),
  ]
  for (let side of sides) {
    let whole = side('.kind=member|.kind=review&.limit=9')
    assertEquals(whole.length, 4)
    for (
      let q of [
        '.kind=member|.kind=review&.limit=2',
        '.kind=member&.limit=2|.kind=review',
      ]
    ) assertEquals(side(q), whole.slice(0, 2), q)
  }
})

test('an aggregate answers the same rows on both sides', () => {
  let s = sql()
  for (
    let q of [
      '.count',
      '.review&.count',
      // an aggregate counts the whole selection, whatever window rides along
      '.kind=book&.limit=0&.count',
      '.kind=book&.order=book.price&.limit=1&.after=6&.tally=book.status',
      '.distinct=book.status',
      '.tally=book.status',
      '.book.price<20&.tally=book.status',
      '.tally=book.author',
      '.distinct=review.book',
      '.tally=review.book.book.author',
      // a number is counted as the number it is, never as its text
      '.tally=book.price',
      '.distinct=book.price',
      '.tally=review.book.book.price',
      // a boolean is counted as false and true
      '.tally=book.available',
      '.distinct=review.book.book.available',
      // a time is counted as the instant it stores
      '.tally=book.released',
      '.distinct=review.book.book.released',
    ]
  ) assertEquals(rows(q, shop, { now: NOW })(bundles), s.rows(q), q)
  assertEquals(s.rows('.tally=book.available'), [
    { value: false, n: 1 },
    { value: true, n: 3 },
  ])
  assertEquals(s.rows('.tally=review.book.book.price'), [
    { value: 12, n: 2 },
    { value: 30, n: 1 },
  ])
})

// A projection carries each value it names beside the eid, one hop or through
// references, a boolean as true/false and an entity nothing reaches as null.
test('a projection answers the same rows on both sides', () => {
  let s = sql()
  let answers = [
    '.review&.fields=review.stars,review.book.doc.title&.order=review.stars',
    '.kind=book&.fields=book.available,book.author.doc.title&.order=book.price',
    '.kind=review&.fields=review.book.book.author.doc.title,review.book.entity.num' +
    '&.order=review.stars',
    '.kind=review&.fields=review.book.book.available&.order=-review.stars',
    // a window projects only its own page
    '.kind=review&.fields=review.book.doc.title&.order=review.book.book.price' +
    '&.limit=2&.after=r2',
    '.kind=book&.fields=book.author.doc.title&.limit=2',
    '.distinct=review.book.doc.title',
    '.tally=review.book.book.status',
  ].map((q) => {
    let mine = rows(q, shop, { now: NOW })(bundles)
    assertEquals(mine, s.rows(q), q)
    return mine
  })
  // and the agreement is not vacuous
  assertEquals(answers[0][0], {
    eid: 'r2',
    'review.stars': 3,
    'review.book.doc.title': 'The Left Hand of Spring',
  })
  assertEquals(answers[2].map((r) => r['review.book.book.author.doc.title']), [
    'Ursula Vale',
    'Milo Frank',
    'Ursula Vale',
  ])
  assertEquals(answers[3][0]['review.book.book.available'], true)
  assertEquals(answers[4], [{
    eid: 'r1',
    'review.book.doc.title': 'The Left Hand of Spring',
  }, { eid: 'r3', 'review.book.doc.title': 'Cooking on a Barge' }])
})

let markerVocab = loadVocab({
  $defs: {
    doc: {
      component: true,
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
      },
    },
    native: { component: true, properties: {} },
    pin: {
      component: true,
      properties: { to: { type: 'string', ref: 'entity' } },
    },
  },
})
let markerBundles = [
  { entity: { eid: 'a' }, doc: { title: 'A', body: 'large' }, native: {} },
  { entity: { eid: 'b' }, doc: { title: 'B', body: 'large' } },
  { entity: { eid: 'c' }, pin: { to: 'a' } },
  { entity: { eid: 'd' }, pin: { to: 'b' } },
]
let markerSql = loaded(markerVocab, markerBundles)
let markerQuery = '.doc ?doc .fields=doc.title,native .order=doc.title'
let markerRows = rows(markerQuery, markerVocab)(markerBundles)
let markerAnswer = markerSql.rows(markerQuery)

test('SQL and RAM project marker presence without widening property selections', () => {
  let expected = [
    { eid: 'a', 'doc.title': 'A', native: 1 },
    { eid: 'b', 'doc.title': 'B', native: 0 },
  ]
  assertEquals(markerRows, expected)
  assertEquals(markerAnswer, expected)
  assertThrows(() => rows('.doc .fields=doc', markerVocab), Unsupported)
  assertThrows(() => markerSql.rows('.doc .fields=doc'), Unsupported)
  assertThrows(() => rows('.doc .order=native', markerVocab), Unsupported)
  assertThrows(() => markerSql.rows('.doc .order=native'), Unsupported)
})

test('SQL and RAM select whole a component computed only when named', () => {
  let asked = { type: 'string', computed: true, whole: false }
  let vocab = loadVocab({
    $defs: {
      person: { component: true, properties: { active: asked } },
    },
  })
  let bundles = [{ entity: { eid: 'a' }, person: {} }]
  let expected = [{ eid: 'a', person: 1 }]
  let q = '.person .fields=person'
  assertEquals(rows(q, vocab)(bundles), expected)
  assertEquals(loaded(vocab, bundles).rows(q), expected)
})

test('SQL and RAM project the marker an entity a reference reaches wears', () => {
  let q = '.pin .fields=pin.to.native .order=pin.to.doc.title'
  let expected = [
    { eid: 'c', 'pin.to.native': 1 },
    { eid: 'd', 'pin.to.native': 0 },
  ]
  assertEquals(rows(q, markerVocab)(markerBundles), expected)
  assertEquals(markerSql.rows(q), expected)
})

test('a query neither side can answer is declined by both', () => {
  let s = sql()
  for (
    let q of [
      '.near=b1',
      '.refs',
      '.reviews~=deep',
      // a path through a hop that is no reference, or to a whole component
      '.review&.fields=review.stars.doc.title',
      '.order=book.author.member',
    ]
  ) {
    assertThrows(() => s.rows(q), Error, 'cannot compile', q)
    assertThrows(() => rows(q, shop)(bundles), Error, 'cannot compile', q)
  }
})

test('a path past a value is refused by both with how to read it', () => {
  let s = sql()
  let q = '.review&.fields=review.stars.doc.title'
  let said = '.review.stars holds number, not a reference, so ' +
    '.review.stars.doc.title reaches no entity. Compare .review.stars ' +
    'itself, or select it with .fields=review.stars'
  assertThrows(() => s.rows(q), Error, said)
  assertThrows(() => rows(q, shop)(bundles), Error, said)
})

// A component is worn or not, and only a property holds a value, so a value
// compared with a component is refused by both sides with the forms that
// compare one, rather than read as presence (`~=`) or absence (the rest).
test('a value compared with a component is refused by both', () => {
  for (
    let [q, said] of [
      [
        '.doc~=spring',
        'Try .doc.title~=spring or .doc.body~=spring.',
      ],
      ['.book.author.member>3', 'Try .book.author.member.joined>3'],
    ]
  ) {
    assertThrows(() => compile(parse(q), shop), Unknown, said, q)
    assertThrows(() => matcher(q, shop), Unknown, said, q)
  }
})

// ---- the walk over edges, both evaluators ----------------------------------
//
// A relation is an edge bundle (`edge{from,to}` beside the tag), and a walk over
// one is @yaks/edge's to compile for SQL and this package's to answer in memory.
// The same chain, both directions, the cap, and a cycle.

let blog: Vocab = loadVocab([edgeDoc, {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    post: {
      component: true,
      type: 'object',
      kind: true,
      properties: { title: { type: 'string' } },
    },
    cites: {
      component: true,
      type: 'object',
      edge: true,
    },
    links: {
      component: true,
      type: 'object',
      edge: 'linked',
    },
  },
}], [edgeKeywords])

let posts: Bundle[] = [
  ...['p1', 'p2', 'p3', 'p4', 'p9'].map((eid, i) => ({
    entity: { eid, num: i + 1, prefix: 'P' },
    post: { title: eid },
  })),
  link('p2', 'cites', 'p1'),
  link('p3', 'cites', 'p2'),
  link('p4', 'cites', 'p3'),
  link('p1', 'cites', 'p4'), // the ring closes
  link('p9', 'links', 'p1'),
]

let WALKS = [
  '.cites->p1',
  '.cites[<=1]->p1',
  '.cites[<=2]->p1',
  '.cites[<=1]<-p1',
  '.cites<-p1',
  '.cites->P-1',
  '.cites->1',
  '.cites->J-1',
  '.linked->p1',
  '.linked<-p1',
  '.cites->p9',
  '.cites->p1 .post.title=p3',
]

test('a walk over edges selects the same entities', () => {
  let s = loaded(blog, posts, {}, [traverse(blog)])
  for (let q of WALKS) {
    let mine = eids(matcher(q, blog, { now: NOW })(posts)).sort()
    assertEquals(mine, eids(fromSql(s, q)).sort(), `query: ${q}`)
  }
  // and the agreement is not vacuous
  assertEquals(eids(matcher('.cites[<=2]->p1', blog)(posts)).sort(), [
    'p2',
    'p3',
  ])
  assertEquals(eids(matcher('.cites<-p1', blog)(posts)).sort(), [
    'p2',
    'p3',
    'p4',
  ])
})

test('a walk over nothing declares is declined by both', () => {
  let s = loaded(blog, posts, {}, [traverse(blog)])
  for (let q of ['.admires->p1', '.post.title->p1']) {
    assertThrows(() => s.read(q), Error, 'cannot compile', q)
    assertThrows(() => matcher(q, blog), Error, 'cannot compile', q)
  }
})

// ---- the walk over a chain of reference properties, both evaluators
// ------------
//
// `.fork.from.entry.session->S-1` is one step over a composed relation: a session's
// `fork` names the entry it forked from, and that entry names the session it
// was written in — so the pair is (session, the session it forked out of), and
// the walk over it is the fork lineage. Three levels of it, both directions,
// the cap, and a hop that is no reference.

let forked: Vocab = loadVocab([{
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    session: {
      component: true,
      type: 'object',
      kind: true,
      properties: { title: { type: 'string' } },
    },
    fork: {
      component: true,
      type: 'object',
      properties: {
        from: { type: 'string', ref: 'entity', death: 'detach' },
      },
    },
    entry: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        session: { type: 'string', ref: 'entity', death: 'cascade' },
        text: { type: 'string' },
      },
    },
  },
}])

// s1 → e1 forked into s2 → e2 forked into s3 → e3 forked into s4.
let lineage: Bundle[] = [1, 2, 3, 4].flatMap((n) => [
  {
    entity: { eid: `s${n}`, num: n, prefix: 'S' },
    session: { title: `s${n}` },
    ...(n > 1 ? { fork: { from: `e${n - 1}` } } : {}),
  },
  {
    entity: { eid: `e${n}`, num: n + 4, prefix: 'E' },
    entry: { session: `s${n}`, text: `entry ${n}` },
  },
])

let CHAINS = [
  '.fork.from.entry.session->S-1',
  '.fork.from.entry.session[<=1]->S-1',
  '.fork.from.entry.session[<=2]->S-1',
  '.fork.from.entry.session->s1',
  '.fork.from.entry.session<-s4',
  '.fork.from.entry.session[<=1]<-s4',
  '.fork.from.entry.session->s4',
  // beside an ordinary filter, the way a board reads
  '.fork.from.entry.session->s1&.session.title=s3',
]

test('a walk over a chain of references selects the same entities', () => {
  let s = loaded(forked, lineage)
  for (let q of CHAINS) {
    let mine = eids(matcher(q, forked, { now: NOW })(lineage)).sort()
    assertEquals(mine, eids(fromSql(s, q)).sort(), `query: ${q}`)
  }
  // and the agreement is not vacuous: the lineage above s1, capped and whole
  let sel = (q: string) =>
    eids(matcher(q, forked, { now: NOW })(lineage)).sort()
  assertEquals(sel('.fork.from.entry.session->S-1'), ['s2', 's3', 's4'])
  assertEquals(sel('.fork.from.entry.session[<=2]->S-1'), ['s2', 's3'])
  assertEquals(sel('.fork.from.entry.session<-s4'), ['s1', 's2', 's3'])
})

test('a chain with a hop that is no reference is declined by both', () => {
  let s = loaded(forked, lineage)
  for (
    let q of ['.fork.from.entry.text->s1', '.entry.session.session.title->s1']
  ) {
    assertThrows(() => s.read(q), Error, 'cannot compile', q)
    assertThrows(() => matcher(q, forked), Error, 'cannot compile', q)
  }
})

// ---- the walk's valve, both evaluators --------------------------------------
//
// A chain of parents longer than WALK_LIMIT, and one leaf beside its start. The
// valve counts the parents, so the walk answers WALK_LIMIT of the chain and the
// leaf besides. Ids only, so the fixture loads quickly.

let nested: Vocab = loadVocab([{
  $defs: {
    entity: { component: true, type: 'object', wire: false, properties: {} },
    node: {
      component: true,
      type: 'object',
      properties: {
        up: { type: 'string', ref: 'entity', death: 'detach', index: true },
      },
    },
  },
}])

let under = (eid: string, up?: string): Bundle => ({
  entity: { eid },
  node: up ? { up } : {},
})
let long = [
  under('c0'),
  under('leaf', 'c0'),
  ...Array.from(
    { length: WALK_LIMIT + 1 },
    (_, i) => under(`c${i + 1}`, `c${i}`),
  ),
]
let longStore = loaded(nested, long)

test('a walk goes on from at most WALK_LIMIT entities, leaves uncounted', () => {
  let q = '.node.up->c0'
  let mine = eids(matcher(q, nested)(long))
  assertEquals(mine.length, WALK_LIMIT + 1)
  assertEquals(mine.sort(), eids(fromSql(longStore, q)).sort())
})

// One node short of `long`: the walk goes on from exactly WALK_LIMIT.
let fits = long.slice(0, -1)
let fitsStore = loaded(nested, fits)

test('[cut] answers the target of a walk that left something out', () => {
  let q = '.node.up[cut]->c0'
  for (
    let [rows, store, want] of [
      [long, longStore, ['c0']],
      [fits, fitsStore, []],
    ] as const
  ) {
    assertEquals(eids(matcher(q, nested)(rows)), [...want])
    assertEquals(eids(fromSql(store, q)), [...want])
  }
  assertEquals(eids(fromSql(longStore, '.node.up[cut]<-c0')), [])
})

// ---- a task's status, one ladder, both evaluators
// ---------------------------
//
// `task.status` (@yaks/task) is computed: no row holds it, and its value is
// read off the marks a task wears. The package declares that ladder once, in
// its vocabulary, and each side reads it from there, so this is the agreement
// that makes a status board portable: the same filter, the same tasks,
// database or page.

let spine: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
  },
}
let todo: Vocab = loadVocab([
  taskDoc,
  pick(kernelDoc, ['completed', 'cancelled']),
  projectDoc,
  spine,
])

let ROWS: Bundle[] = [
  { entity: { eid: 't1' }, task: {}, filed: { priority: 1 } },
  {
    entity: { eid: 't2' },
    task: {},
    filed: { priority: 2 },
    completed: { at: '2024-06-14T08:00:00.000Z' },
  },
  {
    entity: { eid: 't3' },
    task: {},
    filed: { priority: 3 },
    cancelled: { at: '2024-06-13T08:00:00.000Z', reason: 'moved on' },
  },
  // both marks: cancelled outranks done, in the ladder's order
  {
    entity: { eid: 't4' },
    task: {},
    filed: { priority: 4 },
    completed: { at: '2024-06-12T08:00:00.000Z' },
    cancelled: { at: '2024-06-15T08:00:00.000Z' },
  },
  // not a task at all: no status, the way a database reads NULL for it
  { entity: { eid: 'p1' }, project: {} },
]
let todos: Bundle[] = ROWS.map((b, i) => ({
  ...b,
  entity: { ...b.entity, num: i + 1 },
}))

let STATUS = [
  '.task.status=open',
  '.task.status=done',
  '.task.status=cancelled',
  '.task.status=open,done',
  '.task.status!=done',
  '.task.status~=cancel',
  // absence and presence: a non-task has no status to read
  '!task.status',
  '.task.status',
  // beside an ordinary property, the way a board actually reads
  '.task.status=open&.filed.priority=1',
  '.task.status!=cancelled&.filed.priority>=2',
  '.kind=task&.task.status=done',
  // and ordered by the computed property itself, windowed as a page would ask
  '.task.status&.order=task.status',
  '.task.status&.order=-task.status',
  '.task.status&.order=task.status&.limit=2',
  '.task.status&.order=task.status&.after=2',
]

test("a task's status agrees on both sides, read from its ladder", () => {
  let s = loaded(todo, todos)
  let select = (q: string) => matcher(q, todo, { now: NOW })
  for (let q of STATUS) {
    let mine = eids(select(q)(todos))
    let theirs = eids(fromSql(s, q))
    let label = `query: ${q}`
    if (asks(q)) assertEquals(mine, theirs, label)
    else assertEquals(mine.sort(), theirs.sort(), label)
  }
  // and the agreement is not vacuous
  assertEquals(eids(select('.task.status=open')(todos)), ['t1'])
  assertEquals(eids(select('.task.status=cancelled')(todos)).sort(), [
    't3',
    't4',
  ])
})

test('a computed property nobody registered still declines', () => {
  let lamps = loadVocab([spine, {
    $defs: {
      lamp: {
        component: true,
        type: 'object',
        properties: { glow: { type: 'string', computed: true } },
      },
    },
  }])
  let e = assertThrows(
    () => matcher('.lamp.glow=on', lamps),
    Unsupported,
  ) as Unsupported
  assertEquals(e.by, '@yaks/match')
  // ordering by one declines the same way
  assertThrows(() => matcher('.lamp&.order=lamp.glow', lamps), Unsupported)
})

// ---- a status ladder, declared once in the vocabulary
// ---------------------------
//
// A component's `status` keyword (@yaks/vocab) is the rule itself: neither
// side is handed an expression, and each builds its reading from the
// declaration. Another document's rung (`held`, appended after the declaring
// document's) reaches both at once.

let laddered: Vocab = loadVocab([
  spine,
  {
    $defs: {
      job: {
        component: true,
        type: 'object',
        status: { failed: 'failed', finished: 'done', default: 'pending' },
        properties: { rank: { type: 'number' } },
      },
      failed: { component: true, type: 'object' },
      finished: { component: true, type: 'object' },
      held: { component: true, type: 'object' },
    },
  },
  {
    $defs: {
      job: { component: true, extends: true, status: { held: 'running' } },
    },
  },
])
let JOBS: Bundle[] = [
  { entity: { eid: 'j1', num: 1 }, job: { rank: 1 } },
  { entity: { eid: 'j2', num: 2 }, job: { rank: 2 }, finished: {} },
  { entity: { eid: 'j3', num: 3 }, job: { rank: 3 }, failed: {} },
  // both: the first rung wins
  { entity: { eid: 'j4', num: 4 }, job: { rank: 4 }, failed: {}, finished: {} },
  { entity: { eid: 'j5', num: 5 }, job: { rank: 5 }, held: {} },
  { entity: { eid: 'j6', num: 6 }, job: { rank: 6 }, held: {}, finished: {} },
  // a rung without the component: no status at all
  { entity: { eid: 'x1', num: 7 }, finished: {} },
]
let LADDER = [
  '.job.status=pending',
  '.job.status=done',
  '.job.status=failed',
  '.job.status=running',
  '.job.status=pending,running',
  '.job.status=failed,done&.job.rank>=3',
  '.job.status!=done',
  '.job.status~=ail',
  '!job.status',
  '.job.status',
  '.job .order=job.status',
  '.job .order=-job.status&.limit=3',
  '.job .order=job.status&.after=4',
]

test('a status ladder reads the same from both sides, from the vocabulary alone', () => {
  let s = loaded(laddered, JOBS)
  for (let q of LADDER) {
    let mine = eids(matcher(q, laddered, { now: NOW })(JOBS))
    let theirs = eids(fromSql(s, q))
    if (asks(q)) assertEquals(mine, theirs, q)
    else assertEquals(mine.sort(), theirs.sort(), q)
  }
  // and the agreement is not vacuous
  let sel = (q: string) => eids(matcher(q, laddered)(JOBS)).sort()
  assertEquals(sel('.job.status=failed'), ['j3', 'j4'])
  assertEquals(sel('.job.status=done'), ['j2', 'j6'])
  assertEquals(sel('.job.status=running'), ['j5'])
  assertEquals(sel('.job.status=pending'), ['j1'])
  // a gather carries the status it read, the way a page is handed it
  assertEquals(
    s.get(['j4', 'j5', 'x1']).map((b) =>
      (b.job as { status?: string })?.status
    ),
    ['failed', 'running', undefined],
  )
})

// An order names a property. A whole component in its place is refused by
// both compilers alike, and the refusal names what the caller could order by.
test('an order naming a whole component declines, naming its properties', () => {
  let mine = assertThrows(() => matcher('.order=doc', shop), Unsupported)
  let theirs = assertThrows(() => sql().read('.order=doc'), Unsupported)
  for (
    let hint of [
      'doc is a component',
      'doc.title, doc.body',
      '.order=doc.title',
      '.fields=doc.title',
      '.doc to match rows',
      '?doc to include all its fields without filtering',
    ]
  ) assertStringIncludes(mine.message, hint)
  assertEquals(theirs.message, mine.message.replace('match', 'sql'))
})

let BATCHES = [
  '$b .book; .review.book=$b',
  '$b .book.price<20 .limit=1; .review.book=$b .review.stars>=4',
  '.book.author=$who; $who .doc',
  '$b .book.author=$who; .review.book=$b; $who .doc',
  // two references to one entity, neither being it
  '.review.book=$b .review.stars=5; .review.book=$b .review.stars=3',
  // a plain value, and an eid read as one
  '.book.price=$p; .book.price=$p .book.status=shelved',
  '.review.book.entity.eid=$b; $b .book',
  '.review.book.doc.title=$t; .doc.title=$t .book',
  // a name read through the text and the kind, and an alternative
  '$b .kind=book; .review.book=$b (.review.stars=5|.review.stars=1)',
  '$b dune; .review.book=$b',
  // no match on one side leaves the other empty; one use constrains nothing
  '$b .book.price>9999; .review.book=$b',
  '$b .book; .review.book=$c',
  '$b .review.book=$b',
  '$b .book .order=-book.price .limit=2; .review.book=$b .order=review.stars',
]

test('every bundle of a batch selects the same entities', () => {
  let s = sql()
  let found = 0
  for (let q of BATCHES) {
    batch(q).forEach((one, i) => {
      let mine = eids(matcher(one, shop, { now: NOW })(bundles))
      let theirs = eids(s.read(one))
      let label = `bundle ${i + 1} of ${q}`
      found += mine.length
      if (/\.order|\.limit/.test(bundlesOf(q)[i])) {
        assertEquals(mine, theirs, label)
      } else assertEquals(mine.sort(), theirs.sort(), label)
      let n = rows(and(...one.clauses, count()), shop, { now: NOW })(bundles)
      if (!/\.limit/.test(q)) {
        assertEquals(s.rows(and(...one.clauses, count()))[0].n, n[0].n, label)
      }
    })
  }
  assertEquals(found > 30, true, `${found} entities compared`)
})
