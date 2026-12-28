/// <reference lib="deno.ns" />
// What the log holds: a create, a patch and a death, in the order they
// happened, each with the actor that wrote it — and nothing about the batches
// that were refused, or rehearsed. Plus the two things only an after-image log
// has to prove: that the before-side comes back right although it was never
// stored, and that a content-addressed property is recorded by its address
// rather than its bytes.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import type { Bundle } from '@yaks/graph/bundle'
import { mint } from '@yaks/graph/identity'
import { effects } from '@yaks/effects'
import { ddl, journal, type Log, log } from './log.ts'
import { applied } from './undo.ts'
import { purgeEntities } from '@yaks/graph/trash'
import { col, notNull, tally, val } from '@yaks/sql'
import { mem, raised } from '../sqlite/testing.ts'
import { storage } from '../sqlite/mod.ts'
import { graph } from '@yaks/graph'
import { bareLog, NOW, sync, wiki, wikiGraph, wikiLog } from './testing.ts'

let ada = { by: 'ada' }
let bob = { by: 'bob', via: 'cli' }

let fixture = () => {
  let { g, j } = wikiGraph()
  return { g, j, apply: (bundles: Bundle[]) => sync(g.apply(bundles)) }
}

// A batch, flattened to one line per delta: `1 ada page.title Kickoff→Retro`.
let lines = (f: { j: { history: (e: string) => unknown } }, eid: string) =>
  (f.j.history(eid) as {
    seq: number
    by: string | null
    deltas: {
      comp: string
      prop: string | null
      before: unknown
      after: unknown
    }[]
  }[]).flatMap((b) =>
    b.deltas.map((d) =>
      `${b.seq} ${b.by} ${d.comp}${d.prop ? '.' + d.prop : ''} ` +
      `${JSON.stringify(d.before ?? null)}→${JSON.stringify(d.after ?? null)}`
    )
  )

test('history lists a create, two patches and a death, in order', () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'Kickoff' }, $actor: ada }])
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'Retro' }, $actor: bob }])
  f.apply([{ entity: { eid: 'p1' }, page: { text: 'notes' }, $actor: ada }])
  f.apply([{ entity: { eid: 'p1' }, $delete: true, $actor: bob }])
  assertEquals(lines(f, 'p1'), [
    '1 ada page null→{}',
    '1 ada page.title null→"Kickoff"',
    '2 bob page.title "Kickoff"→"Retro"',
    '3 ada page.text null→"notes"',
    '4 bob page {"title":"Retro","text":"notes"}→null',
    '4 bob tombstone null→{}',
  ])
})

test('a batch row carries the actor, the instrument and the moment', () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'One' }, $actor: bob }])
  let [batch] = f.j.history('p1')
  assertEquals([batch.by, batch.via, batch.at, batch.seq], [
    'bob',
    'cli',
    NOW,
    1,
  ])
  assertThrows(
    () =>
      f.g.apply([{ entity: { eid: 'bob' }, $prune: true }], { trusted: true }),
    Error,
    'journal history',
  )
  let by = mint(), via = mint(), target = mint()
  let repairs: Bundle[] = [
    {
      entity: { eid: by },
      render: { state: 'historical actor' },
      $journal_from: 'bob',
    },
    {
      entity: { eid: via },
      render: { state: 'historical instrument' },
      $journal_from: 'cli',
    },
    {
      entity: { eid: target },
      render: { state: 'historical target' },
      $journal_from: 'p1',
    },
  ]
  assertThrows(() => f.g.apply(repairs), Error, 'trusted maintenance')
  sync(f.g.apply(repairs, { trusted: true, check: true }))
  assertEquals(f.j.history('p1')[0], batch)
  assertEquals(f.j.history(target), [])
  sync(f.g.apply(repairs, { trusted: true }))
  let [repaired] = f.j.history(target)
  assertEquals([repaired.by, repaired.via, repaired.at, repaired.seq], [
    by,
    via,
    NOW,
    1,
  ])
  assertEquals(repaired.deltas, batch.deltas.map((d) => ({ ...d, target })))
  assertEquals(f.j.history('p1'), [])
  assertEquals(f.j.by(via)[0].seq, 1)
  assertEquals(['bob', 'cli', 'p1'].map(f.j.refs), [0, 0, 0])
})

