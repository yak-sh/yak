import {
  catalogue,
  columnAsWritten,
  fullLayout,
  revision,
  stored,
  tableAsWritten,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import {
  col,
  type Driver,
  eq,
  lit,
  notNull,
  type Param,
  type Row,
  type SchemaObject,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql'

/** Whether a table is not the file's own: SQLite's catalogue, or one the host
 * keeps inside it. A Durable Object's `_cf_KV` and `_cf_METADATA` are listed
 * by `table_list` like any other, and workerd's authorizer refuses every
 * statement naming them, a pragma included, with SQLITE_AUTH (T-34019). */
export let foreign = (name: string): boolean => /^(sqlite_|_+cf_)/i.test(name)

type MainTable = { name: string; type: unknown; withoutRowid: boolean }
let listedTables = new WeakMap<Driver, {
  at: number
  physical: readonly MainTable[]
  written?: { v?: Vocab; tables: readonly MainTable[] }
}>()

// The engine's catalogue of main tables, as the file names them.
let main = (driver: Driver) => {
  let at = revision(driver, 'schema')
  let held = listedTables.get(driver)
  if (held?.at === at) return held
  let physical = driver.query({ t: 'pragma', name: 'table_list' })
    .filter((r) => r.schema == 'main' && !foreign(String(r.name)))
    .map((r) => ({
      name: String(r.name),
      type: r.type,
      withoutRowid: r.wr == 1,
    }))
  listedTables.set(driver, held = { at, physical })
  return held
}

/** The main schema's tables under the names statements write them by. */
export let mainTables = (driver: Driver): readonly MainTable[] => {
  let held = main(driver), v = driver.stored?.v
  if (!v) return held.physical
  v = fullLayout(v)
  if (held.written?.v === v) return held.written!.tables
  let tables = held.physical.map((r) => ({
    ...r,
    name: tableAsWritten(v, r.name),
  }))
  held.written = { v, tables }
  return tables
}

/** The main schema's tables as the file names them. */
export let storedTables = (driver: Driver): string[] =>
  main(driver).physical.map((r) => r.name)

/** Every table the file's schema lists, with the statement it was made by. */
export let defined: Stmt = select({
  cols: [col('name'), col('sql')],
  from: table('sqlite_schema'),
  where: eq(col('type'), val('table')),
  order: [col('name')],
})

// Every table the file's schema lists, with the statement it was made by:
// what {@link defined} answers, off the catalogue the schema is read into once.
let listed = (driver: Driver) =>
  catalogue(driver).filter((o) => o.type == 'table')

/** Every table the file's schema lists, by name. */
export let tables = (driver: Driver): string[] =>
  listed(driver).map((o) => o.name)

/** A table as the file holds it: its columns (`pragma table_info`), the
 * columns it keys to another table, and what each column checks
 * ({@link checks}). */
export type Stood = {
  cols: Row[]
  keys: string[]
  checks: Record<string, string>
}

/** What is asked of each table `names` names: its columns, then its keys. */
export let asked = (names: string[]): Stmt[] =>
  names.flatMap((arg): Stmt[] => [
    { t: 'pragma', name: 'table_info', arg },
    { t: 'pragma', name: 'foreign_key_list', arg },
  ])

/** The answers to {@link asked}, as each table's {@link Stood}. `defs` is what
 * {@link defined} answered. */
export let heard = (
  defs: Row[],
  names: string[],
  answers: Row[][],
): Record<string, Stood> =>
  Object.fromEntries(names.map((name, i) => [name, {
    cols: answers[2 * i],
    keys: answers[2 * i + 1].map((r) => String(r.from)),
    checks: checks(String(defs.find((d) => d.name == name)?.sql ?? '')),
  }]))

/** Each table `pick` keeps, as the file holds it now, read through a driver
 * that answers at once. */
export let stood = (
  driver: Driver,
  pick: (name: string) => boolean,
): Record<string, Stood> => {
  let defs = listed(driver)
  let names = defs.map((d) => d.name).filter(pick)
  return heard(defs, names, asked(names).map((s) => driver.query(s)))
}

// SQLite's tokens, as far as reading a definition back needs them: a string, a
// quoted name, a word or a number, or one character of punctuation.
let TOKEN =
  /'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|[\w$]+|[^\s\w]/g

// A token as SQLite compares it: a name unquoted, a name or a keyword in lower
// case, a string as written.
let norm = (t: string): string =>
  t[0] == "'" ? t : (/^["`[]/.test(t) ? t.slice(1, -1) : t).toLowerCase()

/** Every name and keyword a definition says, as SQLite compares them: what
 * tells which tables and columns an index, a trigger or a view names. */
export let words = (sql: string): Set<string> =>
  new Set((sql.match(TOKEN) ?? []).map(norm))

// The index of the parenthesis that closes the one at `at`.
let close = (tokens: string[], at: number): number => {
  for (let i = at, depth = 0; i < tokens.length; i++) {
    depth += tokens[i] == '(' ? 1 : tokens[i] == ')' ? -1 : 0
    if (!depth) return i
  }
  return tokens.length
}

// Each parenthesized run directly in `tokens`, as the tokens it encloses and
// the token before it.
let runs = (tokens: string[]): [string, string[]][] => {
  let out: [string, string[]][] = []
  for (let i = tokens.indexOf('('); i >= 0; i = tokens.indexOf('(', i + 1)) {
    let end = close(tokens, i)
    out.push([tokens[i - 1] ?? '', tokens.slice(i + 1, end)])
    i = end
  }
  return out
}

// A table's columns and constraints, each as its tokens: the first run of its
// definition, split at the commas directly inside it.
let defs = (tokens: string[]): string[][] => {
  let [[, inner] = ['', []]] = runs(tokens)
  let out: string[][] = [[]]
  for (let i = 0; i < inner.length; i++) {
    let end = inner[i] == '(' ? close(inner, i) : i
    if (inner[i] == ',') out.push([])
    else out.at(-1)!.push(...inner.slice(i, end + 1))
    i = end
  }
  return out
}

// The keywords a table constraint starts with, where a column starts with its
// name.
let CONSTRAINT = new Set([
  'constraint',
  'primary',
  'unique',
  'check',
  'foreign',
])

/**
 * What a table's definition checks, by the column each check sits on (a table
 * constraint's under `''`): the expression as its tokens compare, so one check
 * reads the same however it was spaced, cased or quoted. Read off the statement
 * `sqlite_schema` keeps, because SQLite lists a table's columns and keys by
 * pragma and has no pragma for a check.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { checks } from '@yaks/sqlite'
 *
 * let kind = { kind: "kind in ( 'A' , 'b' )" }
 * assertEquals(
 *   checks(`CREATE TABLE "t" (id integer, "kind" text check("kind" in ('A', 'b')))`),
 *   kind,
 * )
 * assertEquals(checks(`create table t (Kind TEXT CHECK (kind IN ('A','b')))`), kind)
 * assertEquals(checks(`create table t (id integer, check (id > 0))`), {
 *   '': 'id > 0',
 * })
 * assertEquals(checks(`create table t (id integer)`), {})
 * ```
 */
export let checks = (sql: string): Record<string, string> => {
  let found: Record<string, string[]> = {}
  for (let def of defs(sql.match(TOKEN) ?? [])) {
    let [head = ''] = def
    let on = CONSTRAINT.has(head.toLowerCase()) ? '' : norm(head)
    for (let [before, expr] of runs(def)) {
      if (before.toLowerCase() != 'check') continue
      found[on] = [...found[on] ?? [], expr.map(norm).join(' ')]
    }
  }
  return Object.fromEntries(
    Object.entries(found).map(([on, all]) => [on, all.join(' and ')]),
  )
}

/**
 * The columns a table's own definition holds in place, which SQLite refuses
 * to drop: one its definition makes a key or unique, and every one a table
 * constraint names. A column whose own check is all that names it drops with
 * its check.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { pinned } from '@yaks/sqlite'
 *
 * let held = pinned(`create table t (entity integer primary key,
 *   "Slug" text unique, a text, b text check (b > ''), c text, check (a > ''))`)
 * assertEquals(
 *   ['entity', 'slug', 'a', 'b', 'c'].filter((c) => held.has(c)),
 *   ['entity', 'slug', 'a'],
 * )
 * ```
 */
export let pinned = (sql: string): Set<string> =>
  new Set(
    defs(sql.match(TOKEN) ?? []).flatMap((def) => {
      let said = def.map(norm).filter((w) => /^[\w$]/.test(w))
      if (CONSTRAINT.has(said[0] ?? '')) return said
      return said.includes('primary') || said.includes('unique')
        ? [said[0]]
        : []
    }),
  )

/** What the file's schema holds — each table, index, view and trigger, with
 * the table it is on and its definition — or the entries these fields name. */
export let objects = (
  driver: Driver,
  fields: Record<string, Param> = {},
): SchemaObject[] =>
  catalogue(driver).filter((o) =>
    Object.entries(fields).every(([k, v]) => o[k as keyof typeof o] == v)
  )

/** Whether the spine keeps `num` unique by itself, as every spine made
 * before series had letters did (`num integer unique`). */
export let sole = (driver: Driver): boolean =>
  driver.query({ t: 'pragma', name: 'index_list', arg: 'entity' })
    .filter((i) => Number(i.unique))
    .some((i) => {
      let cols = driver.query({
        t: 'pragma',
        name: 'index_info',
        arg: String(i.name),
      })
      return cols.length == 1 && cols[0].name == 'num'
    })

/** A table's columns, in declaration order. */
export let columns = (driver: Driver, name: string): string[] =>
  driver.query({ t: 'pragma', name: 'table_info', arg: name })
    .map((c) => String(c.name))

/** Whether any row of `name` is stored, or holds a value in `column`. Both
 * are named as statements write them, and must stand. */
export let occupied = (
  driver: Driver,
  name: string,
  column?: string,
): boolean =>
  driver.query(select({
    cols: [lit(1)],
    from: table(name),
    where: column ? notNull(col(column)) : undefined,
    limit: lit(1),
  })).length > 0

// A table's columns by the statement SQLite keeps for it, which an added,
// dropped or renamed column rewrites: a store whose tables were made as
// another's were asks the engine nothing.
let made = new Map<string, readonly string[]>()
let MADE = 4096

/** A table's columns, in declaration order, given the statement the file's
 * schema keeps for it (@yaks/sql `catalogue`): asked of the engine once a
 * statement. */
export let columnsBy = (
  driver: Driver,
  name: string,
  sql: string | null | undefined,
): readonly string[] => {
  if (sql == null) return columns(driver, name)
  let held = made.get(sql), v = driver.stored?.v
  if (!held) {
    let found = columns(driver, name)
    held = v ? found.map((n) => stored(v, name, n)) : found
    if (made.size >= MADE) made.delete(made.keys().next().value!)
    made.set(sql, held)
  }
  return v ? held.map((n) => columnAsWritten(v, name, n)) : held
}

/** The columns a table requires a value for: not null, with no default, as
 * the file holds them. Asked once a table while its columns stand: a table,
 * index or trigger made beside it, as a first write raises them
 * (./raise.ts), leaves them. */
let requirements = new WeakMap<
  object,
  { at: number; v?: Vocab; tables: Map<string, string[]> }
>()
let requirementsOf = (driver: Driver) => {
  let at = revision(driver, 'columns')
  let key = driver.connection ?? driver
  let held = requirements.get(key), v = driver.stored?.v
  if (v) v = fullLayout(v)
  if (held?.at != at || held.v != v) {
    requirements.set(key, held = { at, v, tables: new Map() })
  }
  return held.tables
}

export let required = (driver: Driver, name: string): string[] => {
  let tables = requirementsOf(driver)
  let need = tables.get(name)
  if (!need) {
    let cols = driver.query({ t: 'pragma', name: 'table_info', arg: name })
    need = cols.filter((r) =>
      r.name != 'entity' && Number(r.notnull) != 0 && r.dflt_value == null
    ).map((r) => String(r.name))
    // A table not made yet may be made with columns of its own.
    if (cols.length) tables.set(name, need)
  }
  return need
}

/** What the tables `made` just made require (`required`), known from the
 * statements that made them rather than asked of the file. */
export let requiring = (driver: Driver, made: readonly Stmt[]): void => {
  let tables = requirementsOf(driver)
  for (let s of made) {
    if (s.t != 'create table') continue
    tables.set(
      s.name,
      s.cols.filter((c) => c.name != 'entity' && c.notNull && !c.default)
        .map((c) => c.name),
    )
  }
}

/**
 * Component tables actually in the file, irrespective of the loaded vocabulary.
 * Virtual/FTS shadow tables and infrastructure are not component tables. A
 * component table has an integer entity primary key. Tombstone and archetype
 * are component tables (the latter's own archetype is the one-element fixed
 * point). `known` names tables the caller already accounts for: they are left
 * out without being asked about. A name starting `_yaks_` is a table being
 * rebuilt beside a component's, or one's old rows waiting to be cleared
 * (./owe.ts). No other name is reserved: an app may call a component `journal`
 * (@yaks/journal keeps its own rows in `journal_*`).
 */
let components = new WeakMap<
  Driver,
  {
    revision: number
    v?: Vocab
    tables: string[]
    checked: Map<string, boolean>
  }
>()

// Whether a table is a component's, by the statement SQLite keeps for it: the
// same statement makes the same columns, so a store whose tables were made as
// another's were (every app store's core words) asks the engine nothing, and
// a schema that moved asks only of the tables it changed.
let shaped = new Map<string, boolean>()
let SHAPED = 4096

export function componentTables(
  driver: Driver,
  known: readonly string[] = [],
  candidates?: readonly string[],
): string[] {
  let current = revision(driver, 'schema')
  let held = components.get(driver), v = driver.stored?.v
  if (v) v = fullLayout(v)
  if (!held || held.revision != current || held.v != v) {
    let found = mainTables(driver)
      .filter(({ name, type }) =>
        type == 'table' && name != 'entity' && !name.startsWith('_yaks_')
      )
      .map(({ name }) => name)
      .sort()
    held = { revision: current, v, tables: found, checked: new Map() }
    components.set(driver, held)
  }
  let accounted = new Set(known)
  let wanted = candidates && new Set(candidates)
  let made: Map<string, string | null> | undefined
  let { checked } = held
  return held.tables.filter((name) => {
    if (accounted.has(name) || wanted && !wanted.has(name)) return false
    let component = checked.get(name)
    if (component === undefined) {
      made ??= new Map(catalogue(driver).map((o) => [o.name, o.sql]))
      let sql = made.get(name)
      component = sql == null ? undefined : shaped.get(sql)
      if (component === undefined) {
        component = driver.query({
          t: 'pragma',
          name: 'table_info',
          schema: 'main',
          arg: name,
        })
          .some((r) =>
            r.name == 'entity' && Number(r.pk) == 1 &&
            String(r.type).toLowerCase() == 'integer'
          )
        if (sql != null) {
          if (shaped.size >= SHAPED) shaped.delete(shaped.keys().next().value!)
          shaped.set(sql, component)
        }
      }
      checked.set(name, component)
    }
    return component
  })
}

/**
 * How many of the named objects the file's schema holds and how long their
 * definitions run together, in characters: what moves when one of them is
 * created, dropped or altered, by any connection (a file's revision sees
 * another connection's). Read off `sqlite_schema`, since a Durable Object's
 * SQLite refuses `pragma schema_version`. Only the named objects count, so
 * what is kept beside them (a search index and its triggers, a plugin's own
 * table, the `sqlite_stat1` the first analyze creates) is no change to them.
 */
export let shape = (driver: Driver, names: readonly string[]): string => {
  let asked = new Set(names)
  let found = catalogue(driver).filter((o) => asked.has(o.name))
  let bytes = found.reduce((n, o) => n + characters(o.sql ?? ''), 0)
  return `${found.length}/${bytes}`
}

// A string's characters, as code points: its UTF-16 units, one fewer for each
// surrogate pair, worked out without splitting it.
let PAIR = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g
let characters = (text: string): number =>
  text.length - (text.match(PAIR)?.length ?? 0)
