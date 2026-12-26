// Import a verified snapshot into a private, unbooted object. The host must
// keep ordinary calls out until every object has been imported and reconciled.
import type { BackupStorage } from './backup.ts'
import { backupState } from './backup-state.ts'
import { emptySnapshotTarget } from './snapshot-plan.ts'
import { restored } from './snapshot.ts'
import { freely } from './sql.ts'

export type RestoreStorage = BackupStorage & {
  kv: NonNullable<BackupStorage['kv']> & {
    put(key: string, value: unknown): void
    delete?(key: string): void
  }
}

/** Import SQL and KV without setting any alarm. A failed import is not a
 * resumable object: discard the entire isolated target and start again. */
export let restoreObject = async (
  storage: RestoreStorage,
  body: ReadableStream<Uint8Array>,
): Promise<{ at: number; alarm: number | null }> => {
  let sql = freely(storage, undefined, undefined, true)
  emptySnapshotTarget(sql)
  if (
    [...storage.kv.list({ limit: 1 })].length ||
    await storage.getAlarm() !== null
  ) {
    throw new Error('snapshot target has KV or an alarm')
  }
  // Claim before the first streamed read, including for an empty snapshot.
  if (storage.kv.get('backup/restore') !== undefined) {
    throw new Error('snapshot target is already claimed')
  }
  storage.kv.put('backup/restore', true)
  let { at, beside } = await restored(sql, body)
  let { kv, alarm } = backupState(beside)
  if (kv.has('backup/restore')) {
    throw new Error('unexpected restore marker in snapshot')
  }
  storage.transactionSync(() => {
    for (let [key, value] of kv) storage.kv.put(key, value)
    storage.kv.delete?.('backup/restore')
  })
  return { at, alarm }
}
