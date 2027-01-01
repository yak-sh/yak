// What a saved snapshot is: archives applied in order, and the addresses that
// name them. Whatever reads one, to wake a container or to copy it, checks it
// here before opening an archive.

/** A single immutable archive in a saved snapshot. */
export type SnapshotFile = { key: string; size: number }
/** One or more ordered archives, newest state after applying the final item. */
export type Snapshot = { files: SnapshotFile[]; at: string }
/** A snapshot as a bucket's `.snapshot.json` or a container's state holds it. */
export type SnapshotManifest = Snapshot & { version: 2 }
/** A v2 manifest reference; `.snapshot.json` cannot be paired with an archive by legacy readers. */
export type SnapshotReceipt = {
  version: 2
  key: string
  size: number
  at: string
}
/** Older full-archive representation, still read as a one-file snapshot. */
export type Head = SnapshotFile & { at: string }

/** Where a container's archives are kept, by its object's id. */
export let workbenchPrefix = (id: string): string => `workbench/${id}/`

/** What a manifest's key ends with. */
export let MANIFEST = '.snapshot.json'
/** The most archives a snapshot names. */
export let MOST_FILES = 256
/** The largest manifest read. */
export let MANIFEST_BYTES: number = 64 * 1024

let UUID = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
/** An archive's name under its container's prefix. */
export let archiveName: RegExp = new RegExp(`^${UUID}\\.tar\\.gz$`)
let manifestName = new RegExp(`^${UUID}\\.snapshot\\.json$`)

let under = (id: string, key: unknown, name: RegExp) =>
  typeof key == 'string' && key.startsWith(workbenchPrefix(id)) &&
  name.test(key.slice(workbenchPrefix(id).length))
let shaped = (row: object, keys: string) =>
  Object.keys(row).sort().join(',') == keys
let dated = (at: unknown): at is string =>
  typeof at == 'string' && Number.isFinite(Date.parse(at))

/** Whether every size is a possible archive's, and there are not too many. */
/// sizesHold([3, 4]) -> true
/// sizesHold([]) -> false
/// sizesHold([3, 0]) -> false
export let sizesHold = (sizes: unknown): sizes is number[] =>
  Array.isArray(sizes) && sizes.length > 0 && sizes.length <= MOST_FILES &&
  sizes.every((size) => Number.isSafeInteger(size) && size > 0)

/** The files, once each is known to be an archive of container `id`. */
export let checkedFiles = (id: string, files: unknown): SnapshotFile[] => {
  if (!Array.isArray(files) || !files.length) {
    throw new Error('workbench snapshot has no archives')
  }
  let seen = new Set(files.map((file) => file?.key))
  if (
    seen.size != files.length || !sizesHold(files.map((file) => file?.size)) ||
    files.some((file) =>
      !shaped(file, 'key,size') || !under(id, file.key, archiveName)
    )
  ) throw new Error('workbench snapshot key is invalid')
  return files
}

/** The snapshot a manifest names. */
export let manifestOf = (id: string, value: unknown): Snapshot => {
  let row = value as SnapshotManifest | null
  if (
    !row || typeof row != 'object' || row.version != 2 || !dated(row.at) ||
    !shaped(row, 'at,files,version')
  ) throw new Error('workbench snapshot manifest is invalid')
  return { files: checkedFiles(id, row.files), at: row.at }
}

/** The snapshot a manifest's bytes name, read to a bound. `size` is what its
 * reference or listing says it holds. */
export let readManifest = async (
  id: string,
  body: ReadableStream<Uint8Array>,
  size: number,
): Promise<Snapshot> => {
  if (size > MANIFEST_BYTES) {
    await body.cancel()
    throw new Error('workbench snapshot manifest size is invalid')
  }
  let text = await new Response(body).text()
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('workbench snapshot manifest is invalid')
  }
  return manifestOf(id, value)
}

/** The manifest a container's state refers to, if it refers to one. */
export let receiptOf = (
  id: string,
  value: unknown,
): SnapshotReceipt | undefined => {
  let row = value as SnapshotReceipt | null
  return under(id, row?.key, manifestName) && sizesHold([row!.size])
    ? row!
    : undefined
}

/** The snapshot a state holds in place: a manifest, or an older lone archive.
 * Any other shape is refused. */
export let savedSnapshot = (id: string, value: unknown): Snapshot => {
  let row = value as (Head & Partial<SnapshotManifest>) | null
  if (row && typeof row == 'object') {
    if (row.version == 2 && row.files) return manifestOf(id, row)
    if (shaped(row, 'at,key,size') && dated(row.at)) {
      let { key, size, at } = row
      return { files: checkedFiles(id, [{ key, size }]), at }
    }
  }
  throw new Error('workbench snapshot reference is invalid')
}

/** The archives an adopted snapshot names, oldest first. */
/// adoptedFiles({ key: 'a', size: 1, at: '' }) -> [{ key: 'a', size: 1 }]
export let adoptedFiles = (
  saved: Head | SnapshotManifest,
): SnapshotFile[] =>
  'files' in saved ? saved.files : [{ key: saved.key, size: saved.size }]

/** The state's and receipt's form of a snapshot. A lone archive keeps the shape
 * every release reads. */
export let savedAs = (
  files: SnapshotFile[],
  at: string,
): Head | SnapshotManifest =>
  files.length == 1 ? { ...files[0], at } : { version: 2, at, files }

/** Where a snapshot's receipt is kept: beside its newest archive, by its name. */
/// receiptKey([{ key: 'a.tar.gz', size: 1 }]) -> 'a.json'
/// receiptKey([{ key: 'a.tar.gz', size: 1 }, { key: 'b.tar.gz', size: 1 }]) -> 'b.snapshot.json'
export let receiptKey = (files: SnapshotFile[]): string =>
  files.at(-1)!.key.replace(
    /\.tar\.gz$/,
    files.length == 1 ? '.json' : MANIFEST,
  )

/** The most archives a save lets a snapshot reach. A wake opens each. */
export let CHAIN = 32

/** Whether the next save may add to these archives rather than pack everything
 * again: while there are fewer than `CHAIN`, and what was added since the first
 * is under half its size. So a large first archive is sent again only after
 * many saves or much change. */
/// extendable([{ key: 'a', size: 10 }]) -> true
/// extendable([{ key: 'a', size: 10 }, { key: 'b', size: 4 }]) -> true
/// extendable([{ key: 'a', size: 10 }, { key: 'b', size: 5 }]) -> false
export let extendable = ([first, ...added]: SnapshotFile[]): boolean =>
  added.length + 1 < CHAIN &&
  2 * added.reduce((sum, { size }) => sum + size, 0) < first.size
