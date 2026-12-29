/// <reference lib="deno.ns" />
// Subscriptions over a bookshop: what a subscriber is told when the graph
// moves under it, and — just as much the point — what it is never told.

import { equal, test, tick, until } from '@yaks/testing'
import { census } from '@yaks/fp/census'
import { map as queryMap, parse } from '@yaks/query'
import { assert, assertEquals } from '@std/assert'
import { type Bundle, derivedEid, type Graph, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { col, count, eq, lit, select, sub, table } from '@yaks/sql'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { backed, ddl } from '@yaks/journal'
import { history, plugins } from '@yaks/journal/graph'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { journalDoc } from '@yaks/journal/vocab'
import { comp, shop as shopVocab, shopGraph, unstamped } from './testing.ts'
import { type Frame, type Sink, subscriptions } from './subs.ts'
import { interest } from './interest.ts'

let ADA = derivedEid('fixture:ada')

// A sink that remembers, and hands over what it has heard since last asked.
let ear = () => {
  let heard: Frame[] = []
  let to: Sink = (f) => {
    heard.push(unstamped(f))
  }
  return { to, take: () => heard.splice(0, heard.length) }
}

let ids = (f: Frame) => (f.bundles ?? []).map((b) => b.entity.eid)

let shop = (): Graph => shopGraph()

let jobs = loadVocab({
  $defs: {
    job: {
      component: true,
      properties: {},
      status: { cancelled: 'cancelled', completed: 'done', default: 'open' },
    },
    completed: { component: true, properties: {} },
    cancelled: { component: true, properties: {} },
  },
})

// An open job, its status subscription opened once.
let marked = () => {
  let g = graph({ vocab: jobs, storage: ram(jobs) })
  g.apply([{ entity: { eid: 'job' }, job: {} }])
  let subs = subscriptions(g)
  let first = ear()
  subs.open(first.to, 'open', '.job.status=open')
  return { g, subs, first }
}

let retained = marked()
test('status subscriptions follow marks while retained', () => {
  let { g, subs, first } = retained
  assertEquals(first.take().map(ids), [['job']])
  subs.drop(first.to)
  g.apply([{ entity: { eid: 'job' }, completed: {} }])
  let next = ear()
  subs.open(next.to, 'open', '.job.status=open')
  assertEquals(next.take().map(ids), [[]])
})

// Reopened on the answer it retained while the job was completed.
let live = marked()
live.subs.drop(live.first.to)
live.g.apply([{ entity: { eid: 'job' }, completed: {} }])
let reopened = ear()
live.subs.open(reopened.to, 'open', '.job.status=open')
reopened.take()
test('status subscriptions follow marks while live', () => {
  let { g } = live
  g.apply([{ entity: { eid: 'job' }, completed: null }])
  assertEquals(reopened.take().map(ids), [['job']])
  g.apply([{ entity: { eid: 'job' }, cancelled: {} }])
  assertEquals(reopened.take().map((frame) => frame.gone), [['job']])
})

test('a subscription opens on the set it already selects', () => {
  let graph = shop()
  graph.apply([
    { entity: { eid: 'b1' }, book: { price: 12 } },
    { entity: { eid: 'b2' }, book: { price: 30 } },
  ])
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'cheap', '.book.price<20')
  let [first] = take()
  assertEquals(first.id, 'cheap')
  assertEquals(ids(first), ['b1'])
})

test('component-selected snapshots cover requested components, including absent ones', () => {
  let graph = shop()
  graph.apply([{ entity: { eid: 'b1', num: 1 }, book: { price: 12 } }], {
    trusted: true,
  })
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'books', '.book&?doc')
  let coverage: Frame['coverage'] = { b1: { book: true, doc: true } }
  assertEquals(take().map(told), [{
    bundles: [{ entity: { eid: 'b1', num: 1 }, book: { price: 12 } }],
    coverage,
  }])

  graph.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }])
  assertEquals(take().map(told), [{
    bundles: [{
      entity: { eid: 'b1', num: 1 },
      book: { price: 12 },
      doc: { title: 'Dune' },
    }],
    coverage,
  }])
  graph.apply([{ entity: { eid: 'b1' }, doc: null }])
  assertEquals(take().map(told), [{
    bundles: [{ entity: { eid: 'b1', num: 1 }, book: { price: 12 } }],
    coverage,
  }])
})

test('whole-entity subscription snapshots keep default whole coverage', () => {
  let graph = shop()
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let subs = subscriptions(graph)
  for (let query of ['.entity.eid=b1', '.book&*']) {
    let { to, take } = ear()
    subs.open(to, query, query)
    let [frame] = take()
    assertEquals(ids(frame), ['b1'])
    assertEquals(frame.coverage, undefined)
    subs.drop(to)
  }
})

// Restore a prepared set of shared watches once, then check every recipient
// and keep exercising its live updates below.
let restoring = () => {
  let g = shop()
  g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])

  let reads = 0, counts = 0
  let spy: Graph = {
    ...g,
    read: (q, opts) => (reads++, g.read(q, opts)),
    rows: (q, opts) => (counts++, g.rows(q, opts)),
  }
  let subs = subscriptions(spy)
  let ears = Array.from({ length: 4 }, ear)
  let openings = ears.flatMap(({ to }, i) => [
    { sink: to, id: `books${i}`, query: '.book.price<20' },
    { sink: to, id: `count${i}`, query: '.book&.count' },
  ])
  subs.restore(openings)
  return { g, subs, ears, reads: () => reads, counts: () => counts }
}
let restoredWatches = restoring()
let liveWatches = restoring()
for (let e of liveWatches.ears) e.take()

test('restoring shared watches reads each answer once and keeps each live', () => {
  let { ears } = restoredWatches
  assertEquals([restoredWatches.reads(), restoredWatches.counts()], [1, 1])
  for (let [i, e] of ears.entries()) {
    assertEquals(
      e.take().map((f) => [
        f.id,
        ids(f),
        'count' in f ? f.count : undefined,
      ]),
      [
        [`books${i}`, ['b1'], undefined],
        [`count${i}`, [], 1],
      ],
    )
  }
})

test('restored shared watches keep each answer live', () => {
  let { g, subs, ears } = liveWatches
  g.apply([{ entity: { eid: 'b2' }, book: { price: 9 } }])
  for (let [i, e] of ears.entries()) {
    assertEquals(
      e.take().map((f) => [
        f.id,
        ids(f),
        'count' in f ? f.count : undefined,
      ]),
      [
        [`books${i}`, ['b2'], undefined],
        [`count${i}`, [], 2],
      ],
    )
  }

  // A later watch shares the answer the restored ones keep current.
  let later = ear()
  subs.open(later.to, 'later', '.book.price<20')
  assertEquals(ids(later.take()[0]), ['b1', 'b2'])
  assertEquals(liveWatches.reads(), 1)
})

test('a commit pushes what the query selects, and nothing else', () => {
  let graph = shop()
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'cheap', '.book.price<20')
  take()

  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let [hit] = take()
  assertEquals(ids(hit), ['b1'])
  assertEquals(comp(hit.bundles![0], 'book').price, 12)

  // an entity the query does not select is never mentioned
  graph.apply([{ entity: { eid: 'b2' }, book: { price: 30 } }])
  assertEquals(take(), [])
})

