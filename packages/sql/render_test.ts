import { equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { open } from '../sqlite/db.ts'
import { textual } from '../sqlite/testing.ts'
import {
  among,
  and,
  as,
  col,
  eq,
  exists,
  insert,
  lit,
  not,
  render,
  select,
  table,
  val,
  when,
} from './mod.ts'
import { type Cte, type Expr, type Query, raw, type Stmt } from './ast.ts'
import { deep, DEPTH, inline, LENGTH, VARIABLES } from './render.ts'

test('compiled fragments inline values outside quoted text and names', () => {
  let fragment = render(select({
    cols: [val("can't?"), lit('already?quoted'), col('why?')],
    from: table('table?'),
    where: eq(col('key'), val('value?')),
  }))
  equal(
    inline(fragment),
    `(select 'can''t?', 'already?quoted', "why?" from "table?" where "key" = 'value?')`,
  )
})

test('a component stored under its identity is read with only the columns its select names', () => {
  let [note, body, stars] = [0, 1, 2].map(() => crypto.randomUUID())
  let v = loadVocab({
    $defs: {
      note: {
        $id: `urn:uuid:${note}`,
        component: true,
        properties: {
          body: { $id: `urn:uuid:${body}`, type: 'string' },
          stars: { $id: `urn:uuid:${stars}`, type: 'number' },
        },
      },
    },
  })
  let from = (where: string) =>
    render(
      select({ cols: [lit(1)], from: table('note', 'n'), where: raw(where) }),
      undefined,
      undefined,
      v,
    ).sql.replace(/ where .*/, '')
  let starred =
    `select 1 from (select "entity", "${stars}" as "stars" from "${note}") as "n"`
  equal(from('"n"."stars" > 1'), starred)
  equal(from(`"n"."stars" > 1 and "n"."entity" is not null`), starred)
  // A name given after `as` is defined there, and a keyword is no name.
  equal(from(`"n"."stars" in (select 1 as "body" from "x")`), starred)
  equal(from('"n"."entity" is not null'), `select 1 from "${note}" as "n"`)
  equal(from('"n".* is not null').includes(`"${body}" as "body"`), true)
  equal(from('"body" is not null').includes(`"${body}" as "body"`), true)
})

test('vacuum binds its destination as a value', () => {
  let into = "/tmp/copy's database.db"
  let { sql, params } = render({ t: 'vacuum', into })
  equal({ sql, params }, { sql: 'vacuum into ?', params: [into] })
  let bare = render({ t: 'vacuum' })
  equal({ sql: bare.sql, params: bare.params }, { sql: 'vacuum', params: [] })
})

test('a table can keep its rows in its primary key, without a rowid', () => {
  let { sql } = render({
    t: 'create table',
    name: 'v',
    cols: [{ name: 'entity' }, { name: 'to' }],
    keys: [{ pk: ['entity', 'to'] }],
    withoutRowid: true,
  })
  equal(
    sql,
    'create table "v" ("entity", "to", primary key ("entity", "to")) without rowid',
  )
})

test('a kept tree renders again around the values bound this time', () => {
  let label = as(
    when([[eq(col('kind'), lit('task')), lit('work')]], lit('other')),
    'label',
  )
  let asked = (v: string) => {
    let { sql, params } = render(
      select({ cols: [label], from: table('t'), where: eq(col('id'), val(v)) }),
    )
    return { sql, params }
  }
  let sql = `select case when "kind" = 'task' then 'work' else 'other' end ` +
    `as "label" from "t" where "id" = ?`
  equal(asked('a'), { sql, params: ['a'] })
  equal(asked('b'), { sql, params: ['b'] })
})

test('a fragment that would bind past the limit is written as literals', () => {
  let { sql, params } = render(
    and(eq(col('a'), val(1)), raw('"b" in (?, ?)', ["it's", 'x?'])),
    2,
  )
  equal({ sql, params }, {
    sql: `("a" = ? and "b" in ('it''s', 'x?'))`,
    params: [1],
  })
})

// A statement whose scopes each hold the shared relation `__v`, built on a
// body `fill` characters long that binds `p`.
let shared = (fill: number, mark = 'x'): Cte => ({
  name: '__v',
  shared: true,
  q: select({
    cols: [as(val('p'), 'id')],
    where: eq(lit(mark.repeat(fill)), lit(mark.repeat(fill))),
  }),
})
let scopes = (ctes: Cte[], top?: Cte[]) =>
  select({
    with: top,
    cols: [
      val('o'),
      ...ctes.map((cte) =>
        exists(select({ with: [cte], cols: [lit(1)], from: table('__v') }))
      ),
    ],
  })
let copies = (sql: string) => sql.match(/"__v"(\([^)]*\))? as/g)?.length ?? 0