let dated = fixture()
test('a transaction is dated at the moment its stamps carry', () => {
  let now = '2026-02-03T04:05:06.007Z'
  let [made] = sync(
    dated.g.apply([{ entity: { eid: 'p1' }, page: { title: 'One' } }], { now }),
  )
  assertEquals((made.created as { at: string }).at, now)
  assertEquals(dated.j.history('p1')[0].at, now)
})

test('the provenance stamps are not recorded twice', () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'One' }, $actor: ada }])
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'Two' }, $actor: ada }])
  let stamps = f.j.history('p1').flatMap((b) => b.deltas.map((d) => d.comp))
    .filter((c) => c == 'created' || c == 'updated')
  assertEquals(stamps, [], 'created/updated live on the batch row')
})

// Every recorded patch, as `seq target comp`, oldest first.
let told = (f: { j: Log }) =>
  f.j.since(0).flatMap((e) =>
    e.patches.map((p) => `${e.seq} ${p.target} ${p.comp}`)
  )

test('a component kept out of the journal is never recorded', () => {
  let f = fixture()
  let owed = { state: 'owed' }
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'One' } }])
  f.apply([{ entity: { eid: 'r1' }, render: owed }])
  f.apply([
    { entity: { eid: 'p1' }, page: { title: 'Two' }, render: owed },
    { entity: { eid: 'r1' }, render: { state: 'done' } },
  ])
  assertEquals(told(f), ['1 p1 page', '2 p1 page'])
})

test('an entity holding only what is kept out is deleted without a trace', () => {
  let f = fixture()
  let owed = { state: 'owed' }
  f.apply([
    { entity: { eid: 'p1' }, page: { title: 'One' }, render: owed },
    { entity: { eid: 'r1' }, render: owed },
  ])
  f.apply([{ entity: { eid: 'r1' }, $delete: true }])
  f.apply([{ entity: { eid: 'p1' }, $delete: true }])
  assertEquals(told(f), ['1 p1 page', '2 p1 entity'])
  assertEquals(f.j.history('r1'), [])
})

test('a component said twice alike in one batch is recorded once', () => {
  let f = fixture()
  let p1 = (title: string) => ({ entity: { eid: 'p1' }, page: { title } })
  f.apply([p1('One'), p1('One')])
  assertEquals(told(f), ['1 p1 page'])
  f.apply([p1('Two'), p1('One'), p1('Two')])
  assertEquals(f.j.history('p1').at(-1)!.deltas.at(-1)!.after, 'Two')
})

test('a cascade casualty is recorded, whole, under its own entity', () => {
  let f = fixture()
  f.apply([
    { entity: { eid: 'p1' }, page: { title: 'One' } },
    { entity: { eid: 'n1' }, note: { text: 'aside', page: 'p1' } },
  ])
  f.apply([{ entity: { eid: 'p1' }, $delete: true, $actor: ada }])
  assertEquals(lines(f, 'n1').slice(-2), [
    '2 ada note {"text":"aside","page":"p1"}→null',
    '2 ada tombstone null→{}',
  ])
})

test('a component dropped is recorded whole, and a property cleared is not', () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'One', text: 'body' } }])
  f.apply([{ entity: { eid: 'p1' }, page: { text: null } }])
  f.apply([{ entity: { eid: 'p1' }, page: null }])
  // The cleared property is still a property the component held — the log
  // records its after-image as null rather than forgetting it, so the state it
  // hands back names it too.
  assertEquals(lines(f, 'p1').slice(-3), [
    '2 null page.text "body"→null',
    '3 null page {"title":"One","text":null}→null',
    '3 null tombstone null→{}',
  ])
})

