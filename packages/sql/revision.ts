// Connection-local invalidation for physical schema and archetype snapshots.
// Single-owner drivers prove nothing by SQL between mutations: every statement
// already passes through query/run. File drivers additionally observe other
// connections through SQLite's version pragmas, once per transaction: the
// pragmas themselves open its snapshot, and no other connection's commit is
// seen inside one, so asking again before it ends could only answer the same.
// Both versions asked at once are one statement: each pragma is a table-valued
// function too. Rollback invalidates rather than rewinding a counter, since a
// snapshot may have been taken inside the transaction whose changes just
// disappeared.
import type { Driver } from './driver.ts'
import { call, col, select, type Stmt } from './ast.ts'

type Tokens = {
  schema: number
  catalog: number
  data: number
  descriptors: number
}
type State = Tokens & {
  outside: number
  columns: number
  dropped: number
  /** writes by this connection's statements to each table, by its name */
  tables: Map<string, number>
  /** what moves every table's token: data changed in a way no table names */
  wrote: number
  schemaVersion?: unknown
  dataVersion?: unknown
  /** where each open transaction and savepoint began */
  scopes: (Tokens & { name?: string })[]
  /** which version pragmas the open transaction has read */
  seen: { schema: boolean; data: boolean }
  /** whether every schema change of the open transaction is one its statements
   * told, made after it read the schema's version; undefined for none */
  mine?: boolean
  /** who hears every statement and transaction on the connection */
  ears: Ear[]
}

/** What hears a connection: each statement once it ran, and each transaction
 * a driver runs by its own `tx` (`began`, then `ended` whether it committed). */
export type Ear = {
  said: (s: Stmt) => void
  began: () => void
  ended: (committed: boolean) => void
}

// The statement that reads the versions a check needs.
let SCHEMA: Stmt = { t: 'pragma', name: 'schema_version' }
let DATA: Stmt = { t: 'pragma', name: 'data_version' }
let BOTH: Stmt = select({
  cols: [col('schema_version', 's'), col('data_version', 'd')],
  from: call('pragma_schema_version', [], 's'),
  joins: [{ how: 'cross', src: call('pragma_data_version', [], 'd') }],
})

// The versions a check needs, from the engine where the driver reads them
// there, else by a statement.
let versionsOf = (driver: Driver, schema: boolean, data: boolean) =>
  driver.version
    ? {
      schema_version: schema ? driver.version('schema_version') : undefined,
      data_version: data ? driver.version('data_version') : undefined,
    }
    : driver.query(schema && data ? BOTH : schema ? SCHEMA : DATA)[0]

// By connection (`Driver.connection`), and the drivers already speaking into
// each one's state.
let held = new WeakMap<object, State>()
let wrapped = new WeakSet<Driver>()

// `outside` moves only for what this connection's statements cannot say:
// another connection's commit, a loaded library, a template, and an `alter`
// or `drop`. A table, index, trigger or view this connection makes is a
// statement it saw, and moves no row.
// `columns` moves only where a table that stood may have changed its columns
// or gone: an `alter` or a `drop` of a table, a rollback over a schema
// change, and whatever moves the schema from outside. Making a table, index,
// trigger or view leaves every other table's columns as they were.
// `dropped` moves where an object the schema listed may be gone or listed
// otherwise: with `columns`, and for a `drop` of anything. While it stands, the
// schema's list has only grown.
type Scope =
  | 'schema'
  | 'catalog'
  | 'data'
  | 'descriptors'
  | 'outside'
  | 'columns'
  | 'dropped'

// Whether a statement moves a descriptor, an `archetype` row: one on that
// table's rows, or on the table itself. No reference cascades, so an entity
// a descriptor names is never deleted under it: erasing a run its writer
// kept, or any other entity, leaves every descriptor where it was.
let describes = (s: Stmt): boolean =>
  s.t == 'insert'
    ? s.into == 'archetype'
    : s.t == 'update'
    ? s.table == 'archetype'
    : s.t == 'delete'
    ? s.from == 'archetype'
    : s.t == 'drop'
    ? s.kind == 'table' && s.name == 'archetype'
    : s.t == 'alter table' &&
      (s.table == 'archetype' || 'rename' in s && s.rename == 'archetype')