test('backlinks change only when a referrer changes', () => {
  let g = shop()
  g.apply([{ entity: { eid: 'a1' }, doc: { title: 'Author' } }])
  let subs = subscriptions(g)
  let { to, take } = ear()
  subs.open(to, 'back', '.refs=a1&?book')
  assertEquals(take().map(ids), [[]])

  g.apply([{ entity: { eid: 'other' }, doc: { title: 'Elsewhere' } }])
  assertEquals(take(), [])

  g.apply([{
    entity: { eid: 'b1' },
    book: { author: 'a1' },
    doc: { body: 'A large body stays out of the backlink frame.' },
  }])
  let [joined] = take()
  assertEquals(ids(joined), ['b1'])
  assertEquals(joined.bundles?.[0].doc, undefined)
  g.apply([{ entity: { eid: 'b1' }, book: { author: null } }])
  assertEquals(take().map((f) => f.gone), [['b1']])
})

// A frame says the revision of the store its rows came from, and the one its
// subscription's frame before it said, so a subscriber can tell an older copy
// and a missed frame. The revision moves forward across a restart too.
test('a frame says its revision and the revision its subscription said before', () => {
  let graph = shop(), time = 100, heard: Frame[] = []
  let subs = subscriptions(graph, { now: () => time })
  subs.open((f) => void heard.push(f), 'cheap', '.book.price<20')
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 30 } }])
  let stamps = () => heard.splice(0).map((f) => [f.revision, f.since])
  equal(stamps(), [[100, undefined], [101, 100], [102, 101]])
  time = 150
  subscriptions(graph, { now: () => time })
    .open((f) => void heard.push(f), 'cheap', '.book.price<20')
  equal(stamps(), [[150, undefined]])
})

test('an aggregate is answered with its value, and again when it moves', () => {
  let graph = shop()
  graph.apply([{ entity: { eid: 'b1' }, book: { status: 'shelved' } }])
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'n', '.book&.count')
  subs.open(to, 'by', '.book&.tally=book.status')
  assertEquals(take(), [
    { id: 'n', count: 1 },
    { id: 'by', tally: { shelved: 1 } },
  ])
  graph.apply([{ entity: { eid: 'b2' }, book: { status: 'sold' } }])
  assertEquals(take(), [
    { id: 'n', count: 2 },
    { id: 'by', tally: { shelved: 1, sold: 1 } },
  ])
  // a commit that leaves the value where it was says nothing
  graph.apply([{ entity: { eid: 'b2' }, book: { price: 9 } }])
  assertEquals(take(), [])
})

test('a count without a component filter follows births and deaths', () => {
  let graph = shop(), subs = subscriptions(graph), e = ear()
  subs.open(e.to, 'all', '.count')
  assertEquals(e.take(), [{ id: 'all', count: 0 }])
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  assertEquals(e.take(), [{ id: 'all', count: 1 }])
  graph.apply([{ entity: { eid: 'b1' }, $delete: true }])
  assertEquals(e.take(), [{ id: 'all', count: 0 }])
})

// `*` asks which components an answer carries, not which entities belong, so a
// line wearing it subscribes exactly as the line without it does — incremental,
// judged per bundle. Read as a text term instead, it matched nothing and the
// subscription went silent (T-34070).
test('`*` projects, and never narrows a subscription', () => {
  let graph = shop()
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'cheap', '.book.price<20&*')
  take()

  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let [hit] = take()
  assertEquals(ids(hit), ['b1'])
  assertEquals(comp(hit.bundles![0], 'book').price, 12)

  graph.apply([{ entity: { eid: 'b2' }, book: { price: 30 } }])
  assertEquals(take(), [])
})

// What a frame says about its bundles, riders and coverage, and nothing else.
let told = (f: Frame) =>
  Object.fromEntries(
    Object.entries({
      bundles: f.bundles,
      coverage: f.coverage,
      peers: f.peers,
      peerCoverage: f.peerCoverage,
      peerGone: f.peerGone,
      gone: f.gone?.length ? f.gone : undefined,
    }).filter(([, v]) => v !== undefined),
  )
let author = (eid: string, title: string) => ({
  entity: { eid },
  doc: { title },
})

let projected = shop()
projected.apply([
  { entity: { eid: 'b1' }, doc: { title: 'Dune' }, book: { price: 12 } },
])
test('a projection sends what it names, and says what that covers', () => {
  let graph = projected
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'cheap', '.book.price<20&.fields=doc.title')
  let dune = { entity: { eid: 'b1' }, doc: { title: 'Dune' } }
  assertEquals(take().map(told), [{
    bundles: [dune],
    coverage: { b1: { doc: ['title'] } },
  }])

  graph.apply([{ entity: { eid: 'b2' }, book: { price: 9 } }])
  assertEquals(take().map(told), [{
    bundles: [{ entity: { eid: 'b2' } }],
    coverage: { b2: { doc: ['title'] } },
  }])
})

let markerProjection = (() => {
  let g = graph({ vocab: jobs, storage: ram(jobs) })
  g.apply([{ entity: { eid: 'job' }, job: {} }])
  let subs = subscriptions(g), sink = ear()
  let query = '.job .fields=completed'
  subs.open(sink.to, 'markers', query)
  let absent = sink.take()
  g.apply([{ entity: { eid: 'job' }, completed: {} }])
  let added = sink.take()
  subs.drop(sink.to)
  subs.open(sink.to, 'markers', query)
  let reopened = sink.take()
  g.apply([{ entity: { eid: 'job' }, completed: null }])
  let removed = sink.take()
  subs.drop(sink.to)
  return { absent, added, reopened, removed }
})()

test('projected markers update and survive reopening without changing membership', () => {
  let { absent, added, reopened, removed } = markerProjection
  assertEquals([absent, added, reopened, removed].map((fs) => fs.map(ids)), [
    [['job']],
    [['job']],
    [['job']],
    [['job']],
  ])
  assertEquals(absent[0].bundles?.[0].completed, undefined)
  assertEquals(added[0].bundles?.[0].completed, {})
  assertEquals(reopened[0].bundles?.[0].completed, {})
  assertEquals(removed[0].bundles?.[0].completed, undefined)
  assertEquals(absent[0].coverage, { job: { completed: [] } })
})

test('a projection carries what its paths reach, and follows it', () => {
  let graph = shop()
  graph.apply([
    author('a1', 'Ada'),
    author('a2', 'Bo'),
    { entity: { eid: 'b1' }, book: { price: 12, author: 'a1' } },
  ])
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'by', '.book&.fields=book.price,book.author.doc.title')
  let book = (author: string) => ({
    entity: { eid: 'b1' },
    book: { price: 12, author },
  })
  let covered = {
    coverage: { b1: { book: ['price', 'author'] } },
  }
  assertEquals(take().map(told), [{
    bundles: [book('a1')],
    ...covered,
    peers: [author('a1', 'Ada')],
    peerCoverage: { a1: { doc: ['title'] } },
  }])

  // a rename where a path reaches
  graph.apply([author('a1', 'Ada L')])
  assertEquals(take().map((f) => f.peers), [[author('a1', 'Ada L')]])

  // the reference moves: the new author rides and the old one leaves
  graph.apply([{ entity: { eid: 'b1' }, book: { author: 'a2' } }])
  assertEquals(take().map(told), [{
    bundles: [book('a2')],
    ...covered,
    peers: [author('a2', 'Bo')],
    peerCoverage: { a2: { doc: ['title'] } },
    peerGone: ['a1'],
  }])

  // and nothing rides once nothing selects the book
  graph.apply([{ entity: { eid: 'b1' }, $delete: true }])
  assertEquals(take().map(told), [{
    bundles: [],
    coverage: {},
    peers: [],
    peerCoverage: {},
    peerGone: ['a2'],
    gone: ['b1'],
  }])
})