test('a refused batch leaves no record', () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'One' } }])
  try {
    f.apply([{
      entity: { eid: 'p1' },
      page: { title: 'Two' },
      $was: { page: { title: null } },
    }])
  } catch { /* the guard refused it, which is the point */ }
  assertEquals(f.j.history('p1').length, 1)
})

test('a dry run leaves no record either', () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'One' } }])
  // Every phase runs, the journal hook included — and then the transaction is
  // rolled back, so a rehearsal is not a line of history.
  sync(f.g.apply([{ entity: { eid: 'p1' }, page: { title: 'Two' } }], {
    check: true,
  }))
  assertEquals(f.j.history('p1').length, 1)
})

test('journal statements roll back with an enclosing storage transaction', () => {
  let { g, j, storage } = wikiGraph()
  assertThrows(
    () =>
      storage.statements.atomic(() => {
        sync(g.apply([{ entity: { eid: 'p1' }, page: { title: 'One' } }]))
        assertEquals(j.history('p1').length, 1)
        throw new Error('abort the storage transaction')
      }),
    Error,
    'abort the storage transaction',
  )
  assertEquals(sync(g.read('.page')), [])
  assertEquals(j.history('p1'), [])
  sync(g.apply([{ entity: { eid: 'p1' }, page: { title: 'Two' } }]))
  assertEquals(j.history('p1').length, 1)
})

test('a batch that moved nothing writes no row', () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'One' } }])
  f.apply([{ entity: { eid: 'p1' } }])
  assertEquals(f.j.history('p1').length, 1)
})

test('the reading an effect takes never reaches the caller', () => {
  let fired: string[] = []
  let fx = effects(wiki)
  let { g } = wikiGraph([fx])
  fx.created('page', (e) => fired.push(`created ${e.entity.eid}`))
  fx.changed('page', 'title', (e) => fired.push(`retitled ${e.entity.eid}`))
  let out = sync(g.apply([{ entity: { eid: 'p1' }, page: { title: 'One' } }]))
  sync(g.apply([{ entity: { eid: 'p1' }, page: { title: 'Two' } }]))
  assertEquals(fired, ['created p1', 'retitled p1'])
  assertEquals(
    out.flatMap((b) => Object.keys(b).filter((k) => k.startsWith('$'))),
    [],
    'the reading is shed before the batch is answered',
  )
})

test('the before-side is derived, and the state before a batch with it', () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'One', text: 'body' } }])
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'Two' } }])
  assertEquals(f.j.before('p1', 2), { page: { title: 'One', text: 'body' } })
  assertEquals(f.j.latest('p1'), 2)
  assertEquals(f.j.tip(), 2)
  assert(f.j.touchedSince('p1', 1))
  assert(!f.j.touchedSince('p1', 2))
})

let historyWindow = (() => {
  let { j, storage } = wikiLog()
  let set = (comp: string, value: Record<string, unknown> | null) => ({
    target: 'ada',
    comp,
    value,
  })
  for (let i = 0; i < 30; i++) {
    j.write({ at: NOW }, [set('page', { title: `old ${i}` })])
  }
  let tail = [
    [set('page', { title: 'first' }), set('page', { title: null })],
    [set('page', null)],
    [set('page', { title: 'restored' })],
    [set('entity', null)],
    [set('page', { title: 'revived' })],
  ].map((patches) => j.write({ at: NOW, ...bob }, patches))
  return { j, storage, tail }
})()

test('a history window reads its prefix once and matches individual batches', () => {
  let { j, storage, tail } = historyWindow
  let reads = 0, returned = 0
  let logged = log({
    vocab: wiki,
    rows: (stmt) => {
      let found = storage.statements.query(stmt)
      reads++
      returned += found.length
      return found
    },
  })
  assertEquals(logged.history('ada', tail.length), tail.map(j.at))
  assert(reads <= 1 + tail.length + 1, `history asked for ${reads} reads`)
  assert(returned <= 30 + tail.length * 3, `history read ${returned} rows`)
})

