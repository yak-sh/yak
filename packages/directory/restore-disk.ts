// A directory on an ordinary machine as a restore's target, needing no
// Cloudflare account. It holds:
//
// - `restore.json`: which night this is, each store's address and file, what
//   the night was missing and what it owed. Written last, so a directory
//   without it is not a whole restore.
// - `stores/<n>.db`, and `stores/<n>.json` for the keys and alarm time the
//   store's object kept beside its database. No alarm is set.
// - `files/blobs` and `files/model-receipts`: each bucket's files by digest,
//   with their keys in the `.db` beside them (@yaks/file/bucket). Git histories
//   and workbench archives are among them.
// - `workbenches.json`: each workbench's current snapshot.
// - `vault.json`: the credentials, each still encrypted under the vault's key.
// - `worker-keys.age`: that key and the platform's others, still encrypted to
//   the recovery keys.
//
// Only the owner can read any of it. No name from the backup becomes a path.
import { type StoredVaultRows, vaultKey, vaultRowsOpen } from '@yaks/d1'
import { backupState } from '@yaks/durable-object/backup'
import type { Namespace } from '@yaks/durable-object/door'
import { restored } from '@yaks/durable-object/snapshot'
import { fileBlobs } from '@yaks/file/blobs'
import { type FileBucket, fileBucket } from '@yaks/file/bucket'
import {
  chmod,
  join,
  mkdir,
  readDir,
  remove,
  writeFileSync,
  writeTextFile,
} from '@yaks/file/io'
import { sha256 } from '@yaks/graph/sha256'
import type { Classes } from '@yaks/sandbox/backup'
import type { Head, SnapshotManifest } from '@yaks/sandbox/recovery'
import { open, type Opened } from '@yaks/sqlite/db'
import { RESTORE_METHOD } from './object-hosts.ts'
import type { Target } from './restore-local.ts'
import type { StagedPlatform, Workspace } from './restore-platform.ts'
import type { Owed } from './restore-settle.ts'
import { installStores } from './restore-stores.ts'
import type { StoreAddress } from './restore.ts'

/** The files at the top of a restored directory. */
export let RECORD = 'restore.json'
export let WORKBENCHES = 'workbenches.json'
export let VAULT = 'vault.json'
export let KEYS = 'worker-keys.age'
/** Its two buckets, under `files/`. */
export let BUCKETS = ['blobs', 'model-receipts'] as const

/** Where a store's object kept its keys and alarm, beside its database. */
/// besideOf('stores/3.db') -> 'stores/3.json'
export let besideOf = (file: string): string => file.replace(/\.db$/, '.json')

/** A workbench's current snapshot: its container's class and name, and the keys
 * of its archives in `files/blobs`. */
export type Bench = (Head | SnapshotManifest) & { coder: boolean; name: string }

/** What `restore.json` says. */
export type Record = {
  format: 1
  /** when the night was written, and by which source commit */
  night: string
  commit?: string
  stores: (StoreAddress & { file: string })[]
  missing: StagedPlatform['missing']
  unplaced: readonly string[]
  /** what each store owed, none of it run */
  owed: { store: StoreAddress; runs: Omit<Owed, 'settle'>[] }[]
}

let write = (path: string, value: unknown) =>
  writeTextFile(path, JSON.stringify(value, null, 2), { mode: 0o600 })

// Its own file, made private before SQLite writes to it. What a delete frees
// is overwritten, so an erased name leaves nothing in the file.
let database = (path: string): Opened => {
  writeFileSync(path, new Uint8Array(), { createNew: true, mode: 0o600 })
  let sql = open(path, { scratch: true })
  sql.query({ t: 'pragma', name: 'secure_delete', value: 'on' })
  return sql
}

/** A bucket of the directory at `path`, its keys in the database `index`
 * opens. */
