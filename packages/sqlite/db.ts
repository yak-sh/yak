import * as io from '@yaks/file/io'
// The embedded driver itself — @db/sqlite's (./ffi), opened against the
// library ./sqlitepath.ts names. This module is its one door, and it hands out
// none of it: a caller gets `open(path)`, a {@link Driver} over the database
// there (./native.ts), and never the driver's own objects, so a different
// driver is a change to this package alone.
//
// ./mod.ts stays free of it on purpose: the adapter there works against any
// `Driver`, and only an application that wants an in-process database needs
// this.

import { Database } from './legacy.ts'
import { type Driver, render } from '@yaks/sql'
import { chunk, configure, driver, walHook } from './native.ts'
import { checkpoint } from './checkpoint.ts'

import { loadable, open as reader } from './read-db.ts'

/** A database this process opened: its {@link Driver}, and the way to close
 * it. */
export type Opened = Driver & { close: () => void }

// The WAL a file's connection keeps, and lets grow before a checkpoint, in
// bytes: 16384 pages of 4 KiB.
let WAL = 64 * 1024 * 1024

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
  opts: { readOnly?: boolean; wal?: number | false } = {},
): Opened => {
  if (opts.readOnly) return reader(path)
  // A file's directory, made when absent. A name with none (`graph.db`, a
  // `file:` URI such as `file:x?mode=memory`) is SQLite's to resolve.
  let dir = path.startsWith('file:') ? 0 : path.lastIndexOf('/')
  if (dir > 0) io.mkdirSync(path.slice(0, dir), { recursive: true })
  let db = new Database(path)
  // The busy timeout before anything else: the driver reads the schema as it
  // is built, and a file another connection holds locked (its last checkpoint,
  // as it closes, or a large atomic batch) is waited for, never refused while
  // that bounded transaction finishes.
  if (path != ':memory:') {
    db.exec(render({ t: 'pragma', name: 'busy_timeout', value: 60_000 }).sql)
  }
  // A database in memory is lent a spare connection holding its template
  // where one waits (./native.ts `spares`), and gives it back as it closes.
  let d = driver(db, { lend: path == ':memory:' })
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
    // A checkpoint that grows the file changes its size, and syncing a size
    // waits for ext4's journal to commit, which waits for every other
    // process's ordered writes: beside a copy of the graph held at its disk cap
    // that was 10 s on a server's main thread (T-133091). Growing a 128th of
    // the file at a time, between 1 and 64 MiB, makes that once an hour on the
    // box's graph and costs a small file one MiB.
    let [{ page_size }] = d.query({ t: 'pragma', name: 'page_size' })
    let mib = Number(page_count) * Number(page_size) / 128 / 2 ** 20
    if (d.file) chunk(db, Math.min(64, Math.max(1, Math.floor(mib))) * 2 ** 20)
    // A file kept with a rollback journal is one file, for a copy taken
    // elsewhere. It starts that way rather than leaving WAL once written:
    // SQLite refuses to leave WAL while another connection holds the file,
    // as the checkpoint thread's does, at once and past any busy timeout.
    if (opts.wal === false) set('journal_mode', 'delete')
    else logged(db, d, path, opts.wal ?? WAL, Number(page_size))
  }
  return Object.assign(d, {
    ...loadable() && {
      extension: (file: string) => {
        let db = d.database()
        db.enableLoadExtension = true
        try {
          db.loadExtension(file)
        } finally {
          db.enableLoadExtension = false
        }
      },
    },
  })
}

// WAL mode with WAL's crash-safe pairing `synchronous = normal`, a WAL of `wal`
// bytes, and its checkpoints on ./checkpoint.ts's thread.
let logged = (
  db: Database,
  d: ReturnType<typeof driver>,
  path: string,
  wal: number,
  pageSize: number,
) => {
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
  // commit reads. The checkpoint's mark is the hook's below. Starting over also
  // syncs the new header, so ./checkpoint_worker.ts makes that commit itself.
  set('journal_size_limit', 0)
  // The last connection to close leaves the WAL for the next to append to.
  // A checkpoint on close syncs both files, and the next process's first
  // commit then starts the WAL afresh and syncs its header: together a
  // short command's slowest steps. The checkpoint thread still moves the
  // pages into the file.
  configure(db, 'SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE', true)
  if (!d.file) return
  // A checkpoint syncs the file, which on this box waited seconds behind
  // other processes' writes, and SQLite runs its own inside the COMMIT that
  // crosses its mark, on the committing thread: a server's main thread was
  // held 5.6 s (bug bace8585). The hook takes its place, and only asks
  // ./checkpoint.ts's thread once the WAL holds what it is kept to.
  let checkpoints = checkpoint(path)
  let hook: { close(): void } | undefined = walHook(
    db,
    (pages) => pages >= wal / pageSize && checkpoints.run(),
  )
  let close = d.close
  d.close = () =>
    checkpoints.close(() => {
      try {
        close()
      } finally {
        hook?.close()
        hook = undefined
      }
    })
}