test('an entity that stops matching is reported gone', () => {
  let graph = shop()
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'cheap', '.book.price<20')
  take()

  graph.apply([{ entity: { eid: 'b1' }, book: { price: 99 } }])
  let [left] = take()
  assertEquals(left.gone, ['b1'])
  assertEquals(ids(left), [])
})

test('a deleted member is reported gone', () => {
  let graph = shop()
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'cheap', '.book.price<20')
  take()

  graph.apply([{ entity: { eid: 'b1' }, $delete: true }])
  assertEquals(take()[0].gone, ['b1'])
})

test('the raw feed carries the batch exactly as it was applied', () => {
  let graph = shop()
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'all', true)
  assertEquals(take(), []) // a raw feed has no opening set

  // The same answer the writer got: one bundle per entity, its patch and its
  // stamp together — and none of the `$` keys the phases spoke with (T-34294).
  graph.apply([{
    entity: { eid: 'b1' },
    doc: { title: 'Spring' },
    $actor: { by: ADA },
  }])
  let [batch] = take()
  assertEquals(batch.id, 'all')
  assertEquals(batch.bundles!.length, 1)
  let [one] = batch.bundles!
  assertEquals(comp(one, 'doc'), { title: 'Spring' })
  assertEquals(comp(one, 'created').by, ADA)
  assert(comp(one, 'created').at != null)
  assertEquals(one.$actor, undefined)
})

let windowed = shop()
windowed.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
test('a windowed query re-reads its whole answer', () => {
  let graph = windowed
  let subs = subscriptions(graph)
  let { to, take } = ear()
  // `.limit` pages newest-first, so this set can change when an entity the
  // batch never named moves — the fallback path, not the per-bundle test.
  subs.open(to, 'newest', '.book.price<20&.limit=1')
  assertEquals(ids(take()[0]), ['b1'])

  graph.apply([{ entity: { eid: 'b2' }, book: { price: 10 } }])
  let [moved] = take()
  assertEquals(ids(moved), ['b2'])
  assertEquals(moved.gone, ['b1'])
})

let ownerWindow = () => {
  let g = shop()
  g.apply([
    { entity: { eid: 'b1' }, book: { price: 12 } },
    { entity: { eid: 'b2' }, book: { price: 15 } },
    { entity: { eid: 'r1' }, review: { book: 'b1', stars: 3 } },
    { entity: { eid: 'r2' }, review: { book: 'b2', stars: 4 } },
  ])
  let reads: string[] = []
  let spy: Graph = {
    ...g,
    read: (q, o) => (reads.push(String(q)), g.read(q, o)),
  }
  let subs = subscriptions(spy)
  let { to, take } = ear()
  let query = '.review.book=b1&.order=-review.stars&.limit=1'
  subs.open(to, 'reviews', query)
  let first = take()[0]
  reads.length = 0
  return { g, reads, take, first }
}
let fixedOwner = ownerWindow()
let departingOwner = ownerWindow()
departingOwner.g.apply([{
  entity: { eid: 'r2' },
  review: { stars: 5, book: 'b1' },
}])
departingOwner.take()

test('a windowed query ignores writes outside its fixed owner', () => {
  let { g, reads, take, first } = fixedOwner
  assertEquals(ids(first), ['r1'])
  g.apply([{ entity: { eid: 'r2' }, review: { stars: 5 } }])
  assertEquals(reads, [])
  assertEquals(take(), [])

  g.apply([{ entity: { eid: 'r2' }, review: { book: 'b1' } }])
  assertEquals(ids(take()[0]), ['r2'])
})

test('a windowed query refills when a member leaves its fixed owner', () => {
  let { g, take } = departingOwner
  g.apply([{ entity: { eid: 'r2' }, review: { book: 'b2' } }])
  let [left] = take()
  assertEquals(ids(left), ['r1'])
  assertEquals(left.gone, ['r2'])
})

// Two books with a review each, a backlink subscription opened on the first,
// its reads followed from there.
let backlinked = (more: string) => {
  let g = shop()
  let [b1, b2] = [derivedEid('fixture:b1'), derivedEid('fixture:b2')]
  g.apply([
    { entity: { eid: b1 }, book: { price: 12 } },
    { entity: { eid: b2 }, book: { price: 15 } },
    { entity: { eid: 'r1' }, review: { book: b1, stars: 3 } },
    { entity: { eid: 'r2' }, review: { book: b2, stars: 4 } },
  ])
  let reads: string[] = []
  let spy: Graph = {
    ...g,
    read: (q, o) => (reads.push(String(q)), g.read(q, o)),
  }
  let e = ear()
  subscriptions(spy).open(e.to, 'refs', `.refs=${b1}&?review${more}`)
  let first = e.take()
  reads.length = 0
  return { g, b1, b2, reads, e, first }
}

for (let [name, more] of [['', ''], ['windowed ', '&.limit=5']]) {
  let other = backlinked(more)
  test(`a ${name}backlink query ignores writes to what references something else`, () => {
    let { g, b2, reads, e, first } = other
    assertEquals(first.map(ids), [['r1']])
    g.apply([
      { entity: { eid: 'r2' }, review: { stars: 5 } },
      { entity: { eid: 'r3' }, review: { book: b2, stars: 1 } },
    ])
    assertEquals([reads, e.take()], [[], []])
  })

  let moving = backlinked(more)
  test(`a ${name}backlink query hears a reference move onto its entity`, () => {
    let { g, b1, e } = moving
    g.apply([{ entity: { eid: 'r2' }, review: { book: b1 } }])
    assertEquals(e.take().map((f) => ids(f).includes('r2')), [true])
  })
}

test('windowed property filters skip births without their components', () => {
  let g = shop()
  let reads: string[] = []
  let spy: Graph = {
    ...g,
    read: (q, o) => (reads.push(String(q)), g.read(q, o)),
  }
  let subs = subscriptions(spy), e = ear()
  let review = '.review.stars=3&?created&.order=-created.at&.limit=10'
  let book = '.book.price=9&?created&.order=-created.at&.limit=10'
  let bare = '.review&?created&.limit=10'
  subs.open(e.to, 'reviews', review)
  subs.open(e.to, 'books', book)
  subs.open(e.to, 'bare', bare)
  e.take()
  reads = []

  g.apply([{ entity: { eid: 'note' }, doc: { title: 'Unrelated' } }])
  assertEquals([reads, e.take()], [[], []])

  g.apply([{ entity: { eid: 'r1' }, review: { stars: 3 } }])
  assertEquals(reads, [])
  assertEquals(e.take().map((f) => [f.id, ids(f)]), [
    ['reviews', ['r1']],
    ['bare', ['r1']],
  ])

  reads = []
  g.apply([{ entity: { eid: 'b1' }, book: { price: 9 } }])
  assertEquals(reads, [])
  assertEquals(e.take().map((f) => [f.id, ids(f)]), [['books', ['b1']]])

  reads = []
  g.apply([{ entity: { eid: 'b1' }, book: null }])
  assertEquals(reads, [])
  assertEquals(e.take().map((f) => [f.id, f.gone]), [['books', ['b1']]])
})