test('the changes held, per component', () => {
  let j = bareLog()
  j.write({ at: NOW }, [
    { target: 'ada', comp: 'page', value: { title: 'One' } },
    { target: 'bob', comp: 'page', value: null },
    { target: 'bob', comp: 'entity', value: null },
  ])
  assertEquals(j.held(), { page: 2, entity: 1 })
})

test('every write of one property, anywhere, oldest first', () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'One' } }])
  f.apply([{ entity: { eid: 'p2' }, page: { title: 'Two' } }])
  assertEquals(f.j.wrote('page', 'title'), [
    { target: 'p1', value: 'One', seq: 1 },
    { target: 'p2', value: 'Two', seq: 2 },
  ])
})

test('a value can be sought and scrubbed in place', () => {
  let f = fixture()
  f.apply([{ entity: { eid: 'p1' }, page: { title: 'hunter2' } }])
  let [hit] = f.j.seek('hunter2')
  assertEquals([hit.target, hit.comp, hit.prop, hit.value], [
    'p1',
    'page',
    'title',
    'hunter2',
  ])
  f.j.scrubValue(hit.field!, JSON.stringify('—'))
  assertEquals(f.j.seek('hunter2'), [])
  assertEquals(f.j.history('p1')[0].deltas.at(-1)?.after, '—')
})

// A property whose text the graph already keeps under a content address is
// recorded by that address, so the log costs a row per revision and not a copy
// of the document.
test('a content-addressed property is recorded by its address', () => {
  let db = mem()
  let store = storage(db, wiki)
  store.install()
  for (let s of ddl(wiki)) db.query(s)
  db.query(raised(
    'body',
    { name: 'id', type: 'integer', pk: true },
    { name: 'text', type: 'text', notNull: true, unique: true },
  ))
  let put = (text: string) =>
    Number(
      db.query({
        t: 'insert',
        into: 'body',
        cols: ['text'],
        rows: [[val(text)]],
        upsert: [{ on: [col('text')], set: { text: col('text', 'excluded') } }],
        returning: [col('id')],
      })[0].id,
    )
  let j = log({
    rows: (s) => db.query(s),
    vocab: wiki,
    cas: {
      at: (comp, prop) => comp == 'page' && prop == 'text',
      put,
      table: 'body',
      key: 'id',
      value: 'text',
    },
  })
  let g = graph({ storage: store, vocab: wiki, plugins: [journal(j, wiki)] })
  sync(g.apply([{ entity: { eid: 'p1' }, page: { text: 'a long body' } }]))
  sync(g.apply([{ entity: { eid: 'p2' }, page: { text: 'a long body' } }]))
  assertEquals(
    tally(db, 'body'),
    1,
    'the same text is landed once, and both rows point at it',
  )
  assertEquals(tally(db, 'journal_field', notNull(col('ref'))), 2)
  assertEquals(j.history('p1')[0].deltas.at(-1)?.after, 'a long body')
})

test('a second graph over the same log counts on from its tip', () => {
  let held = wikiLog()
  let one = held.g()
  let two = held.g()
  sync(one.apply([{ entity: { eid: 'p1' }, page: { title: 'One' } }]))
  sync(two.apply([{ entity: { eid: 'p2' }, page: { title: 'Two' } }]))
  assertEquals(held.j.history('p1')[0].seq, 1)
  assertEquals(held.j.history('p2')[0].seq, 2)
})

let paged = wikiGraph()
for (let i = 1; i <= 3; i++) {
  let page = { title: `page ${i}` }
  sync(paged.g.apply([{ entity: { eid: `p${i}` }, page }]))
}
test('the log pages the transactions after a cursor, in order', () => {
  let { j } = paged
  let after = (seq: number) =>
    j.since(seq).map((e) => e.patches.map((p) => p.target))
  assertEquals(after(1), [['p2'], ['p3']])
  assertEquals(j.tip(), 3)
  assertEquals(after(3), [])
})

