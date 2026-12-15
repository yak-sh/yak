// A component's table is made by the first write that names it (./raise.ts).
import { equal, test, throws } from '@yaks/testing'
import {
  by,
  catalogue,
  col,
  eq,
  fn,
  lit,
  scan,
  select,
  sub,
  table,
} from '@yaks/sql'
import type { Stmt } from '@yaks/sql'
import { loadVocab } from '@yaks/vocab'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { open } from './db.ts'
import { mem } from './testing.ts'
import { meta, TABLES } from './meta.ts'
import { reader } from './reader.ts'
import { SMALL, storage } from './mod.ts'
import { required } from './physical.ts'

let words = {
  $defs: {
    doc: {
      component: true,
      properties: {
        title: { type: 'string' },
        loud: { type: 'string', computed: true },
      },
    },
    tag: {
      component: true,
      properties: { name: { type: 'string', unique: true } },
    },
    mark: { component: true, properties: {} },
  },
}
let vocab = loadVocab(words)
// A computed property read from another component's rows.
let derived = {
  'doc.loud': {
    tag: 'text' as const,
    expr: (owner: ReturnType<typeof col>) =>
      sub(select({
        cols: [fn('upper', col('name', '__t'))],
        from: table('tag', '__t'),
        where: eq(col('entity', '__t'), owner),
      })),
  },
}
// What a host keeps beside the store over its tables: a log of tagged marks,
// whose trigger on `mark` reads `tag`, so it rests on both.
let LOG: Stmt = {
  t: 'create table',
  name: 'marked',
  ifNot: true,
  cols: [{ name: 'entity', type: 'integer' }],
}
let over: Stmt[] = [LOG, {
  t: 'create trigger',
  name: 'marked_insert',
  ifNot: true,
  timing: 'after',
  event: 'insert',
  on: 'mark',
  when: sub(select({
    cols: [lit(1)],
    from: table('tag'),
    where: eq(col('entity', 'tag'), col('entity', 'new')),
  })),
  body: [{
    t: 'insert',
    into: 'marked',
    cols: ['entity'],
    rows: [[col('entity', 'new')]],
  }],
}]

let made = (d: ReturnType<typeof mem>) => {
  let s = storage(d, vocab, { derived, over: () => over })
  s.install()
  d.query(LOG)
  return s
}
let names = (d: ReturnType<typeof mem>, type: string) =>
  catalogue(d).filter((o) => o.type == type).map((o) => o.name)
let tables = (d: ReturnType<typeof mem>) =>
  names(d, 'table').filter((n) => vocab.comp(n))

test('an empty store holds no table for a word nobody wrote, and reads it as worn by nobody', () => {
  let d = mem(), s = made(d)
  equal(tables(d), [])
  equal(s.read('.doc'), [])
  equal(s.rows('.tag .count'), [{ value: '', n: 0 }])
  equal(s.read('.doc.loud=X'), [])
  equal(s.get(['a']), [])
})

test('a first write makes its component, with its indexes, and reads it back', async () => {
  let d = mem(), s = made(d)
  let g = graph({ storage: s, vocab })
  await g.apply([{ entity: { eid: 'a' }, doc: { title: 'Hi' } }])
  equal(tables(d), ['doc'])
  equal((await g.read('.doc'))[0].doc, { title: 'Hi' })
  // A property read from a component still unwritten reads as never given.
  equal(s.rows('.doc .fields=doc.loud'), [{ eid: 'a', 'doc.loud': null }])
  await g.apply([{ entity: { eid: 'a' }, tag: { name: 'red' } }])
  equal(tables(d), ['doc', 'tag'])
  equal(names(d, 'index').includes('tag_name'), true)
  equal((await g.read('.doc.loud=RED')).map((b) => b.entity.eid), ['a'])
  await throws(() => g.apply([{ entity: { eid: 'b' }, tag: { name: 'red' } }]))
  equal(meta(d).get(TABLES), 'archetype doc retired tag tombstone')
})

