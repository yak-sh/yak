// A schema object's definition, read back into the node that says it: the
// other way from ./render.ts. SQLite keeps each table, index, view and trigger
// as the text that made it (`sqlite_schema`), so a file's schema made again in
// another file starts as text. Read into a node first, it runs as every
// statement does, and nothing runs a string.
//
// It reads what ./ast.ts can say, however it was spaced, cased or quoted, and
// refuses anything else (a collation, a generated column) by naming it, so a
// definition is never made again as something it was not.

import {
  and,
  type Column,
  type Conflict,
  type CreateIndex,
  type CreateTable,
  type CreateTrigger,
  type CreateView,
  type CreateVirtual,
  type Cte,
  type Expr,
  fn,
  type Join,
  type Key,
  lit,
  type Op,
  op,
  type Query,
  type Ref,
  type Refusal,
  type Select,
  type Source,
  type Upsert,
  val,
  type Write,
} from './ast.ts'
import { type Cursor, cursor, RESERVED } from './cursor.ts'
import { render } from './render.ts'

/** A statement that makes a schema object. */
export type Create =
  | CreateTable
  | CreateIndex
  | CreateView
  | CreateVirtual
  | CreateTrigger

// The operators at each level, loosest first, below AND, OR and NOT.
let LEVELS: Record<string, Op>[] = [
  { '=': '=', '==': '=', '!=': '!=', '<>': '!=' },
  { '<': '<', '<=': '<=', '>': '>', '>=': '>=' },
  { '+': '+', '-': '-' },
  { '*': '*', '/': '/', '%': '%' },
  { '||': '||', '->': '->', '->>': '->>' },
]
let WORDS: Op[] = ['like', 'glob', 'match']

// A number as SQLite takes it: past what a JS number holds, whole; a whole
// number written as a real, still one.
let number = (v: string, sign = 1): Expr => {
  let n = Number(v) * sign
  if (/^\d+$/.test(v)) {
    return Number.isSafeInteger(n) ? lit(n) : val(BigInt(v) * BigInt(sign))
  }
  return Number.isSafeInteger(n) ? { t: 'cast', e: lit(n), as: 'real' } : lit(n)
}

let bytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16))

