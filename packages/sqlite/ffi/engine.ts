// SQLite on Deno: @db/sqlite's FFI driver (./mod.ts) as @yaks/sqlite's engine.
// Deno's own `node:sqlite` cuts text at a NUL (probed on 2.9.9), so Deno keeps
// this one until it stops running the box and the tests (T-135463); it then
// goes, with ../sqlitepath.ts and bin/sqlite.ts.

import type { Engine, Handle, Statement } from '@yaks/sql/engine'
import type { Row } from '@yaks/sql'
import { sqlitePath } from '../sqlitepath.ts'
import { configure } from './config.ts'
import lib from './ffi.ts'
import { Database, Statement as Compiled } from './mod.ts'

// What an engine asks of SQLite that @db/sqlite does not bind.
let bind = () =>
  Deno.dlopen(sqlitePath, {
    sqlite3_stmt_status: {
      parameters: ['pointer', 'i32', 'i32'],
      result: 'i32',
    },
    sqlite3_reset: { parameters: ['pointer'], result: 'i32' },
    sqlite3_file_control: {
      parameters: ['pointer', 'pointer', 'i32', 'buffer'],
      result: 'i32',
    },
    sqlite3_serialize: {
      parameters: ['pointer', 'buffer', 'buffer', 'u32'],
      result: 'pointer',
    },
    sqlite3_deserialize: {
      parameters: ['pointer', 'buffer', 'pointer', 'i64', 'i64', 'u32'],
      result: 'i32',
    },
    sqlite3_malloc64: { parameters: ['u64'], result: 'pointer' },
    sqlite3_free: { parameters: ['pointer'], result: 'void' },
    sqlite3_interrupt: { parameters: ['pointer'], result: 'void' },
  }).symbols
let bound: ReturnType<typeof bind> | undefined
let api = () => bound ??= bind()
let main = new TextEncoder().encode('main\0')

let serialize = (db: Database): Uint8Array => {
  let size = new BigInt64Array(1)
  let pointer = api().sqlite3_serialize(db.unsafeHandle, main, size, 0)
  if (!pointer) throw new Error('SQLite cannot serialize the database')
  try {
    let bytes = new Uint8Array(Number(size[0]))
    new Deno.UnsafePointerView(pointer).copyInto(bytes)
    return bytes
  } finally {
    api().sqlite3_free(pointer)
  }
}

// Each restored image gets its own resizeable buffer, which SQLite releases
// when the database closes.
let restore = (db: Database, bytes: Uint8Array): void => {
  let size = BigInt(bytes.length)
  let pointer = api().sqlite3_malloc64(size)
  if (!pointer) throw new Error('SQLite cannot allocate a database image')
  new Uint8Array(
    new Deno.UnsafePointerView(pointer).getArrayBuffer(bytes.length),
  ).set(bytes)
  // FREEONCLOSE | RESIZEABLE: writes may grow this private copy.
  let code = api().sqlite3_deserialize(
    db.unsafeHandle,
    main,
    pointer,
    size,
    size,
    3,
  )
  if (code) {
    throw new Error(`SQLite cannot deserialize the database (${code})`)
  }
}

// The dependency's generated decoder closes over only its column reader. The
// connection, integer width and JSON options arrive with each row, so a column
// projection can share its compiled function across statements and databases.
type Decoder = ReturnType<Compiled['getRowObject']>
let decoders = new Map<string, Decoder>()
// The reader of a statement that answers no columns.
let nothing: Decoder = () => undefined
let decoder = (names: string[], compile: Compiled['getRowObject']) => {
  let key = JSON.stringify(names)
  let kept = decoders.get(key)
  if (kept) return kept
  if (decoders.size >= 256) decoders.delete(decoders.keys().next().value!)
  let made = compile()
  decoders.set(key, made)
  return made
}

