// What this Worker lends the nightly backup (@yaks/directory/nightly-backup):
// its buckets, stores and vault, the platform space's recovery keys, and the
// destination's key from the platform app's own connection.
import { type GitHub, github } from '@yaks/backup/github'
import type { S3 } from '@yaks/backup/s3'
import { bucketObjects } from '@yaks/blob'
import type { Versions } from '@yaks/blob/version'
import { versionCommit } from '@yaks/cloudflare/version-commit'
import { d1Vault, vaultKey } from '@yaks/d1'
import type { BackupHost, Target } from '@yaks/directory/nightly-backup'
import type { Line } from '@yaks/query'
import { receipts } from '@yaks/tracker/backup'
import { bound } from '@yaks/tracker/remote'
import { caught } from '@yaks/workerd/defects'
import { exported, recipientsOf } from './connections.ts'
import { directoryAt } from './directory.ts'
import type { Env } from './env.ts'
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { keyed, workerKeys } from './platform-keys.ts'
import { excluding, meta } from './speaks.ts'

let need = <T>(value: T | null | undefined | '', what: string): T => {
  if (value == null || value === '') {
    throw new Error(`the backup has no ${what}`)
  }
  return value as T
}

let platform = async (env: Env) =>
  need(await directoryAt(env).platform(), 'platform space')

/** Where a copy goes, and who can open it. */
export let backupTarget = async (env: Env): Promise<Target> => {
  let keys = await keyed(env) as Env & {
    BACKUP_B2_KEY_ID?: string
    BACKUP_B2_APPLICATION_KEY?: string
    BACKUP_GITHUB?: string
  }
  let witnessKey = need(keys.BACKUP_GITHUB, 'connection (BACKUP_GITHUB)')
  return {
    to: JSON.parse(need(env.BACKUP_TO, 'destination (BACKUP_TO)')) as S3,
    key: () => ({
      accessKeyId: need(keys.BACKUP_B2_KEY_ID, 'connection (BACKUP_B2)'),
      secretAccessKey: need(
        keys.BACKUP_B2_APPLICATION_KEY,
        'connection (BACKUP_B2)',
      ),
    }),
    recipients: async () => await recipientsOf(env, await platform(env)),
    witness: github(
      JSON.parse(
        need(env.BACKUP_WITNESS, 'witness (BACKUP_WITNESS)'),
      ) as GitHub,
      { key: () => witnessKey },
    ),
    clock: env.CLOCK,
  }
}

// What a restore must deploy to read this night. A night is still worth having
// without it, so a failure to read it is reported and the night goes on.
let serving = async (env: Env) => {
  try {
    return await versionCommit(
      env,
      need(env.WORKER_NAME, 'WORKER_NAME'),
      need(env.CF_VERSION_METADATA?.id, 'version'),
    )
  } catch (error) {
    caught(error, { request: 'backup commit' })
  }
}

/** Everything the nightly copy reads and writes. */
export let backupHost = async (env: Env): Promise<BackupHost> => {
  let dir = directoryAt(env)
  let secret = need(env.TRACKER_SECRET, 'TRACKER_SECRET')
  return {
    ...await backupTarget(env),
    stores: { STORE: env.STORE, BUILDER: need(env.BUILDER, 'BUILDER') },
    storeName: ({ kind, handle }) =>
      kind === 'directory' ? PLATFORM_OBJECT : handle,
    files: {
      // R2 lists each object with its etag, which `Bucket` leaves out.
      BLOBS: env.BLOBS as unknown as Versions,
      MODEL_RECEIPTS: need(
        env.MODEL_RECEIPTS,
        'MODEL_RECEIPTS',
      ) as unknown as Versions,
      WORKBENCH: need(env.WORKBENCH, 'WORKBENCH'),
      CODER: env.CODER,
      directory: dir,
      lent: {
        read: (line) =>
          meta(env).query(line as unknown as Line, { live: true }),
      },
    },
    vault: {
      vault: d1Vault(
        need(env.VAULT, 'VAULT'),
        vaultKey(need(env.VAULT_KEY, 'VAULT_KEY')),
      ),
      yakExport: async () => {
        let text = await exported(env, await platform(env))
        return text == null
          ? null
          : { text, keys: Object.keys(workerKeys(env)) }
      },
    },
    erasures: need(
      excluding(env, dir),
      'record of erasures (BACKUP_ERASURES)',
    ),
    commit: () => serving(env),
    state: bucketObjects(need(env.BACKUP_STATE, 'BACKUP_STATE')),
    tell: receipts(bound(env.TRACKER, secret), env.CLOCK),
  }
}