// Expressions and queries, which hold each other.
let reading = (c: Cursor) => {
  let { peek, fail, is, take, need, of, name, list, paren, pick, must, alias } =
    c

  let expr = (): Expr => {
    let parts = [both()]
    while (take('or')) parts.push(both())
    return parts.length > 1 ? op('or', ...parts) : parts[0]
  }
  let both = (): Expr => {
    let parts = [negated()]
    while (take('and')) parts.push(negated())
    return parts.length > 1 ? op('and', ...parts) : parts[0]
  }
  let negated = (): Expr =>
    is('not') && !is('exists', 1)
      ? (need('not'), { t: 'not', e: negated() })
      : compared()

  // One run of an operator is one node, as it was written.
  let joined = (left: Expr, o: Op, next: () => Expr, more: () => boolean) => {
    let parts = [left, next()]
    while (more()) parts.push(next())
    return op(o, ...parts)
  }
  let level = (i: number): Expr => {
    if (i == LEVELS.length) return unary()
    let left = level(i + 1)
    for (;;) {
      let t = peek()
      let o = t?.k == 'mark' ? LEVELS[i][t.v] : undefined
      if (!t || !o) return left
      need(t.v)
      left = joined(left, o, () => level(i + 1), () => take(t.v))
    }
  }

  // Equality's level also holds IS, IN, LIKE and the tests for null.
  let compared = (): Expr => {
    let left = level(1)
    for (;;) {
      let found = test(left)
      if (!found) return left
      left = found
    }
  }
  let test = (e: Expr): Expr | undefined => {
    let t = peek()
    let mark = t?.k == 'mark' ? LEVELS[0][t.v] : undefined
    if (mark) return need(t!.v), op(mark, e, level(1))
    if (take('is not null') || take('notnull') || take('not null')) {
      return { t: 'null', e, not: true }
    }
    if (take('is null') || take('isnull')) return { t: 'null', e }
    if (take('is not')) return op('is not', e, level(1))
    if (take('is')) return op('is', e, level(1))
    let not = take('not')
    let found = among(e)
    if (not && !found) throw fail()
    return not ? { t: 'not', e: found! } : found
  }
  let among = (e: Expr): Expr | undefined => {
    if (take('in')) {
      return {
        t: 'in',
        e,
        set: paren(() => asks() ? query() : is(')') ? [] : list(expr)),
      }
    }
    if (take('between')) {
      let low = level(1)
      need('and')
      return op('and', op('>=', e, low), op('<=', e, level(1)))
    }
    let o = pick(...WORDS)
    if (!o) return undefined
    let by = level(1)
    return o == 'like' && take('escape')
      ? fn('like', by, e, level(1))
      : op(o, e, by)
  }

  let unary = (): Expr => {
    if (!take('-')) return primary()
    return peek()?.k == 'num' ? number(of('num'), -1) : { t: 'neg', e: unary() }
  }
  let asks = () => is('select') || is('values') || is('with')
  let primary = (): Expr => {
    let t = peek()
    if (!t) throw fail()
    if (t.k == 'num') return number(of('num'))
    if (t.k == 'text') return lit(of('text'))
    if (t.k == 'blob') return val(bytes(of('blob')))
    if (is('(')) {
      return paren((): Expr => asks() ? { t: 'sub', q: query() } : expr())
    }
    if (t.k == 'word') {
      let said = keyword()
      if (said) return said
    }
    let first = name()
    if (take('.')) {
      return take('*')
        ? { t: 'star', of: first }
        : { t: 'col', name: name(), of: first }
    }
    return t.k == 'word' && is('(') ? called(first) : { t: 'col', name: first }
  }
  let keyword = (): Expr | undefined => {
    if (take('null')) return lit(null)
    if (take('true')) return lit(true)
    if (take('false')) return lit(false)
    if (take('not exists')) {
      return { t: 'not', e: { t: 'exists', q: paren(query) } }
    }
    if (take('exists')) return { t: 'exists', q: paren(query) }
    if (take('case')) return cased()
    if (is('cast', 0) && is('(', 1)) {
      need('cast')
      return paren((): Expr => {
        let e = expr()
        need('as')
        let as = type()
        if (!as) throw fail()
        return { t: 'cast', e, as }
      })
    }
    if (take('raise')) {
      return paren((): Expr => {
        let how: Refusal = must('ignore', 'rollback', 'abort', 'fail')
        return take(',')
          ? { t: 'raise', how, msg: of('text') }
          : { t: 'raise', how }
      })
    }
    // A word that means something of its own, where a quoted name would not.
    let word = peek()!.v.toLowerCase()
    if (is('(', 1) && WORDS.some((w) => w == word)) return undefined
    if (RESERVED.has(word) || word.startsWith('current_')) throw fail()
  }
  let cased = (): Expr => {
    let of = is('when') ? undefined : expr()
    let arms: [Expr, Expr][] = []
    while (take('when')) {
      let when = expr()
      need('then')
      arms.push([when, expr()])
    }
    let otherwise = take('else') ? expr() : undefined
    need('end')
    return { t: 'case', of, arms, else: otherwise }
  }
  let called = (name: string): Expr => {
    let distinct = false
    let args = paren((): Expr[] => {
      if (take('*')) return [{ t: 'star' }]
      distinct = take('distinct')
      return is(')') ? [] : list(expr)
    })
    let call: Expr = { t: 'fn', name, args, distinct: distinct || undefined }
    if (!take('over')) return call
    return paren((): Expr => ({
      t: 'over',
      fn: call,
      partition: take('partition by') ? list(expr) : undefined,
      order: ordered(),
    }))
  }
  // Words a type is written in: `text`, `double precision`.
  let type = (): string | undefined => {
    let words: string[] = []
    while (
      peek()?.k == 'word' && !RESERVED.has(peek()!.v.toLowerCase())
    ) words.push(of('word'))
    return words.join(' ') || undefined
  }

  let direction = (): Expr => {
    let e = expr()
    if (take('desc')) return { t: 'desc', e }
    take('asc')
    return e
  }
  let ordered = () => take('order by') ? list(direction) : undefined

  let source = (): Source => {
    if (take('(')) {
      let q = query()
      need(')')
      return { t: 'from', q, as: alias() }
    }
    let first = name()
    let [schema, table] = take('.') ? [first, name()] : [undefined, first]
    let args = is('(') ? paren(() => is(')') ? [] : list(expr)) : undefined
    let as = alias()
    let indexed = take('not indexed')
      ? false
      : take('indexed by')
      ? name()
      : undefined
    return { t: 'table', name: table, schema, args, as, indexed }
  }
  let join = (): Join | undefined => {
    let how: Join['how'] | undefined = take('left join') ||
        take('left outer join')
      ? 'left'
      : take('cross join')
      ? 'cross'
      : take('join') || take('inner join')
      ? 'join'
      : undefined
    if (!how) return undefined
    let src = source()
    return { how, src, on: take('on') ? expr() : undefined }
  }
  let joins = (): Join[] | undefined => {
    let out: Join[] = []
    for (let j = join(); j; j = join()) out.push(j)
    return out.length ? out : undefined
  }

  let cte = (recursive: boolean) => (): Cte => {
    let named = name()
    let cols = is('(') ? paren(() => list(name)) : undefined
    need('as')
    let materialized = take('not materialized')
      ? false
      : take('materialized') || undefined
    return { name: named, cols, q: paren(query), recursive, materialized }
  }
  let withs = (): Cte[] | undefined =>
    take('with') ? list(cte(take('recursive'))) : undefined
  let projected = (): Expr => {
    if (take('*')) return { t: 'star' }
    let e = expr(), as = alias()
    return as == null ? e : { t: 'as', e, name: as }
  }
  let core = (): Query => {
    if (take('values')) {
      return { t: 'values', rows: list(() => paren(() => list(expr))) }
    }
    need('select')
    let q: Select = { t: 'select', distinct: take('distinct') || undefined }
    q.cols = list(projected)
    if (take('from')) q.from = list(source)
    q.joins = joins()
    q.where = take('where') ? expr() : undefined
    q.group = take('group by') ? list(expr) : undefined
    q.having = take('having') ? expr() : undefined
    return q
  }
  let query = (): Query => {
    let ctes = withs(), q = core()
    for (;;) {
      let how = pick('union all', 'union', 'intersect', 'except')
      if (!how) break
      let next = core()
      q = q.t == 'compound' && q.op == how
        ? { ...q, parts: [...q.parts, next] }
        : { t: 'compound', op: how, parts: [q, next] }
    }
    let tail = {
      order: ordered(),
      limit: take('limit') ? expr() : undefined,
      offset: take('offset') ? expr() : undefined,
    }
    if (q.t == 'select' || q.t == 'compound') {
      return { ...q, with: ctes, ...tail }
    }
    if (ctes || tail.order || tail.limit) throw fail()
    return q
  }
  return { expr, query, list, source, type, direction, withs }
}
type Reading = ReturnType<typeof reading>

