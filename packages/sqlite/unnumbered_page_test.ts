// A page of entities none of which has a number is newest by id, and reads
// its page: an edge or an effect is never numbered (neither declares a
// prefix, @yaks/id), so sorting by the number read every match to order them
// by the same NULL.
import { equal, ok, test } from '@yaks/testing'
import './sqlitepath.ts'
import { Database } from './legacy.ts'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { compile, render } from '@yaks/sql'
import { parse } from '@yaks/query'
import { driver } from './ffi/driver.ts'
import { storage } from './mod.ts'
import { census } from './population.ts'
import { sqlitePath } from './sqlitepath.ts'

let status = Deno.dlopen(sqlitePath, {
  sqlite3_stmt_status: {
    parameters: ['pointer', 'i32', 'i32'],
    result: 'i32',
  },
}).symbols.sqlite3_stmt_status
let vocab = loadVocab([archetypeDoc, {
  $defs: {
    entity: {
      component: true,
      properties: { num: { type: 'number' } },
    },
    link: {
      component: true,
      properties: { to: { type: 'string', ref: 'entity' } },
    },
    note: { component: true },
    tag: { component: true },
    ...Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [`c${i}`, { component: true }]),
    ),
  },
}])

// `n` is a note, numbered; `m` a note made with a link and no number, as are
// the N links to `t` after it, the first ten tagged.
let N = 3000
let db = new Database(':memory:')
// Every statement prepared and not yet finalized, so a read through the
// graph can be counted. A finalized statement's handle is freed memory:
// reading its status, let alone resetting it, crashed the process later.
let prepared = new Set<ReturnType<Database['prepare']>>()
let prepare = db.prepare.bind(db)
db.prepare = (sql: string) => {
  let stmt = prepare(sql)
  let finalize = stmt.finalize.bind(stmt)
  stmt.finalize = () => {
    prepared.delete(stmt)
    finalize()
  }
  prepared.add(stmt)
  return stmt
}
let d = driver(db)
let store = storage(d, vocab, {
  number: { note: 'N' },
  counts: 'eager',
})
store.install()
let g = graph({ storage: store, vocab, plugins: [archetypes()] })
await g.apply([
  { entity: { eid: 't' }, note: {} },
  { entity: { eid: 'n' }, note: {} },
  { entity: { eid: 'm', num: null }, note: {}, link: { to: 'n' } },
  ...Array.from({ length: N }, (_, i) => ({
    entity: { eid: `l${i}` },
    link: { to: 't' },
    ...i < 10 ? { tag: {} } : {},
  })),
])
let eids = (q: string) => store.rows(q).map((r) => r.eid)
let read = (q: string) => {
  let s = render(compile(parse(q), vocab, { census: census(d) }))
  let stmt = db.prepare(s.sql)
  try {
    stmt.all(...s.params)
    return status(stmt.unsafeHandle, 4, 0)
  } finally {
    stmt.finalize()
  }
}
let newest = Array.from({ length: 5 }, (_, i) => `l${N - 1 - i}`)
// Read twice, the page's statement is kept (@yaks/sql's `compile`).
let page = [eids('.link.to=t&.limit=5'), eids('.link.to=t&.limit=5')]
let steps = { page: read('.link.to=t&.limit=5'), all: read('.link.to=t') }
// Past a cursor, by a filter's index and by presence alone; and past `t`,
// which has a number, so every match comes after it.
let past = (q: string) => `${q}&.limit=5&.after=l${N / 2}`
let middle = Array.from({ length: 5 }, (_, i) => `l${N / 2 - 1 - i}`)
let pages = {
  filtered: eids(past('.link.to=t')),
  present: eids(past('.link')),
  numbered: eids('.link.to=t&.limit=5&.after=t'),
}
let pastSteps = {
  filtered: read(past('.link.to=t')),
  present: read(past('.link')),
  all: read('.link'),
}

test('a page of entities with no number continues past its cursor by id', () => {
  equal(pages, { filtered: middle, present: middle, numbered: newest })
})

test('a page past a cursor over entities with no number reads its page', () => {
  ok(
    pastSteps.filtered * 20 < steps.all &&
      pastSteps.present * 20 < pastSteps.all,
    JSON.stringify({ ...pastSteps, filteredAll: steps.all }),
  )
})

// Then the numbered note links to `t` too, a shape `m` already has: a number
// again orders the page.
await g.apply([{ entity: { eid: 'n' }, link: { to: 't' } }])
let numbered = eids('.link.to=t&.limit=5')

