// The byte-store interface: where the bytes go. Three methods over one key —
// and the key is not the caller's to choose, it is the SHA-256 of the bytes
// themselves, which is what makes the store content-addressed: the same value
// written twice is one stored object, and a stored object can never be the
// wrong one for its key.
//
// Everything above this interface deals in bytes and hashes; nothing above it
// knows whether they landed in a table, a directory or a bucket. That is why a
// store is three functions and not a class: `sqliteBlobs`, `fileBlobs` and
// `objectBlobs` in this package are each a small object of this shape, and so
// is anything you write yourself.
//
// Every method may return a value or a promise, the same rule @yaks/graph's
// `Storage` follows: a table in the database you are already writing answers
// immediately and keeps `apply()` synchronous, while a bucket over the network
// answers with a promise and makes it asynchronous.

import { sha256 } from '@yaks/graph/sha256'
import type { Opened } from './object.ts'
import type { Body } from './props.ts'
import type { Staged, Streamed } from './stream.ts'

/**
 * A content-addressed byte store. `sha` is always the lowercase-hex SHA-256 of
 * the bytes — {@link address} computes it, and an implementation may take it on
 * trust rather than re-hashing.
 */
export type Blobs = {
  /** Writes share the graph's transaction and must roll back with its rows.
   * Other stores prepare their content before the graph takes its write lock. */
  transactional?: boolean
  /** The store holds any bytes exactly as it was given them, so keeping an
   * object is one `put`, neither asked about first nor read back
   * (./artifact.ts `keep`): a bucket, where each look is a round trip. A text
   * table is not: handed a PNG, it keeps something else. */
  exact?: boolean
  /** whether the store already holds an object under this hash */
  has: (sha: string) => boolean | Promise<boolean>
  /** the bytes stored under this hash, or `undefined` if there are none */
  get: (
    sha: string,
  ) => Uint8Array | undefined | Promise<Uint8Array | undefined>
  /** Stores that can answer at once, whatever `get` does, answer here: for a
   * read inside a synchronous one (./packs.ts). */
  now?: (sha: string) => Uint8Array | undefined
  /** Stores that can stream a requested span expose it here. */
  open?: (sha: string) => Promise<Opened | null>
  /** store these bytes under this hash; storing the same pair twice is a
   * no-op, because the second copy is the first one */
  put: (sha: string, bytes: Uint8Array) => void | Promise<void>
  /** Stores that take a stream without holding it land it here, hashed as it
   * passes and refused past `most`, for the caller to keep at its address or
   * drop (./stream.ts `stage`). */
  stage?: (sent: Streamed, most?: number) => Promise<Staged>
  /** Stream to a known address, making it visible only after `check` passes. */
  publish?: <T>(
    sha: string,
    sent: Streamed,
    check: () => Promise<T>,
  ) => Promise<T>
  /** Let go of these objects, keeping each one a row of `held` still names:
   * what an expired value leaves behind. A store that cannot tell which rows
   * name an object leaves this out and keeps everything. */
  drop?: (shas: string[], held: Body[]) => void | Promise<void>
  /** Whether an object that left this store for a pack is still in one
   * (./packs.ts). `has` says no of it, so a live write keeps its own copy;
   * `drop` lets go of both. */
  packed?: (sha: string) => boolean
  /** Remove one object nothing names any more. */
  remove?: (sha: string) => void | Promise<void>
}

let utf8 = new TextEncoder()
let text = new TextDecoder()

/**
 * The address of a string: the SHA-256 of its UTF-8 bytes, lowercase hex. This
 * is the value a content-addressed property holds in place of its text, and the
 * key the bytes are stored under.
 *
 * It reuses @yaks/graph's synchronous digest rather than `crypto.subtle`, whose
 * promise would make every write to a body property asynchronous — including
 * one over an embedded database that is otherwise synchronous end to end.
 */
export let address = (value: string): string => sha256(value)

/** A string as the bytes a store holds: its UTF-8 encoding. */
export let encode = (value: string): Uint8Array => utf8.encode(value)

/** Stored bytes read back as the string they encode. */
export let decode = (bytes: Uint8Array): string => text.decode(bytes)

/** A {@link Blobs} held in this process's memory, for exactly as long as it
 * runs: where a graph in memory keeps its bytes. */
export let memoryBlobs = (): Blobs => {
  let held = new Map<string, Uint8Array>()
  return {
    has: (sha) => held.has(sha),
    get: (sha) => held.get(sha),
    now: (sha) => held.get(sha),
    put: (sha, bytes) => void held.set(sha, bytes),
    remove: (sha) => void held.delete(sha),
  }
}
