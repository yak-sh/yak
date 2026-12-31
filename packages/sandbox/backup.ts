// Every workbench's current files as backup entries, and back into an account
// whose objects have other ids. A container's archives sit under its Durable
// Object's id, which means nothing outside the account that made it. So an
// entry names whom the container is lent to, which finds the new id.
//
// The current snapshot is the one whose receipt landed last. A receipt is
// written once its archives are whole and before the object's head moves to it,
// so this wakes no object, and is never older than the head. A lone archive's
// receipt shares its name; a chain's is a manifest naming each in order. An
// entry is the archives one after another, their sizes in its metadata.
//
// Saves go on during a backup, and delete archives no kept snapshot needs. A
// snapshot that loses one gives way to the current one. A current snapshot that
// lacks an archive fails the backup, which an older one would hide.
import { bucketObjects } from '@yaks/blob'
import type { Bucket } from '@yaks/blob/object'
import {
  readVersion,
  type Version,
  type Versions,
  versions,
} from '@yaks/blob/version'
import { fileEntry } from '@yaks/backup/bucket'
import {
  type Json,
  type RestoredEntry,
  type SourceEntry,
  Superseded,
} from '@yaks/backup'
import { sha256 } from '@yaks/graph/sha256'
import {
  type Box,
  everyLent,
  type Lending,
  named,
  type Sandboxes,
} from './cloudflare.ts'
import {
  type Head,
  MANIFEST,
  readManifest,
  sizesHold,
  type SnapshotFile,
  type SnapshotManifest,
  workbenchPrefix,
} from './snapshot.ts'

/** Whom a workbench is lent to, in which group, and its container's class. */
export type Owner = { within: string; to: string; coder: boolean }

/** The two classes of container a host binds. */
export type Classes = { WORKBENCH: Sandboxes; CODER?: Sandboxes }

let ROOT = workbenchPrefix('').slice(0, -1)
let classes = ({ WORKBENCH, CODER }: Classes) =>
  [[false, WORKBENCH], ...CODER ? [[true, CODER]] : []] as [
    boolean,
    Sandboxes,
  ][]

type Kept = { archives: Map<string, Version>; receipt?: Version }

let keptIn = async (bucket: Pick<Versions, 'list'>, under = ROOT) => {
  let by = new Map<string, Kept>()
  for await (let version of versions(bucket, under)) {
    let id = version.key.slice(ROOT.length).split('/')[0]
    let kept = by.get(id)
    if (!kept) by.set(id, kept = { archives: new Map() })
    if (!version.key.endsWith('.json')) kept.archives.set(version.key, version)
    else if (!kept.receipt || kept.receipt.uploaded < version.uploaded) {
      kept.receipt = version
    }
  }
  return by
}

let archivesOf = async (
  bucket: Versions,
  id: string,
  receipt: Version,
  archives: Kept['archives'],
): Promise<Version[]> => {
  let { key, size } = receipt
  let files: { key: string; size?: number }[] = key.endsWith(MANIFEST)
    ? (await readManifest(id, await readVersion(bucket, receipt), size)).files
    : [{ key: key.replace(/\.json$/, '.tar.gz') }]
  return files.map((file) => {
    let found = archives.get(file.key)
    if (!found || found.size != (file.size ?? found.size)) {
      throw new Error(`workbench snapshot ${key} lacks ${file.key}`)
    }
    return found
  })
}

// A listing is read over many pages, so saves can leave it naming parts of two
// moments. One that does not hold together is taken again, of this workbench.
let LISTS = 3

let currentOf = async (
  bucket: Versions,
  id: string,
  kept?: Kept,
): Promise<Version[] | undefined> => {
  for (let left = LISTS;; left--) {
    kept ??= (await keptIn(bucket, workbenchPrefix(id))).get(id)
    if (!kept?.receipt) return
    try {
      return await archivesOf(bucket, id, kept.receipt, kept.archives)
    } catch (error) {
      if (!left) throw error
      kept = undefined
    }
  }
}

// Each entry's bytes after the one before, opened when its turn comes.
let joined = (
  pieces: SourceEntry[],
  failed: (error: unknown) => Promise<unknown>,
) => {
  let at = 0
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  return new ReadableStream<Uint8Array>({
    pull: async (out) => {
      try {
        while (reader || at < pieces.length) {
          reader ??= (await pieces[at++].open()).getReader()
          let { done, value } = await reader.read()
          if (!done) return out.enqueue(value!)
          reader = undefined
        }
      } catch (error) {
        throw await failed(error)
      }
      out.close()
    },
    cancel: (why) => reader?.cancel(why),
  }, { highWaterMark: 0 })
}

