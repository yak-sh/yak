/// <reference lib="deno.ns" />
// A store that recorded its values turns to versions: every history read says
// what it said, and what it keeps afterwards is kept as versions.
import { equal, test, throws } from '@yaks/testing'
import {
  blobKeywords,
  blobRead,
  blobs,
  blobSchema,
  sqliteBlobs,
} from '@yaks/blob'
import { edgeKeywords } from '@yaks/edge'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { whole } from '@yaks/query'
import { col, eq, lit, select, table, tally } from '@yaks/sql'
import { loadVocab } from '@yaks/vocab'
import { mem } from '../sqlite/testing.ts'
import {
  beginVersions,
  chronicle,
  seeding,
  storage,
  versions,
} from '../sqlite/mod.ts'
import { backed } from './backed.ts'
import { history, logFor, plugins, schema } from './graph.ts'
import { rebuild } from './rebuild.ts'
import { recordedValues, shed } from './shed.ts'
import { actors, stopped, sync, wiki } from './testing.ts'
import { journalDoc, revise } from './vocab.ts'

let vocab = loadVocab(
  revise([...wiki.docs, journalDoc], { components: ['page'] }),
  [edgeKeywords, blobKeywords],
)
let derived = blobRead(vocab)
let valued = { feed: false }
let versioned = { versions: true, branches: false, feed: false }
let kept = history(versioned)!
let ada = { by: 'ada' }, bob = { by: 'bob', via: 'cli' }

let open = (db: ReturnType<typeof mem>, options: Record<string, unknown>) => {
  let store = storage(db, vocab, {
    derived,
    backed: backed(vocab, derived),
    history: history(options),
    paced: true,
  })
  for (let s of [...blobSchema(), ...schema({ vocab })]) db.query(s)
  store.install()
  let host = { storage: store, vocab, derived }
  let texts = blobs(vocab, sqliteBlobs(store.statements))
  let g = graph({
    storage: store,
    vocab,
    clock: stopped,
    plugins: [...plugins(host, options), texts],
  })
  let unheard = graph({ storage: store, vocab, plugins: [texts] })
  let apply = (...b: Bundle[]) => sync(g.apply(b))
  let page = (eid: string, page: Comp | null, $actor: Comp = ada) =>
    apply({ entity: { eid }, page, $actor } as Bundle)
  let told = () => ({
    changes: sync(g.read(whole('._change'))).map((b) => {
      let { value, ...change } = b._change as Comp
      return { eid: b.entity.eid, ...change, value: value ?? null }
    }),
    txs: sync(g.read(whole('._tx'))),
    pages: ['p1', 'p2', 'p3', 'old', 'edited'].map((eid) =>
      logFor(host).history(eid).map(({ deltas, ...b }) => ({
        ...b,
        deltas: deltas.map((d) => [d.comp, d.prop, d.before, d.after]),
      }))
    ),
  })
  return { db, store, g, apply, page, told, unheard }
}

let written = () => {
  let db = mem()
  let f = open(db, valued)
  actors(graph({ storage: f.store, vocab }))
  sync(f.unheard.apply([
    { entity: { eid: 'old' }, page: { title: 'Before history' } },
    { entity: { eid: 'edited' }, page: { title: 'Before', text: 'first' } },
  ]))
  f.page('p1', { title: 'Kickoff', text: 'notes' })
  f.page('p1', { title: 'Retro' }, bob)
  f.page('p1', { text: null })
  f.page('p2', { title: 'Two' })
  f.apply({ entity: { eid: 'p2' }, $delete: true, $actor: bob } as Bundle)
  f.page('p2', { title: 'Two again' })
  f.apply({ entity: { eid: 'p2' }, $delete: true } as Bundle)
  f.page('p3', { title: 'Three' })
  f.page('p3', null)
  f.page('edited', { title: 'After' })
  // An edit the journal never saw, of a row it did.
  sync(f.unheard.apply([{ entity: { eid: 'p1' }, page: { title: 'Fixed' } }]))
  return { ...f, page: f.page }
}

let turn = (db: ReturnType<typeof mem>, after = 0, limit = 3) => {
  let entities = 0
  for (;;) {
    let page = rebuild(
      {
        rows: (s) => db.query(s),
        vocab,
        derived,
        versions: versions(db, vocab, () => ({ derived })),
        write: (eid, past) =>
          chronicle(
            db,
            vocab,
            eid,
            past,
            () => Number(db.query(kept.clock)[0].id),
          ),
      },
      after,
      limit,
    )
    entities += page.entities
    if (page.done) return { after: page.after, entities }
    after = page.after
  }
}
let first = (f: ReturnType<typeof open>) => {
  while (seeding(f.db)) f.store.maintain(() => true)
}

