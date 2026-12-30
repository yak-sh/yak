// Self-contained unit tests: @yaks/sql over a tiny inline vocab, no fleet. They pin the public contract the integration builds on — the shape of
// the compiled statement, the derived-property hook, that values are bound
// never inlined, and that a gap declines loudly.

import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import { absent, and, eq, parse, present, text } from '@yaks/query'
import { loadVocab, Unknown } from '@yaks/vocab'
import type { VocabDoc } from '@yaks/vocab'
import {
  ARMS,
  col,
  compile,
  type Derived,
  fn,
  gt,
  isNull,
  lit,
  Unsupported,
  val,
  when,
} from './mod.ts'

// The spine, a doc, and a task with a stored priority and a computed status
// (computed: true) — the smallest vocab that exercises routing, a scalar, and
// the derived hook.
let doc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    doc: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
      },
    },
    task: {
      component: true,
      type: 'object',
      kind: true,
      before: ['doc'],
      properties: {
        priority: { type: 'number', format: 'priority' },
        status: {
          type: 'string',
          enum: ['open', 'wip', 'done'],
          computed: true,
        },
      },
    },
    note: {
      component: true,
      type: 'object',
      properties: {
        about: { type: 'string', ref: 'entity', death: 'cascade' },
        stars: { type: 'number' },
      },
    },
  },
}
let v = loadVocab(doc)

let status: Derived = {
  'task.status': {
    tag: 'enum',
    values: ['open', 'wip', 'done'],
    expr: (owner) => when([[isNull(owner), lit(null)]], lit('open')),
  },
}

test('a scalar predicate binds its value as a param, never inlined', () => {
  let { sql, params } = compile(parse('.task.priority=1'), v)
  assertEquals(params, [1])
  assert(sql.includes('"task"."priority" = ?'), sql)
})

test('a text term requires a search extension', () => {
  assertThrows(() => compile(parse('hello'), v), Unsupported)
})

test('a contains needle rides as a param', () => {
  let { params } = compile(parse('.doc.title~=hi'), v)
  assert(params.includes('%hi%'), JSON.stringify(params))
})

test('the derived hook supplies a computed property expression', () => {
  let { sql, params } = compile(parse('.task.status=open'), v, {
    derived: status,
  })
  assert(sql.includes('case when'), sql)
  assertEquals(params, ['open'])
})

// A derived property is a program, not a seek, so the narrowing an OR's arms
// are given leaves it beside them, written once.
test('a derived test beside a disjunction is written once', () => {
  let marked: Derived = {
    'task.status': { tag: 'enum', values: ['open'], expr: () => lit('mark') },
  }
  let { sql } = compile(
    parse('.task.status=open (.doc.title=a|.note.stars=1)'),
    v,
    { derived: marked },
  )
  assertEquals(sql.split(`'mark'`).length - 1, 1, sql)
})

test('a computed property with no registration declines loudly', () => {
  assertThrows(
    () => compile(parse('.task.status=open'), v),
    Unsupported,
  )
})

// A derived read builds on rows of its own choosing — @yaks/session's
// `session.status` is computed from the entries a session has, and answers
// `empty` for an owner with none. Every entity in a graph has none, so
// `.session.status=empty` selected all of them (T-37730). A qualified path
// names its component as much as its property, so the read is NULL without it,
// the way every stored property reads through the left join.
test('a derived read is NULL where the component is not worn', () => {
  let blind: Derived = {
    'task.status': {
      tag: 'enum',
      values: ['open', 'empty'],
      expr: () => lit('x'),
    },
  }
  let { sql } = compile(parse('.task.status=empty'), v, { derived: blind })
  assert(
    sql.includes(`(case when "task"."entity" is not null then 'x' end)`),
    sql,
  )
  // and the narrowing a value test keeps, now that the read can carry it
  assert(
    sql.includes('"entity"."id" in (select "task"."entity" from "task")'),
    sql,
  )
  // over a dereferenced leaf the component is a row of its own, not a column
  let deref = compile(parse('.note.about.task.status=empty'), v, {
    derived: blind,
  })
  assert(
    deref.sql.includes(
      `(case when exists (select 1 from "task" as "__pw" where` +
        ` "__pw"."entity" = `,
    ),
    deref.sql,
  )
})