let createdWindow = (() => {
  let g = graph({
    storage: ram(shopVocab),
    vocab: shopVocab,
    provenance: () => ({ kind: 'created' }),
  })
  g.apply([{ entity: { eid: 'owner' }, book: {} }])
  g.apply([{ entity: { eid: 'r1' }, review: { book: 'owner' } }], {
    now: '2026-01-01T00:00:00.000Z',
  })
  let reads: string[] = []
  let spy: Graph = {
    ...g,
    read: (q, o) => (reads.push(String(q)), g.read(q, o)),
  }
  let subs = subscriptions(spy), e = ear()
  let query = '.review.book=owner&?created&.order=-created.at&.limit=10'
  subs.open(e.to, 'reviews', query)
  e.take()
  reads = []

  return { g, reads, e, query }
})()

test('a created edit on a member refreshes its window', () => {
  let { g, reads, e } = createdWindow
  g.apply([{ entity: { eid: 'r1' }, doc: { title: 'Edited' } }], {
    now: '2026-01-02T00:00:00.000Z',
  })
  assertEquals(reads, [])
  let [frame] = e.take()
  assertEquals(ids(frame), ['r1'])
  assertEquals(
    comp(frame.bundles![0], 'created').at,
    '2026-01-02T00:00:00.000Z',
  )
})

test('a derived value can join a window without its component', () => {
  let store = storage(open(':memory:'), shopVocab, {
    derived: {
      'review.stars': {
        tag: 'number',
        worn: false,
        expr: () => lit(3),
      },
      'review.book': {
        tag: 'eid',
        worn: false,
        expr: () => lit('owner'),
      },
    },
  })
  store.install()
  let g = graph({ storage: store, vocab: shopVocab })
  let subs = subscriptions(g), e = ear()
  subs.open(e.to, 'derived', '.review.stars>0&?created&.limit=10')
  subs.open(e.to, 'ref', '.review.book=owner&?created&.limit=10')
  e.take()

  g.apply([{ entity: { eid: 'note' }, doc: { title: 'A note' } }])
  assertEquals(e.take().map((f) => [f.id, ids(f)]), [
    ['derived', ['note']],
    ['ref', ['note']],
  ])
})

test('a derived value that needs its component skips births without it', () => {
  let store = storage(open(':memory:'), shopVocab, {
    derived: { 'review.stars': { tag: 'number', expr: () => lit(3) } },
  })
  store.install()
  let g = graph({ storage: store, vocab: shopVocab })
  let reads: string[] = []
  let spy: Graph = {
    ...g,
    read: (q, o) => (reads.push(String(q)), g.read(q, o)),
  }
  let subs = subscriptions(spy), e = ear()
  let query = '.review.stars=3&?created&.order=-created.at&.limit=10'
  subs.open(e.to, 'derived', query)
  e.take()
  reads = []

  g.apply([{ entity: { eid: 'note' }, doc: { title: 'A note' } }])
  assertEquals([reads, e.take()], [[], []])
  g.apply([{ entity: { eid: 'r1' }, review: { book: null } }])
  assertEquals(e.take().map((f) => [f.id, ids(f)]), [['derived', ['r1']]])
})

test('commits made while a pass reads are one pass after it', async () => {
  let g = shop()
  g.apply([
    { entity: { eid: 'old1' }, book: { price: 99 } },
    { entity: { eid: 'old2' }, book: { price: 100 } },
  ])
  let gate: Promise<void> | undefined
  let reads: string[] = []
  let spy: Graph = {
    ...g,
    read: (q, o) => {
      reads.push(String(q))
      return gate ? gate.then(() => g.read(q, o)) : g.read(q, o)
    },
  }
  let subs = subscriptions(spy), e = ear()
  let window = '.book&.order=book.price&.limit=2'
  subs.open(e.to, 'cheapest', window)
  e.take()
  reads = []
  let hold = Promise.withResolvers<void>()
  gate = hold.promise
  for (let [eid, price] of [['b1', 9], ['b2', 5], ['b3', 7]] as const) {
    g.apply([{ entity: { eid }, book: { price } }])
  }
  hold.resolve()
  await subs.commit([])
  assertEquals(reads.filter((q) => q.startsWith(window)).length, 2)
  assertEquals(e.take().map(ids).at(-1), ['b2', 'b3'])
})

test('OR and absence keep births eligible for a window', () => {
  let g = shop(), subs = subscriptions(g), e = ear()
  let heard = () => e.take().map((f) => [f.id, ids(f).sort()])
  subs.open(
    e.to,
    'either',
    '(.book.price<20|.review.stars>0)&?created&.limit=10',
  )
  subs.open(e.to, 'without', '!doc&.limit=10')
  subs.open(e.to, 'unequal', '.book.price!=20&.limit=10')
  e.take()

  g.apply([{ entity: { eid: 'r1' }, review: { stars: 3 } }])
  assertEquals(heard(), [
    ['either', ['r1']],
    ['without', ['r1']],
    ['unequal', ['r1']],
  ])
  g.apply([{ entity: { eid: 'b1' }, book: { price: 9 } }])
  assertEquals(heard(), [
    ['either', ['b1', 'r1']],
    ['without', ['b1', 'r1']],
    ['unequal', ['b1', 'r1']],
  ])
  g.apply([{ entity: { eid: 'note' }, doc: { title: 'Has doc' } }])
  // The other two windows did not move, so they are not sent again.
  assertEquals(heard(), [['unequal', ['b1', 'note', 'r1']]])
})

// The shop again, where a book also counts its reviews: a computed property
// whose value lives on other entities, and says so with `reads`.
let rated = (reads = ['review']): Graph => {
  let vocab = loadVocab([...shopVocab.docs, {
    $defs: {
      book: {
        component: true,
        extends: true,
        type: 'object',
        properties: {
          reviewed: { type: 'number', computed: true, reads },
        },
      },
    },
  }])
  let store = storage(
    open(':memory:'),
    vocab,
    {
      derived: {
        'book.reviewed': {
          tag: 'number',
          expr: (o) =>
            sub(select({
              cols: [count()],
              from: table('review', 'r'),
              where: eq(col('book', 'r'), o),
            })),
        },
      },
    },
  )
  store.install()
  return graph({ storage: store, vocab })
}