test('a page of entities with no number is the newest by id', () => {
  equal(page, [newest, newest])
})

test('a page of entities with no number reads its page, not every match', () => {
  ok(steps.page * 20 < steps.all, `${steps.page} VM steps, ${steps.all} all`)
})

test('an entity with a number among them comes first', () => {
  equal(numbered, ['n', ...newest.slice(0, 4)])
})

// With the numbered note among them, the census cannot say no link has a
// number, so pages keep the number's order: past a cursor each half reads on
// from where the cursor stands, and a page reads its rows, not every link
// sorted (bug 73244693), as when it asks to project a component too (`?tag`),
// as the directory's reads of every app do.
let walk = (q: string) => {
  let walked: unknown[] = []
  for (let after = '';;) {
    let page = eids(`${q}&.limit=500${after}`)
    walked.push(...page)
    if (page.length < 500) return walked
    after = `&.after=${page.at(-1)}`
  }
}
let mixed = {
  page: read(past('.link&?tag')),
  all: read('.link'),
}

test('pages past a cursor among numbered holders walk each once, in order', () => {
  let every = eids('.link&.limit=100000')
  equal([walk('.link'), walk('.link&?tag')], [every, every])
})

test('a page past a cursor among numbered holders reads its page', () => {
  ok(mixed.page * 20 < mixed.all, JSON.stringify(mixed))
})

// Then the store numbers many notes besides. A link past the cursor has no
// number, so no numbered link is past it, and the page's numbered half reads
// none of them: walking the number's index to find none read every numbered
// entity on each page, the directory's 4,359 for each page of its apps (bug
// 73244693).
await g.apply(
  Array.from({ length: N }, (_, i) => ({ entity: { eid: `n${i}` }, note: {} })),
)
let crowded = { page: read(past('.link&?tag')), notes: read('.note') }

test('a page past an unnumbered cursor reads no numbered entity', () => {
  ok(crowded.page * 10 < crowded.notes, JSON.stringify(crowded))
})

// Then links of 256 shapes, each its own archetype, so a page of links tests
// the archetype list. Past a link the graph finds with no number, the page
// reads no numbered half: bound below NULL it found nothing, but sought each
// archetype for it, 3,352 rows of each page of the directory's apps (bug
// 73244693).
await g.apply(Array.from({ length: 256 }, (_, i) => ({
  entity: { eid: `s${i}` },
  link: { to: 't' },
  ...Object.fromEntries(
    Array.from({ length: 8 }, (_, k) => k).filter((k) => (i >> k) & 1)
      .map((k) => [`c${k}`, {}]),
  ),
})))
let counted = async (read: () => unknown) => {
  let steps = () =>
    [...prepared].reduce((n, s) => n + status(s.unsafeHandle, 4, 1), 0)
  steps()
  let rows = await read()
  return { rows, steps: steps() }
}
const shaped = '.link&?tag&.limit=5&.after=s100'
let viaGraph = await counted(() =>
  (g.read(shaped) as Bundle[]).map((r) => r.entity.eid)
)
let viaStore = await counted(() => eids(shaped))
let links = await counted(() => eids('.link'))

test('a page past a cursor found with no number reads its rows', () => {
  equal(viaGraph.rows, viaStore.rows)
  equal(viaGraph.rows, ['s99', 's98', 's97', 's96', 's95'])
  ok(
    viaGraph.steps * 4 < links.steps,
    JSON.stringify({ viaGraph, links: links.steps }),
  )
})

// Past a cursor with a number, the page's unnumbered half is every holder
// with none, which come after every number. Among thousands of numbered
// notes, `m` is the one with none: found by walking every note for it, each
// page of the directory's 2,628 apps read all of them for the few without
// a number (bug 73244693).
let sparse = {
  page: await counted(() => eids('.note&.limit=5&.after=n1500')),
  last: eids('.note&.limit=5&.after=n2'),
  all: (await counted(() => eids('.note'))).steps,
}

test('a page past a numbered cursor reads the few with no number, not every holder', () => {
  equal(sparse.page.rows, ['n1499', 'n1498', 'n1497', 'n1496', 'n1495'])
  equal(sparse.last, ['n1', 'n0', 'n', 't', 'm'])
  ok(sparse.page.steps * 10 < sparse.all, JSON.stringify(sparse))
})
