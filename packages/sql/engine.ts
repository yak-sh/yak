// An embedded SQLite as a platform supplies it: text in, rows out, over one
// open database. @yaks/sqlite builds its {@link Driver} on one of these and
// takes it from the platform package of the runtime it is on (@yaks/bun's
// `bun:sqlite`, @yaks/node's `node:sqlite`), so nothing above this knows
// which SQLite binding it runs on. Types only: an engine is its platform's.

import type { Param } from './ast.ts'
import type { Row } from './driver.ts'

/** One statement an engine compiled, kept to run again. */
export type Statement = {
  /** Whether the text held more than the one statement this is. */
  several: boolean
  /**
   * Bind `params`, step to the end, and answer every row under the column
   * names the statement has now: a schema change recompiles a kept
   * statement, and its columns may differ from when it was prepared. Text
   * keeps what follows a NUL. An integer is a number where that is exact and
   * a bigint where it is not, a blob a `Uint8Array`, and a row a plain
   * object, shown to `each` as it is made. A statement whose step fails is
   * ready to run again.
   */
  all: (params: Param[], each?: (row: Row) => void) => Row[]
  /** Release the statement. */
  finalize: () => void
}

/** A scalar function supplied by an embedded SQLite host. */
export type Scalar = (...args: Param[]) => Param
export type Scalars = (name: string, read: Scalar) => void

/** One open database. Foreign keys are enforced on it. */
export type Handle = {
  isOpen: () => boolean
  inTransaction: () => boolean
  /** Compile the first statement of `sql`. */
  prepare: (sql: string) => Statement
  /** Run every statement of `sql`, which binds nothing. */
  exec: (sql: string) => void
  /** How many rows the last write changed. */
  changes: () => number
  /** The main database as the bytes of a file. */
  serialize: () => Uint8Array
  /** Make the main database a private, writable copy of `image`. Statements
   * prepared before are finished, and the caller prepares again. */
  restore: (image: Uint8Array) => void
  /** Grow the database's file `bytes` at a time, where the engine can
   * (`SQLITE_FCNTL_CHUNK_SIZE`). */
  chunk?: (bytes: number) => void
  /** Load a native extension, where the engine's library can. */
  extension?: (file: string) => void
  /** Register a connection-local scalar, where the engine supports it. */
  scalar?: Scalars
  /** Where the connection is in this process's memory, for another thread to
   * hand {@link Engine.interrupt}. */
  address?: bigint
  close: () => void
}

/** What a platform package offers as its SQLite. */
export type Engine = {
  /**
   * Open the database at `path`: a file, a `file:` URI, or `:memory:`.
   * `readOnly` opens an existing one and refuses every write; `create: false`
   * refuses a missing file where a writer would make it.
   */
  open: (
    path: string,
    options?: { readOnly?: boolean; create?: boolean },
  ) => Handle
  /**
   * Stop what an open connection is running, from any thread, where the
   * engine can: its statement throws, and the connection answers the next.
   * One running nothing is left as it was. The connection must still be open.
   */
  interrupt?: (address: bigint) => void
}