test('every recorded change reads the same from the versions', () => {
  let f = written()
  let was = f.told()
  beginVersions(f.db, vocab, kept)
  let { after } = turn(f.db)
  equal(f.told().changes, was.changes)
  // Written between a page and the switch, it is rebuilt at its newer change.
  // So is one that held its component all along, over the versions it has.
  f.page('p3', { title: 'Back' })
  f.page('p1', { title: 'Between' })
  was = f.told()
  equal(turn(f.db, after).entities, 2)
  first(f)
  let now = open(f.db, versioned)
  first(now)
  let told = now.told()
  equal([told.changes, told.txs], [was.changes, was.txs])
  equal(told.pages.slice(0, 4), was.pages.slice(0, 4))
  // The values took its first recorded edit for its birth. The versions hold
  // what stood before.
  equal(was.pages[4][0].deltas, [
    ['page', null, null, {}],
    ['page', 'title', null, 'After'],
  ])
  equal(told.pages[4][0].deltas, [['page', 'title', null, 'After']])
  equal(
    sync(now.g.get(['p1', 'old', 'edited'])).map((b) => b.page),
    [
      { title: 'Between' },
      { title: 'Before history' },
      { title: 'After', text: 'first' },
    ],
  )
})

test('after the turn a change is kept as a version, never as a value', () => {
  let f = written()
  beginVersions(f.db, vocab, kept)
  turn(f.db)
  first(f)
  let now = open(f.db, versioned)
  let values = tally(f.db, 'journal_field')
  now.page('p1', { title: 'Later' })
  now.page('old', { title: 'Known now' })
  now.apply({ entity: { eid: 'n1' }, note: { text: 'aside' } })
  equal(tally(f.db, 'journal_field'), values)
  let ends = now.told()
  equal(ends.changes.slice(-2).map((c) => c.value), [
    { title: 'Later' },
    { title: 'Known now' },
  ])
  equal(
    f.db.query(select({
      cols: [col('name')],
      from: table('sqlite_master'),
      where: eq(col('name'), lit('note$versions')),
    })),
    [],
  )
})

test('a page whose versions would tell otherwise is refused', () => {
  let f = written()
  beginVersions(f.db, vocab, kept)
  throws(() =>
    rebuild(
      {
        rows: (s) => f.db.query(s),
        vocab,
        derived,
        versions: versions(f.db, vocab, () => ({ derived })),
        write: () => {},
      },
      0,
      100,
    )
  )
})

test('a component first written after versions began keeps its whole past', () => {
  let db = mem()
  let f = open(db, valued)
  actors(graph({ storage: f.store, vocab }))
  beginVersions(db, vocab, kept)
  f.page('p1', { title: 'One' })
  f.page('p1', { title: 'Two' })
  let was = f.told()
  turn(db)
  let now = open(db, versioned)
  first(now)
  equal(now.told().changes, was.changes)
  equal(now.told().changes.map((c) => c.value), [
    { title: 'One' },
    { title: 'Two' },
  ])
})

test('recorded values go once the versions say the same, and only then', () => {
  let f = written()
  beginVersions(f.db, vocab, kept)
  turn(f.db)
  first(f)
  let now = open(f.db, versioned)
  let rows = (s: Parameters<typeof f.db.query>[0]) => f.db.query(s)
  // A value no version ever said.
  let [odd] = rows(select({
    cols: [col('id')],
    from: table('journal_field'),
    where: eq(col('value'), lit('"Two"')),
  }))
  rows({
    t: 'update',
    table: 'journal_field',
    set: { value: lit('"Other"') },
    where: eq(col('id'), lit(Number(odd.id))),
  })
  let had = recordedValues(rows)!
  let was = now.told()
  let removed = 0, found: Record<string, number> = {}
  for (let after = 0, done = false; !done;) {
    let page = shed(
      {
        rows,
        vocab,
        told: versions(f.db, vocab, () => ({ derived })),
        stored: versions(f.db, vocab),
      },
      after,
      3,
    )
    ;({ after, done } = page)
    removed += page.removed
    for (let [k, n] of Object.entries(page.found)) {
      found[k] = (found[k] ?? 0) + n
    }
  }
  equal(found['page: title said by no version'], 1)
  equal([removed, recordedValues(rows)], [had - 1, 1])
  equal(open(f.db, versioned).told(), was)
})

test('a reader that sees no versions lets go of no recorded value', () => {
  let f = written()
  let rows = (s: Parameters<typeof f.db.query>[0]) => f.db.query(s)
  let had = recordedValues(rows)
  let blind = { of: () => [] }
  let page = shed({ rows, vocab, told: blind, stored: blind }, 0, 1000)
  equal([page.removed, recordedValues(rows)], [0, had])
})
