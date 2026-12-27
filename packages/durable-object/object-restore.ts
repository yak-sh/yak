// Import a verified snapshot into a private, unbooted object. The host must
// keep ordinary calls out until every object has been imported and reconciled.
import type { BackupStorage } from './backup.ts'
import { backupState } from './backup-state.ts'
import { NOTED } from './notes.ts'
import { emptySnapshotTarget } from './snapshot-plan.ts'
import { restored } from './snapshot.ts'
import { freely } from './sql.ts'

export type RestoreStorage = BackupStorage & {
  kv: NonNullable<BackupStorage['kv']> & {
    put(key: string, value: unknown): void
    delete(key: string): void
  }
}

/** Import SQL and KV without setting any alarm. A failed import is not a
 * resumable object: discard the entire isolated target and start again. */
export let restoreObject = async (
  storage: RestoreStorage,
  body: ReadableStream<Uint8Array>,
): Promise<{ at: number; alarm: number | null }> => {
  let sql = freely(storage, undefined, undefined, true)
  if (await storage.getAlarm() !== null) {
    throw new Error('snapshot target has an alarm')
  }
  // Check and claim in one synchronous turn, before the stream yields.
  storage.transactionSync(() => {
    emptySnapshotTarget(sql)
    if ([...storage.kv.list({ limit: 1 })].length) {
      throw new Error('snapshot target has KV or a restore in progress')
    }
    storage.kv.put('backup/restore', true)
  })
  let { at, beside } = await restored(sql, body)
  let { kv, alarm } = backupState(beside)
  if (kv.has('backup/restore')) {
    throw new Error('unexpected restore marker in snapshot')
  }
  storage.transactionSync(() => {
    for (let [key, value] of kv) {
      // The bookmarks another object noted name nothing in this one.
      if (!key.startsWith(NOTED)) storage.kv.put(key, value)
    }
    storage.kv.delete('backup/restore')
  })
  return { at, alarm }
}