test('a table a first write makes requires what the file says, unasked', async () => {
  let jobs = loadVocab({
    $defs: {
      job: {
        component: true,
        properties: {
          name: { type: 'string' },
          size: { type: 'integer', default: 1 },
          note: { type: 'string' },
        },
        required: ['name', 'size'],
      },
      tag: { component: true, properties: { name: { type: 'string' } } },
    },
  })
  let d = mem(), s = storage(d, jobs)
  s.install()
  let asked = 0, query = d.query
  d.query = (stmt) => {
    if (stmt.t == 'pragma' && stmt.arg == 'job') asked++
    return query(stmt)
  }
  await s.tx((tx) => tx.patch([{ entity: { eid: 'a' }, job: { name: 'one' } }]))
  // Another table made beside it leaves what it requires known.
  await s.tx((tx) => tx.patch([{ entity: { eid: 'a' }, tag: { name: 'red' } }]))
  await s.tx((tx) => tx.patch([{ entity: { eid: 'b' }, job: { name: 'two' } }]))
  equal(asked, 0)
  let said = query({ t: 'pragma', name: 'table_info', arg: 'job' })
    .filter((r) => r.name != 'entity' && r.notnull && r.dflt_value == null)
  equal(required(d, 'job'), said.map((r) => r.name))
  equal(s.get(['a'])[0].job, { name: 'one', size: 1 })
})

test('what a host keeps over two tables is made once both stand', async () => {
  let d = mem(), s = made(d)
  let g = graph({ storage: s, vocab })
  await g.apply([{ entity: { eid: 'a' }, mark: {} }])
  equal(names(d, 'trigger').includes('marked_insert'), false)
  await g.apply([{ entity: { eid: 'b' }, tag: { name: 'blue' }, mark: {} }])
  equal(names(d, 'trigger').includes('marked_insert'), true)
  await g.apply([{ entity: { eid: 'c' }, tag: { name: 'green' } }])
  await g.apply([{ entity: { eid: 'c' }, mark: {} }])
  // b and c, each tagged when it was marked; a was marked before.
  equal(
    d.query(select({ cols: [col('entity')], from: table('marked') })).length,
    2,
  )
})

test('a table kept over a component for it alone is made with what names it', async () => {
  // No host made `marked` beside the store: the trigger that writes it does.
  let d = mem(), s = storage(d, vocab, { derived, over: () => over })
  s.install()
  let g = graph({ storage: s, vocab })
  await g.apply([{ entity: { eid: 'a' }, tag: { name: 'red' }, mark: {} }])
  equal(
    d.query(select({ cols: [col('entity')], from: table('marked') })).length,
    1,
  )
})

test('taking away a word nobody wrote makes nothing, and a removal reads no missing table', async () => {
  let d = mem(), s = made(d)
  let g = graph({ storage: s, vocab })
  await g.apply([{ entity: { eid: 'a' }, mark: {} }])
  await g.apply([{ entity: { eid: 'a' }, doc: null, tag: null }])
  equal(tables(d), ['mark'])
  await g.apply([{ entity: { eid: 'a' }, $delete: true }])
  equal(await g.read('.mark'), [])
})

test('a write that rolls back takes its tables with it, and the next one makes them again', async () => {
  let d = mem(), s = made(d)
  await throws(() =>
    s.tx((tx) => {
      tx.patch([{ entity: { eid: 'a' }, doc: { title: 'Gone' } }])
      throw new Error('abort')
    }), 'abort')
  equal(tables(d), [])
  equal(s.read('.doc'), [])
  s.tx((tx) => tx.patch([{ entity: { eid: 'a' }, doc: { title: 'Kept' } }]))
  equal(s.read('.doc')[0].doc, { title: 'Kept' })
})

test('a store holding every table, receipt or none, reads and writes as before', () => {
  let d = mem(), s = made(d)
  equal(s.raise().sort(), ['doc', 'mark', 'tag'])
  s.tx((tx) => tx.patch([{ entity: { eid: 'a' }, tag: { name: 'x' } }]))
  meta(d).del(TABLES)
  let again = storage(d, vocab, { derived, over: () => over })
  equal(again.install(), [])
  equal(again.read('.doc.loud=X').length, 0)
  equal(again.read('.tag')[0].tag, { name: 'x' })
  equal(again.raise(), [])
})

// Enough rows for a table to be analyzed at all (./ddl.ts `SMALL`).
let enough = Array.from({ length: SMALL }, (_, i) => `e${i}`)