test('a referenced computed dependency refreshes only its owner', () => {
  let g = rated(['review.book'])
  g.apply([
    { entity: { eid: 'b1' }, book: { price: 12 } },
    { entity: { eid: 'b2' }, book: { price: 15 } },
  ])
  let reads: unknown[] = []
  let spy: Graph = {
    ...g,
    read: (q, o) => (reads.push(q), g.read(q, o)),
  }
  let subs = subscriptions(spy)
  let one = ear()
  let two = ear()
  let query = '.book&.book.reviewed>=0&.fields=book.reviewed'
  subs.open(one.to, 'books', query)
  subs.open(two.to, 'books', query)
  one.take()
  two.take()
  reads.length = 0

  g.apply([{ entity: { eid: 'r1' }, review: { book: 'b1', stars: 5 } }])
  assertEquals(reads.length, 1)
  assertEquals(reads[0], query + '&.entity.eid=b1')
  assertEquals(one.take().map(ids), [['b1']])
  assertEquals(two.take().map(ids), [['b1']])

  reads.length = 0
  g.apply([{ entity: { eid: 'r1' }, review: { stars: 4 } }])
  assertEquals(reads.length, 1)
  assertEquals(one.take().map(ids), [['b1']])
  assertEquals(two.take().map(ids), [['b1']])

  // A removed reference has no owner to read after the commit. Its old owner
  // still loses a review, so the complete answer must be checked.
  reads.length = 0
  g.apply([{ entity: { eid: 'r1' }, $delete: true }])
  assertEquals(reads, [query])
  assertEquals(one.take().map(ids), [['b1', 'b2']])
  assertEquals(two.take().map(ids), [['b1', 'b2']])
})

test('a subscription to an entity’s history hears each change', () => {
  let vocab = loadVocab([...shopVocab.docs, journalDoc])
  let sql = open(':memory:')
  let options = { versions: true, feed: false }
  let store = storage(sql, vocab, {
    backed: backed(vocab),
    history: history(options),
  })
  for (let s of ddl(vocab)) sql.query(s)
  store.install()
  let g = graph({
    storage: store,
    vocab,
    plugins: plugins({ storage: store, vocab }, options),
  })
  g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let subs = subscriptions(g)
  let { to, take } = ear()
  let price = (f: Frame) =>
    (f.bundles ?? []).map((b) =>
      (comp(b, '_change').value as { price: number }).price
    )
  subs.open(to, 'history', '._change.target=b1')
  assertEquals(take().map(price), [[12]])
  g.apply([{ entity: { eid: 'b1' }, book: { price: 9 } }])
  assertEquals(take().map(price), [[12, 9]])
})

test('a computed property reading its own row refreshes that row', () => {
  let vocab = loadVocab([...shopVocab.docs, {
    $defs: {
      book: {
        component: true,
        extends: true,
        type: 'object',
        properties: {
          kind: { type: 'string', computed: true, reads: ['book.status'] },
        },
      },
    },
  }])
  let store = storage(open(':memory:'), vocab, {
    derived: {
      'book.kind': {
        tag: 'text',
        deps: ['book'],
        expr: () => col('status', 'book'),
      },
    },
  })
  store.install()
  let g = graph({ storage: store, vocab })
  g.apply([
    { entity: { eid: 'b1' }, book: { status: 'shelved' } },
    { entity: { eid: 'b2' }, book: { status: 'shelved' } },
  ])
  let reads: string[] = []
  let spy: Graph = {
    ...g,
    read: (q, o) => (reads.push(String(q)), g.read(q, o)),
  }
  let subs = subscriptions(spy)
  let { to, take } = ear()
  let q = '.book&(.book.kind=shelved|.book.price>100)&.fields=book.kind'
  subs.open(to, 'shelved', q)
  assertEquals(ids(take()[0]), ['b1', 'b2'])
  reads.length = 0

  g.apply([{ entity: { eid: 'b1' }, book: { status: 'sold' } }])
  assertEquals(reads, [q + '&.entity.eid=b1'])
  assertEquals(take()[0].gone, ['b1'])

  reads.length = 0
  g.apply([{ entity: { eid: 'b2' }, book: { price: 10 } }])
  assertEquals(reads, [q + '&.entity.eid=b2'])
  assertEquals(ids(take()[0]), ['b2'])
})

test('a refresh follows its query onto the entities it reads', () => {
  let g = rated()
  g.apply([
    { entity: { eid: 'b1' }, book: { price: 12 } },
    { entity: { eid: 'b2' }, book: { price: 15, author: 'a1' } },
    { entity: { eid: 'a1' }, doc: { title: 'Bo' } },
  ])
  let subs = subscriptions(g)
  let { to, take } = ear()
  subs.open(to, 'liked', '.book&.book.reviewed>0')
  subs.open(to, 'ada', '.book.author.doc.title=Ada')
  take()

  // a review moves the count it is read into, and its deletion moves it back
  g.apply([{ entity: { eid: 'r1' }, review: { stars: 5, book: 'b1' } }])
  assertEquals(take().map(ids), [['b1']])
  g.apply([{ entity: { eid: 'r1' }, $delete: true }])
  assertEquals(take().map((f) => f.gone), [['b1']])

  // a rename one hop away moves the book that names its author
  g.apply([{ entity: { eid: 'a1' }, doc: { title: 'Ada' } }])
  assertEquals(take().map(ids), [['b2']])
})

let irrelevantCommit = (() => {
  let g = shop()
  let count = { runs: 0 }
  let spy: Graph = {
    ...g,
    read: (q, o) => (count.runs++, g.read(q, o)),
    rows: (q, o) => (count.runs++, g.rows(q, o)),
  }
  let subs = subscriptions(spy)
  let { to, take } = ear()
  subs.open(to, 'newest', '.book&.book.price<20&.limit=1')
  subs.open(to, 'n', '.book&.count')
  take()
  let before = count.runs

  return { g, count, take, before }
})()

test('a commit that touches nothing a query reads does not run it', () => {
  let { g, count, take, before } = irrelevantCommit
  g.apply([{ entity: { eid: 'n1' }, doc: { title: 'a note' } }])
  assertEquals([count.runs - before, take()], [0, []])

  g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  assertEquals(take().map((f) => f.id), ['newest', 'n'])
})

// One subscription to `query`, counting the reads its refreshes make: what it
// hears, and how many reads since last asked.
let watched = (g: Graph, query: string) => {
  let n = 0
  let spy: Graph = { ...g, read: (q, o) => (n++, g.read(q, o)) }
  let { to, take } = ear()
  subscriptions(spy).open(to, 'w', query)
  let first = take()
  n = 0
  let reads = () => {
    let read = n
    n = 0
    return read
  }
  return { first, take, reads }
}

let walking = (() => {
  let g = shop()
  g.apply([
    { entity: { eid: 'a1' }, doc: { title: 'Ada' } },
    { entity: { eid: 'b1' }, book: { price: 30, author: 'a1' } },
    { entity: { eid: 'b2' }, book: { price: 10, author: 'b1' } },
  ])
  // b2 reaches Ada through b1, which the answer never selects
  let w = watched(g, '.book.author->a1&.book.price<20')
  return { g, w }
})()

test('a walk runs again only after a commit that moves what it steps through', () => {
  let { g, w } = walking
  assertEquals(w.first.map(ids), [['b2']])

  g.apply([{ entity: { eid: 'n1' }, doc: { title: 'a note' } }])
  assertEquals([w.reads(), w.take()], [0, []])
  g.apply([{ entity: { eid: 'b1' }, book: { author: 'n1' } }])
  assertEquals(w.take().map((f) => f.gone), [['b2']])
})

// Notes that cite one another, as edges (@yaks/edge).
let citing = loadVocab([edgeDoc, {
  $defs: {
    doc: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
    cites: { component: true, type: 'object', edge: true },
  },
}], [edgeKeywords])

