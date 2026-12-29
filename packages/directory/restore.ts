// Stage one platform night without running its application code or promoting
// it. The host supplies isolated stores and buckets; no endpoint for serving
// traffic or starting effects belongs to this interface.
import { type Restored, type RestoredEntry, RUN_MS } from '@yaks/backup'
import { type RestoredFile, settledOf } from '@yaks/backup/bucket'
import type { Exclusions } from '@yaks/backup/exclusions'
import { MISSING, type Missing, missingOf } from '@yaks/backup/nightly'
import type { Owner } from '@yaks/sandbox/backup'
import {
  type FileFilter,
  type Placing,
  platformFileFilter,
  restoredFiles,
} from './backup.ts'
import { PLATFORM_STORE } from '@yaks/platform/names'

export type StoreAddress = {
  kind: 'directory' | 'operator' | 'app' | 'sample' | 'visit' | 'git'
  handle: string
  space?: string
  app?: string
  visit?: string
}

type Body = RestoredEntry['body']
type Bucket = 'blobs' | 'model-receipts'
type File = RestoredFile & { bucket: Bucket }
export type StagedDirectory = {
  files: Placing
  /** Every store expected, including Git, excluding the directory itself. */
  stores: readonly StoreAddress[]
  omitVisit(eid: string): boolean
}
export type RestoreTarget = {
  /** Refuse nonempty or non-isolated targets, then reserve this one. */
  reserve(): Promise<void>
  store(address: StoreAddress, body: Body): Promise<void>
  directory(exclusions: Exclusions): Promise<StagedDirectory>
  /** Write one candidate version under a staging address, not its live key. */
  file(file: File): Promise<void>
  settle(
    bucket: Bucket,
    stands: (version: RestoredFile['version']) => boolean,
  ): Promise<void>
  workbench(owner: Owner, entry: RestoredEntry): Promise<void>
  /** Open the sealed rows under the key in the yak export. Keep only values
   * not erased, preserving ciphertext and handles. */
  vault(
    rows: RestoredEntry,
    yak: RestoredEntry,
    exclusions: Exclusions,
  ): Promise<void>
  /** Purge directory and app rows/history, reconcile pending work and advance
   * the outbox. Clean Git before asking which shared files it still needs. */
  scrub(exclusions: Exclusions): Promise<void>
  heldInGit(shas: string[]): Promise<Set<string>>
  dropShared(keys: string[]): Promise<void>
}

let drain = (body: Body) => body.pipeTo(new WritableStream())
// deno-lint-ignore no-control-regex -- object keys must not contain control bytes
let unsafeChar = /[\\\x00-\x1f\x7f]/
let safe = (key: string) =>
  typeof key == 'string' && key.length > 0 &&
  key.length <= 1024 && !unsafeChar.test(key) &&
  key.split('/').every((s) => s !== '' && s !== '.' && s !== '..')
let refuse = (reason: string): never => {
  throw new Error(reason)
}
let storeName = ({ kind, handle, space, app, visit }: StoreAddress) =>
  `store/${kind}/${visit ?? app ?? space ?? handle}`
let equalAddress = (a: StoreAddress, b: StoreAddress) =>
  a.kind === b.kind && a.handle === b.handle && a.space === b.space &&
  a.app === b.app && a.visit === b.visit
let directoryAddress: StoreAddress = {
  kind: 'directory',
  handle: PLATFORM_STORE,
}
/** What an exclusion can name (@yaks/backup/exclusions). */
export let ERASABLE: ReadonlySet<string> = new Set([
  'app',
  'space',
  'person',
  'row',
  'upload',
  'credential',
  'number',
  'hostname',
  'domain_zone',
])
let buckets: Bucket[] = ['blobs', 'model-receipts']

// Two addresses may name one store: the backup copied it for the first and
// lists the other as missing.
let fleet = (expected: readonly StoreAddress[]) => {
  let stores = new Map<string, StoreAddress>()
  for (let address of expected) {
    let name = storeName(address)
    if (
      !safe(name) || !safe(address.handle) || stores.has(name) ||
      address.kind == 'directory' ||
      address.kind != 'operator' && address.handle == PLATFORM_STORE
    ) {
      refuse('ambiguous store inventory')
    }
    stores.set(name, address)
  }
  if (![...stores.values()].some(({ kind }) => kind === 'git')) {
    refuse('store inventory lacks Git')
  }
  return stores
}

let files = async (
  entry: RestoredEntry,
  filter: FileFilter,
  target: RestoreTarget,
  settled: Set<Bucket>,
): Promise<{ key: string; by: string }[]> => {
  let about = entry.metadata as {
    bucket?: Bucket
    settled?: boolean
    file?: unknown
    pack?: number
  } | undefined
  let bucket = about?.bucket
  if (
    !about || !bucket || !buckets.includes(bucket) ||
    !entry.name.startsWith(`files/${bucket}/`) || settled.has(bucket)
  ) {
    return refuse('unexpected file entry')
  }
  if (entry.name == `files/${bucket}/settled` && about.settled === true) {
    let close = await settledOf(entry)
    if (!close) return refuse('invalid bucket settlement')
    await target.settle(bucket, close.stands)
    settled.add(bucket)
    return close.missing
  }
  if (about.settled || !about.file && !about.pack) refuse('invalid file entry')
  for await (let file of restoredFiles(entry, filter)) {
    let { key, size } = file.version
    if (
      // Git pack indexes use terminal slash keys in the bucket.
      !safe(key.endsWith('/') ? key.slice(0, -1) : key) ||
      !Number.isSafeInteger(size) || size < 0 ||
      !Number.isFinite(+file.version.uploaded)
    ) {
      refuse('invalid file address or size')
    }
    await target.file({ ...file, bucket })
  }
  return []
}

