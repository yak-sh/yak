// A pack: many texts, each under a key, compressed together as one object. Text
// nobody reads day to day leaves the database for one, and a read that names a
// key opens the pack to answer it. Texts that resemble each other compress
// several times better together than each alone.
//
// The form is gzip over lines, a JSON `[key, text]` to a line, so a pack can be
// read with `zcat` and nothing of ours. A pack is held whole while it is read,
// so its writer bounds it.

import { gunzipSync, gzipSync } from 'node:zlib'
import { decode, encode } from './store.ts'

/**
 * These texts as one pack.
 *
 * ```ts
 * import { pack, unpack } from '@yaks/blob/pack'
 * import { equal } from '@yaks/testing'
 *
 * let bytes = pack([['a', 'one\ntwo'], ['b', '']])
 * equal([...unpack(bytes)], [['a', 'one\ntwo'], ['b', '']])
 * ```
 */
export let pack = (texts: Iterable<[key: string, text: string]>): Uint8Array =>
  new Uint8Array(
    gzipSync(encode([...texts].map((t) => JSON.stringify(t)).join('\n'))),
  )

/** The texts a pack holds, by key. Bytes that are not a whole pack throw. */
export let unpack = (bytes: Uint8Array): Map<string, string> => {
  let lines = decode(new Uint8Array(gunzipSync(bytes)))
  return new Map(lines ? lines.split('\n').map((l) => JSON.parse(l)) : [])
}