test('a walk over a relation runs again only after its edges move', () => {
  let g = graph({ vocab: citing, storage: ram(citing) })
  g.apply([
    { entity: { eid: 'n1' }, doc: { title: 'first' } },
    { entity: { eid: 'n2' }, doc: { title: 'second' } },
  ])
  let w = watched(g, '.cites->n1')
  g.apply([{ entity: { eid: 'n2' }, doc: { title: 'the second' } }])
  assertEquals([w.reads(), w.take()], [0, []])
  g.apply([link('n2', 'cites', 'n1')])
  assertEquals(w.take().map(ids), [['n2']])
})

let deletingNonmembers = (() => {
  let g = shop()
  g.apply([
    { entity: { eid: 'b1' }, book: { price: 12 } },
    { entity: { eid: 'b2' }, book: { price: 15 } },
    { entity: { eid: 'n1' }, doc: { title: 'a note' } },
  ])
  let w = watched(g, '.book&.order=-book.price&.limit=1')
  return { g, w }
})()

test('deleting what an answer each entity decides never held does not run it', () => {
  let { g, w } = deletingNonmembers
  assertEquals(w.first.map(ids), [['b2']])

  g.apply([{ entity: { eid: 'b1' }, $delete: true }])
  g.apply([{ entity: { eid: 'n1' }, $delete: true }])
  assertEquals([w.reads(), w.take()], [0, []])
  g.apply([{ entity: { eid: 'b2' }, $delete: true }])
  assertEquals(w.take().map((f) => f.gone), [['b2']])
})

let selectedMember = (() => {
  let g = shop()
  g.apply([{
    entity: { eid: 'b1' },
    book: { price: 13 },
    doc: { title: 'A title' },
  }])
  let reads: string[] = []
  let spy: Graph = {
    ...g,
    read: (q, opts) => (reads.push(`read ${q}`), g.read(q, opts)),
  }
  let subs = subscriptions(spy), e = ear()
  subs.open(e.to, 'doc', '.book&?doc&.limit=1')
  subs.open(e.to, 'whole', '.book&*&.limit=1')
  e.take()
  reads.length = 0
  return { g, e, reads }
})()

let unrelatedMember = (() => {
  let g = shop()
  g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let reads: string[] = []
  let spy: Graph = {
    ...g,
    get: (
      eids,
      names,
    ) => (reads.push(`get ${eids.join(',')} ${names?.join(',') ?? '*'}`),
      g.get(eids, names)),
    read: (q, opts) => (reads.push(`read ${q}`), g.read(q, opts)),
  }
  let subs = subscriptions(spy)
  let e = ear()
  subs.open(e.to, 'routed', '.book&.book.price<20')
  subs.open(e.to, 'window', '.book&.book.price<20&.limit=1')
  e.take()
  reads.length = 0
  return { g, e, reads }
})()

test('an unrelated change to a member does not read or repeat its answer', () => {
  let { g, e } = unrelatedMember
  g.apply([{ entity: { eid: 'b1' }, doc: { title: 'A title' } }])
  assertEquals(unrelatedMember.reads, [])
  assertEquals(e.take(), [])

  g.apply([{ entity: { eid: 'b1' }, book: { price: 13 } }])
  assertEquals(unrelatedMember.reads, [
    'get b1 book',
    'read .book&.book.price<20&.limit=1',
  ])
  assertEquals(e.take().map((f) => f.id), ['routed', 'window'])

  let selected = selectedMember
  selected.g.apply([{ entity: { eid: 'b1' }, doc: { title: 'A new title' } }])
  assertEquals(selected.e.take().map((f) => f.id), ['doc', 'whole'])
  assertEquals(selected.reads.filter((r) => r.startsWith('read ')).length, 2)
})

test('a component a query holds out is not one its members wear', () => {
  let g = shop()
  let subs = subscriptions(g)
  let { to, take } = ear()
  subs.open(to, 'plain', '.book.price<20&!doc&.limit=5')
  take()

  g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  assertEquals(take().map(ids), [['b1']])
  g.apply([{ entity: { eid: 'b1' }, doc: { title: 'titled' } }])
  assertEquals(take().map((f) => f.gone), [['b1']])
})

test('a query the graph cannot answer is refused, not held', () => {
  let graph = shop()
  let subs = subscriptions(graph)
  let { to, take } = ear()
  subs.open(to, 'bad', '.colour=red')
  let [said] = take()
  assertEquals(said.id, 'bad')
  assert(said.refused)
  assert(said.bundles == null)

  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  assertEquals(take(), [])
})

test('closing and dropping stop the pushes', () => {
  let graph = shop()
  let subs = subscriptions(graph)
  let one = ear()
  let two = ear()
  subs.open(one.to, 'cheap', '.book.price<20')
  subs.open(two.to, 'cheap', '.book.price<20')
  one.take()
  two.take()

  subs.close(one.to, 'cheap')
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  assertEquals(one.take(), [])
  assertEquals(ids(two.take()[0]), ['b1'])

  subs.drop(two.to)
  graph.apply([{ entity: { eid: 'b2' }, book: { price: 9 } }])
  assertEquals(two.take(), [])
})

// A graph that counts the reads a registry asks of it.
let counted = () => {
  let g = shop(), n = { reads: 0 }
  let spy: Graph = {
    ...g,
    read: (q, opts) => (n.reads++, g.read(q, opts)),
    get: (eids, comps, opts) => (n.reads++, g.get(eids, comps, opts)),
  }
  return { g, spy, n }
}

test('a watch asked again after closing answers from memory, as it stands now', async () => {
  for (let query of ['.book.price<20', '.book.price<20&*']) {
    let { g, spy, n } = counted()
    await g.apply([
      { entity: { eid: 'b1' }, book: { price: 12 } },
      { entity: { eid: 'b2' }, book: { price: 9 } },
      { entity: { eid: 'b3' }, book: { price: 5 } },
    ])
    let subs = subscriptions(spy)
    let e = ear()
    await subs.open(e.to, 'cheap', query)
    await subs.close(e.to, 'cheap')
    // Joined, edited, left, deleted and untouched while nobody watched.
    await g.apply([
      { entity: { eid: 'b4' }, book: { price: 3 }, doc: { title: 'New' } },
      { entity: { eid: 'b1' }, book: { price: 15 }, doc: { title: 'Dune' } },
      { entity: { eid: 'b2' }, book: { price: 30 } },
      { entity: { eid: 'b3' }, $delete: true },
    ])
    await tick()
    let before = n.reads
    await subs.open(e.to, 'again', query)
    assertEquals(n.reads, before)
    // An answer is a set: its order is not part of it.
    let set = (f?: Frame) => ({
      ...f,
      bundles: f?.bundles?.toSorted((a, b) =>
        a.entity.eid.localeCompare(b.entity.eid)
      ),
      transientReset: f?.transientReset?.toSorted(),
    })
    let fresh = ear()
    await subscriptions(g).open(fresh.to, 'again', query)
    assertEquals(set(e.take().at(-1)), set(fresh.take()[0]))
  }
})

