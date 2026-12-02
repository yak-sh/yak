import {
  fromChunks,
  gathered,
  ObjectChanged,
  type Objects as Bucket,
} from '@yaks/blob'
import { system, turns } from '@yaks/fp'
import {
  type Catalog,
  type History,
  type Objects,
  reachable,
} from './objects.ts'
import { concat } from './oid.ts'

let encode = new TextEncoder()
let decode = new TextDecoder()
let HEADER = 44 // SHA-1 hex followed by the index length as a uint32.
let INDEX_LIMIT = 8 * 1024 * 1024
let PACK_HEADER = 12
let PACK_TRAILER = 20

// A pack build holds a few of its multipart pieces (@yaks/blob `publishing`)
// beside its catalog: tens of MB. A process builds one pack at a time,
// whatever repository it is for, so refreshes started together (a deploy's
// start-up drain of every space's owed refresh) never add up past an
// isolate's memory. A build that runs longer than HOLD gives up its turn.
let HOLD = 5 * 60_000
let turn = turns(system, 1_000, HOLD)
let alone = async <T>(build: () => Promise<T>): Promise<T> => {
  let mine = turn()
  try {
    await mine.ready
    return await build()
  } finally {
    mine.end()
  }
}

let opened = async (bucket: Bucket, key: string) => {
  let object = await bucket.open(key)
  if (!object) return null
  let range = (from: number, to: number) => object.read({ from, to })
  let bytes = async (from: number, to: number) =>
    gathered({ stream: await range(from, to) })
  let header = await bytes(0, HEADER - 1)
  let tip = decode.decode(header.subarray(0, 40))
  let length = new DataView(header.buffer).getUint32(40)
  let start = HEADER + length
  if (
    !/^[0-9a-f]{40}$/.test(tip) || !length || length > INDEX_LIMIT ||
    object.size < start + PACK_HEADER + PACK_TRAILER
  ) throw new Error('git: invalid stored pack header')
  return {
    tip,
    catalog: async (): Promise<Catalog> =>
      new Map(JSON.parse(decode.decode(await bytes(HEADER, start - 1)))),
    pack: () => range(start, object.size - 1),
    entries: () => range(start + PACK_HEADER, object.size - PACK_TRAILER - 1),
  }
}

async function* withIndex(
  tip: string,
  index: Uint8Array,
  data: ReadableStream<Uint8Array>,
) {
  let header = new Uint8Array(HEADER)
  header.set(encode.encode(tip))
  new DataView(header.buffer).setUint32(40, index.length)
  yield concat([header, index])
  yield* data
}

class RefMoved extends Error {}

// `alone` keeps one process from racing itself, but another process (a
// clone's Worker, another store's alarm) can publish the pack while this one
// reads it. Its read then holds a stale version: begin the step again, which
// reads the newer pack, most often finding it already made for the tip.
let AGAIN = 3
let anew = async <T>(step: () => Promise<T>): Promise<T> => {
  for (let i = 1;; i++) {
    try {
      return await step()
    } catch (error) {
      if (!(error instanceof ObjectChanged) || i >= AGAIN) throw error
    }
  }
}

export type StoredPacks = {
  refresh: (tip: string) => Promise<void>
  /** Drop the stored pack, and rebuild it for `tip` while the ref is there. */
  repack: (tip: string | null) => Promise<void>
  objects: (failed?: (error: unknown) => void) => Objects
}

/**
 * One replaceable pack and reachability index for a repository's main ref.
 * The two share an object so every range comes from the same publication.
 */
export let storedPacks = (
  from: History,
  bucket: Bucket,
  key: string,
  current: () => Promise<string | null>,
): StoredPacks => {
  let saved = () => opened(bucket, key)
  let make = async (
    tip: string,
    prior: Awaited<ReturnType<typeof saved>>,
  ) => {
    let before = await prior?.catalog()
    let links = await from.catalog(tip, before)
    let index = encode.encode(JSON.stringify([...links]))
    if (index.length > INDEX_LIMIT) return
    let reuse =
      prior && before && [...before.keys()].every((oid) => links.has(oid))
        ? { count: before.size, entries: await prior.entries() }
        : undefined
    let missing = [...links.keys()].filter((oid) => !reuse || !before!.has(oid))
    let sent = {
      stream: fromChunks(
        withIndex(tip, index, from.packObjects(missing, reuse)),
      ),
    }
    let check = async () => {
      if (await current() != tip) throw new RefMoved()
    }
    try {
      if (bucket.publish) await bucket.publish(key, sent, check)
      else {
        await check()
        await bucket.put(key, sent)
      }
    } catch (error) {
      if (!(error instanceof RefMoved)) throw error
      return
    }
    // Completing an upload can race a ref change after its publication
    // check. Remove that upload if it is still the one under this key.
    if (await current() != tip && (await saved())?.tip == tip) {
      await bucket.delete(key)
    }
  }

  // Read in its turn, so a refresh that waited behind another for the same
  // tip finds the pack made and makes no second one.
  let refresh = (tip: string) =>
    alone(() =>
      anew(async () => {
        if (await current() != tip) return
        let prior = await saved()
        if (prior?.tip != tip) await make(tip, prior)
      })
    )

  return {
    refresh,
    // Drop the stored pack, whatever tip it was made for, and make it again
    // while `tip` is still the ref's: a moved ref builds its own when asked.
    repack: (tip: string | null) =>
      alone(async () => {
        await bucket.delete(key)
        if (tip && await current() == tip) await make(tip, null)
      }),
    objects: (failed?: (error: unknown) => void): Objects => ({
      ...from,
      pack: async (wants, haves = []) => {
        let [tip] = wants
        let stored = wants.length == 1 && tip == await current()
          ? await anew(async () => {
            let prior = await saved()
            if (haves.length) {
              if (!prior) return null
              let links = prior.tip == tip
                ? await prior.catalog()
                : await from.catalog(tip, await prior.catalog())
              if (!haves.every((oid) => links.has(oid))) return null
              let held = reachable(links, haves)
              return from.packObjects(
                [...links.keys()].filter((oid) => !held.has(oid)),
              )
            }
            if (prior?.tip == tip) return await prior.pack()
            await refresh(tip)
            let now = await saved()
            return now?.tip == tip ? await now.pack() : null
          }).catch((error) => void failed?.(error))
          : null
        return stored ?? from.pack(wants, haves)
      },
    }),
  }
}
