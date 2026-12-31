import * as io from '@yaks/file/io'
// The embedded database itself: the SQLite the platform supplies, taken from
// `#platform` (@yaks/bun's `bun:sqlite`, @yaks/node's `node:sqlite`, and on
// Deno the FFI driver in ./ffi until Deno stops running the box). This module
// is its one door, and it hands out none of it: a caller gets `open(path)`, a
// {@link Driver} over the database there (./native.ts), and never the
// engine's own objects, so a different engine is a change to a platform
// package alone.
//
// ./mod.ts stays free of it on purpose: the adapter there works against any
// `Driver`, and only an application that wants an in-process database needs
// this.

import { engine } from '#platform'
import { type Driver, render, type Stmt } from '@yaks/sql'
import { writing } from '@yaks/sql/core'
import type { Scalars } from '@yaks/sql/engine'
import { chunked, driver } from './native.ts'
import { checkpoint, type Report } from './checkpoint.ts'

import { open as reader } from './read-db.ts'

/** A database this process opened: its {@link Driver}, and the way to close
 * it. */
export type Opened = Driver & {
  scalar?: Scalars
  /** what ./read-db.ts `interrupt` stops it by, where it can be */
  address?: bigint
  /** Whether a file's WAL holds more than it is kept to. One that does is asked
   * to be checkpointed, whichever connection filled it: this one's commits ask
   * only after writes of its own. */
  full?: () => boolean
  close: () => void
}

// The WAL a file's connection keeps, and lets grow before a checkpoint, in
// bytes: 16384 pages of 4 KiB.
export let WAL = 64 * 1024 * 1024

// The most a file's connection keeps of its pages in memory, in bytes.
let CACHE = 64 * 1024 * 1024

/**
 * Open (or create) the database at `path` — a file, whose directory is made
 * when missing, or `:memory:` — as a {@link Driver} to bind `storage()` to.
 * This is the one place a connection's settings are made. `readOnly: true`
 * requires an existing file and changes no journal settings. Extensions can
 * read installed indexes; the read-only handle refuses metadata writes. A
 * library that cannot load them (macOS's own) opens with no `extension`.
 *
 * Every connection runs with foreign keys on. A file is one other processes
 * may have open too, so it also runs in WAL mode, with WAL's crash-safe pairing
 * `synchronous = normal`, a 64 MiB WAL checkpointed on a thread of its own
 * once it fills and cut back as it starts over (`wal` sets the size, for a test; `wal: false` keeps a
 * rollback journal instead, for one file to copy elsewhere), a 64 MiB page cache, no
 * checkpoint on close or commit, and a one-minute busy timeout, and a new file starts in incremental
 * auto-vacuum mode, so the pages a delete frees can be given back (./owe.ts `reclaim`); a database in memory
 * belongs to this process alone and needs none of that. A graph batch may be large, so contention gives
 * the one writer that bounded minute to finish. A writer held longer is a
 * performance failure, not a reason for every other process to wait forever.
 *
 * `report` hears a checkpoint that failed (the console by default). The commit
 * it follows has landed, and a later one asks for the checkpoint again.
 *
 * `scratch` is for a private file that is published only once whole, such as
 * a copy being made: no commit waits for the disk, so a crash loses the file.
 *
 * `alone` holds the file so that no other connection reads or writes it until
 * this one closes, and refuses as locked at once while another has it open.
 *
 * ```ts
 * import { open } from '@yaks/sqlite/db'
 *
 * let sql = open(':memory:')
 * sql.query({ t: 'create table', name: 't', cols: [{ name: 'x' }] })
 * sql.close()
 * ```
 */
