// Who holds a database's write lock. SQLite refuses a writer without saying
// whom it waited for, and once the holder commits nothing remembers. Linux
// lists every file lock and its process (/proc/locks), so a report made at
// the refusal can still name it.
import * as disk from '@yaks/file/io'
import { busy } from '@yaks/sqlite/error'
import { kernelWait } from './stall_wait.ts'
import { named, type Proc, proc } from './stall_writes.ts'

// The byte of `<db>-shm` that a WAL writer locks (SQLite's WAL_WRITE_LOCK).
let WRITER = 120

/// writer('36: POSIX  ADVISORY  WRITE 6 00:2e:19 120 120', 19) -> '6'
/// writer('36: POSIX  ADVISORY  READ 6 00:2e:19 124 124', 19) -> undefined
/// writer('36: -> POSIX  ADVISORY  WRITE 6 00:2e:19 120 120', 19) -> undefined
/** The pid holding the write lock of the database whose `-shm` file is
 * `inode`, from the text of /proc/locks. The device is left out: an overlay
 * file system lists another than stat gives. */
export let writer = (locks: string, inode: number): string | undefined => {
  for (let line of locks.split('\n')) {
    let [, pid, ino, from, to] = line.match(
      /^\d+: POSIX +\S+ +WRITE +(\d+) +\w+:\w+:(\d+) +(\d+) +(\d+|EOF)/,
    ) ?? []
    if (
      pid && Number(ino) == inode && Number(from) <= WRITER &&
      (to == 'EOF' || Number(to) >= WRITER)
    ) return pid
  }
}

/** The process holding `db`'s write lock and what its main thread is doing,
 * or that none does any more. Nothing where the platform lists no locks or
 * `db` has no WAL. The file is only looked up, never opened: closing it would
 * drop this process's own locks on it. */
export let holder = async (
  db: string,
  from: Proc = proc,
  inode: (path: string) => number = (path) => disk.statSync(path).ino,
): Promise<string | undefined> => {
  try {
    let pid = writer(from.read('/proc/locks'), inode(`${db}-shm`))
    if (!pid) return `none by the time of this report, on ${db}`
    let who = named(from, pid)
    let { state } = await kernelWait(
      pid,
      (path) => Promise.resolve(from.read(path)),
    )
    return `${who}, main thread ${state}, on ${db}`
  } catch { /* no such list here, or no such file */ }
}

/** Adds the lock's holder to an error that says `db` was locked, where its
 * report shows it beside the refused statement. */
export let blame = async (
  error: unknown,
  db: string | undefined,
  find: (db: string) => Promise<string | undefined> = holder,
): Promise<void> => {
  if (!db || !busy(error) || 'holder' in error) return
  let who = await find(db)
  if (who && Object.isExtensible(error)) Object.assign(error, { holder: who })
}