// The read that answers for a row wearing nothing says so: the fleet's
// `updated.at` coalesces to `created.at`, because being made is the last time
// an untouched row changed, and 1,656 of 10,767 entities were invisible to
// `.updated.at>=…` before it did.
test('a read marked worn: false keeps its value without the component', () => {
  let fallback: Derived = {
    'task.status': {
      tag: 'enum',
      values: ['open'],
      worn: false,
      expr: () => fn('coalesce', col('priority', 'task'), lit('open')),
    },
  }
  let { sql } = compile(parse('.task.status=open'), v, { derived: fallback })
  assert(!sql.includes('case when'), sql)
  assert(!sql.includes('("task"."entity" is not null and '), sql)
})

test('the .kind scope expands to present-and-earlier-absent', () => {
  // task sorts before doc, so `.kind=doc` is doc present and task absent.
  let { sql } = compile(parse('.kind=doc'), v)
  assert(
    sql.includes('"entity"."id" in (select "doc"."entity" from "doc")'),
    sql,
  )
  assert(
    sql.includes('not ("entity"."id" in (select "task"."entity" from "task"))'),
    sql,
  )
})

test('a reverse hop compiles to a correlated EXISTS', () => {
  let { sql, params } = compile(parse('.notes'), v)
  assert(
    sql.includes('exists (select 1 from "note" where "note"."about" ='),
    sql,
  )
  assertEquals(params, [])
  assert(compile(parse('!notes'), v).sql.includes('not exists'), 'absence')
})

test('a property named like a reverse association stays a property', () => {
  let counted = loadVocab({
    $defs: {
      ...doc.$defs,
      tally: { component: true, properties: { notes: { type: 'number' } } },
    },
  })
  let { sql, params } = compile(parse('.tally.notes=0'), counted)
  assertEquals(params, [0])
  assert(!sql.includes('"note"'), sql)
})

// The step relation a chained walk composes: the hops joined on each other, so
// one rung of the CTE crosses the whole chain. `.fork.from.entry.session` is the
// session a session forked out of.
test('a walk over a chain of references composes one step', () => {
  let vocab = loadVocab({
    $defs: {
      entity: {
        component: true,
        type: 'object',
        wire: false,
        properties: { num: { type: 'number', stamped: true } },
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
        properties: {
          session: { type: 'string', ref: 'entity', death: 'cascade' },
        },
      },
    },
  })
  let { sql, params } = compile(
    parse('.fork.from.entry.session[<=3]->S-1'),
    vocab,
  )
  assert(
    sql.includes(
      'select "fork"."entity" as "from", "__w1"."session" as "to" from "fork"' +
        ' join "entry" as "__w1" on "__w1"."entity" = "fork"."from"',
    ),
    sql,
  )
  // the seed is the session numbered 1 in the S series
  assertEquals(params, [1, 'S', 3])
  // a hop that is no reference is refused, never answered empty
  assertThrows(
    () => compile(parse('.entry.session.entity.num->S-1'), vocab),
    Unsupported,
  )
})

test('a reverse cardinality binds its count', () => {
  let { sql, params } = compile(parse('.notes>=5'), v)
  assert(sql.includes('count(*) from "note"'), sql)
  assert(sql.includes(') >= ?'), sql)
  assertEquals(params, [5])
})

test('a reverse child filter screens the child row', () => {
  let { sql, params } = compile(parse('.notes.note.stars=5'), v)
  assert(sql.includes('"note"."stars" = ?'), sql)
  assertEquals(params, [5])
  // a child property in another component is left-joined inside the subquery
  let joinSql = compile(parse('.notes.doc.title~=hi'), v).sql
  assert(
    joinSql.includes(
      'left join "doc" on "doc"."entity" = ' +
        '"note"."entity"',
    ),
    joinSql,
  )
})

