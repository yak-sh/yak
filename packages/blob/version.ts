// A bucket's objects as exact versions: listed a page at a time, and read only
// while the key still holds the version that was listed. A reader of a live
// bucket learns of a replacement or a delete, and never takes one version's
// bytes under another's name.
import { sleep } from '@yaks/fp'
import { type Bucket, patient, reading } from './object.ts'
export { ObjectChanged, ObjectGone } from './object.ts'

/** One object as a listing names it: `etag` moves whenever its bytes do. */
export type Version = {
  key: string
  size: number
  etag: string
  uploaded: Date
}

/** What reading versions takes of a bucket; Cloudflare's `R2Bucket` has it. */
export type Versions = Pick<Bucket, 'get'> & {
  list(options: Parameters<Bucket['list']>[0]): Promise<{
    objects: Version[]
    truncated: boolean
    cursor?: string
  }>
}

type Pause = (ms: number) => Promise<void>

/** One page of a listing, each version as it stood then, and where the next
 * page begins if there is one. */
export let versionPage = async (
  bucket: Pick<Versions, 'list'>,
  options: Parameters<Versions['list']>[0],
  pause: Pause = sleep,
): Promise<{ found: Version[]; next?: string }> => {
  let page = await patient(() => bucket.list(options), pause)
  return {
    found: page.objects.map(({ key, size, etag, uploaded }) => ({
      key,
      size,
      etag,
      uploaded,
    })),
    next: page.truncated ? page.cursor : undefined,
  }
}

/** Every object under `prefix` in key order, holding one page at a time. */
export let versions = async function* (
  bucket: Pick<Versions, 'list'>,
  prefix = '',
  pause: Pause = sleep,
): AsyncGenerator<Version> {
  let cursor: string | undefined
  do {
    let page = await versionPage(bucket, { prefix, cursor }, pause)
    yield* page.found
    cursor = page.next
  } while (cursor)
}

/** The version a key holds now, or null. */
export let standing = async (
  bucket: Pick<Versions, 'list'>,
  key: string,
  pause: Pause = sleep,
): Promise<Version | null> => {
  // A key sorts before every longer key it begins.
  let page = await patient(() => bucket.list({ prefix: key, limit: 1 }), pause)
  let found = page.objects[0]
  if (found?.key != key) return null
  let { size, etag, uploaded } = found
  return { key, size, etag, uploaded }
}

/** Stream exactly this version. Throws `ObjectChanged` once the key holds
 * another, `ObjectGone` once it holds none, and fails on a body that ends
 * short of its size. */
export let readVersion = async (
  bucket: Pick<Versions, 'get'>,
  version: Pick<Version, 'key' | 'size' | 'etag'>,
  pause: Pause = sleep,
): Promise<ReadableStream<Uint8Array>> => {
  let left = version.size
  let body = await reading(bucket, version.key, version, undefined, pause)
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, out) => {
        left -= chunk.length
        out.enqueue(chunk)
      },
      flush: () => {
        if (left) throw new Error(`object at ${version.key} was cut short`)
      },
    }),
  )
}