let prepare = (db: Database, sql: string): Statement => {
  let statement = db.prepare(sql)
  let several = !!sql.slice(statement.sql.length).trim()
  let each: ((row: Row) => void) | undefined
  // DDL, transaction boundaries and writes without RETURNING have no row
  // shape. One may still step more than once, as `pragma
  // incremental_vacuum(n)` gives back a page a step, so each is stepped to
  // its end through a reader that builds nothing.
  let names = statement.columnNames()
  let command = !names.length
  if (command) {
    statement.getRowObject = () => nothing
  } else {
    let original = statement.getRowObject.bind(statement)
    let standard = statement.getRowObject == Compiled.prototype.getRowObject
    let decode: Decoder | undefined
    let current = () => {
      // SQLite also recompiles for schema edits from another connection,
      // including temp/attached schemas and rollback. It alone knows when
      // the kept statement's metadata needs reading again.
      let changed = api().sqlite3_stmt_status(statement.unsafeHandle, 5, 1) // REPREPARE
      if (!decode || changed) {
        if (changed) names = statement.columnNames()
        decode = standard ? decoder(names, original) : original()
      }
      return decode
    }
    // @db/sqlite asks for the decoder before its first step, while a
    // statement the schema has moved under still describes its old plan; the
    // step recompiles it. So the decoder it is handed reads the columns at
    // the first row, after that step.
    statement.getRowObject = () => {
      let decode: Decoder | undefined
      return (h, int64, json) => {
        let row = (decode ??= current())(h, int64, json)
        each?.(row as Row)
        return row
      }
    }
  }
  return {
    several,
    all: (params, heard) => {
      each = heard
      try {
        let rows = statement.all(...params) as Row[]
        return command ? [] : rows
      } catch (error) {
        // @db/sqlite leaves a statement whose step failed where it stopped: a
        // RETURNING statement whose row failed to decode is still at
        // SQLITE_ROW, and would prevent every later SAVEPOINT on this
        // connection. Resetting reports the step's failure again, so the
        // step's error is the one thrown.
        api().sqlite3_reset(statement.unsafeHandle)
        throw error
      } finally {
        each = undefined
      }
    },
    finalize: () => statement.finalize(),
  }
}

let handles = new WeakMap<Database, Handle>()

/** The engine's handle on a database @db/sqlite opened. */
export let handle = (db: Database): Handle => {
  let held = handles.get(db)
  if (held) return held
  // SQLite integers are 64-bit. The library's default reader truncates them
  // to 32 bits; safe JS integers must round-trip through every driver caller.
  db.int64 = true
  // Refuse unknown double-quoted columns in DDL rather than letting SQLite
  // interpret them as string literals.
  configure(db.unsafeHandle, 'SQLITE_DBCONFIG_DQS_DDL', false)
  let made: Handle = {
    isOpen: () => db.open,
    inTransaction: () => db.inTransaction,
    prepare: (sql) => prepare(db, sql),
    exec: (sql) => void db.exec(sql),
    changes: () => db.changes,
    serialize: () => serialize(db),
    restore: (image) => restore(db, image),
    chunk: (bytes) => {
      let code = api().sqlite3_file_control(
        db.unsafeHandle,
        null,
        6, // SQLITE_FCNTL_CHUNK_SIZE
        new Int32Array([bytes]),
      )
      if (code) {
        throw new Error(`SQLite refused a chunk size of ${bytes} (${code})`)
      }
    },
    // Apple's system libsqlite3 is built without extension loading.
    ...lib.sqlite3_load_extension && {
      extension: (file: string) => {
        db.enableLoadExtension = true
        try {
          db.loadExtension(file)
        } finally {
          db.enableLoadExtension = false
        }
      },
    },
    scalar: (name, read) => db.function(name, read),
    address: Deno.UnsafePointer.value(db.unsafeHandle),
    close: () => db.close(),
  }
  handles.set(db, made)
  return made
}

/** @db/sqlite as @yaks/sqlite's engine. */
export let engine: Engine = {
  interrupt: (address) =>
    api().sqlite3_interrupt(Deno.UnsafePointer.create(address)),
  open: (path, { readOnly = false, create = true } = {}) => {
    let db = new Database(path, { readonly: readOnly, create })
    try {
      configure(db.unsafeHandle, 'SQLITE_DBCONFIG_ENABLE_FKEY', true)
      // The last connection to close leaves the WAL for the next to append
      // to: a checkpoint on close syncs both files, a short command's slowest
      // step. The other engines have no such switch.
      configure(db.unsafeHandle, 'SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE', true)
      return handle(db)
    } catch (error) {
      db.close()
      throw error
    }
  },
}
