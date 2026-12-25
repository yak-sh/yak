// Who holds a database's write lock. SQLite refuses a writer without saying
// whom it waited for, and once the holder commits nothing remembers. Linux
// lists every file lock and its process (/proc/locks), so a report made at
// the refusal can still name it.
import * as disk from '@yaks/file/io'
import { busy } from '@yaks/sqlite/error'
import { writer } from './locks.ts'
import { kernelWait } from './stall_wait.ts'
import { named, type Proc, proc } from './stall_writes.ts'

// SQLite keeps `-shm` beside the file it opened, which a symlink's own name is
// not: the box's graph is one.
let shared = (db: string): number =>
  disk.statSync(`${disk.realPathSync(db)}-shm`).ino

/** The process holding `db`'s write lock and what its main thread is doing,
 * or that none does any more, or why it could not be looked up. Nothing where
 * the platform lists no locks. The file is only looked up, never opened:
 * closing it would drop this process's own locks on it. */
export let holder = async (
  db: string,
  from: Proc = proc,
  inode: (db: string) => number = shared,
): Promise<string | undefined> => {
  let locks: string
  try {
    locks = from.read('/proc/locks')
  } catch {
    return // no such list here
  }
  try {
    let pid = writer(locks, inode(db))
    if (!pid) return `none by the time of this report, on ${db}`
    let who = named(from, pid)
    let { state } = await kernelWait(
      pid,
      (path) => Promise.resolve(from.read(path)),
    )
    return `${who}, main thread ${state}, on ${db}`
  } catch (error) {
    return `unknown, on ${db}: ${String(error).slice(0, 180)}`
  }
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
