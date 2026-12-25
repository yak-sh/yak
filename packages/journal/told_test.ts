/// <reference lib="deno.ns" />
// The journal over a store that keeps versions: it records no value of its
// own, and history, undo, seek, wrote and `_change` say what the versions say.
import { equal, test } from '@yaks/testing'
import { assertThrows } from '@std/assert'
import {
  blobKeywords,
  blobRead,
  blobs,
  blobSchema,
  sqliteBlobs,
} from '@yaks/blob'
import { edgeKeywords } from '@yaks/edge'
import { type Bundle, type Comp, graph, Stale } from '@yaks/graph'
import type { Visibility } from '@yaks/graph/storage'
import { col, eq, select, table, tally, val } from '@yaks/sql'
import { whole } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { mem } from '../sqlite/testing.ts'
import { storage } from '../sqlite/mod.ts'
import { moded } from '../sqlite/mode.ts'
import { backed } from './backed.ts'
import { history, logFor, plugins, schema } from './graph.ts'
import { actors, stopped, sync, wiki } from './testing.ts'
import { undo } from './undo.ts'
import { journalDoc, revise } from './vocab.ts'

let docs = [...wiki.docs, journalDoc]
let words = (without: string[] = [], withoutOn = {}) =>
  loadVocab(revise(docs, { without, withoutOn }), [edgeKeywords, blobKeywords])
let journaled = words()
let options = { versions: true, feed: false }
let ada = { by: 'ada' }
let bob = { by: 'bob', via: 'cli' }

let build = (db = mem(), vocab = journaled) => {
  let derived = blobRead(vocab)
  let store = storage(db, vocab, {
    derived,
    backed: backed(vocab, derived),
    history: history(options),
  })
  for (let s of [...blobSchema(), ...schema({ vocab })]) db.query(s)
  store.install()
  actors(graph({ storage: store, vocab }))
  let host = { storage: store, vocab, derived }
  let g = graph({
    storage: store,
    vocab,
    clock: stopped,
    plugins: [
      ...plugins(host, options),
      blobs(vocab, sqliteBlobs(store.statements)),
    ],
  })
  let j = logFor(host)
  let apply = (...bundles: Bundle[]) => (sync(g.apply(bundles)), j.tip())
  let page = (eid: string, page: Comp | null, $actor = ada): Bundle => ({
    entity: { eid },
    page,
    $actor,
  })
  // `ada page.title "Kickoff"→"Retro"`, a line per delta.
  let lines = (eid: string) =>
    j.history(eid).flatMap((b) =>
      b.deltas.map((d) =>
        `${b.by} ${d.comp}${d.prop ? '.' + d.prop : ''} ` +
        `${JSON.stringify(d.before ?? null)}→${JSON.stringify(d.after ?? null)}`
      )
    )
  let held = (eid: string) => {
    let { created: _c, updated: _u, ...rest } = sync(g.get([eid]))[0]
    return rest
  }
  let values = (q: string, scope?: Visibility) =>
    sync(
      (scope
        ? graph({
          storage: store,
          vocab,
          plugins: [{ name: 'scope', scope: () => scope }],
        })
        : g).read(whole(q)),
    ).map((b) => (b._change as Comp).value ?? null)
  return { db, store, g, j, apply, page, lines, held, values, back: undo(g, j) }
}

test('history over versions lists a create, patches and a death, in order', () => {
  let f = build()
  f.apply(f.page('p1', { title: 'Kickoff' }))
  f.apply(f.page('p1', { title: 'Retro' }, bob))
  f.apply(f.page('p1', { text: 'notes' }))
  f.apply(f.page('p1', { title: null }))
  f.apply({ entity: { eid: 'p1' }, $delete: true, $actor: bob })
  equal(f.lines('p1'), [
    'ada page null→{}',
    'ada page.title null→"Kickoff"',
    'bob page.title "Kickoff"→"Retro"',
    'ada page.text null→"notes"',
    'ada page.title "Retro"→null',
    'bob page {"text":"notes"}→null',
    'bob tombstone null→{}',
  ])
  equal(tally(f.db, 'journal_field'), 0)
})

test('undo over versions restores an edit, a removal and a delete, and redoes', () => {
  let f = build()
  f.apply(f.page('p1', { title: 'Kickoff', text: 'one' }), {
    entity: { eid: 'n1' },
    note: { text: 'aside', page: 'p1' },
  })
  let was = [f.held('p1'), f.held('n1')]
  for (
    let write of [
      f.page('p1', { title: 'Retro', text: 'two' }),
      f.page('p1', null),
      { entity: { eid: 'p1' }, $delete: true },
    ]
  ) {
    f.back(f.apply(write as Bundle))
    equal([f.held('p1'), f.held('n1')], was)
  }
  f.back(f.j.tip())
  equal(sync(f.g.get(['p1', 'n1'])).map((b) => b.tombstone), [{}, {}])
})

test('undo over versions refuses a property changed since', () => {
  let f = build()
  f.apply(f.page('p1', { title: 'One' }))
  let seq = f.apply(f.page('p1', { title: 'Two' }))
  f.apply(f.page('p1', { title: 'Three' }))
  assertThrows(() => f.back(seq), Stale)
})

