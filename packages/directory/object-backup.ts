import {
  type BackupAsk,
  type BackupStorage,
  type RestoreStorage,
} from '@yaks/durable-object/backup'
import type { Deferred } from '@yaks/workerd'
import { BACKUP_METHOD, RESTORE_METHOD } from './object-hosts.ts'

let marked = new WeakSet<BackupStorage>()

let cleaning = (storage: BackupStorage, alarm: boolean) =>
  import('@yaks/durable-object/backup').then(({ cleanBackup }) => {
    if (!marked.has(storage)) {
      cleanBackup(storage, true)
      marked.add(storage)
    } else if (alarm) cleanBackup(storage, false)
  })

/** Dispatch through the private namespace before the app/Operator is made.
 * Save no state until a backup caller opts in; ordinary production calls do
 * not touch the snapshot code unless the host explicitly enables it. */
export let beforeBackup: NonNullable<Deferred['before']> = (
  args,
  method,
  given,
  next,
) => {
  let [{ storage }, env] = args as [
    { storage: BackupStorage },
    { STORE_BACKUP?: string; STORE_RESTORE?: string },
  ]
  if (method === RESTORE_METHOD) {
    if (env.STORE_RESTORE !== 'on') {
      return Promise.resolve(
        Response.json({ refused: 'store restore is disabled' }, {
          status: 403,
        }),
      )
    }
    return import('@yaks/durable-object/backup').then(async (
      { restoreObject },
    ) =>
      Response.json(
        await restoreObject(
          storage as RestoreStorage,
          given[0] as ReadableStream<Uint8Array>,
        ),
      )
    )
  }
  // A restore host is never a serving host, even before its first import.
  if (env.STORE_RESTORE === 'on') {
    return method === 'fetch'
      ? Promise.resolve(
        new Response('store is isolated for restore', { status: 503 }),
      )
      : Promise.reject(new Error('store is isolated for restore'))
  }
  if (method == BACKUP_METHOD) {
    if (env.STORE_BACKUP !== 'on') {
      return Promise.resolve(
        Response.json({ refused: 'store backup is disabled on this host' }, {
          status: 403,
        }),
      )
    }
    let ask = given[0] as BackupAsk
    return import('@yaks/durable-object/backup').then(
      async ({ objectBackup }) => {
        if (ask.op == 'copy') await cleaning(storage, false)
        return objectBackup(storage, given[0] as BackupAsk, {
          bill: (bill) => console.log('yak backup storage', bill),
        })
      },
    )
  }
  if (
    env.STORE_BACKUP === 'on' && (!marked.has(storage) || method == 'alarm')
  ) {
    return cleaning(storage, method == 'alarm').then(next)
  }
}