test('a table a first write makes is owed its statistics once it holds rows', () => {
  // A full-analysis engine's: what it owes is kept in the install receipt.
  let d = Object.assign(mem(), { statistics: { bytes: () => 1 } })
  let s = made(d)
  let reopen = () => {
    s = storage(d, vocab, { derived, over: () => over })
    s.install()
    while (s.analyze(1));
  }
  let analyzed = (name: string) =>
    scan(d, 'sqlite_stat1', by({ tbl: name })).length > 0
  let write = (comp: (eid: string) => object) =>
    s.tx((tx) =>
      tx.patch(enough.map((eid) => ({ entity: { eid }, ...comp(eid) })))
    )
  write((name) => ({ tag: { name } }))
  reopen()
  write((title) => ({ doc: { title } }))
  reopen()
  equal([analyzed('tag'), analyzed('doc')], [true, true])
})

// A Durable Object whose schema stands never installs again, so a deploy
// that changes how statistics are decided reaches it only through its alarm's
// analysis, which decides again once a day (bug b5285b5d).
test('a store that never installs again decides its statistics once a day', () => {
  let d = Object.assign(mem(), { statistics: { bytes: () => 1 } })
  let s = made(d)
  s.tx((tx) =>
    tx.patch(enough.map((eid) => ({ entity: { eid }, tag: { name: eid } })))
  )
  while (s.analyze(1));
  // A statistic of one row, as an analysis from before this rule left it.
  d.query({
    t: 'update',
    table: 'sqlite_stat1',
    set: { stat: lit('1') },
    where: eq(col('tbl'), lit('tag')),
  })
  meta(d).del('daily:statistics')
  let stat = () => scan(d, 'sqlite_stat1', by({ tbl: 'tag' }), ['stat'])
  s = storage(d, vocab, { derived, over: () => over, schemaReady: () => true })
  while (s.analyze(1));
  equal(stat(), [{ stat: `${SMALL} 1` }])
})

test('a look at the raised tables the storage refused is taken again', async () => {
  let d = mem(), s = made(d), refusing = false
  let query = d.query
  d.query = (stmt) => {
    if (refusing) throw new Error('SQLITE_IOERR')
    return query(stmt)
  }
  equal(s.read('.doc'), [])
  await s.tx((tx) => tx.patch([{ entity: { eid: 'a' }, doc: { title: 'Hi' } }]))
  refusing = true
  await throws(() => s.read('.doc'))
  refusing = false
  equal(s.read('.doc')[0].doc, { title: 'Hi' })
})

test('a reader of a file sees the tables another connection raised', () => {
  let path = Deno.makeTempFileSync({ suffix: '.db' })
  let w = open(path), r = open(path)
  try {
    let s = storage(w, vocab, { derived })
    s.install()
    let read = reader(r, vocab, { derived })
    equal(read.read('.doc'), [])
    s.tx((tx) => tx.patch([{ entity: { eid: 'a' }, doc: { title: 'Hi' } }]))
    equal(read.read('.doc')[0].doc, { title: 'Hi' })
    equal(read.read('.tag'), [])
  } finally {
    w.close()
    r.close()
    Deno.removeSync(path)
  }
})

test('a rule reading a property derived from a word nobody wrote lets the write land', async () => {
  let ruled = loadVocab({
    $defs: {
      ...words.$defs,
      noted: {
        rule: true,
        match: '$d .doc.loud=RED, !mark; $d +mark',
      },
    },
  })
  let d = mem(), s = storage(d, ruled, { derived })
  s.install()
  let g = graph({ storage: s, vocab: ruled })
  await g.apply([{ entity: { eid: 'a' }, doc: { title: 'red' } }])
  equal((await g.read('.doc'))[0].doc, { title: 'red' })
  equal(await g.read('.mark'), [])
  await g.apply([{ entity: { eid: 'b' }, tag: { name: 'red' } }])
  await g.apply([{ entity: { eid: 'b' }, doc: { title: 'b' } }])
  equal((await g.read('.mark')).map((b) => b.entity.eid), ['b'])
})

test('a scope over a word nobody wrote reads the entities asked for as wearing none of it', async () => {
  let typed = loadVocab([words, archetypeDoc])
  let d = mem(), s = storage(d, typed)
  s.install()
  let g = graph({ storage: s, vocab: typed, plugins: [archetypes()] })
  await g.apply([{ entity: { eid: 'a' }, doc: { title: 'Hi' } }])
  let visibility = { components: { tag: '.doc' } }
  equal(s.get(['a'], ['doc'], { visibility }).map((b) => b.doc), [{
    title: 'Hi',
  }])
})