test('a reverse hop with no count and no child filter declines', () => {
  let e = assertThrows(() => compile(parse('.notes~=lots'), v), Unsupported)
  assertEquals((e as Unsupported).feature, 'a reverse hop')
  // and one reaching for the spine, whose name means the outer row down there
  assertThrows(() => compile(parse('.notes.entity.num=3'), v), Unsupported)
})

// A computed component's rows are its store's to supply; one that supplied
// none is refused, never read as a component nobody wears.
test('a computed component with no backing declines', () => {
  let computed = loadVocab({
    $defs: {
      record: {
        component: true,
        computed: true,
        type: 'object',
        properties: { title: { type: 'string' } },
      },
    },
  })
  assertThrows(
    () => compile(parse('.record'), computed),
    Unsupported,
    'record has no backing',
  )
})

test('an unreachable directive throws Unsupported naming the feature', () => {
  let e = assertThrows(
    () => compile(parse('.near=x&.order=similar'), v),
    Unsupported,
  ) as Unsupported
  assertEquals(e.feature, '.near')
})

test('words, without a search index to answer them, say what to match instead', () => {
  let e = assertThrows(
    () => compile(parse('exists'), v),
    Unsupported,
  ) as Unsupported
  assertEquals(
    e.message,
    '@yaks/sql cannot compile words: "exists" needs a search index, which this store keeps none of; match a property with ~= instead',
  )
})

// A rule sigil is an instruction to a rule engine, and storage has no engine:
// compiling one away would answer a question nobody asked. The refusal says
// what the sigil is and the filter a query writes instead.
test('a rule sigil throws Unsupported rather than compiling, naming the filter to write', () => {
  for (
    let [q, filter] of [
      ['+task', '.task'],
      ['+!task', '!task'],
      ['*task', '.task'],
      ['#task', '.task'],
      ['#3b5bc70420', '.entity.eid=#3b5bc70420'],
      ['$t', '.order.total=5'],
    ]
  ) {
    let e = assertThrows(
      () => compile(parse(q, { text: false }), v),
      Unsupported,
    )
    assertStringIncludes(e.message, `cannot compile a rule instruction: ${q} `)
    assertStringIncludes(e.message, `as ${filter}`)
  }
})

test('ordering by an unfiltered property still joins its table', () => {
  let { sql } = compile(parse('.task.priority=1&.order=doc.title'), v)
  assert(sql.includes('left join "doc"'), sql)
  // the spine breaks ties — the num where there is one, the row id always —
  // so the order a query asks for is total and a page of it is the same page
  // wherever it is cut
  assert(
    sql.replaceAll('"task"."entity"', '"entity"."id"').endsWith(
      'order by "doc"."title", "entity"."num" desc, ' +
        '"entity"."id" desc',
    ),
    sql,
  )
})

test('a window with no .order is newest-first by spine num', () => {
  let { sql, params } = compile(parse('.task.priority=1&.limit=2&.after=7'), v)
  assert(sql.includes('order by "entity"."num" desc'), sql)
  assert(sql.includes('"entity"."num" < ?'), sql)
  assert(sql.endsWith('limit 2'), sql)
  assertEquals(params, [1, 7])
})

// A number is opt in (@yaks/id), so the same vocabulary without it: the spine
// is there, the property is not.
let unnumbered = loadVocab({
  $defs: {
    ...doc.$defs,
    entity: { component: true, type: 'object', wire: false, properties: {} },
  },
} as VocabDoc)

test('a store with no numbers still states its order, by the spine id', () => {
  let { sql } = compile(parse('.task.priority=1&.limit=2'), unnumbered)
  assert(
    sql.replaceAll('"task"."entity"', '"entity"."id"')
      .endsWith('order by "entity"."id" desc limit 2'),
    sql,
  )
  assert(!sql.includes('"entity"."num"'), sql)
})

