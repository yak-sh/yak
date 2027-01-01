// Stage a verified night in a disposable workspace. The workspace supplies
// storage, never a running application or Operator.
import {
  type Attempt,
  type Inventory,
  recover,
  type Recovery,
  type RestoredEntry,
} from '@yaks/backup'
import type { Exclusions } from '@yaks/backup/exclusions'
import type { Missing } from '@yaks/backup/nightly'
import { type Bucket, bucketObjects, type Objects, patient } from '@yaks/blob'
import { type D1Vault, keptVaultRows, type StoredVaultRows } from '@yaks/d1'
import { backupState } from '@yaks/durable-object/backup'
import { restored, snapshotReader } from '@yaks/durable-object/snapshot'
import type { Graph } from '@yaks/graph'
import {
  type RestoreTarget,
  stagePlatform,
  type StoreAddress,
} from './restore.ts'
import { type Classes, restoreWorkbench } from '@yaks/sandbox/backup'
import { opened } from '@yaks/secrets/export'
import { whole } from '@yaks/query'
import type { Driver } from '@yaks/sql'
import { columns } from '@yaks/sqlite'
import { visits } from '@yaks/visits/visits'
import { GIT_STORE } from './backup-source.ts'
import { inventoryReading } from './backup-inventory.ts'
import { erasedSecrets, scrubDirectory, scrubStore } from './scrub.ts'
import { gitForRestore, readDirectory } from './restore-git.ts'

type Body = RestoredEntry['body']
export type StoreState = ReturnType<typeof backupState> & { at: number }
export type StagedStore = { sql: Driver; graph(): Graph }
/** A bucket that may copy within itself, sparing its bytes the trip. */
export type Staging = Bucket & {
  copy?(from: string, to: string): Promise<void>
}
export type Workspace = {
  /** Reserve exclusive use, checking that all destinations are empty and
   * isolated. Nothing is discarded if this check refuses. */
  reserve(): Promise<void>
  /** Close and remove the entire reserved workspace, including its vault,
   * buckets and workbench heads. A failure prevents fallback. */
  discard(): Promise<void>
  store(address: StoreAddress): StagedStore
  /** The factory needs only the original vault key, not the export's other
   * secrets. The returned vault must not boot a platform. */
  vault(key: string): Pick<D1Vault, 'restoreRows'>
  /** Keep the platform's own keys for its new Worker: the night's export,
   * still encrypted to the recovery keys. */
  keys?(sealed: string): Promise<void>
  blobs: Staging
  models: Staging
  workbenches: Classes
  /** The source origin of a space's Git repository, not the restore host. */
  origin(slug: string): string
}
export type StagedPlatform = {
  stores: ReadonlyMap<StoreAddress, StoreState>
  unplaced: readonly string[]
  /** what the night could not copy, and files already gone when it was made */
  missing: readonly Missing[]
}

/** Cold stores can be backed up before their host adds series numbering.
 * Preserve their numbers and supply the nullable column the graph reads. */
export let fitRestoredSpine = (sql: Driver): void => {
  let spine = columns(sql, 'entity')
  if (spine.length && !spine.includes('prefix')) {
    sql.query({
      t: 'alter table',
      table: 'entity',
      add: { name: 'prefix', type: 'text' },
    })
  }
}

let restoredStore = async (sql: Driver, body: Body, directory: boolean) => {
  let take = directory ? inventoryReading() : undefined
  let reader = take && snapshotReader()
  let stream = reader &&
    body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, out) {
          for (let line of reader.read(chunk)) take!.read(line)
          out.enqueue(chunk)
        },
        flush: () => reader.close(),
      }),
    )
  let { at, beside } = await restored(sql, stream ?? body)
  fitRestoredSpine(sql)
  return { state: { at, ...backupState(beside) }, addresses: take?.addresses() }
}

let placing = async (g: Graph, erased: Exclusions) => {
  let query = async (q: string) => await g.read(whole(q))
  let apply = () => Promise.reject(new Error('restore inventory is read only'))
  let reader = readDirectory(g)
  let named = (only: { app?: string; by?: string }) =>
    visits({ query, apply }, only)
  let omitted = new Set<string>()
  for (let { kind, id } of erased.addresses) {
    if (kind !== 'person') continue
    for (let visit of await named({ by: id })) omitted.add(visit.eid)
  }
  return {
    files: {
      all: reader.all,
      allApps: reader.allApps,
      pins: reader.pins,
      marks: reader.marks,
      visits: named,
    },
    omitVisit: (eid: string) => omitted.has(eid),
  }
}