export let open = (
  path: string,
  opts: {
    readOnly?: boolean
    wal?: number | false
    scratch?: boolean
    alone?: boolean
    report?: Report
  } = {},
): Opened => {
  if (opts.readOnly) return reader(path)
  // A file's directory, made when absent. A name with none (`graph.db`, a
  // `file:` URI such as `file:x?mode=memory`) is SQLite's to resolve.
  let dir = path.startsWith('file:') ? 0 : path.lastIndexOf('/')
  if (dir > 0) io.mkdirSync(path.slice(0, dir), { recursive: true })
  let memory = path == ':memory:'
  let db = engine.open(path)
  // The busy timeout before anything else: the driver reads the schema as it
  // is built, and a file another connection holds locked (its last checkpoint,
  // as it closes, or a large atomic batch) is waited for, never refused while
  // that bounded transaction finishes.
  if (path != ':memory:') {
    db.exec(render({ t: 'pragma', name: 'busy_timeout', value: 60_000 }).sql)
  }
  // A database in memory is lent a spare connection holding its template
  // where one waits (./native.ts `spares`), and gives it back as it closes.
  let d = driver(db, { lend: memory, memory })
  let set = (name: string, value: string | number) =>
    d.query({ t: 'pragma', name, value })
  set('foreign_keys', 'on')
  if (path != ':memory:') {
    // A new file's, before WAL, whose header write fixes the mode: the free
    // pages a delete leaves can then go back (./owe.ts `reclaim`). Only while
    // the file is empty, since on one in this mode the pragma takes the write
    // lock to rewrite the header, and one made without it keeps its mode until
    // a VACUUM.
    let [{ page_count }] = d.query({ t: 'pragma', name: 'page_count' })
    if (!page_count) set('auto_vacuum', 'incremental')
    // The pages a connection keeps: at SQLite's 2 MiB, a write to a graph of
    // a few hundred MiB read most of the index pages it touched back from the
    // file, statement by statement.
    set('cache_size', -CACHE / 1024)
    if (d.file) chunked(db)
    // A file kept with a rollback journal is one file, for a copy taken
    // elsewhere. It starts that way rather than leaving WAL once written:
    // SQLite refuses to leave WAL while another connection holds the file,
    // as the checkpoint thread's does, at once and past any busy timeout.
    if (opts.alone) {
      // Leaving WAL is refused while anyone else holds the file, and in this
      // locking mode the lock that took is kept. A file not in WAL is locked
      // by the empty transaction.
      try {
        set('locking_mode', 'exclusive')
        set('journal_mode', 'delete')
        d.query({ t: 'begin', mode: 'exclusive' })
        d.query({ t: 'commit' })
      } catch (error) {
        d.close()
        throw error
      }
    } else if (opts.scratch) {
      set('synchronous', 'off')
      set('journal_mode', 'memory')
    } else if (opts.wal === false) set('journal_mode', 'delete')
    else logged(d, path, opts.wal ?? WAL, opts.report)
  }
  return d
}

/** Whether this database's WAL file holds `wal` bytes. SQLite keeps it beside
 * the file it opened, which a symlink's own name is not: the box's graph is
 * opened through one, and a WAL looked for beside the link was never found, so
 * nothing was checkpointed and it grew past 14 GB (T-8874). */
export let filled = (d: Driver, wal: number): () => boolean => {
  let main = d.query({ t: 'pragma', name: 'database_list' })
    .find((r) => r.name == 'main')
  let log = `${main!.file}-wal`
  return () => {
    try {
      return io.statSync(log).size >= wal
    } catch {
      return false
    }
  }
}

/** What a hold on upkeep stops: nothing, the work that `waits`, or `all` that
 * is paced (./owe.ts `Chore`). */
export type Held = boolean | 'all'

/** Whether upkeep of this database is held: a file named `<database>-hold`
 * lies beside the one SQLite opened, whatever it holds. Making that file needs
 * no lock and no restart, so it stops the work when the work is what holds the
 * lock. For a graph opened through a link:
 *
 * ```sh
 * touch "$(readlink -f ~/.yak/yak.db)-hold"
 * ```
 *
 * One that says `all` stops the chores that rest too, such as the merging of
 * full index levels that an empty one lets go on. */