test('a cursor names an entity by number, and a store with none says so', () => {
  assertThrows(
    () => compile(parse('.task.priority=1&.after=7'), unnumbered),
    Unsupported,
    'does not number its entities',
  )
})

test('an eid cursor pages a store with no numbers', () => {
  let page = (after: string) =>
    compile(
      parse(`.task.priority=1&.order=-doc.title&.limit=2&.after=${after}`),
      unnumbered,
    )
  let { sql, params } = page('child:abc')
  assert(sql.includes(`"__cur"."eid" = ?`), sql)
  assert(params.includes('child:abc'), String(params))
  assert(sql.includes('"entity"."id" < (select'), sql)
  // every page is one statement, its cursor a bound value
  assertEquals(page('child:xyz').sql, sql)
})

test('an explicit .order survives a window', () => {
  let { sql } = compile(parse('.task.priority=1&.order=-doc.title&.limit=2'), v)
  assert(
    sql.replaceAll('"task"."entity"', '"entity"."id"').endsWith(
      'order by "doc"."title" desc, "entity"."num" desc, ' +
        '"entity"."id" desc limit 2',
    ),
    sql,
  )
})

test('.after pages within the asked order, keyed on the anchor', () => {
  let { sql, params } = compile(parse('.order=doc.title&.limit=2&.after=7'), v)
  // the cursor names an entity by its num — the same form whatever the
  // order — and the anchor's own value is read back to page past it
  assert(sql.includes('where "__cur"."num" = ?'), sql)
  assert(sql.includes('"doc"."title" > (select'), sql)
  // ties fall to the spine num, and an anchor no entity has is the first page
  assert(sql.includes(`"entity"."num" < ?`), sql)
  assert(sql.includes('not exists (select 1 from "entity" as "__cur"'), sql)
  // the anchor, bound wherever it is read, then the tie
  assertEquals(params, [7, 7, 7, 7, 7])
})

test('.after over a derived order reads the anchor through the hook', () => {
  let { sql } = compile(parse('.order=task.status&.after=7'), v, {
    derived: status,
  })
  // the derived expression is written twice: once over the row, once over the
  // anchor's own owner id
  assert(sql.includes(`case when "task"."entity" is null`), sql)
  assert(
    sql.includes('case when ((select "__cur"."id" from "entity" as "__cur"'),
    sql,
  )
})

test('.entity.eid names entities as one set lookup on the spine', () => {
  let one = compile(parse('.entity.eid=a3f1'), v)
  assertEquals(one.params, ['a3f1'])
  let many = compile(parse('.entity.eid=a3f1,b7c2'), v)
  assertEquals(many.params, ['["a3f1","b7c2"]'])
  // a list binds one parameter however long it is: a Durable Object's SQLite
  // refuses a statement binding more than 100
  let ids = Array.from({ length: 150 }, (_, i) => `e${i}`)
  assertEquals(compile(parse(`.entity.eid=${ids}`), v).params, [
    JSON.stringify(ids),
  ])
})

test('.entity.num and a human id name entities by their spine number', () => {
  // numbers are spelled out, binding nothing
  let nums = compile(parse('.entity.num=3,4'), v)
  assert(nums.sql.includes('"entity"."num" in (values (3), (4))'), nums.sql)
  assertEquals(nums.params, [])
  // `T-7` is the entity numbered 7 in the T series: the num arm, with its
  // letter
  let human = compile(parse('.entity.eid=T-7'), v)
  let lettered = '("entity"."num" in (values (7)) and "entity"."prefix" = ?)'
  assert(human.sql.includes(lettered), human.sql)
  assertEquals(human.params, ['T'])
  // a bare number is any entity numbered 7, whatever its letter
  let bare = compile(parse('.entity.eid=7'), v)
  assert(bare.sql.includes('"entity"."num" in (values (7))'), bare.sql)
  assertEquals(bare.params, [])
  // a mixed list asks both arms
  let both = compile(parse('.entity.eid=a3f1,T-7'), v)
  assert(both.sql.includes(`("entity"."eid" = ? or ${lettered})`), both.sql)
  assertEquals(both.params, ['a3f1', 'T'])
})