test('two writers of one write each keep, and undo, their own values', () => {
  let f = build()
  f.apply(f.page('p1', { title: 'One' }), f.page('p2', { title: 'Uno' }))
  f.apply(f.page('p1', { title: 'Two' }), f.page('p2', { title: 'Dos' }, bob))
  equal([f.lines('p1').at(-1), f.lines('p2').at(-1)], [
    'ada page.title "One"→"Two"',
    'bob page.title "Uno"→"Dos"',
  ])
  let mine = f.j.latest('p2')
  equal(f.j.wrote('page', 'title').at(-1), {
    target: 'p2',
    value: 'Dos',
    seq: mine,
  })
  f.back(mine)
  equal([f.held('p1').page, f.held('p2').page], [
    { title: 'Two' },
    { title: 'Uno' },
  ])
})

test('seek and wrote find values where a transaction first wrote them', () => {
  let f = build()
  let seq = f.apply(f.page('p1', { title: 'plan', text: 'hunter2 is it' }))
  f.apply(f.page('p1', { title: 'Retro' }))
  f.apply(f.page('p1', { text: 'gone' }))
  equal(
    f.j.seek('hunter2').map(({ target, comp, prop, value, seq }) => ({
      target,
      comp,
      prop,
      value,
      seq,
    })),
    [{
      target: 'p1',
      comp: 'page',
      prop: 'text',
      value: 'hunter2 is it',
      seq,
    }],
  )
  equal(f.j.wrote('page', 'title').map((w) => w.value), ['plan', 'Retro'])
})

test('a change says what it wrote, to whoever may see its entity', () => {
  let f = build()
  f.apply(f.page('p1', { title: 'Kickoff', text: 'Hi' }))
  f.apply(f.page('p1', { title: 'Retro' }))
  f.apply({ entity: { eid: 'p1' }, $delete: true })
  let all = [{ title: 'Kickoff', text: 'Hi' }, { title: 'Retro' }, null]
  equal(f.values('._change.target=p1'), all)
  equal(f.values('._change.target=p1', { entity: '!note' }), all)
  equal(f.values('._change.target=p1', { entity: '.page.title=Retro' }), all)
  equal(f.values('._change.target=p1', { entity: '.page.title=Kickoff' }), [])
  equal(f.values('._change.target=p1', { entity: '!page' }), [])
})

test('a component a host stops keeping history of keeps what was recorded', () => {
  let f = build()
  f.apply({
    ...f.page('p1', { title: 'Kickoff' }),
    note: { text: 'aside' },
  })
  f.apply(f.page('p1', { title: 'Retro' }))
  let was = f.lines('p1')
  let later = build(f.db, words(['page']))
  later.apply(later.page('p1', { title: 'Unkept' }))
  equal(later.lines('p1'), was)
  equal(later.j.wrote('page', 'title').map((w) => w.value), [
    'Kickoff',
    'Retro',
  ])
  later.apply({ entity: { eid: 'p1' }, $delete: true })
  let back = later.apply({ entity: { eid: 'p1' }, note: { text: 'again' } })
  equal(later.j.before('p1', back), {})
})

let selective = words(['pin'], { page: ['pin'] })
let f = build(mem(), selective)
let marker = (eid: string): Bundle => ({ entity: { eid }, pin: {} })
f.apply(
  f.page('transcript', { title: 'first' }),
  marker('transcript'),
  f.page('topic', { title: 'first' }),
)
f.apply(
  f.page('transcript', { title: 'second' }),
  f.page('topic', { title: 'second' }),
)

test('a marker exempts only its own row, including later partial writes', () => {
  equal((f.held('transcript').page as Comp).title, 'second')
  equal(f.lines('transcript'), [])
  equal(f.lines('topic'), [
    'ada page null→{}',
    'ada page.title null→"first"',
    'ada page.title "first"→"second"',
  ])
  let versions = f.db.query(select({
    cols: [col('title')],
    from: table('page$versions'),
  }))
  equal(versions.map((row) => row.title).sort(), ['first', 'second'])
})

test('an exempt patch on a branch is still written to the branch alone', async () => {
  let db = mem()
  let f = build(db, selective)
  f.apply(f.page('topic', { title: 'main' }))
  let { id, fork } = await f.store.branches!.make()
  let store = moded(db, selective, { history: history(options)! }, {
    branch: id,
    fork,
  })
  let branch = graph({ storage: store, vocab: selective })
  await branch.apply([marker('topic'), f.page('topic', { title: 'draft' })])
  equal((await branch.get(['topic']))[0].page, { title: 'draft' })
  equal(f.held('topic').page, { title: 'main' })
  let changes = await f.store.branches!.changes(id)
  equal(changes.filter((c) => c.comp == 'page'), [{
    eid: 'topic',
    comp: 'page',
    fork: { title: 'main' },
    branch: { title: 'draft' },
    main: { title: 'main' },
  }])
})

test('a scope naming a word nobody wrote still judges the deleted by what they held', () => {
  let f = build()
  f.apply(f.page('p1', { title: 'Gone' }))
  f.apply({ entity: { eid: 'p1' }, $delete: true })
  let seen = (entity: string) => {
    let g = graph({
      storage: f.store,
      vocab: journaled,
      plugins: [{ name: 'scope', scope: () => ({ entity }) }],
    })
    return [
      sync(g.get(['p1'])).length,
      sync(g.read('.entity.eid=p1', { graves: true })).length,
    ]
  }
  equal(
    f.db.query(select({
      from: table('sqlite_schema'),
      where: eq(col('name'), val('note$versions')),
    })),
    [],
  )
  equal(seen('!note'), [1, 1])
  equal(seen('.note'), [0, 0])
  equal(seen('.note.text=secret|.page.title=Gone'), [1, 1])
})