let snapshotEntry = async (
  bucket: Versions,
  id: string,
  owner: Owner,
  archives: Version[],
): Promise<SourceEntry> => {
  let from = { name: 'workbenches', bucket, lost: () => {} }
  let pieces = await Promise.all(archives.map((a) => fileEntry(from, a)))
  let sizes = archives.map(({ size }) => size)
  let { within, to, coder } = owner
  return {
    name: `workbenches/${coder ? 'coder' : 'workbench'}/${within}/${to}`,
    revision: pieces.length == 1
      ? pieces[0].revision
      : sha256(pieces.map(({ revision }) => revision).join('\n')),
    metadata: {
      workbench: {
        ...owner,
        size: sizes.reduce((sum, size) => sum + size, 0),
        at: archives.at(-1)!.uploaded.toISOString(),
        ...sizes.length > 1 ? { sizes } : {},
      },
    },
    open: () =>
      joined(pieces, async (error) => {
        if (!(error instanceof Superseded)) return error
        let now = await currentOf(bucket, id)
        return new Superseded(
          now && await snapshotEntry(bucket, id, owner, now),
        )
      }),
  }
}

/** Each lent workbench's current snapshot, then the ids holding archives that
 * no row says are lent to anyone, which no restore could place. */
export let workbenchEntries = async function* (
  bucket: Versions,
  lent: Pick<Lending, 'read'>,
  host: Classes,
): AsyncGenerator<SourceEntry> {
  let kept = await keptIn(bucket)
  // Read after the listing, so a workbench in it already has its row.
  for (let { within, to } of await everyLent(lent)) {
    if (!within) continue
    for (let [coder, sandboxes] of classes(host)) {
      let id = String(sandboxes.idFromName(named(within, to)))
      let found = kept.get(id)
      let archives = found && await currentOf(bucket, id, found)
      if (!archives) continue
      kept.delete(id)
      yield await snapshotEntry(bucket, id, { within, to, coder }, archives)
    }
  }
  let unowned = [...kept.keys()]
  yield {
    name: 'workbenches/unowned',
    count: unowned.length,
    open: () => new Blob([JSON.stringify(unowned)]).stream(),
  }
}

// A body cut into streams of these sizes, to be read in turn, and `end`, which
// fails unless the last of them was the last of the body.
let cut = (body: ReadableStream<Uint8Array>) => {
  let reader = body.getReader()
  let ahead: Uint8Array = new Uint8Array()
  let fill = async () => {
    while (!ahead.length) {
      let { done, value } = await reader.read()
      if (done) return false
      ahead = value!
    }
    return true
  }
  return {
    take: (size: number) => {
      let left = size
      return new ReadableStream<Uint8Array>({
        pull: async (out) => {
          if (left && !await fill()) {
            throw new Error('workbench snapshot was cut short')
          }
          let part = ahead.subarray(0, left)
          ahead = ahead.subarray(part.length)
          left -= part.length
          if (part.length) out.enqueue(part)
          if (!left) out.close()
        },
        cancel: (why) => reader.cancel(why),
      }, { highWaterMark: 0 })
    },
    end: async () => {
      if (await fill()) {
        throw new Error('workbench snapshot is longer than its archives')
      }
    },
    cancel: (why: unknown) => reader.cancel(why),
  }
}

/** Put a restored entry's archives where its owner's container finds them in
 * this account and, once all have arrived, make them its current snapshot.
 * Answers whose it was, or nothing: an entry that is no workbench is left
 * unread, and one `omit` names is read through and not kept. */
export let restoreWorkbench = async (
  entry: Pick<RestoredEntry, 'body'> & { metadata?: Json },
  bucket: Bucket,
  host: Classes,
  omit: (owner: Owner) => boolean = () => false,
): Promise<Owner | undefined> => {
  let { workbench } = (entry.metadata ?? {}) as {
    workbench?: Owner & { size: number; at: string; sizes?: number[] }
  }
  if (!workbench) return
  let { within, to, coder, size, at, sizes = [size] } = workbench
  if (omit({ within, to, coder })) {
    await entry.body.pipeTo(new WritableStream())
    return
  }
  if (!sizesHold(sizes) || sizes.reduce((sum, n) => sum + n, 0) != size) {
    throw new Error('workbench snapshot sizes are invalid')
  }
  let sandboxes = coder ? host.CODER : host.WORKBENCH
  if (!sandboxes) throw new Error('no containers of the class this one was')
  // Awaited: a namespace in another account answers over the wire.
  let id = await sandboxes.idFromName(named(within, to))
  let fresh = () => workbenchPrefix(String(id)) + crypto.randomUUID()
  let objects = bucketObjects(bucket)
  let files: SnapshotFile[] = []
  let source = cut(entry.body)
  try {
    for (let size of sizes) {
      let key = `${fresh()}.tar.gz`
      await objects.put(key, { stream: source.take(size), size })
      files.push({ key, size })
    }
    await source.end()
  } catch (error) {
    await source.cancel(error).catch(() => {})
    throw error
  }
  // A lone archive keeps the shape every release reads.
  let saved: Head | SnapshotManifest = files.length == 1
    ? { ...files[0], at }
    : { version: 2, at, files }
  await objects.put(
    files.length == 1
      ? files[0].key.replace(/\.tar\.gz$/, '.json')
      : fresh() + MANIFEST,
    new TextEncoder().encode(JSON.stringify(saved)),
  )
  await (sandboxes.get(id) as Box & {
    adopt(saved: Head | SnapshotManifest): Promise<void>
  }).adopt(saved)
  return { within, to, coder }
}
