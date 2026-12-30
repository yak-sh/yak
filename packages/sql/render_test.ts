import { equal, test } from '@yaks/testing'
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
import { inline, LENGTH } from './render.ts'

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

test('a shared relation’s values are bound once however often it is named', () => {
  let r = render(naming([seen]))
  equal(r.params, ['a', 'b'])
  equal(r.sql.startsWith('with "seen" as not materialized ('), true)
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
  } finally {
    db.close()
  }
})

// A WHERE some 30 deep in an IN, under three EXISTS: SQLite counts a
// subquery's WHERE again at every level it is nested in, which was 130 deep
// for a statement holding 34.
test('a subquery nested in subqueries reads within workerd’s expression depth', () => {
  let db = textual({ exprDepth: 100 })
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