let replayed = wikiGraph()
let committed: Bundle[] = [
  { entity: { eid: 'p1' }, page: { title: 'Kickoff' } },
  { entity: { eid: 'n1' }, note: { text: 'aside', page: 'p1' } },
]
sync(replayed.g.apply(committed))
test('a transaction from the log replays as the bundles it committed', () => {
  let { j } = replayed
  assertEquals(j.since(0).map((e) => applied(j.at(e.seq)!)), [committed])
})

test('confirmed purge removes only its subjects from journal and shared trash', async () => {
  let { g, j } = wikiGraph()
  await g.apply([
    {
      entity: { eid: 'private' },
      page: { title: 'unique private', text: 'old private body' },
    },
    {
      entity: { eid: 'shared' },
      page: { title: 'keep me', text: 'shared body' },
    },
  ])
  await g.apply([{
    entity: { eid: 'private' },
    page: { text: 'new private body' },
  }])
  await g.apply([
    { entity: { eid: 'private' }, $delete: true },
    { entity: { eid: 'shared' }, page: { title: null } },
  ])
  let tip = j.tip()
  assert((await g.storage.trash!(['private'])).length)
  assert(j.seek('unique private').length)
  await purgeEntities(g, ['private'])
  assertEquals(j.history('private'), [])
  assertEquals(j.seek('unique private'), [])
  assertEquals(await g.storage.trash!(['private']), [])
  assertEquals(
    (await g.storage.trash!(['shared']))[0].bundles.map((b) => b.entity.eid),
    ['shared'],
  )
  assertEquals(j.history('shared').length, 2)
  assertEquals(j.at(tip)!.deltas.every((d) => d.target == 'shared'), true)
  assertEquals(j.retained(['keep me', 'unique private']), ['keep me'])
})

test('purging the last journal subject keeps its sequence anchor', async () => {
  let { g, j } = wikiGraph()
  await g.apply([{ entity: { eid: 'gone' }, page: { title: 'private' } }])
  await g.apply([{ entity: { eid: 'gone' }, $delete: true }])
  let tip = j.tip()
  await purgeEntities(g, ['gone'])
  assertEquals(j.tip(), tip)
  assertEquals(j.history('gone'), [])
  await g.apply([{ entity: { eid: 'later' }, page: { title: 'public' } }])
  assert(j.tip() > tip)
})

test('a look finds a value recorded after it, and none from before', async () => {
  let { g, j } = wikiGraph()
  await g.apply([{ entity: { eid: 'p1' }, page: { title: 'before' } }])
  let since = j.namingSince()
  await g.apply([{ entity: { eid: 'p2' }, page: { title: 'after' } }])
  assertEquals(since(['before', 'after']), ['after'])
})

test("a look finds a value recorded under a purged one's id", async () => {
  let { g, j } = wikiGraph()
  await g.apply([{ entity: { eid: 'gone' }, page: { title: 'private' } }])
  let since = j.namingSince()
  await purgeEntities(g, ['gone'])
  await g.apply([{ entity: { eid: 'later' }, page: { title: 'public' } }])
  assertEquals(since(['public']), ['public'])
})

test('erasing a field empties it in the log and leaves the rest', async () => {
  let { g, j } = wikiGraph()
  await g.apply([
    { entity: { eid: 'p1' }, page: { title: 'secret one', text: 'kept' } },
    { entity: { eid: 'p2' }, page: { title: 'secret one' } },
  ])
  await g.apply([{ entity: { eid: 'p1' }, page: { title: 'secret two' } }])
  let held = j.erase(['p1'], [{ comp: 'page', prop: 'title' }])
  assertEquals(held.toSorted(), ['secret one', 'secret two'])
  assertEquals(j.naming(['secret one', 'secret two']), ['secret one'])
  assertEquals(j.seek('secret two'), [])
  assertEquals(j.history('p1').length, 2)
  assert(lines({ j }, 'p1').some((l) => l.includes('page.text null→"kept"')))
})
