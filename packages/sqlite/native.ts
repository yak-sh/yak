// The {@link Driver} over one engine handle (@yaks/sql/engine), which the
// platform supplies (./db.ts). Internal to this package: ./db.ts `open()` is
// the door, and the handle never leaves it. The one other caller is
// ./testing.ts, whose stand-ins imitate engines that take text.

import * as system from '@yaks/process/system'
import type { Handle, Statement } from '@yaks/sql/engine'
import { driver as connection } from './driver.ts'
import { meter } from './budget.ts'
import { EPOCH, epochAt, meta } from './meta.ts'
import { scope } from '@yaks/trace'
import {
  call,
  col,
  type Driver,
  eq,
  lit,
  type Param,
  render,
  type Row,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql'

/**
 * Text in, rows out, over one open embedded database: what {@link driver}
 * renders every statement into.
 *
 * It keeps the statements it prepares. The adapter asks the same
 * parameterized gathers and writes thousands of times a session, and
 * preparing each one afresh costs a compile for nothing; the cache is
 * bounded. A kept statement lives through a schema change, whoever made it:
 * SQLite recompiles the statement at its next step, and the engine reads its
 * columns after that step. Every row is counted against the read running
 * (./budget.ts) as it is made.
 *
 * Text a stand-in was handed can hold several statements, as a Durable
 * Object's `exec` takes; they all run, and answer no rows. Parameters bind to
 * one statement, so such a string with parameters is refused rather than cut
 * short. A rendered statement is always one.
 */
export let prepared = (
  db: Handle,
): ((sql: string, params?: Param[]) => Row[]) & { forget: () => void } => {
  let cache = new Map<string, Statement>()
  let bytes = 0
  // Large reader-specific statements can fill the cache long before its
  // entry limit. Account for the key as UTF-16, including ASCII statements.
  let budget = 1024 * 1024
  let run = (sql: string, params: Param[] = []): Row[] => {
    // A statement kept past its database's close is not every engine's to
    // refuse. Refuse at the boundary, with the one message.
    if (!db.isOpen()) throw new Error('the database is closed')
    let statement = cache.get(sql)
    if (statement) {
      cache.delete(sql)
      bytes -= 2 * sql.length
    } else {
      statement = db.prepare(sql)
      if (statement.several) {
        statement.finalize()
        if (params.length) {
          throw new Error(`parameters bind to one statement, not several`)
        }
        db.exec(sql)
        return []
      }
    }
    let weight = 2 * sql.length
    if (weight > budget) {
      try {
        return statement.all(params, meter)
      } finally {
        statement.finalize()
      }
    }
    while (cache.size >= 1024 || bytes + weight > budget) {
      let oldest = cache.keys().next().value!
      cache.get(oldest)!.finalize()
      cache.delete(oldest)
      bytes -= 2 * oldest.length
    }
    // A statement that fails stays kept: one that fails, as a refused write
    // does, is often asked again.
    cache.set(sql, statement)
    bytes += weight
    return statement.all(params, meter)
  }
  // Restoring an image finishes every statement the handle prepared.
  let forget = () => {
    for (let statement of cache.values()) statement.finalize()
    cache.clear()
    bytes = 0
  }
  return Object.assign(run, { forget })
}

// The schemas this process's databases in memory were made with, each kept as
// an image under what made it and what stood before (Driver.template): the
// TEMPLATES used last, and the spares made from them.
// A test runtime meets a schema for nearly every vocabulary its files
// declare, and kept them all, a few hundred kilobytes of pages each, until it
// exited.
let templates = new Map<string, Uint8Array>()
let TEMPLATES = 32

/** The template kept under `at`, now the one used last. */
let recall = (at: string): Uint8Array | undefined => {
  let image = templates.get(at)
  if (image) templates.delete(at), templates.set(at, image)
  return image
}

/** Keeps `image` as the template under `at`, dropping the one used longest
 * ago, and closing its spares, once there are more than TEMPLATES. */
let keep = (at: string, image: Uint8Array) => {
  templates.set(at, image)
  for (let old of templates.keys()) {
    if (templates.size <= TEMPLATES) break
    templates.delete(old)
    for (let spare of spares.get(old) ?? []) spare.close()
    spares.delete(old)
  }
}

// What a database holds before its schema is made: each object's text, and
// whether any of its tables has a row. A template stands for a database that
// held those same objects and nothing in them.
let holding = (query: (s: Stmt) => Row[]) => {
  let objects = query(select({
    cols: [col('type'), col('name'), col('sql')],
    from: table('sqlite_schema'),
    order: [col('name')],
  }))
  let held = (name: string) =>
    query(select({ cols: [lit(1)], from: table(name), limit: lit(1) })).length
  let empty = !objects.some((o) => o.type == 'table' && held(String(o.name)))
  return { objects: JSON.stringify(objects), empty }
}

// Another connection's commit to a file moves its data_version, a pragma that
// reads no page, so looking every LOOK ms hears each process's commits within
// a few milliseconds for a few microseconds a look. The timer holds no process open and runs outside any
// trace, so its reads are nobody's spans. A look that fails stops looking:
// whoever listens still passes on a timer of its own.
let LOOK = 5
let listen = (version: () => unknown) => (changed: () => void): () => void => {
  let last = version()
  let look = () => {
    try {
      let now = version()
      if (now === last) return
      last = now
      changed()
    } catch (error) {
      clearInterval(timer)
      console.error('sqlite watch —', error)
    }
  }
  let timer = scope(undefined, () => setInterval(look, LOOK))
  system.unrefTimer(timer)
  return () => clearInterval(timer)
}

/**
 * Grow the database's file a chunk at a time, where the engine can. A
 * checkpoint that grows the file changes its size, and syncing a size waits
 * for ext4's journal to commit, which waits for every other process's ordered
 * writes: beside a copy of the graph held at its disk cap that was 10 s on a
 * server's main thread (T-133091). Growing a 128th of the file at a time,
 * between 1 and 64 MiB, makes that once an hour on the box's graph and costs
 * a small file one MiB. The setting is its connection's, so the one that
 * checkpoints (./checkpoint_worker.ts) makes it too.
 */
export let chunked = (db: Handle): void => {
  if (!db.chunk) return
  let pragma = (name: string) =>
    Number(db.prepare(render({ t: 'pragma', name }).sql).all([])[0][name])
  let mib = pragma('page_count') * pragma('page_size') / 128 / 2 ** 20
  db.chunk(Math.min(64, Math.max(1, Math.floor(mib))) * 2 ** 20)
}

/**
 * The {@link Driver} over one open embedded database.
 *
 * A database on disk is a file other processes may have open too, so the
 * driver reports that ({@link Driver.file}) and the outermost unit takes the
 * write lock up front. An in-memory one belongs to this process alone and sets
 * nothing.
 */
export let driver = (
  db: Handle,
  { lend = false, memory = false }: { lend?: boolean; memory?: boolean } = {},
): Driver & { close: () => void } => {
  let run = runner(db)
  // Memory and temporary names have no file. For every other name ask SQLite:
  // the flags may still have made it a database in memory.
  let main = render(select({
    cols: [col('file')],
    from: call('pragma_database_list', []),
    where: eq(col('name'), val('main')),
  }))
  let file = !memory && !!run(main.sql, main.params)[0]?.file
  let version = render({ t: 'pragma', name: 'data_version' })
  // The key of the template this connection holds under its savepoint, while
  // it is lent (`spares`).
  let lent: string | undefined
  let closed = false
  // How deep the templates being made here are nested.
  let making = 0
  let d = connection((sql, params) => {
    if (closed) throw new Error('the database is closed')
    return run(sql, params)
  }, {
    file,
    changes: () => db.changes(),
    inTransaction: () => db.inTransaction(),
  })
  let query = d.query
  // A lent connection is already inside its savepoint, so a caller's own
  // transaction is a savepoint within it, as nested units already are. A
  // setting said outside any of them, which SQLite would ignore inside a
  // transaction, ends the loan first: the store keeps what it wrote, and the
  // connection, no longer its template, closes with it.
  let nested: string[] = []
  d.query = (s) => {
    if (!lent) return query(s)
    if (s.t == 'rollback' && s.ifActive && !db.inTransaction()) {
      lent = undefined
      nested.length = 0
      return query(s)
    }
    if (s.t == 'pragma' && s.value !== undefined && !nested.length) {
      query({ t: 'release', name: LENT })
      lent = undefined
      return query(s)
    }
    let said = standing(s)
    for (let t of said) {
      if (t.t == 'savepoint') nested.push(t.name)
      else if (t.t == 'release' && nested.includes(t.name)) {
        nested.splice(nested.lastIndexOf(t.name))
      }
    }
    return said.flatMap(query)
  }
  let watch = listen(() => run(version.sql, version.params)[0]?.data_version)
  let lendFrom = (at: string, spare?: Handle) => {
    if (spare) {
      db.close()
      db = spare
      run = runner(spare)
    }
    query({ t: 'savepoint', name: LENT })
    lent = at
  }
  return Object.assign(d, {
    // A database in memory is this process's alone, and copying a schema into
    // one is a page copy where making it is hundreds of statements. One on
    // disk is made in place: another process may have it open.
    ...file ? { watch } : {
      template: (key: string, make: () => void) => {
        let before = holding(query)
        if (!before.empty || db.inTransaction()) return make()
        let at = key + '\n' + before.objects
        // A schema made inside another's making (the store's own, inside its
        // host's) is part of the outer template, which alone is lent.
        let lending = lend && !making
        let kept = recall(at)
        let spare = lending ? spares.get(at)?.pop() : undefined
        if (spare || kept) {
          if (!spare) {
            run.forget()
            db.restore(kept!)
          }
          if (lending) lendFrom(at, spare)
          // A copy is a store of its own: it never takes the lineage
          // identity of the one its template was made in (./meta.ts `epoch`).
          if (epochAt(d)) meta(d).set(EPOCH, crypto.randomUUID())
          return
        }
        making++
        try {
          make()
        } finally {
          making--
        }
        keep(at, db.serialize())
        if (lending) lendFrom(at)
      },
    },
    // Asked of the connection held now: a lent one took its spare's place.
    ...db.extension && { extension: (file: string) => db.extension!(file) },
    // A lent connection goes back as its template, rolled back to the
    // savepoint it was lent at, with every statement it compiled kept.
    close: () => {
      if (closed) return
      closed = true
      let at = lent
      lent = undefined
      if (at && db.inTransaction()) {
        try {
          for (let s of LEAVE) run(s.sql, s.params)
        } catch (error) {
          db.close()
          throw error
        }
        let held = spares.get(at) ?? []
        if (
          !db.inTransaction() && templates.has(at) && held.length < SPARES
        ) {
          spares.set(at, [...held, db])
          return
        }
      }
      db.close()
    },
  })
}

// The savepoint a lent connection stands in: what it rolls back to when its
// store closes.
let LENT = 'yaks_lent'
let LEAVE = [
  render({ t: 'rollback', to: LENT }),
  render({ t: 'release', name: LENT }),
]

// A caller's transaction, said to a lent connection: one savepoint within the
// one it stands in, as a nested unit's is (./unit.ts).
let standing = (s: Stmt): Stmt[] =>
  s.t == 'begin'
    ? [{ t: 'savepoint', name: 'yaks_begun' }]
    : s.t == 'commit'
    ? [{ t: 'release', name: 'yaks_begun' }]
    : s.t == 'rollback' && !s.to
    ? [{ t: 'rollback', to: 'yaks_begun' }, {
      t: 'release',
      name: 'yaks_begun',
    }]
    : [s]

// Connections in memory whose stores have closed, each holding the template
// it was made from, by that template's key. A store lent one starts with
// every statement the last compiled for that same schema: SQLite compiles
// per connection, and a statement survives a rollback, where a copy of the
// template recompiles all of them. A test suite opens thousands of stores in
// memory, each of whose first model turn compiled two hundred statements.
let spares = new Map<string, Handle[]>()
let SPARES = 8

// Each connection's statements, kept with it however many stores it serves.
let runners = new WeakMap<Handle, ReturnType<typeof prepared>>()
let runner = (db: Handle) => {
  let run = runners.get(db)
  if (!run) runners.set(db, run = prepared(db))
  return run
}
