// SQLite on Bun: `bun:sqlite`, the one Bun ships with. @yaks/sqlite takes
// this as its engine through `#platform` and is the only package that should.

import * as bun from 'bun:sqlite'
import type { Engine, Handle, Statement } from '@yaks/sql/engine'
import { as, fn, render, select } from '@yaks/sql/core'

type Value = string | number | bigint | boolean | null | Uint8Array
type Row = Record<string, unknown>

// What this module uses of bun:sqlite, said here so the workspace's type
// check needs no Bun types installed.
type Compiled = {
  columnNames: string[]
  paramsCount: number
  safeIntegers: (on: boolean) => unknown
  values: (...params: Value[]) => unknown[][] | null
  get: (...params: Value[]) => Row | null
  finalize: () => void
}
type Database = {
  inTransaction: boolean
  prepare: (sql: string) => Compiled
  exec: (sql: string) => void
  serialize: () => Uint8Array
  fileControl: (op: number, value: number) => number
  loadExtension: (file: string) => void
  close: () => void
}
let { constants, Database } = bun as unknown as {
  constants: Record<string, number>
  Database: {
    new (path: string, flags?: number): Database
    deserialize: (image: Uint8Array) => Database
  }
}

// Integers are read as bigints, since bun:sqlite otherwise rounds one past
// 2^53; each is a number again where that is exact.
let narrow = (value: unknown) => {
  if (typeof value != 'bigint') return value
  let n = Number(value)
  return Number.isSafeInteger(n) ? n : value
}

let CHANGES = render(select({ cols: [as(fn('changes'), 'n')] })).sql
let pragma = (name: string) => render({ t: 'pragma', name, value: 'on' }).sql

// SQLITE_FCNTL_CHUNK_SIZE
let CHUNK = 6

let handle = (db: Database, readOnly: boolean): Handle => {
  let open = true
  // bun:sqlite's statements answer after their database closed, and a
  // restored database is another one.
  let live = (at: Database) => {
    if (!open || at != db) throw new Error('the database is closed')
  }
  let settle = () => {
    db.exec(pragma('foreign_keys'))
    if (readOnly) db.exec(pragma('query_only'))
  }
  let compile = (sql: string): Compiled => {
    let statement = db.prepare(sql)
    statement.safeIntegers(true)
    return statement
  }
  let kept = (sql: string): Statement => {
    let from = db
    let statement: Compiled = compile(sql)
    let names = statement.columnNames
    return {
      // bun:sqlite compiles the first statement and says nothing of the
      // rest. A statement that binds nothing prints as its own text.
      several: !statement.paramsCount &&
        !!sql.slice(String(statement).length).trim(),
      all: (params, each) => {
        live(from)
        let read = statement.values(...params)
        if (!read?.length) return []
        // bun:sqlite keeps the column names it compiled with, and a schema
        // change recompiles the statement under them. Compiling again reads
        // the names it answers with now.
        if (read[0].length != names.length) {
          statement.finalize()
          statement = compile(sql)
          names = statement.columnNames
        }
        let rows: Row[] = []
        for (let values of read) {
          let row: Row = {}
          for (let i = 0; i < names.length; i++) {
            row[names[i]] = narrow(values[i])
          }
          each?.(row)
          rows.push(row)
        }
        return rows
      },
      finalize: () => statement.finalize(),
    }
  }
  let counted: Compiled | undefined
  settle()
  return {
    isOpen: () => open,
    inTransaction: () => db.inTransaction,
    prepare: kept,
    exec: (sql) => {
      live(db)
      db.exec(sql)
    },
    changes: () =>
      Number(
        (counted ??= db.prepare(CHANGES)).get()!.n,
      ),
    serialize: () => new Uint8Array(db.serialize()),
    restore: (image) => {
      let last = db
      db = Database.deserialize(image)
      counted = undefined
      last.close()
      settle()
    },
    chunk: (bytes) => {
      db.fileControl(CHUNK, bytes)
    },
    extension: (file) => db.loadExtension(file),
    close: () => {
      if (!open) return
      open = false
      db.close()
    },
  }
}

/** `bun:sqlite` as @yaks/sqlite's engine. */
export let engine: Engine = {
  open: (path, { readOnly = false, create = true } = {}) => {
    // bun:sqlite refuses a read-only database in memory; one opened for
    // writing refuses every write once `query_only` is on.
    let writable = !readOnly || path == ':memory:'
    let flags = writable
      ? constants.SQLITE_OPEN_READWRITE |
        (create ? constants.SQLITE_OPEN_CREATE : 0)
      : constants.SQLITE_OPEN_READONLY
    if (path.startsWith('file:')) flags |= constants.SQLITE_OPEN_URI
    return handle(new Database(path, flags), readOnly)
  },
}