let CONFLICTS: Conflict[] = ['ignore', 'replace', 'abort', 'fail', 'rollback']

// The writes a trigger's body holds.
let writing = (c: Cursor, r: Reading) => {
  let { fail, is, take, need, name, list, paren, must, alias } = c
  let or = () => take('or') ? must(...CONFLICTS) : undefined
  let where = () => take('where') ? r.expr() : undefined
  let sets = (): Record<string, Expr> =>
    Object.fromEntries(list((): [string, Expr] => {
      let col = name()
      need('=')
      return [col, r.expr()]
    }))
  let upsert = (): Upsert => {
    let on = is('(') ? paren(() => list(r.expr)) : undefined
    let u: Upsert = { on, where: where() }
    if (take('do nothing')) return u
    need('do update set')
    return { ...u, set: sets(), when: where() }
  }
  return (): Write => {
    if (take('insert')) {
      let how = or()
      need('into')
      let into = name()
      let cols = is('(') ? paren(() => list(name)) : undefined
      let rows = !is('values')
        ? undefined
        : (need('values'), list(() => paren(() => list(r.expr))))
      let q = rows || take('default values') ? undefined : r.query()
      let upserts: Upsert[] = []
      while (take('on conflict')) upserts.push(upsert())
      return {
        t: 'insert',
        or: how,
        into,
        cols,
        rows,
        q,
        upsert: upserts.length ? upserts : undefined,
      }
    }
    if (take('update')) {
      let how = or(), table = name(), as = alias()
      need('set')
      let set = sets()
      let from = take('from') ? list(r.source) : undefined
      return { t: 'update', or: how, table, as, set, from, where: where() }
    }
    if (take('delete from')) {
      return { t: 'delete', from: name(), as: alias(), where: where() }
    }
    let q = r.query()
    if (q.t != 'select') throw fail()
    return q
  }
}