test('an OR compiles independent selections and keeps operand order', () => {
  let either = compile(parse('.doc.title=a|.task.priority=1'), v)
  assert(either.sql.includes('union'), either.sql)
  assert(either.sql.includes('"__candidates"'), either.sql)
  // the candidates drive the statement, so nothing tests them a second time
  assertEquals(either.params, ['a', 1])
})

test('a wide OR nests capped compounds and keeps its operands', () => {
  let wide = compile(
    parse(
      '.doc.title=a|.doc.body=b|.task.priority=1|.note.stars=2|.doc.title=c|.task.priority=3',
    ),
    v,
  )
  assert(wide.sql.includes('select * from ('), wide.sql)
  assertEquals(wide.params, ['a', 'b', 1, 2, 'c', 3])
})

test('a spine value that is no operand list keeps the column road', () => {
  // an empty value is still absence grammar, and the spine's declared number
  // compares as a number, in a range or against a bound
  assert(compile(parse('!entity.eid'), v).sql.includes('is null'), 'absence')
  let cases: [string, number[]][] = [
    ['.entity.num=3..5', [3, 5]],
    ['.entity.num>3', [3]],
  ]
  for (let [q, params] of cases) {
    let { sql, params: bound } = compile(parse(q), v)
    assert(sql.includes('"entity"."num"'), sql)
    assertEquals(bound, params)
  }
  assertThrows(() => compile(parse('.entity.num>three'), v), Unsupported)
})

test('the membership statement excludes graves and answers one eid', () => {
  let { sql } = compile(parse('.task.priority>=1'), v)
  assert(sql.startsWith('select "entity"."eid" as "eid" from '), sql)
  assert(sql.includes('not exists (select 1 from "tombstone"'), sql)
})

test('.refs= seeks each column and cuts its terms to what a compound may carry', () => {
  // A vocabulary wider than one compound SELECT may carry: seven tables bear a
  // reference column and one of them bears two, where workerd would refuse the
  // sixth term (./compound.ts). Every group is a compound of its own, nested in
  // one more, so no compound here carries more than ARMS.
  let wide = loadVocab({
    $defs: {
      entity: {
        component: true,
        type: 'object',
        wire: false,
        properties: {},
      },
      ...Object.fromEntries(
        [1, 2, 3, 4, 5, 6].map((i) => [`n${i}`, {
          component: true,
          type: 'object',
          properties: { of: { type: 'string', ref: 'entity' } },
        }]),
      ),
      pair: {
        component: true,
        type: 'object',
        properties: {
          left: { type: 'string', ref: 'entity' },
          right: { type: 'string', ref: 'entity' },
        },
      },
    } as VocabDoc['$defs'],
  })
  let { sql, params } = compile(parse('.refs=a1'), wide)
  // A target is bound once, independently of column count or union count.
  assertEquals(params, ['a1'])
  // Each of pair's columns is a term of its own.
  for (let p of ['left', 'right']) {
    assert(sql.includes(`"pair"."${p}" as "t" from "pair"`), sql)
  }
  // Eight terms, in compounds of at most four.
  assertEquals(sql.match(/ from "(n\d|pair)"/g)?.length, 8)
  for (let terms of compounds(sql)) {
    assert(terms <= ARMS, `${terms} terms: ${sql}`)
  }
  // Several targets in one OR share one union and one statement, however many
  // they are.
  let refs = (n: number) =>
    compile(
      parse(Array.from({ length: n }, (_, i) => `.refs=a${i}`).join('|')),
      wide,
    ).sql
  assertEquals(refs(40).match(/ from "(n\d|pair)"/g)?.length, 8)
  assertEquals(refs(40), refs(2))
  // A table the file does not hold yet is no term: no row of it names the
  // target, and each would only cost the statement its operations.
  let held = compile(parse('.refs=a1'), wide, { absent: ['n1', 'pair'] }).sql
  assertEquals(held.match(/"(n\d|pair)"\."\w+" as "t"/g), [
    '"n2"."of" as "t"',
    '"n3"."of" as "t"',
    '"n4"."of" as "t"',
    '"n5"."of" as "t"',
    '"n6"."of" as "t"',
  ])
})

