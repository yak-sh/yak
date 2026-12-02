import { fromChunks, gathered, type Objects as Bucket } from '@yaks/blob'
import {
  type Catalog,
  type History,
  type Objects,
  reachable,
} from './objects.ts'
import { concat } from './oid.ts'
import { pack } from './pack.ts'

let encode = new TextEncoder()
let decode = new TextDecoder()
let HEADER = 44 // SHA-1 hex followed by the index length as a uint32.
let INDEX_LIMIT = 8 * 1024 * 1024
let PACK_HEADER = 12
let PACK_TRAILER = 20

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
  let refresh = async (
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
        withIndex(tip, index, pack(links.size, from.read(missing), reuse)),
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

  return {
    async refresh(tip: string) {
      if (await current() != tip) return
      let prior = await saved()
      if (prior?.tip != tip) await refresh(tip, prior)
    },
    // Drop the stored pack, whatever tip it was made for, and make it again
    // while `tip` is still the ref's: a moved ref builds its own when asked.
    async repack(tip: string | null) {
      await bucket.delete(key)
      if (tip && await current() == tip) await refresh(tip, null)
    },
    objects: (failed?: (error: unknown) => void): Objects => ({
      ...from,
      pack: async (wants, haves = []) => {
        let [tip] = wants
        if (wants.length == 1 && tip == await current()) {
          try {
            let prior = await saved()
            if (haves.length) {
              if (prior) {
                let links = prior.tip == tip
                  ? await prior.catalog()
                  : await from.catalog(tip, await prior.catalog())
                if (haves.every((oid) => links.has(oid))) {
                  let held = reachable(links, haves)
                  let missing = [...links.keys()].filter((oid) =>
                    !held.has(oid)
                  )
                  return pack(missing.length, from.read(missing))
                }
              }
            } else if (prior?.tip == tip) return await prior.pack()
            else {
              await refresh(tip, prior)
              let now = await saved()
              if (now?.tip == tip) return await now.pack()
            }
          } catch (error) {
            failed?.(error)
          }
        }
        return from.pack(wants, haves)
      },
    }),
  }
}
