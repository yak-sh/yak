// A live bucket as part of a backup. Nothing stops its writers, so it is copied
// and then settled: listed again, copying what landed or moved meanwhile, until
// a listing and everything it names were copied.
import {
  standing,
  type Version,
  type Versions,
  versions,
} from '@yaks/blob/version'
import { mark, marks } from './marks.ts'
import { encode } from './objects.ts'
import { entriesOf, type From, identity } from './packs.ts'
import type { Json, RestoredEntry, SourceEntry } from './types.ts'
export {
  fileEntry,
  filesOf,
  type From,
  type RestoredFile,
  SMALL,
} from './packs.ts'

/** A key something outside the bucket names, and what names it. */
export type Reference = { key: string; by: string }

/** A bucket to copy. */
export type Files = {
  /** what its files are restored by, whatever the bucket is called */
  name: string
  bucket: Versions
  /** a key the backup leaves out */
  skip?(key: string): boolean
  /** The prefixes holding what the object at this key names. Those objects are
   * written before it. A listing may pass a prefix before they land, so it is
   * listed again once the object is seen. */
  names?(key: string): string[]
  /** What the rest of the backup says is here, read after each settling. */
  references?(): AsyncIterable<Reference>
}

/** What settling found, kept as the bucket's last entry. */
export type Settled = {
  /** the marks of versions copied and then replaced or deleted */
  gone: string[]
  /** what is named and is not in the bucket */
  missing: Reference[]
}

/** The most times a bucket is listed again before the backup gives up. */
export let SETTLES = 8

let same = (a: Version, b: Version | null) => !!b && identity(a) == identity(b)

/** Every file of a bucket, then what settling found. */
export let bucketEntries = async function* (
  files: Files,
): AsyncGenerator<SourceEntry> {
  let { name, bucket, skip = () => false, names = () => [] } = files
  let copied = marks(), live = marks(), keys = marks()
  let heads: Version[] = []
  let losses = 0, missing: Reference[] = []
  let from: From = {
    name,
    bucket,
    lost: (version) => {
      losses++
      copied.delete(identity(version))
    },
  }
  let fresh = async function* (found: AsyncIterable<Version>) {
    for await (let version of found) {
      if (skip(version.key)) continue
      let id = identity(version)
      live.add(id)
      keys.add(version.key)
      if (copied.has(id)) continue
      copied.add(id)
      if (names(version.key).length) heads.push(version)
      yield version
    }
  }
  let referred = async function* () {
    let seen = new Set<string>()
    for await (let reference of files.references?.() ?? []) {
      let { key } = reference
      if (keys.has(key) || skip(key) || seen.has(key)) continue
      seen.add(key)
      let version = await standing(bucket, key)
      if (version) yield version
      else missing.push(reference)
    }
  }
  let pass = async function* () {
    live = marks()
    keys = marks()
    heads = []
    missing = []
    losses = 0
    yield* entriesOf(from, fresh(versions(bucket)))
  }
  let stood = async () => {
    for (let head of heads) {
      if (!same(head, await standing(bucket, head.key))) return false
    }
    return !losses
  }

  yield* pass()
  for (let turn = 1;; turn++) {
    if (turn > SETTLES) {
      throw new Error(`bucket ${name} kept changing under its backup`)
    }
    yield* pass()
    yield* entriesOf(from, fresh(referred()))
    for (let prefix of new Set(heads.flatMap(({ key }) => names(key)))) {
      yield* entriesOf(from, fresh(versions(bucket, prefix)))
    }
    if (await stood()) break
  }

  let gone: string[] = [], count = 0
  for (let one of copied.all()) {
    if (live.holds(one)) count++
    else gone.push(one.toString(16))
  }
  let settled: Settled = { gone, missing }
  yield {
    name: `files/${name}/settled`,
    count,
    compression: 'gzip',
    metadata: { bucket: name, settled: true, missing: missing.length },
    open: () => new Blob([encode(settled) as BlobPart]).stream(),
  }
}

/** The settling a restored entry holds, or nothing where it is something else.
 * It comes after the bucket's files: put back only those that `stands`. */
export let settledOf = async (
  entry: Pick<RestoredEntry, 'body'> & { metadata?: Json },
): Promise<
  { missing: Reference[]; stands(version: Version): boolean } | undefined
> => {
  let about = entry.metadata as { settled?: boolean } | undefined
  if (!about?.settled) return
  let { gone, missing }: Settled = await new Response(entry.body).json()
  let left = new Set(gone)
  return {
    missing,
    stands: (version) => !left.has(mark(identity(version)).toString(16)),
  }
}
