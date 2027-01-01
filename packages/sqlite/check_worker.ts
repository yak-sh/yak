// The thread a file is checked on (./check.ts). It opens a read-only
// connection for each check and closes it before answering.
import { parentPort } from 'node:worker_threads'
import type { Finding } from '@yaks/tools'
import type { Said } from './aside.ts'
import { type Asked, look } from './check.ts'
import { open } from './read-db.ts'

parentPort!.on('message', ({ file, asked }: { file: string; asked: Asked }) => {
  let said: Said<Finding[]>
  try {
    let db = open(file)
    try {
      said = { value: look(db, asked) }
    } finally {
      db.close()
    }
  } catch (e) {
    said = { error: e instanceof Error ? e.stack ?? e.message : String(e) }
  }
  parentPort!.postMessage(said)
})
