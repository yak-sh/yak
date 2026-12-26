// Texts that left the blob table for packs (./pack.ts), and the read that still
// finds them. A pack is an object in the host's byte store; ./packed.ts keeps
// which pack holds which text.
//
// Hosts that can register SQLite functions use the same reader for live text,
// while trash, history and undo can also ask for a packed value directly.

import type { ArchivedText, Driver } from '@yaks/sql'
import { sha256 } from '@yaks/graph/sha256'
import { pack, unpack } from './pack.ts'
import { objectOf, repointed, stalePack } from './packed.ts'
import type { Blobs } from './store.ts'
import { PACKED_TEXT } from './sqlite.ts'
import type { Scalars } from '@yaks/sql/engine'

export * from './packed.ts'

/** A read of the byte store that answers at once. */
export type ReadObject = (object: string) => Uint8Array | undefined

// How many opened packs a reader holds: a page of trash or history mostly
// reads neighbours, which were packed together.
let HELD = 4

/** The text a pack's object holds under a key. A pack or a key that is not
 * there throws, so text that was lost never reads as text that was empty. */
export let unpacking = (
  read: ReadObject,
): (object: string, key: string) => string => {
  let held = new Map<string, Map<string, string>>()
  let opened = (object: string) => {
    let texts = held.get(object)
    if (!texts) {
      let bytes = read(object)
      if (!bytes) throw new Error(`the pack ${object} is missing`)
      texts = unpack(bytes)
    }
    held.delete(object)
    held.set(object, texts)
    if (held.size > HELD) held.delete(held.keys().next().value!)
    return texts
  }
  return (object, key) => {
    let text = opened(object).get(key)
    if (text == null) throw new Error(`the pack ${object} holds no ${key}`)
    return text
  }
}

/** The text packed under an address, or undefined where none is: the archive a
 * store is opened with (@yaks/sql `ArchivedText`). */
export let packedText = (
  driver: Pick<Driver, 'query'>,
  read: ReadObject,
): ArchivedText => {
  let text = unpacking(read)
  return (sha) => {
    let object = objectOf(driver, sha)
    return object && text(object, sha)
  }
}

/** Register on the very connection looking up the pack index, so a trigger
 * or a snapshot reads the index in its own transaction. */
export let packedScalar = (
  db: Pick<Driver, 'query'> & { scalar?: Scalars },
  read: ReadObject,
): boolean => {
  if (!db.scalar) return false
  let kept = packedText(db, read)
  db.scalar(
    PACKED_TEXT,
    (sha) => typeof sha == 'string' ? kept(sha) ?? null : null,
  )
  return true
}

/** Put these texts in a pack and read it back. Answers the pack's address once
 * the store holds every text exactly. */
export let storePack = async (
  store: Blobs,
  held: Map<string, string>,
): Promise<string> => {
  let bytes = pack(held)
  let object = sha256(bytes)
  await store.put(object, bytes)
  let back = store.now?.(object)
  let read = back && unpack(back)
  if (
    !read || read.size != held.size ||
    [...held].some(([key, text]) => read.get(key) !== text)
  ) throw new Error(`the pack ${object} does not read back as written`)
  return object
}

/** Rewrite the first stale pack without the texts a purge unlisted, then
 * remove its old object. False when no pack is stale. */
export let repack = async (
  driver: Driver,
  store: Blobs,
  atomic: (body: () => void) => unknown = (body) => body(),
): Promise<boolean> => {
  let stale = stalePack(driver)
  if (!stale) return false
  let { id, object: old, shas } = stale
  let text = unpacking((object) => store.now?.(object))
  let object = shas.length
    ? await storePack(store, new Map(shas.map((s) => [s, text(old, s)])))
    : undefined
  await atomic(() => repointed(driver, id, shas, object))
  if (object != old) await store.remove?.(old)
  return true
}