let stateOf = (driver: Driver): State => {
  let at = driver.connection ?? driver
  let state = held.get(at)
  if (!state) {
    state = {
      schema: 0,
      catalog: 0,
      data: 0,
      descriptors: 0,
      outside: 0,
      columns: 0,
      dropped: 0,
      tables: new Map(),
      wrote: 0,
      scopes: [],
      seen: { schema: false, data: false },
      ears: [],
    }
    held.set(at, state)
  }
  return state
}

/** `driver`, its statements and transactions told to the revision of its
 * connection from now on. {@link revision} tracks a driver the first time it
 * is asked of it, which is too late for a transaction already open through
 * `Driver.tx`: its rollback would never be told, and every snapshot taken
 * inside it would outlive it. So a driver whose transactions are not SQL
 * statements (a Durable Object's) is tracked as it is made. */
export let tracked = <D extends Driver>(driver: D): D => {
  let current = stateOf(driver)
  if (wrapped.has(driver)) return driver
  wrapped.add(driver)
  // Everything moved, and the descriptors only where `described`: a table
  // dropped or altered moves its own rows, and `describes` says if theirs.
  let invalidate = (described = true) => {
    current.schema++
    current.catalog++
    current.data++
    if (described) current.descriptors++
    current.outside++
    current.columns++
    current.dropped++
    current.wrote++
  }
  // Making a table, index, trigger or view moves no table's rows, nor does
  // dropping anything but a table: the token of a table named moves only
  // where the statement names it. Nothing outside moved either: what a
  // connection's memory holds of each entity stands (@yaks/sqlite memo.ts).
  let reshaped = () => {
    current.schema++
    current.catalog++
    current.data++
  }
  let undo = (at: Tokens) => {
    if (current.schema != at.schema) {
      current.schema++
      current.columns++
      current.dropped++
    }
    if (current.catalog != at.catalog) current.catalog++
    if (current.data != at.data) current.data++, current.wrote++
    if (current.descriptors != at.descriptors) current.descriptors++
  }
  let wrote = (name: string) =>
    current.tables.set(name, (current.tables.get(name) ?? 0) + 1)
  let observe = (s: Stmt): void => {
    // A raw statement is SQL this package wrote: a rendered one keeps the
    // statement it came from, and one without is a query the compiler
    // lowered to text (the death cascade's closure), which moves nothing.
    if (s.t == 'raw') {
      if (s.origin) observe(s.origin)
      return
    }
    if (s.t == 'insert' || s.t == 'update' || s.t == 'delete') current.data++
    if (s.t == 'insert') wrote(s.into)
    else if (s.t == 'update') wrote(s.table)
    else if (s.t == 'delete') wrote(s.from)
    if (describes(s)) current.descriptors++
    let { scopes } = current
    if (
      s.t.startsWith('create ') || s.t == 'drop' || s.t == 'alter table' ||
      s.t == 'analyze'
    ) {
      // An `analyze` may make its own tables, which no token hears of.
      current.mine = current.mine !== false && current.seen.schema &&
        s.t != 'analyze'
    }
    if (s.t == 'begin' || s.t == 'savepoint') {
      let { schema, catalog, data, descriptors } = current
      scopes.push({
        schema,
        catalog,
        data,
        descriptors,
        name: s.t == 'savepoint' ? s.name : undefined,
      })
    } else if (s.t == 'rollback') {
      let at = s.to ? scopes.findLastIndex((v) => v.name == s.to) : 0
      let was = scopes[at]
      if (was) undo(was)
      else invalidate()
      scopes.splice(s.to ? at + 1 : 0)
    } else if (s.t == 'commit') {
      // What this transaction made has moved the tokens already. The version it
      // leaves is read while its lock keeps every other writer out, so the next
      // transaction does not take it for another connection's change and forget
      // all it holds.
      if (driver.file && current.mine) {
        current.schemaVersion = versionsOf(driver, true, false)?.schema_version
      }
      scopes.length = 0
    } else if (s.t == 'release') {
      let at = scopes.findLastIndex((v) => v.name == s.name)
      if (at >= 0) scopes.splice(at)
    } else if (s.t.startsWith('create ')) reshaped()
    else if (s.t == 'drop' && s.kind != 'table') reshaped(), current.dropped++
    else if (s.t == 'alter table' || s.t == 'drop') invalidate(false)
    else if (
      s.t == 'insert' && s.into == 'archetype' ||
      s.t == 'delete' && (s.from == 'archetype' || s.from == 'entity') ||
      s.t == 'update' && (s.table == 'archetype' || s.table == 'entity') ||
      s.t == 'insert' && s.into == 'entity'
    ) current.catalog++
    // A transaction's snapshot ends with it, and `begin` always opens one.
    if (!scopes.length || s.t == 'begin') {
      current.seen.schema = current.seen.data = false
      current.mine = undefined
    }
  }
  let said = (s: Stmt) => {
    for (let ear of current.ears) ear.said(s)
  }
  let query = driver.query.bind(driver)
  driver.query = (s) => {
    observe(s)
    let rows = query(s)
    said(s)
    return rows
  }
  if (driver.run) {
    let run = driver.run.bind(driver)
    driver.run = (s) => {
      observe(s)
      let n = run(s)
      said(s)
      return n
    }
  }
  if (driver.tx) {
    let tx = driver.tx.bind(driver)
    driver.tx = (body) => {
      let was = { ...current }, committed = false
      for (let ear of current.ears) ear.began()
      try {
        let out = tx(body)
        committed = true
        return out
      } catch (error) {
        undo(was)
        throw error
      } finally {
        for (let ear of current.ears) ear.ended(committed)
      }
    }
  }
  if (driver.extension) {
    let extension = driver.extension.bind(driver)
    driver.extension = (path) => {
      // Loading a library can create its metadata tables outside query/run.
      invalidate()
      extension(path)
    }
  }
  if (driver.template) {
    let template = driver.template.bind(driver)
    driver.template = (key, make) => {
      invalidate()
      template(key, make)
    }
  }
  return driver
}

