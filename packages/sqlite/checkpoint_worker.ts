// One connection per running checkpoint, released before its owner can finish
// closing. Opening never creates a file or installs another checkpoint hook.

import { parentPort } from 'node:worker_threads'
import { busy } from './error.ts'
import { Database } from './legacy.ts'
import { configure } from './native.ts'
import { render } from '@yaks/sql'
import { type Done, perform, type Request } from './checkpoint.ts'

// Once every frame is in the file, the next commit starts the WAL over: it
// writes a new header, syncs it, and cuts the log back, all on the thread that
// commits. Rewriting `user_version` with its own value is a commit of one page
// that changes nothing, so this thread waits for that sync instead of a
// server's. A writer that already holds the lock is not waited for: it appends
// if it began before the checkpoint ended, and in the moment between the two
// it starts the WAL over itself, as every such commit did before.
let restart = (db: Database) => {
  let pragma = (name: string, value?: number) =>
    render({ t: 'pragma', name, value }).sql
  db.exec(pragma('busy_timeout', 0))
  try {
    db.exec(render({ t: 'begin', mode: 'immediate' }).sql)
  } catch (error) {
    if (busy(error)) return
    throw error
  }
  try {
    let [row] = db.prepare(pragma('user_version')).all<
      { user_version: number }
    >()
    db.exec(pragma('user_version', row.user_version))
    db.exec(render({ t: 'commit' }).sql)
  } catch (error) {
    if (db.inTransaction) db.exec(render({ t: 'rollback' }).sql)
    throw error
  }
}

/** The file a checkpoint runs on: a connection of its own, which also makes
 * the commit that starts an emptied WAL over. */
export let open = (path: string) => {
  let db = new Database(path, { create: false })
  try {
    db.exec(render({ t: 'pragma', name: 'busy_timeout', value: 60_000 }).sql)
    configure(db, 'SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE', true)
    db.exec(render({ t: 'pragma', name: 'synchronous', value: 'normal' }).sql)
    // The commit that starts the WAL over cuts it back (./db.ts `logged`).
    db.exec(render({ t: 'pragma', name: 'journal_size_limit', value: 0 }).sql)
    return {
      checkpoint: () => {
        let [moved] = db.prepare(
          render({ t: 'pragma', name: 'wal_checkpoint', value: 'passive' }).sql,
        ).all<{ busy: number; log: number; checkpointed: number }>()
        if (moved.log > 0 && moved.log == moved.checkpointed) restart(db)
      },
      close: () => db.close(),
    }
  } catch (error) {
    db.close()
    throw error
  }
}

// Absent where a test opens a file in its own thread.
parentPort?.on('message', (request: Request) => {
  let done: Done = { id: request.id, path: request.path }
  try {
    perform(request, open)
  } catch (e) {
    done.error = e instanceof Error ? e.stack ?? e.message : String(e)
  }
  parentPort?.postMessage(done)
})
