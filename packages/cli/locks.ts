// Who holds a SQLite write lock, from Linux's list of every file lock and its
// process (/proc/locks). SQLite names nobody: a writer that waits sleeps, and
// once the holder commits nothing remembers it.
import * as disk from '@yaks/file/io'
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

/** The databases a process has open through a WAL: each path, with the inode
 * of its `-shm` file. The files are only looked up, never opened: closing one
 * would drop the locks this process holds on it. */
export let databases = (pid: string): [string, number][] => {
  let found = new Map<string, number>()
  for (let { name } of disk.readDirSync(`/proc/${pid}/fd`)) {
    try {
      let path = disk.readLinkSync(`/proc/${pid}/fd/${name}`)
      if (!path.endsWith('-shm')) continue
      let { ino } = disk.statSync(`/proc/${pid}/fd/${name}`)
      if (ino != null) found.set(path.slice(0, -4), ino)
    } catch { /* closed since it was listed */ }
  }
  return [...found]
}

/** The databases `pid` has open whose write lock another process holds, each
 * with its holder: whom a thread asleep in SQLite's busy handler may be
 * waiting for. Deno's own module caches are among them, which an import
 * writes to from the main thread. Empty where the platform lists no locks. */
export let writers = (
  pid: string,
  from: Proc = proc,
  open: (pid: string) => [string, number][] = databases,
): string[] => {
  try {
    let locks = from.read('/proc/locks')
    return open(pid).flatMap(([path, inode]) => {
      let by = writer(locks, inode)
      return by && by != pid ? [`${path} by ${named(from, by)}`] : []
    })
  } catch {
    return []
  }
}
