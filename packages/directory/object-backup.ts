import {
  type BackupAsk,
  type BackupStorage,
  type RestoreStorage,
} from '@yaks/durable-object/backup'
import type { Deferred, WorkerFacet } from '@yaks/workerd'
import type { Bucket } from '@yaks/blob/object'
import type {
  DirectoryAsk,
  DirectoryWords,
  HeldState,
} from './held-directory.ts'
import {
  BACKUP_METHOD,
  RECOVER_METHOD,
  RESTORE_METHOD,
} from './object-hosts.ts'

/** The one switch over a restored platform. While a Worker's `RESTORE` is
 * `on` it answers only the restore door (./restore-door.ts) and takes only
 * store imports: no page, letter, queue batch, alarm or effect runs. Taking
 * it off is the promotion, and imports end with it. */
export let restoreHold: NonNullable<WorkerFacet['hold']> = (_options, env) =>
  env.RESTORE === 'on'
    ? {
      fetch: async (request) =>
        await (await import('./restore-door.ts')).restoreDoor(env, request),
      admits: (_name, method) =>
        method === RESTORE_METHOD || method === RECOVER_METHOD,
    }
    : undefined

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
    { STORE_BACKUP?: string; RESTORE?: string },
  ]
  if (method === RESTORE_METHOD) {
    if (env.RESTORE !== 'on') {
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

/** `beforeBackup`, and the held directory's own calls, over the words its
 * Worker opens it with. */
export let beforeDirectory = (
  words: () => Promise<DirectoryWords>,
): NonNullable<Deferred['before']> =>
(args, method, given, next) => {
  if (method != RECOVER_METHOD) return beforeBackup(args, method, given, next)
  let [state, env] = args as [HeldState, { RESTORE?: string; BLOBS: Bucket }]
  if (env.RESTORE !== 'on') {
    return Promise.resolve(
      Response.json({ refused: 'directory recovery is disabled' }, {
        status: 403,
      }),
    )
  }
  return Promise.all([import('./held-directory.ts'), words()]).then((
    [{ heldDirectory }, read],
  ) => heldDirectory(state, env.BLOBS, read, given[0] as DirectoryAsk))
}