type File = Parameters<RestoreTarget['file']>[0]
let candidates = (into: Objects, bucket: Staging) => {
  let pending: { key: string; version: File['version'] }[] = []
  return {
    async put({ version, body }: File) {
      let key = `.restore/${crypto.randomUUID()}`
      await into.put(key, { stream: body, size: version.size })
      pending.push({ key, version })
    },
    async settle(stands: (version: File['version']) => boolean) {
      let seen = new Set<string>()
      for (let { key, version } of pending) {
        if (!stands(version)) continue
        if (seen.has(version.key) || version.key.startsWith('.restore/')) {
          throw new Error('ambiguous settled file key')
        }
        seen.add(version.key)
        let source = await into.open(key)
        if (!source || source.size !== version.size) {
          throw new Error('staged file is missing or changed')
        }
        if (bucket.copy) {
          await patient(() => bucket.copy!(key, version.key))
        } else {
          await into.put(version.key, {
            stream: await source.read(),
            size: version.size,
          })
        }
      }
      await into.delete(pending.map(({ key }) => key))
      pending.length = 0
    },
  }
}

let restoreVault = async (
  workspace: Workspace,
  identity: string,
  [rows, yak, exclusions]: Parameters<RestoreTarget['vault']>,
  erased: ReadonlySet<string>,
) => {
  // stagePlatform holds these two entries to its explicit size bound.
  let key: unknown, stored: StoredVaultRows
  let sealed = await new Response(yak.body).text()
  try {
    key = (await opened(sealed, identity)).worker
      ?.VAULT_KEY
    stored =
      (await new Response(rows.body).json() as { rows: StoredVaultRows }).rows
    if (
      typeof key !== 'string' || !key || !Array.isArray(stored) ||
      stored.some((r) =>
        !Array.isArray(r) || r.length !== 2 ||
        r.some((v) => typeof v !== 'string' || !v)
      )
    ) throw new Error()
  } catch {
    throw new Error('invalid vault backup')
  }
  await workspace.keys?.(sealed)
  await workspace.vault(key).restoreRows(
    keptVaultRows(stored, exclusions.omits, erased),
  )
}

/** A RestoreTarget over SQLite files, private buckets and an empty vault.
 * Give each recover attempt an exclusive, disposable workspace. */
export let platformAttempt = (
  workspace: Workspace,
  identity: string,
  now: () => number = Date.now,
): Attempt<StagedPlatform> => {
  let blobs = bucketObjects(workspace.blobs),
    models = bucketObjects(workspace.models)
  let buckets = {
    blobs: candidates(blobs, workspace.blobs),
    'model-receipts': candidates(models, workspace.models),
  }
  let stores = new Map<StoreAddress, StoreState>()
  let files = new Map<StoreAddress, StagedStore>()
  let addresses: StoreAddress[] = []
  let reserved = false, unplaced: string[] = []
  let erased: ReadonlySet<string>
  let graph = (kind: StoreAddress['kind']) =>
    [...files].find(([a]) => a.kind === kind)![1].graph()
  let target: RestoreTarget = {
    async reserve() {
      await workspace.reserve()
      reserved = true
    },
    async store(address, body) {
      let file = workspace.store(address)
      let read = await restoredStore(
        file.sql,
        body,
        address.kind === 'directory',
      )
      stores.set(address, read.state)
      files.set(address, file)
      if (read.addresses) {
        addresses = read.addresses.filter((a) =>
          a.kind !== 'app' || a.handle !== address.handle
        )
        addresses.push({ kind: 'git', handle: GIT_STORE })
      }
    },
    async directory(exclusions) {
      let g = graph('directory')
      erased = await erasedSecrets(g, exclusions, now())
      return { ...await placing(g, exclusions), stores: addresses }
    },
    file: (file) => buckets[file.bucket].put(file),
    settle: (bucket, stands) => buckets[bucket].settle(stands),
    async workbench(_owner, entry) {
      await restoreWorkbench(entry, workspace.blobs, workspace.workbenches)
    },
    vault: (...parts) => restoreVault(workspace, identity, parts, erased),
    async scrub(exclusions) {
      let directory = graph('directory'), git = graph('git')
      let history = gitForRestore(directory, git, blobs, workspace.origin)
      await history.rewrite(exclusions)
      ;({ unplaced } = await scrubDirectory(directory, exclusions, now()))
      await history.collect(now())
      let scrubbed = new Set(
        exclusions.addresses.filter(({ kind }) =>
          kind === 'row' || kind === 'upload'
        ).map(({ id }) => id.split('/')[0]),
      )
      for (let [address, file] of files) {
        if (address.app && scrubbed.has(address.app)) {
          await scrubStore(file.graph(), address.app, exclusions)
        }
      }
    },
    heldInGit: (shas) =>
      gitForRestore(graph('directory'), graph('git'), blobs, workspace.origin)
        .held(shas),
    dropShared: (keys) => blobs.delete(keys),
  }
  return {
    async stage(copy) {
      let missing = await stagePlatform(copy, target)
      return { stores, unplaced, missing }
    },
    async discard() {
      if (reserved) await workspace.discard()
    },
  }
}

/** Recover the first platform night that can be read whole. No application code is started
 * and the result is not promoted. */
export let recoverPlatform = (
  options: Recovery,
  identity: string,
  workspace: (inventory: Inventory) => Promise<Workspace>,
  rejected?: Parameters<typeof recover>[3],
): ReturnType<typeof recover<StagedPlatform>> =>
  recover(
    options,
    identity,
    async (inventory) =>
      platformAttempt(await workspace(inventory), identity, options.now),
    rejected,
  )