// How many terms each compound SELECT in `sql` carries: the unions at one
// depth of parentheses, plus one.
let compounds = (sql: string): number[] => {
  let depth = [0], out: number[] = []
  for (let token of sql.match(/\(|\)|\bunion\b/gi) ?? []) {
    if (token == '(') depth.push(0)
    else if (token == ')') out.push(depth.pop()! + 1)
    else depth[depth.length - 1]++
  }
  return [...out, depth[0] + 1].filter((n) => n > 1)
}

test('.refs= over a vocabulary that references nothing selects nothing', () => {
  let none = loadVocab({
    $defs: {
      entity: {
        component: true,
        type: 'object',
        wire: false,
        properties: {},
      },
    },
  })
  let { sql, params } = compile(parse('.refs=a1'), none)
  assertEquals(params, [])
  assert(sql.includes('where 0'), sql)
})

test('a request for a word this vocabulary never planted asks, and passes', () => {
  // `?loan` names a component nobody here declares. Asking is not asserting:
  // it narrows nothing, so the statement stands and the row simply carries no
  // loan — which is what lets one line be asked of every store in a fan-out.
  let { sql } = compile(parse('.task&?loan'), v)
  assert(!sql.includes('loan'), sql)
  // The assertion form still refuses: an empty answer would say there are none.
  // The refusal is the vocabulary's own sentence, so a door prints one line
  // whether the word was routed away or bound away.
  assertThrows(
    () => compile(parse('.loan'), v),
    Unknown,
    'no component called loan',
  )
  // And so does a request that is not a bare component name.
  assertThrows(() => compile(parse('?loan.to'), v))
})

test('reference equality compares indexed keys, not projected eids', () => {
  let one = compile(parse('.note.about=target'), v)
  assert(
    one.sql.includes(
      '"note"."about" = (select "id" from "entity" where "eid" = ?)',
    ),
    one.sql,
  )
  assertEquals(one.params, ['target'])
  // A list is one bound value however long it is: a host caps what one
  // statement binds, and a delete asks about every entity it deleted.
  let targets = Array.from({ length: 65 }, (_, i) => `target-${i}`)
  let many = compile(parse(`.note.about=${targets}`), v)
  assert(
    many.sql.includes(
      '"note"."about" in (select "__key"."id" from "json_each"(?) as "__ids" ' +
        'cross join "entity" as "__key" where "__key"."eid" = "__ids"."value")',
    ),
    many.sql,
  )
  assertEquals(many.params, [JSON.stringify(targets)])
  for (let { sql } of [one, many]) assert(!sql.includes('__re'), sql)
  // Absence is whether the reference stores an id.
  let absent = compile(parse('!note.about'), v).sql
  assert(
    absent.includes('"note"."about" is null') && !absent.includes('__re'),
    absent,
  )
  // Projection-based semantics still handle ranges and text matching; these
  // must not be mistaken for a list of literal reference ids.
  for (let query of ['.note.about=a..z', '.note.about~=target']) {
    let { sql } = compile(parse(query), v)
    assert(sql.includes('__re'), sql)
  }
  // A derived override is authoritative even if the property is stored, and it
  // reads through the guard that says the component is worn.
  let { sql } = compile(parse('.note.about=target'), v, {
    derived: { 'note.about': { tag: 'eid', expr: () => lit('override') } },
  })
  assert(
    sql.includes(
      `cast((case when "note"."entity" is not null then 'override' end)` +
        ` as text) = ?`,
    ),
    sql,
  )
})

