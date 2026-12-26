import { sha256 } from '@yaks/graph/sha256'
import type { Bucket } from './object.ts'
import type { Versions } from './version.ts'
import { memoryMultipart, type Multipart } from './parts.ts'

/** A bucket in memory, and what a test reads and sets of it. */
export type MemoryBucket = {
  /** the binding a store is given */
  bucket: Bucket & Multipart & Versions
  /** each object's bytes, by key */
  held: Map<string, Uint8Array>
  /** when each object landed, which a retention sweep reads: set one to make
   * its object look old */
  at: Map<string, number>
  /** every `get`, in order, with the range it asked for */
  gets: { key: string; range?: { offset: number; length: number } }[]
}

let same = (a: Uint8Array, b: Uint8Array) =>
  a.length == b.length && a.every((byte, i) => byte == b[i])

let ticks = () => {
  let n = 0
  return () => ++n
}

/** A bucket in this process's memory that answers as R2 does: an object is
 * tagged by its bytes, and one put with `If-None-Match: *` or `If-Match` lands
 * only as that allows. `now`
 * is when an object lands, by default a tick after the one before. */
export let memoryBucket = (now: () => number = ticks()): MemoryBucket => {
  let held: MemoryBucket['held'] = new Map()
  let at: MemoryBucket['at'] = new Map()
  let gets: MemoryBucket['gets'] = []
  let tags = new WeakMap<
    Uint8Array,
    { bytes: Uint8Array<ArrayBuffer>; etag: string }
  >()
  // `held` is public and its bytes can change. Each read keeps one snapshot
  // for its body and tag, sharing the digest until those bytes change.
  let read = (key: string) => {
    let bytes = held.get(key)
    if (!bytes) return null
    let was = tags.get(bytes)
    if (was && same(bytes, was.bytes)) return was
    let snapshot = new Uint8Array(bytes)
    let next = { bytes: snapshot, etag: sha256(snapshot) }
    tags.set(bytes, next)
    return next
  }
  let put: Bucket['put'] = async (key, value, options) => {
    if (options?.onlyIf.get('if-none-match') == '*' && held.has(key)) {
      return null
    }
    let match = options?.onlyIf.get('if-match')
    if (match && match != `"${read(key)?.etag}"`) return null
    let bytes = value instanceof ReadableStream
      ? new Uint8Array(await new Response(value).arrayBuffer())
      : typeof value == 'string'
      ? new TextEncoder().encode(value)
      : value instanceof ArrayBuffer
      ? new Uint8Array(value).slice()
      : new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()
    held.set(key, bytes)
    at.set(key, now())
    return { key, size: bytes.length }
  }
  let landed = (key: string) => new Date(at.get(key) ?? 0)
  let bucket: MemoryBucket['bucket'] = {
    head: (key) => {
      let found = read(key)
      return Promise.resolve(
        found && {
          size: found.bytes.length,
          etag: found.etag,
          uploaded: landed(key),
        },
      )
    },
    get: (key, options) => {
      gets.push({ key, range: options?.range })
      let found = read(key)
      if (!found) return Promise.resolve(null)
      let from = options?.range.offset ?? 0
      let part = found.bytes.slice(
        from,
        options ? from + options.range.length : undefined,
      )
      return Promise.resolve({
        size: found.bytes.length,
        etag: found.etag,
        uploaded: landed(key),
        // The bytes alone: these doors pass no HTTP metadata.
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(part)
            controller.close()
          },
        }),
        arrayBuffer: () => Promise.resolve(part.buffer),
      })
    },
    put,
    // An upload in parts, held here until it is whole and then put.
    ...memoryMultipart(put),
    delete: (keys) => {
      for (let key of [keys].flat()) {
        held.delete(key)
        at.delete(key)
      }
      return Promise.resolve()
    },
    // Keys in order, a page at a time, as R2 lists them.
    list: ({ prefix, cursor, startAfter, limit = 1000 }) => {
      let past = cursor ?? startAfter
      let keys = [...held.keys()].filter((key) =>
        key.startsWith(prefix) && (past == null || key > past)
      ).sort()
      let page = keys.slice(0, limit)
      let truncated = keys.length > page.length
      return Promise.resolve({
        truncated,
        ...truncated ? { cursor: page.at(-1) } : {},
        objects: page.map((key) => ({
          key,
          size: held.get(key)!.length,
          uploaded: landed(key),
          get etag() {
            return read(key)!.etag
          },
        })),
      })
    },
  }
  return { bucket, held, at, gets }
}
