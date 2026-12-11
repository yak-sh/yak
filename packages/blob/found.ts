// Where the byte door finds a file's bytes: at their address in the store,
// or as a named span of an object several files share (a `Slice`), opened to
// be read as they stream, or held whole where the store holds them so.

import { type Opened, openedOf, sliceOf } from './object.ts'
import type { Blobs } from './store.ts'
import { HEAD } from './stream.ts'
import type { Read } from './upload.ts'

/** A named byte range in an object shared by several immutable files. */
export type Slice = {
  object: string
  offset: number
  size: number
  mime: string
}

/** Bytes a row names that are not where it says. */
export class MissingBlob extends Error {
  constructor(public sha: string, public mime: string | null | undefined) {
    super(`missing blob ${sha}`)
  }
}

/** The ways to a file's bytes in `store`, and the slices `slice` finds. */
export let found = (
  store: Blobs,
  read: Read,
  slice?: (read: Read, sha: string) => Promise<Slice | null>,
) => {
  // The file at `sha` as a span of another, and its type.
  let packed = async (sha: string) => {
    let at = await slice?.(read, sha)
    if (!at) return null
    let { object, offset, size, mime } = at
    let part = sliceOf(await store.open?.(object), offset, size, sha)
    if (!part) throw new MissingBlob(sha, mime)
    return { part, mime }
  }

  // The file at `sha`, to read as it streams.
  let opened = async (sha: string): Promise<Opened | null> => {
    if (!store.open) {
      let bytes = await store.get(sha)
      return bytes ? openedOf(bytes) : null
    }
    return await store.open(sha) ?? (await packed(sha))?.part ?? null
  }

  // Its first bytes, all a type is read off: only those are read from a
  // store that streams.
  let headOf = async (sha: string) => {
    let object = await opened(sha)
    if (!object) return null
    let to = Math.min(HEAD, object.size) - 1
    let bytes = to < 0 ? new Uint8Array() : new Uint8Array(
      await new Response(await object.read({ from: 0, to })).arrayBuffer(),
    )
    return { bytes, whole: object.size <= HEAD }
  }

  return { packed, opened, headOf }
}