test('watches asking the same query share one answer', async () => {
  let { g, spy, n } = counted()
  await g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let subs = subscriptions(spy)
  let one = ear(), two = ear()
  await subs.open(one.to, 'cheap', '.book.price<20&*')
  let before = n.reads
  await subs.open(two.to, 'cheap', '.book.price<20&*')
  assertEquals(n.reads, before)
  assertEquals(two.take(), one.take())
  await g.apply([{ entity: { eid: 'b2' }, book: { price: 9 } }])
  await tick()
  assertEquals(two.take(), one.take())
})

test('explicit dependency invalidation refreshes a query on unrelated writes', async () => {
  let g = shop()
  await g.apply([{ entity: { eid: 'book' }, book: { price: 3 } }])
  let subs = subscriptions(g, {
    invalidate: (query, applied) =>
      query == '.book' && applied.some((b) => b.doc != null),
  })
  let e = ear()
  await subs.open(e.to, 'books', '.book')
  e.take()
  await g.apply([{
    entity: { eid: 'note' },
    doc: { title: 'changed dependency' },
  }])
  assertEquals(e.take().map(ids), [['book']])
  subs.drop(e.to)
})

// A generic reader translation: the storage speaks price, an older caller cost.
let costView = (g: Graph, async = false) => {
  g.use({
    name: 'cost-reader',
    ask: (ctx, ast) =>
      queryMap(ast, (c) =>
        c.kind == 'pred' &&
          c.path.join('.') == 'book.cost'
          ? {
            ...c,
            path: ['book', 'price'],
            ...(ctx.opts.speaks?.shop == 1
              ? { value: { kind: 'scalar' as const, raw: '10' } }
              : {}),
          }
          : c.kind == 'fields'
          ? {
            ...c,
            fields: c.fields.map((f) =>
              f.path.join('.') == 'book.cost'
                ? { ...f, path: ['book', 'price'] }
                : f
            ),
          }
          : c),
    answer: (ctx, bundles) => {
      let out = bundles.map((b) => {
        if (ctx.opts.speaks?.shop != 0 || !b.book) return b
        let { price, ...book } = b.book as Record<string, unknown>
        return {
          ...b,
          book: { ...book, ...price !== undefined ? { cost: price } : {} },
        }
      })
      return async ? Promise.resolve(out) : out
    },
  })
  return g
}

for (let async of [false, true]) {
  test(`subscriptions answer caller views on opening, refresh, raw feed and restore (${async})`, async () => {
    let g = costView(shop(), async), subs = subscriptions(g)
    let old = { speaks: { shop: 0 } },
      prior = ear(),
      current = ear(),
      raw = ear()
    await subs.open(prior.to, 'old', '.book.cost<20&.order=book.price', old)
    await subs.open(current.to, 'new', '.book.price<20&.order=book.price')
    await subs.open(raw.to, 'raw', true, old)
    prior.take()
    current.take()
    raw.take()
    await g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
    await until(
      () =>
        prior.take().some((f) =>
          f.bundles?.some((b) => comp(b, 'book').cost == 12)
        ),
      { label: 'old reader' },
    )
    await until(
      () =>
        current.take().some((f) =>
          f.bundles?.some((b) => comp(b, 'book').price == 12)
        ),
      { label: 'current reader' },
    )
    await until(
      () =>
        raw.take().some((f) =>
          f.bundles?.some((b) => comp(b, 'book').cost == 12)
        ),
      { label: 'raw reader' },
    )
    equal(
      (await subs.snapshot('.book.cost<20', old) as Bundle[]).map((b) =>
        comp(b, 'book')
      ),
      [{ cost: 12 }],
    )
    let restored = ear()
    await subs.restore([{
      sink: restored.to,
      id: 'restored',
      query: '.book.cost<20',
      opts: old,
    }])
    await until(
      () =>
        restored.take().some((f) =>
          f.bundles?.some((b) => comp(b, 'book').cost == 12)
        ),
      { label: 'restored reader' },
    )
    await g.apply([{ entity: { eid: 'b1' }, book: { price: 30 } }])
    await until(() => restored.take().some((f) => f.gone?.includes('b1')), {
      label: 'restored departure',
    })
  })
}

let translated = costView(shop())
translated.apply([{
  entity: { eid: 'b1' },
  book: { price: 12, status: 'draft' },
}])
test('caller projections translate coverage as well as field values', () => {
  let g = translated, subs = subscriptions(g), e = ear()
  subs.open(e.to, 'cost', '.book&.fields=book.cost', { speaks: { shop: 0 } })
  let [f] = e.take()
  equal(f.bundles?.map((b) => comp(b, 'book')), [{ cost: 12 }])
  equal(f.coverage, { b1: { book: ['cost'] } })
})

test('refresh caches separate the same query spoken by different callers', () => {
  let g = costView(shop()),
    subs = subscriptions(g),
    old = ear(),
    current = ear()
  let query = '.book.cost<20&.order=book.price'
  subs.open(old.to, 'old', query, { speaks: { shop: 0 } })
  subs.open(current.to, 'current', query, { speaks: { shop: 1 } })
  old.take()
  current.take()
  g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  equal(old.take().map(ids), [['b1']])
  equal(current.take(), [])
})

test('raw feeds preserve clears while snapshot readers can supply defaults', () => {
  let g = shop()
  g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  g.use({
    name: 'price-default',
    answer: (ctx, bundles) =>
      bundles.map((b) =>
        b.book
          ? {
            ...b,
            book: {
              cost: (b.book as Record<string, unknown>).price ??
                (ctx.opts.patch ? null : 0),
            },
          }
          : b
      ),
  })
  let subs = subscriptions(g), snapshots = ear(), patches = ear()
  subs.open(snapshots.to, 'snapshots', '.book')
  subs.open(patches.to, 'patches', true)
  snapshots.take()
  patches.take()
  g.apply([{ entity: { eid: 'b1' }, book: { price: null } }])
  equal(patches.take().map((f) => comp(f.bundles![0], 'book').cost), [null])
  equal(snapshots.take().map((f) => comp(f.bundles![0], 'book').cost), [0])
  equal((subs.snapshot('.book') as Bundle[]).map((b) => comp(b, 'book').cost), [
    0,
  ])
})

test('local ordered windows query members and births, refill from unseen rows after deletion', () => {
  let g = shop(), reads: string[] = []
  let spy: Graph = {
    ...g,
    read: (q, o) => (reads.push(String(q)), g.read(q, o)),
  }
  g.apply(
    Array.from(
      { length: 100 },
      (_, n) => ({ entity: { eid: `old-${n}` }, book: { price: n + 10 } }),
    ),
  )
  let s = subscriptions(spy), e = ear()
  let window = '.book&.order=book.price&.limit=2'
  s.open(e.to, 'window', window)
  e.take()
  reads = []
  g.apply([{ entity: { eid: 'new' }, book: { price: 1 } }])
  assertEquals(e.take().map(ids).at(-1), ['new', 'old-0'])
  assertEquals(reads.length, 1)
  assertEquals(reads[0].startsWith(window + '&.entity.eid='), true)
  reads = []
  g.apply([{ entity: { eid: 'new' }, book: { price: 20 } }])
  assertEquals(e.take().map(ids).at(-1), ['old-0', 'old-1'])
  assertEquals(reads, [window])
  reads = []
  g.apply([{ entity: { eid: 'old-0' }, $delete: true }])
  assertEquals(e.take().map(ids).at(-1), ['old-1', 'old-2'])
  assertEquals(reads, [window])
})