/** Have `ear` hear every tracked driver speaking through the connection
 * `driver` is, from now on: `driver` itself, and each other one made with
 * {@link tracked}. */
export let hear = (driver: Driver, ear: Ear): void => {
  stateOf(tracked(driver)).ears.push(ear)
}

/** A monotonic invalidation token, not a stored row or catalog fingerprint.
 * With `named`, the `data` token of that one table: it moves when a statement
 * names the table as the one it writes, and with whatever moves data without
 * naming a table (a rollback, an `alter` or `drop`, another connection's
 * commit); making a table, index, trigger or view leaves it. A table
 * written only by triggers on others never moves its own token. */
export function revision(
  driver: Driver,
  scope: Scope,
  named?: string,
): number {
  if (driver.revisionSource) {
    return revision(driver.revisionSource, scope, named)
  }
  let state = stateOf(tracked(driver))
  if (driver.file) {
    let inside = state.scopes.length > 0
    let schema = !(inside && state.seen.schema)
    let data = scope != 'schema' && !(inside && state.seen.data)
    let versions = schema || data ? versionsOf(driver, schema, data) : undefined
    if (schema) {
      let schemaVersion = versions?.schema_version
      if (schemaVersion !== state.schemaVersion) {
        state.schemaVersion = schemaVersion
        state.schema++
        state.catalog++
        state.data++
        state.descriptors++
        state.outside++
        state.columns++
        state.dropped++
        state.wrote++
      }
      if (inside) state.seen.schema = true
    }
    if (data) {
      let dataVersion = versions?.data_version
      if (dataVersion !== state.dataVersion) {
        state.dataVersion = dataVersion
        state.catalog++
        state.data++
        state.descriptors++
        state.outside++
        state.wrote++
      }
      if (inside) state.seen.data = true
    }
  }
  return named != null && scope == 'data'
    ? state.wrote + (state.tables.get(named) ?? 0)
    : state[scope]
}
