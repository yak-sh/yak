/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
// The thread a file is checked on (./check.ts): a read-only connection of its
// own, the check, and the answer, once.
import type { Finding } from '@yaks/tools'
import type { Said } from './aside.ts'
import { type Asked, look } from './check.ts'
import { open } from './db.ts'

self.onmessage = ({ data: { file, asked } }: MessageEvent<
  { file: string; asked: Asked }
>) => {
  let tell = (said: Said<Finding[]>) => self.postMessage(said)
  try {
    let db = open(file, { readOnly: true })
    try {
      tell({ value: look(db, asked) })
    } finally {
      db.close()
    }
  } catch (e) {
    tell({ error: e instanceof Error ? e.stack ?? e.message : String(e) })
  }
}