test('a statement past the engine’s length writes a shared relation once, at its top, binding in the order it is written', () => {
  let v = shared(15_000)
  let r = render(scopes([v, v, v, v]))
  equal(
    [copies(r.sql), r.sql.startsWith('with "__v" as'), r.sql.length < LENGTH],
    [1, true, true],
  )
  equal(r.params, ['p', 'o'])
})

test('a statement within the engine’s length writes a shared relation where it was built', () => {
  let v = shared(10)
  equal(copies(render(scopes([v, v])).sql), 2)
})

test('two relations under one name stay where they were built', () => {
  let v = shared(15_000)
  equal(copies(render(scopes([v, v, shared(15_000, 'y'), v])).sql), 4)
})

test('a shared relation the top already defines is dropped from the scopes below it', () => {
  let v = shared(15_000)
  let sql = render(scopes([v, v, v], [v])).sql
  equal([copies(sql), sql.length < LENGTH], [1, true])
})

test('two relations naming their columns differently stay where they were built', () => {
  let v = shared(15_000)
  equal(copies(render(scopes([v, v, { ...v, cols: ['other'] }])).sql), 3)
})

test('a statement past the engine’s length in UTF-8 bytes writes a shared relation once', () => {
  let v = shared(9_000, 'é')
  equal(copies(render(scopes([v, v, v])).sql), 1)
})

// A statement naming the relation `seen`, written `not materialized`, as a
// source in two scopes.
let seen: Cte = {
  name: 'seen',
  materialized: false,
  q: select({
    cols: [col('id')],
    from: table('item'),
    where: eq(col('k'), val('a')),
  }),
}
let naming = (ctes: Cte[]) =>
  select({
    with: ctes,
    cols: [col('id', 's')],
    from: table('seen', 's'),
    where: and(
      eq(col('n', 's'), val('b')),
      exists(select({ cols: [lit(1)], from: table('seen') })),
    ),
  })

let limited = (s: Stmt, cap = VARIABLES) => render(s, cap, DEPTH)

test('an engine with no cursor limit binds a shared relation’s values once', () => {
  let r = render(naming([seen]))
  equal(r.params, ['a', 'b'])
  equal(r.sql.startsWith('with "seen" as not materialized ('), true)
})

test('a relation written not materialized is a subquery wherever it is named, each binding its own values in order', () => {
  let r = limited(naming([seen]))
  equal({ sql: r.sql, params: r.params }, {
    sql:
      'select "s"."id" from (select "id" from "item" where "k" = ?) as "s" ' +
      'where ("s"."n" = ? and exists (select 1 from ' +
      '(select "id" from "item" where "k" = ?) as "seen"))',
    params: ['a', 'b', 'a'],
  })
})

test('the relations beside one written out stay in the statement’s with', () => {
  let kept: Cte = {
    name: 'kept',
    materialized: true,
    q: select({ cols: [val('m')] }),
  }
  let r = limited(naming([kept, seen]))
  equal([
    r.sql.startsWith('with "kept" as materialized (select ?) select'),
    r.params,
  ], [
    true,
    ['m', 'a', 'b', 'a'],
  ])
  equal(limited(naming([seen, kept])).params, ['m', 'a', 'b', 'a'])
})

test('a relation one written out names is written out inside it', () => {
  let through: Cte = {
    name: 'through',
    materialized: false,
    q: select({ cols: [col('id')], from: table('seen') }),
  }
  let r = limited(
    select({
      with: [seen, through],
      cols: [col('id')],
      from: table('through'),
    }),
  )
  equal({ sql: r.sql, params: r.params }, {
    sql: 'select "id" from (select "id" from ' +
      '(select "id" from "item" where "k" = ?) as "seen") as "through"',
    params: ['a'],
  })
})

test('a copy past the engine’s parameters is written as literals', () => {
  let r = limited(naming([seen]), 2)
  equal([r.params, r.sql.endsWith(`where "k" = 'a') as "seen"))`)], [
    ['a', 'b'],
    true,
  ])
})