// A table's columns and constraints.
let columns = (c: Cursor, r: Reading) => {
  let { fail, is, take, need, name, list, paren, must } = c
  let names = () => paren(() => list(name))
  let ref = (): Ref => ({
    table: name(),
    cols: is('(') ? names() : undefined,
    onDelete: take('on delete')
      ? must('cascade', 'set null', 'restrict', 'no action')
      : undefined,
  })
  let fallback = (): Expr => {
    if (is('(')) return paren(r.expr)
    if (take('-')) return number(c.of('num'), -1)
    let t = c.peek()
    if (t?.k == 'num') return number(c.of('num'))
    if (t?.k == 'text') return lit(c.of('text'))
    if (t?.k == 'blob') return val(bytes(c.of('blob')))
    if (take('null')) return lit(null)
    if (take('true')) return lit(true)
    if (take('false')) return lit(false)
    throw fail()
  }
  let key = (): Key | undefined => {
    if (take('primary key')) return { pk: names() }
    if (is('unique') && is('(', 1)) return need('unique'), { unique: names() }
    if (is('check') && is('(', 1)) {
      return need('check'), { check: paren(r.expr) }
    }
    if (!take('foreign key')) return undefined
    let fk = names()
    need('references')
    return { fk, ref: ref() }
  }
  let column = (): Column => {
    let k: Column = { name: name() }
    k.type = r.type()
    for (;;) {
      if (take('primary key')) k.pk = true
      else if (take('autoincrement')) k.autoincrement = true
      else if (take('not null')) k.notNull = true
      else if (take('null')) continue
      else if (take('unique')) k.unique = true
      else if (take('default')) k.default = fallback()
      else if (take('check')) {
        let check = paren(r.expr)
        k.check = k.check ? and(k.check, check) : check
      } else if (take('references')) k.ref = ref()
      else return k
    }
  }
  return () => {
    let cols: Column[] = [], keys: Key[] = []
    paren(() =>
      list(() => {
        let k = key()
        if (k) keys.push(k)
        else cols.push(column())
      })
    )
    return { cols, keys: keys.length ? keys : undefined }
  }
}

/**
 * The statement that makes a schema object, from the definition SQLite keeps
 * of it.
 *
 * ```ts
 * import { definition, render } from '@yaks/sql'
 * import { equal } from '@yaks/testing'
 *
 * let again = (sql: string) => render(definition(sql)).sql
 * equal(
 *   again('CREATE TABLE note (id integer primary key, [body] TEXT not null)'),
 *   'create table "note" ("id" integer primary key, "body" TEXT not null)',
 * )
 * equal(
 *   again(`CREATE INDEX held on note(body) where body <> '' and id > 1`),
 *   `create index "held" on "note" ("body") where ("body" != '' and "id" > 1)`,
 * )
 * ```
 */
export let definition = (sql: string): Create => {
  let c = cursor(sql), r = reading(c)
  let { is, take, need, name, list, paren, must } = c
  need('create')
  let ifNot = () => take('if not exists') || undefined
  let made = (): Create => {
    if (take('virtual table')) return virtual()
    let unique = take('unique') || undefined
    if (unique || is('index')) {
      need('index')
      let it = { ifNot: ifNot(), name: name() }
      need('on')
      return {
        t: 'create index',
        ...it,
        unique,
        on: name(),
        cols: paren(() => list(r.direction)),
        where: take('where') ? r.expr() : undefined,
      }
    }
    let temp = take('temp') || take('temporary') || undefined
    if (take('table')) {
      return {
        t: 'create table',
        temp,
        ifNot: ifNot(),
        name: name(),
        ...columns(c, r)(),
        withoutRowid: take('without rowid') || undefined,
      }
    }
    if (take('view')) {
      let it = {
        ifNot: ifNot(),
        name: name(),
        cols: is('(') ? paren(() => list(name)) : undefined,
      }
      need('as')
      return { t: 'create view', temp, ...it, q: r.query() }
    }
    if (temp) throw c.fail()
    need('trigger')
    return trigger()
  }
  let virtual = (): CreateVirtual => {
    let it = { ifNot: ifNot(), name: name() }
    need('using')
    return {
      t: 'create virtual table',
      ...it,
      using: name(),
      args: paren(() =>
        list((): CreateVirtual['args'][number] => {
          let arg = name()
          if (!take('=')) return arg
          return [
            arg,
            c.peek()?.k == 'num'
              ? Number(c.of('num'))
              : c.of('text', 'name', 'word'),
          ]
        })
      ),
    }
  }
  let trigger = (): CreateTrigger => {
    let it = {
      ifNot: ifNot(),
      name: name(),
      timing: must('before', 'after'),
      event: must('insert', 'update', 'delete'),
      of: take('of') ? list(name) : undefined,
    }
    need('on')
    let on = name()
    take('for each row')
    let when = take('when') ? r.expr() : undefined
    need('begin')
    let write = writing(c, r), body: Write[] = []
    while (!take('end')) {
      body.push(write())
      need(';')
    }
    return { t: 'create trigger', ...it, on, when, body }
  }
  let s = made()
  c.done()
  return s
}

/** A definition as {@link definition} and `render` write it, which is one text
 * for every way of spacing, casing keywords in and quoting it. */
export let canonical = (sql: string): string => render(definition(sql)).sql