export let bucketIn = (
  path: string,
  name: typeof BUCKETS[number],
  index: (path: string) => Opened,
  now?: () => number,
): { bucket: FileBucket; close(): void } => {
  let sql: Opened | undefined
  let at = join(path, 'files', name)
  return {
    bucket: fileBucket(fileBlobs(at), () => sql = index(`${at}.db`), now),
    close: () => sql?.close(),
  }
}

/** The directory at `path`, which must be new or empty, for one attempt at a
 * night. A failed or declined attempt leaves it empty. */
export let diskPlatform = (
  { path, origin, now = Date.now }: {
    path: string
    origin: Workspace['origin']
    now?: () => number
  },
): Target => {
  let at = (file: string) => join(path, file)
  let [blobs, models] = BUCKETS.map((name) =>
    bucketIn(path, name, database, now)
  )
  let rows: StoredVaultRows | undefined
  let benches: Bench[] = []
  let boxes = (coder: boolean) => {
    let names = new Map<string, string>()
    return {
      idFromName: (name: string) => {
        let id = sha256(`${coder ? 'coder' : 'workbench'}/${name}`)
        names.set(id, name)
        return id
      },
      get: (id: unknown) => ({
        adopt: (head: Head | SnapshotManifest) =>
          Promise.resolve(
            void benches.push({ coder, name: names.get(String(id))!, ...head }),
          ),
      }),
    } as unknown as Classes['WORKBENCH']
  }
  let stores: Record['stores'] = []
  let put = async (file: string, body: ReadableStream<Uint8Array>) => {
    let sql = database(at(file))
    try {
      let { at: cut, beside } = await restored(sql, body)
      let { alarm } = backupState(beside)
      await write(at(besideOf(file)), beside)
      return Response.json({ at: cut, alarm })
    } finally {
      sql.close()
    }
  }
  // Here a store's object is its file.
  let objects = {
    idFromName: (file: string) => file,
    get: (file: unknown) => ({
      [RESTORE_METHOD]: (body: ReadableStream<Uint8Array>) =>
        put(String(file), body),
    }),
  } as unknown as Namespace
  return {
    resources: {
      async reserve() {
        await mkdir(path, { recursive: true, mode: 0o700 })
        for await (let { name } of readDir(path)) {
          throw new Error(`${path} already holds ${name}; name a new directory`)
        }
        await chmod(path, 0o700)
        for (let dir of ['stores', 'files']) await mkdir(at(dir))
      },
      async discard() {
        blobs.close()
        models.close()
        for await (let { name } of readDir(path)) {
          await remove(at(name), { recursive: true })
        }
      },
      vault: (key) => ({
        restoreRows: async (kept) => {
          await vaultRowsOpen(kept, vaultKey(key))
          rows = kept
        },
      }),
      keys: (sealed) => writeTextFile(at(KEYS), sealed, { mode: 0o600 }),
      blobs: blobs.bucket,
      models: models.bucket,
      workbenches: { WORKBENCH: boxes(false), CODER: boxes(true) },
      origin,
    },
    async install(night, sql, { inventory, owed }) {
      if (!rows) throw new Error('no vault rows were restored')
      await installStores(night, sql, {
        STORE: objects,
        BUILDER: objects,
        name: (address) => {
          let file = `stores/${stores.length}.db`
          stores.push({ ...address, file })
          return file
        },
      })
      for (let { bucket, close } of [blobs, models]) {
        // One that took no file still has its list of them.
        await bucket.list({ prefix: '', limit: 1 })
        close()
      }
      await write(at(VAULT), rows)
      await write(at(WORKBENCHES), benches)
      let record: Record = {
        format: 1,
        night: inventory.createdAt,
        commit: inventory.commit,
        stores,
        missing: night.missing,
        unplaced: night.unplaced,
        owed: [...owed].map(([store, runs]) => ({
          store,
          runs: runs.map(({ settle: _, ...run }) => run),
        })),
      }
      await write(at(RECORD), record)
    },
  }
}