test('reverse NONE and compound child conditions bind without outer-owner leakage', () => {
  let none = compile(parse('.notes!.note.stars=5'), v)
  assert(
    /not \(?exists \((select \* from \()?select 1 from "note"/.test(none.sql),
    none.sql,
  )
  assertEquals(none.params, [5])
  let ast = and({
    ...present('notes'),
    where: and(eq('note.stars', 5), text('hi')),
  })
  let child = compile(ast, v, {
    extend: [{
      name: 'test/text',
      compile: {
        text: (_, site) => gt(site.owner, val(0)),
      },
    }],
  })
  assert(child.sql.includes('"note"."entity" > ?'), child.sql)
  assertEquals(child.params, [5, 0])
  assertThrows(
    () => compile(and({ ...present('notes'), where: eq('entity.num', 3) }), v),
    Unsupported,
  )
})

test('a builder can preserve a terminal component facet across name collisions', () => {
  let vocab = loadVocab({
    $defs: {
      book: {
        component: true,
        type: 'object',
      },
      loan: {
        component: true,
        type: 'object',
        properties: { book: { type: 'string', ref: 'entity' } },
      },
    },
  })
  let c = compile(and(absent('book')), vocab)
  assert(c.sql.includes('(select "book"."entity" from "book")'), c.sql)
  assert(!c.sql.includes('join "loan"'), c.sql)
})

// A bare prop several reference properties share routes to comp '' — one read
// concept with no one table behind it. Lowered, its path leaf named the table
// `""` and SQLite refused the statement; the contract is to decline (S-37088).
let shared = loadVocab({
  $defs: {
    cursor: {
      component: true,
      type: 'object',
      properties: { client: { type: 'string', ref: 'entity' } },
    },
    camera: {
      component: true,
      type: 'object',
      properties: { client: { type: 'string', ref: 'entity' } },
    },
  } as VocabDoc['$defs'],
})
let named = loadVocab({
  $defs: {
    name: { component: true, type: 'object', properties: {} },
    recipe: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
  },
})

test('a property named alone is refused with the forms that name it', () => {
  for (let line of ['.client=c1', '.client', '!client', '.order=client']) {
    assertThrows(
      () => compile(parse(line), shared),
      Unknown,
      '.client is a property, not a component — try `.camera.client` or ' +
        '`.cursor.client`',
    )
  }
  // the eid alone is the spine's, the one every entity has
  let [bare, full] = ['.eid=c1', '.entity.eid=c1'].map((line) =>
    compile(parse(line), v)
  )
  assertEquals([bare.sql, bare.params], [full.sql, full.params])
  // a name alone is the component, even where a property shares it
  let { sql } = compile(parse('.name'), named)
  assert(sql.includes('"name"'), sql)
  assert(!sql.includes('"recipe"'), sql)
})

test('a property test says its component is present, so the planner drives from that table', () => {
  // `.board.query~=<id>` scanned the spine through a left join (243 ms on
  // the live graph) where the boards were 22 rows: a value test cannot hold
  // on a row without the component, and saying so lets SQLite start there.
  let guarded = ['.task.priority=1', '.task.priority~=1', '.task.priority>1']
  for (let line of guarded) {
    let { sql } = compile(parse(line), v)
    assert(sql.includes('("task"."entity" is not null and '), `${line}: ${sql}`)
  }
  // A reference equality too, one target or a list: each arm of a delete's
  // reverse-reference read is one, and unnarrowed it scanned every entity
  // (T-38344).
  for (let line of ['.note.about=n1', '.note.about=n1,n2']) {
    let { sql } = compile(parse(line), v)
    assert(sql.includes('("note"."entity" is not null and '), `${line}: ${sql}`)
  }
  // An absence or a not-equals must still see the rows without the component.
  for (let line of ['!task.priority', '.task.priority!=1']) {
    let { sql } = compile(parse(line), v)
    assert(!sql.includes('"task"."entity" is not null'), `${line}: ${sql}`)
  }
})