/** A yaks.app night, staged without creating an account or arming an alarm. It
 * answers what the night is missing: each store it could not copy, and each file
 * already gone from its bucket. A store absent for no stated reason is refused.
 * The uploader must validate enough target metadata to reserve its
 * isolated account before writing. Unknown entries or exclusions fail closed. */
export let stagePlatform = async (
  copy: Restored,
  target: RestoreTarget,
): Promise<Missing[]> => {
  let { inventory, entries, exclusions } = copy
  let cut = inventory.cut
  if (
    !exclusions || !cut || cut.ledger !== PLATFORM_STORE ||
    Date.parse(inventory.expiresAt) - cut.at > 12 * RUN_MS + RUN_MS ||
    exclusions.addresses.some(({ kind }) => !ERASABLE.has(kind))
  ) {
    return refuse('not a platform night with supported exclusions')
  }
  await target.reserve()
  let iterator = entries[Symbol.asyncIterator]()
  let first = await iterator.next()
  let directory = first.value as RestoredEntry | undefined
  if (
    first.done || !directory ||
    directory.name !== storeName(directoryAddress) ||
    !directory.metadata ||
    !equalAddress(directory.metadata as StoreAddress, directoryAddress)
  ) {
    await iterator.return?.()
    return refuse('backup is missing the directory cut')
  }
  let read = { [Symbol.asyncIterator]: () => iterator }
  let settled = new Set<Bucket>()
  let vault = false, unowned = false, afterStores = false
  let uncopied: Missing[] | undefined, missing: Missing[] = []
  try {
    await target.store(directoryAddress, directory.body)
    let staged = await target.directory(exclusions)
    let stores = fleet(staged.stores)
    let filter = await platformFileFilter(staged.files, exclusions)
    let gone = ({ kind, space, app, visit }: StoreAddress) =>
      kind === 'operator' && !!space && exclusions.omits('space', space) ||
      !!app && exclusions.omits('app', app) ||
      !!visit && staged.omitVisit(visit)
    for await (let entry of read) {
      if (entry.name.startsWith('store/')) {
        let address = stores.get(entry.name)
        if (
          afterStores || !address || !entry.metadata ||
          !equalAddress(entry.metadata as StoreAddress, address)
        ) {
          return refuse('store does not match the directory cut')
        }
        stores.delete(entry.name)
        if (gone(address)) await drain(entry.body)
        else await target.store(address, entry.body)
      } else {
        afterStores = true
        if (stores.size && !inventory.missing) {
          return refuse('backup is missing stores named by the directory')
        }
        if (entry.name == 'vault/rows' && !vault) {
          // The iterator requires EOF before advancing, so hold the bounded vault
          // entries locally; neither is sent before both have been read.
          let rows = await held(entry, 64 * 1024 * 1024)
          let next = await iterator.next()
          if (next.done || next.value.name != 'vault/yak') {
            return refuse('backup is missing the yak vault export')
          }
          await target.vault(
            rows,
            await held(next.value, 64 * 1024 * 1024),
            exclusions,
          )
          vault = true
        } else if (vault && entry.name == 'workbenches/unowned' && !unowned) {
          await drain(entry.body)
          unowned = true
        } else if (vault && entry.name.startsWith('workbenches/') && !unowned) {
          let { workbench } = (entry.metadata ?? {}) as {
            workbench?: Owner & { size: number; at: string }
          }
          if (
            !workbench || !safe(workbench.within) || !safe(workbench.to) ||
            typeof workbench.coder != 'boolean' ||
            workbench.size !== entry.bytes ||
            !Number.isFinite(Date.parse(workbench.at)) || entry.name !==
              `workbenches/${
                workbench.coder ? 'coder' : 'workbench'
              }/${workbench.within}/${workbench.to}`
          ) {
            return refuse('invalid workbench address')
          }
          if (
            filter.workbench(workbench) ||
            exclusions.omits('person', workbench.to)
          ) await drain(entry.body)
          else await target.workbench(workbench, entry)
        } else if (
          entry.name == MISSING && settled.size === buckets.length && !uncopied
        ) uncopied = await missingOf(entry)
        else if (unowned) {
          for (let { key, by } of await files(entry, filter, target, settled)) {
            if (exclusions.omits('app', by)) continue
            missing.push({
              name: `file ${key}`,
              reason: `app ${by} names it, and it was already gone`,
            })
          }
        } else return refuse('unexpected backup entry')
      }
    }
    if (!vault || !unowned || settled.size !== buckets.length) {
      return refuse('backup inventory is incomplete')
    }
    let reasons = new Map(uncopied?.map(({ name, reason }) => [name, reason]))
    if (
      (uncopied?.length ?? 0) !== (inventory.missing ?? 0) ||
      reasons.size !== stores.size ||
      [...stores].some(([name, { kind }]) =>
        !reasons.has(name) || kind === 'git'
      )
    ) return refuse('backup is missing stores it does not account for')
    for (let [name, address] of stores) {
      if (gone(address)) continue
      missing.push({
        name: `${address.kind} ${address.handle}`,
        reason: reasons.get(name)!,
      })
    }
    await target.scrub(exclusions)
    await target.dropShared(await filter.content(target.heldInGit))
    return missing
  } finally {
    await iterator.return?.()
  }
}

let held = async (
  entry: RestoredEntry,
  limit: number,
): Promise<RestoredEntry> => {
  if (entry.bytes > limit) return refuse('vault entry exceeds restore limit')
  let parts: Uint8Array<ArrayBuffer>[] = [], size = 0
  for await (let part of entry.body) {
    size += part.byteLength
    if (size > limit) return refuse('vault entry exceeds restore limit')
    parts.push(new Uint8Array(part))
  }
  return { ...entry, body: new Blob(parts).stream() }
}