export let held = (d: Driver): () => Held => {
  let main = d.query({ t: 'pragma', name: 'database_list' })
    .find((r) => r.name == 'main')
  let hold = `${main!.file}-hold`
  return () => {
    try {
      io.statSync(hold)
    } catch {
      return false
    }
    // One that cannot be read still holds.
    try {
      let said = new TextDecoder().decode(io.readFileSync(hold)).trim()
      return said == 'all' ? 'all' : true
    } catch {
      return true
    }
  }
}

// Whether a statement leaves the WAL as it was: a query, a setting read, or a
// transaction's edge. Anything else may have written, as giving free pages back
// (./owe.ts `reclaim`) does, a pragma that sets nothing.
let still = (s: Stmt): boolean =>
  s.t == 'raw'
    ? !!s.origin && still(s.origin)
    : s.t == 'pragma'
    ? s.value === undefined && s.name != 'incremental_vacuum'
    : [
      'select',
      'compound',
      'begin',
      'savepoint',
      'commit',
      'release',
      'rollback',
    ].includes(s.t)

/** Whether to ask for a checkpoint after each statement, told once it ran and
 * whether a transaction is still open. `full` looks at the WAL file, so it is
 * asked only once a write has ended since it last said no: most transactions
 * only read, and a read grows no WAL. A WAL found full is asked about again
 * until it is cut back, and so is the one a connection opens on. */
export let due = (
  full: () => boolean,
): (s: Stmt, inside: boolean) => boolean => {
  let wrote = true
  return (s, inside) => {
    wrote ||= !still(s)
    if (
      !wrote || inside ||
      !(s.t == 'commit' || s.t == 'release' || writing(s))
    ) return false
    return wrote = full()
  }
}

// WAL mode with WAL's crash-safe pairing `synchronous = normal`, a WAL of `wal`
// bytes, and its checkpoints on ./checkpoint.ts's thread.
let logged = (d: Opened, path: string, wal: number, report?: Report) => {
  let set = (name: string, value: string | number) =>
    d.query({ t: 'pragma', name, value })
  set('journal_mode', 'wal')
  set('synchronous', 'normal')
  // Once a checkpoint has moved all of the WAL, the next commit starts it over
  // at its first frame, and a WAL kept at its size is then written over in
  // place. A frame is a 24-byte header and a page, so every write covers part
  // of a file page, and the kernel reads that page back first wherever memory
  // pressure dropped it: on the committing thread, behind every other
  // process's queue at the disk, where it held a server's main thread 11 s
  // (bug bace8585, T-675). A limit of 0 cuts the WAL back to the commit that
  // starts it over, so every later frame is appended past its end and no
  // commit reads. The checkpoint's mark is read below. Starting over also
  // syncs the new header, so ./checkpoint_worker.ts makes that commit itself.
  set('journal_size_limit', 0)
  if (!d.file) return
  // A checkpoint syncs the file, which on this box waited seconds behind
  // other processes' writes, and SQLite runs its own inside the COMMIT that
  // crosses its mark, on the committing thread: a server's main thread was
  // held 5.6 s (bug bace8585). So SQLite's own is off, and each commit here
  // asks ./checkpoint.ts's thread once the WAL file holds what it is kept to.
  // No platform's SQLite offers `sqlite3_wal_hook`, so the mark is the file's
  // size, read after a statement that committed.
  set('wal_autocheckpoint', 0)
  let checkpoints = checkpoint(path, report)
  let full = filled(d, wal)
  let asks = due(full)
  let query = d.query
  d.query = (s) => {
    let rows = query(s)
    if (asks(s, !!d.inTransaction?.())) checkpoints.run()
    return rows
  }
  d.full = () => {
    let past = full()
    if (past) checkpoints.run()
    return past
  }
  let close = d.close
  d.close = () => checkpoints.close(close)
}