let underfilled: [string, Bundle, string[]][] = [
  ['a birth', { entity: { eid: 'new-under' }, book: { price: 1 } }, []],
  ['an edit', { entity: { eid: 'underC' }, book: { price: -1 } }, []],
  ['a member leaves', { entity: { eid: 'underC' }, book: null }, ['underC']],
]
for (let [what, change, gone] of underfilled) {
  test(`an underfilled window keeps query order after ${what}`, () => {
    let g = shop(), reads: string[] = []
    g.storage.tx((tx) =>
      tx.patch(Array.from({ length: 3 }, (_, i) => ({
        entity: { eid: 'under' + String.fromCharCode(65 + i) },
        book: { price: i },
      })))
    )
    let spy: Graph = {
      ...g,
      read: (q, o) => (reads.push(String(q)), g.read(q, o)),
    }
    let s = subscriptions(spy), e = ear()
    let query = '.book&.order=book.price&.limit=10' as const
    s.open(e.to, 'under', query)
    e.take()
    reads = []
    g.apply([change])
    let [frame] = e.take()
    assertEquals(frame.reset, true)
    assertEquals(frame.gone, gone)
    assertEquals(
      ids(frame),
      (g.read(query) as Bundle[]).map((b) => b.entity.eid),
    )
    assertEquals(reads.length, 1)
    assert(reads[0].startsWith(query + '&.entity.eid='))
  })
}

// A page lets go of watches faster than it asks for them again (each list it
// shows names its rows). Closed answers stand for the newest few, however
// empty, past the commits that keep them current, and an older one is read
// again when asked.
let standing = (() => {
  let g = shop(), reads = 0
  let spy: Graph = { ...g, read: (q, o) => (reads++, g.read(q, o)) }
  let s = subscriptions(spy, { keep: 2 }), page = ear()
  let price = (n: number) => `.book.price=${n}`
  for (let n of [1, 2, 3]) s.open(page.to, `p${n}`, price(n))
  s.drop(page.to)
  g.apply([{ entity: { eid: 'elsewhere' }, doc: { title: 'a sign' } }])
  let read = (n: number) => {
    let before = reads
    s.open(ear().to, `again${n}`, price(n))
    return reads > before
  }
  return { newest: read(3), oldest: read(1) }
})()
test('closed answers stand for the newest few, however empty', () => {
  equal(standing, { newest: false, oldest: true })
})

let homes = loadVocab({
  $defs: {
    home: { component: true, properties: { street: { type: 'string' } } },
    person: {
      component: true,
      properties: {
        home: {
          type: 'string',
          ref: 'entity',
          death: 'detach',
          sustains: true,
        },
      },
    },
  },
})
let street = graph({ vocab: homes, storage: ram(homes) })
let elm = derivedEid('fixture:elm')
street.apply([
  { entity: { eid: elm }, home: { street: '12 Elm St' } },
  { entity: { eid: 'ann' }, person: { home: elm } },
])
let watching = ear()
subscriptions(street).open(watching.to, 'homes', '.home')
watching.take()
test('a subscriber hears an entity go with its last sustaining reference, and return', () => {
  street.apply([{ entity: { eid: 'ann' }, person: { home: null } }])
  assertEquals(watching.take().map((f) => f.gone), [[elm]])
  street.apply([{ entity: { eid: 'ann' }, person: { home: elm } }])
  let back = watching.take().flatMap((f) => f.bundles ?? [])
  assertEquals(back.map((b) => b.home), [{ street: '12 Elm St' }])
})

let cascading = shop()
cascading.apply([
  { entity: { eid: 'b1' }, book: { price: 12 } },
  { entity: { eid: 'r1' }, review: { book: 'b1', stars: 3 } },
])
let reviewing = ear()
subscriptions(cascading).open(reviewing.to, 'reviews', '.review')
reviewing.take()
test('a subscriber hears an entity go in a cascade', () => {
  cascading.apply([{ entity: { eid: 'b1' }, $delete: true }])
  assertEquals(reviewing.take().map((f) => f.gone), [['r1']])
})

let full = shop()
full.apply(
  [1, 2, 3].map((stars) => ({
    entity: { eid: `r${stars}` },
    review: { stars },
  })),
)
let top = ear()
subscriptions(full).open(
  top.to,
  'top',
  '.review&.order=-review.stars&.limit=2',
)
top.take()
test('a full window fills the place a deleted member leaves', () => {
  full.apply([{ entity: { eid: 'r3' }, $delete: true }])
  let [frame] = top.take()
  assertEquals([frame.gone, ids(frame).includes('r1')], [['r3'], true])
})

let unmoved = ownerWindow()

test('a whole answer that did not move is not sent again', () => {
  let { g, reads, take } = unmoved
  // A review of the same book with fewer stars: the window is read again, and
  // holds what it held.
  g.apply([{ entity: { eid: 'r3' }, review: { book: 'b1', stars: 1 } }])
  take()
  reads.length = 0
  g.apply([{ entity: { eid: 'r4' }, review: { book: 'b1', stars: 2 } }])
  assert(reads.length > 0)
  assertEquals(take(), [])

  g.apply([{ entity: { eid: 'r4' }, review: { stars: 5 } }])
  assertEquals(ids(take()[0]), ['r4'])
})

let removals = (() => {
  let g = rated()
  g.apply([
    { entity: { eid: 'b1' }, book: { price: 12 } },
    { entity: { eid: 'r1' }, review: { book: 'b1', stars: 5 } },
    { entity: { eid: 'note' }, doc: { title: 'aside' } },
  ])
  let asked: string[] = []
  let subs = subscriptions({
    ...g,
    read: (q, o) => (asked.push(JSON.stringify(q)), g.read(q, o)),
  })
  let { to, take } = ear()
  subs.open(to, 'books', '.book&.fields=book.reviewed')
  take()
  let remove = (eid: string) => {
    asked.length = 0
    g.apply([{ entity: { eid }, $delete: true }])
    return asked.filter((q) => q.includes('reviewed')).length
  }
  return { aside: remove('note'), review: remove('r1'), heard: take() }
})()
test('a deletion reads a computed answer again only for what it is computed from', () => {
  assertEquals(removals.aside, 0)
  assertEquals(removals.review, 1)
  assertEquals(removals.heard.map(ids), [['b1']])
})

test('a declared ranking says what an ordered query reads', () => {
  let job = { component: true, properties: {} }
  let ranked = loadVocab({
    rankings: { queue: { reads: ['filed'], across: ['requires'] } },
    $defs: { job, filed: job, requires: job },
  })
  let reads = (query: string) => interest(parse(query), ranked, () => true)
  let queue = reads('.job&.order=queue')!
  assertEquals([...queue.near].sort(), ['filed', 'job'])
  assertEquals([...queue.far], ['requires'])
  // A ranking nobody declared may read anything.
  assertEquals(reads('.job&.order=hot'), null)
})

test('a census counts what the watches of a registry hold', () => {
  let g = marked()
  let was = census().watches
  let more = ear()
  g.subs.open(more.to, 'again', '.job.status=open')
  let now = census().watches
  equal([now.of, now.sinks - was.sinks, now.watches - was.watches], [
    was.of,
    1,
    1,
  ])
  g.subs.drop(more.to)
  equal(census().watches.watches, was.watches)
})