test('a text written out once is written the same way for other values', () => {
  // `naming([seen])` with its two values `k` and `n` for `b`.
  let other = (k: string, n: string) =>
    select({
      with: [{
        ...seen,
        q: select({
          cols: [col('id')],
          from: table('item'),
          where: eq(col('k'), val(k)),
        }),
      }],
      cols: [col('id', 's')],
      from: table('seen', 's'),
      where: and(
        eq(col('n', 's'), val(n)),
        exists(select({ cols: [lit(1)], from: table('seen') })),
      ),
    })
  let first = limited(other('a', 'b'))
  let again = limited(other('x', 'y'))
  equal([again.sql, again.params], [first.sql, ['x', 'y', 'x']])
  // Past the engine's parameters, each value is its own literal.
  for (let k of ['c', 'e']) {
    equal(
      limited(other(k, 'd'), 2).sql.endsWith(`"k" = '${k}') as "seen"))`),
      true,
    )
  }
})

test('a table’s index hint is left off a relation written out', () => {
  for (let hint of ['not indexed', 'indexed by "item_k"']) {
    let r = limited(select({
      with: [seen],
      cols: [col('id')],
      from: raw(`"seen" as "s" ${hint}`),
    }))
    equal(
      r.sql,
      'select "id" from (select "id" from "item" where "k" = ?) as "s"',
    )
  }
})

test('keyword names work on a table and on a CTE that shadows it', () => {
  let db = open(':memory:')
  try {
    db.query({
      t: 'create table',
      name: 'group',
      cols: [{ name: 'indexed', type: 'integer' }],
    })
    db.query({
      t: 'create index',
      name: 'order',
      on: 'group',
      cols: [col('indexed')],
    })
    db.query({
      t: 'insert',
      into: 'group',
      cols: ['indexed'],
      rows: [[val(3)]],
    })
    let q = select({
      cols: [as(col('indexed', 'select'), 'where')],
      from: table('group', 'select', 'order'),
    })
    equal(db.query(q), [{ where: 3 }])
    let shadowed = {
      ...q,
      with: [{
        name: 'group',
        materialized: true,
        q: select({ cols: [as(val(7), 'indexed')] }),
      }],
    }
    equal(db.query(render(shadowed)), [{ where: 7 }])
    equal(db.query(limited(shadowed)), [{ where: 7 }])
  } finally {
    db.close()
  }
})

test('a relation that names its columns, or leaves the planner to choose, stays in the with', () => {
  for (
    let cte of [{ ...seen, cols: ['id'] }, { ...seen, materialized: undefined }]
  ) {
    equal(limited(naming([cte])).sql.startsWith('with "seen"'), true)
  }
})

test('a relation sharing its name with a column is written out where it is a source', () => {
  let person: Cte = {
    name: 'person',
    materialized: false,
    q: select({ cols: [col('id')], from: table('item') }),
  }
  let naming = (where: Parameters<typeof exists>[0]) =>
    limited(select({
      with: [person],
      cols: [col('person', 'grant'), col('person')],
      from: table('grant'),
      where: exists(where),
    })).sql
  let source = select({
    cols: [lit(1)],
    from: table('person'),
    where: eq(col('person', 'grant'), lit(1)),
  })
  let sql = naming(source)
  equal(
    [sql.startsWith('with'), sql.includes('from (select "id" from "item")')],
    [false, true],
  )
})

test('a name defined again below with another body reads its own rows there', () => {
  let person = (from: string): Cte => ({
    name: 'person',
    materialized: false,
    q: select({ cols: [col('id')], from: table(from) }),
  })
  let { sql } = limited(select({
    with: [person('item')],
    cols: [col('id')],
    from: table('person'),
    where: exists(select({
      with: [person('grant')],
      cols: [lit(1)],
      from: table('person'),
    })),
  }))
  let below = sql.slice(sql.indexOf('exists'))
  equal([below.includes('"grant"'), below.includes('"item"')], [true, false])
})

test('a statement that would pass the engine’s length keeps its relation in the with', () => {
  let wide: Cte = {
    ...seen,
    q: select({
      cols: [col('id')],
      from: table('item'),
      where: eq(lit('x'.repeat(60_000)), lit('y')),
    }),
  }
  equal(
    limited(naming([wide])).sql.startsWith('with "seen" as not materialized'),
    true,
  )
})

