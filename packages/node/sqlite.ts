// SQLite on Node: `node:sqlite`, the one Node ships with. @yaks/sqlite takes
// this as its engine through `#platform` and is the only package that should.

import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import type { Engine, Handle, Statement } from '@yaks/sql/engine'
import { as, fn, render, select } from '@yaks/sql/core'

type Value = string | number | bigint | boolean | null | Uint8Array
type Row = Record<string, unknown>

// node:sqlite binds every JS number as a REAL, so `json_array(?)` of 7 would
// say 7.0; a safe integer binds as one, and a boolean as SQLite's 0 or 1.
let bound = (value: Value) =>
  typeof value == 'number' && Number.isSafeInteger(value)
    ? BigInt(value)
    : typeof value == 'boolean'
    ? Number(value)
    : value

// Integers are read as bigints, since node:sqlite refuses to read one past
// 2^53 as a number; each is a number again where that is exact.
let narrow = (value: unknown) => {
  if (typeof value != 'bigint') return value
  let n = Number(value)
  return Number.isSafeInteger(n) ? n : value
}

let kept = (statement: StatementSync, sql: string): Statement => {
  statement.setReadBigInts(true)
  statement.setReturnArrays(true)
  return {
    several: !!sql.slice(statement.sourceSQL.length).trim(),
    all: (params, each) => {
      let read = statement.all(...params.map(bound)) as unknown as unknown[][]
      if (!read.length) return []
      // Read after the step, which recompiled a statement the schema moved
      // under.
      let names = statement.columns().map((c) => c.name)
      let rows: Row[] = []
      for (let values of read) {
        let row: Row = {}
        for (let i = 0; i < names.length; i++) row[names[i]] = narrow(values[i])
        each?.(row)
        rows.push(row)
      }
      return rows
    },
    // node:sqlite finalizes a statement with its database, or once nothing
    // holds it.
    finalize: () => {},
  }
}

let CHANGES = render(select({ cols: [as(fn('changes'), 'n')] })).sql

let handle = (db: DatabaseSync): Handle => {
  let counted: StatementSync | undefined
  return {
    isOpen: () => db.isOpen,
    inTransaction: () => db.isTransaction,
    prepare: (sql) => kept(db.prepare(sql), sql),
    exec: (sql) => db.exec(sql),
    changes: () => Number((counted ??= db.prepare(CHANGES)).get()!.n),
    serialize: () => db.serialize(),
    restore: (image) => {
      counted = undefined
      db.deserialize(image)
    },
    extension: (file) => {
      db.enableLoadExtension(true)
      try {
        db.loadExtension(file)
      } finally {
        db.enableLoadExtension(false)
      }
    },
    scalar: (name, read) =>
      db.function(
        name,
        { varargs: true, useBigIntArguments: true },
        (...args) => bound(read(...args)),
      ),
    close: () => {
      if (db.isOpen) db.close()
    },
  }
}

/** `node:sqlite` as @yaks/sqlite's engine. */
export let engine: Engine = {
  open: (path, { readOnly = false, create = true } = {}) => {
    // Only a URI can say "open for writing, and never create".
    let at: string | URL = path
    if (!create && !readOnly && !path.startsWith('file:')) {
      at = pathToFileURL(path)
      at.searchParams.set('mode', 'rw')
    }
    return handle(
      new DatabaseSync(at, {
        readOnly,
        enableForeignKeyConstraints: true,
        // A double-quoted name that is no column is refused, never read as
        // a string.
        enableDoubleQuotedStringLiterals: false,
        allowExtension: true,
      }),
    )
  },
}