// A page read once and named twice, over a screen of `tables` tables.
let paged = (tables: number): Cte => ({
  name: 'page',
  materialized: true,
  q: select({
    cols: [col('id')],
    from: table('item'),
    where: and(
      eq(col('k'), val('a')),
      ...Array.from(
        { length: tables },
        () => exists(select({ cols: [lit(1)], from: table('item') })),
      ),
    ),
  }),
})
let twice = (cte: Cte, most?: number) =>
  render(
    select({
      with: [cte],
      cols: [col('id')],
      from: table('page'),
      where: exists(select({
        cols: [lit(1)],
        from: table('page'),
        where: eq(col('id'), lit(1)),
      })),
    }),
    VARIABLES,
    most,
  )

test('a materialized relation stays in the with while the statement holds fewer cursors than the engine counts to', () => {
  let r = twice(paged(20), DEPTH)
  equal([r.sql.startsWith('with "page" as materialized ('), deep(r.sql)], [
    true,
    false,
  ])
  // An engine that counts nothing is written every relation as it was built.
  equal(twice(paged(60)).sql.startsWith('with "page" as materialized ('), true)
})

test('a statement past SQLite’s cursor limit returns its rows after expanding the relation', async () => {
  let db = textual({ exprDepth: DEPTH, sqlLength: LENGTH })
  let run = ({ sql, params }: ReturnType<typeof render>) => db.run(sql, params)
  try {
    run(render({
      t: 'create table',
      name: 'item',
      cols: [{ name: 'id' }, { name: 'k' }],
    }))
    run(render(insert('item', { id: 1, k: 'a' })))
    run(render(insert('item', { id: 2, k: 'b' })))
    let page = paged(DEPTH)
    await throws(
      () => run(twice(page)),
      'VIEWs and/or subqueries nested too deep',
    )
    equal(run(twice(page, DEPTH)), [{ id: 1 }])
  } finally {
    db.close()
  }
})

test('a relation whose body calls a source by its own name is written out past the depth', () => {
  let sql = 'with "page" as not materialized (select "id" from "item" ' +
    'as "page" where 0) select 1 from "page" join ' +
    Array.from({ length: DEPTH }, (_, i) => `"t${i}"`).join(' join ')
  equal(render(raw(sql), VARIABLES, DEPTH).sql.includes('with'), false)
})

test('a recursive relation past the depth stays as it was written', () => {
  let sql = 'with recursive "up"("id") as (select 1 union all select "id" ' +
    'from "up" join ' +
    Array.from({ length: 60 }, (_, i) => `"t${i}"`).join(' join ') +
    ') select 1 from "up" where exists (select 1 from "up")'
  equal(render(raw(sql), VARIABLES, DEPTH).sql, sql)
})

// A WHERE some 30 deep in an IN, under three EXISTS: SQLite counts a
// subquery's WHERE again at every level it is nested in, which was 130 deep
// for a statement holding 34.
test('a subquery nested in subqueries reads within workerd’s expression depth', () => {
  let db = textual({ exprDepth: DEPTH })
  let run = (node: Stmt) => {
    let { sql, params } = render(node)
    return db.run(sql, params)
  }
  try {
    run({ t: 'create table', name: 't', cols: [{ name: 'id' }] })
    run(insert('t', { id: 1 }))
    let same = (of: string) => eq(col('id', of), col('id', 't'))
    let deep = Array.from({ length: 15 }).reduce<Expr>(
      (e) => not(not(e)),
      same('d'),
    )
    let inner: Expr = among(
      col('id', 't'),
      select({ cols: [col('id', 'd')], from: table('t', 'd'), where: deep }),
    )
    for (let  of of['c', 'b', 'a']) {
      inner = exists(select({
        cols: [lit(1)],
        from: table('t', of),
        where: and(same(of), inner),
      }))
    }
    equal(
      run(select({ cols: [col('id')], from: table('t'), where: inner })),
      [{ id: 1 }],
    )
  } finally {
    db.close()
  }
})

test('a compound among the terms of another keeps its own rows and its own count of terms', () => {
  let db = textual({ compoundSelect: 3 })
  try {
    let one = (n: number) => select({ cols: [as(lit(n), 'n')] })
    let of = (op: 'union' | 'intersect', ...parts: Query[]): Query => ({
      t: 'compound',
      op,
      parts,
    })
    let run = (q: Query) => {
      let { sql, params } = render(q)
      return db.run(sql, params).map((r) => r.n)
    }
    let either = of('union', one(1), one(2))
    equal(run(of('intersect', one(1), either)), [1])
    equal(run(of('intersect', one(3), either)), [])
    equal(
      run(of('union', either, of('union', one(3), one(4)), one(5))),
      [1, 2, 3, 4, 5],
    )
  } finally {
    db.close()
  }
})
