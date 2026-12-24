import {
  fromChunks,
  gathered,
  ObjectChanged,
  type Objects as Bucket,
} from '@yaks/blob'
import { mint } from '@yaks/graph'
import {
  type Catalog,
  type History,
  type Objects,
  reachable,
} from './objects.ts'
import { pack } from './pack.ts'
import { packIndex } from './pack-index.ts'

let encode = new TextEncoder()
let decode = new TextDecoder()
let HEADER = 44
let INDEX_LIMIT = 8 * 1024 * 1024
let PACK_HEADER = 12
let PACK_TRAILER = 20

let legacyPack = async (bucket: Bucket, key: string) => {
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

// The head is the only mutable object. Everything it names is written first.
// Segments contain ordinary, non-delta Git pack entries and never change.
type Head = {
  tip: string
  generation: string
  segment: string
  index: string
  count: number
  added: number
  previousTip?: string
  legacyTip?: string
}
type Segment = { previous: string | null }

let anew = async <T>(step: () => Promise<T>): Promise<T> => {
  for (let i = 1;; i++) {
    try {
      return await step()
    } catch (error) {
      if (!(error instanceof ObjectChanged) || i >= 3) throw error
    }
  }
}

export type StoredPacks = {
  refresh: (tip: string) => Promise<void>
  /** Replace the stored pack by one built whole for where the ref now is, and
   * remove every older one; with no `tip`, remove them all. */
  repack: (tip: string | null) => Promise<void>
  /** Which of these objects the ref's history reaches, from the stored index.
   * Throws where no index describes the ref's tip, never answering less. */
  holds: (oids: string[]) => Promise<Set<string>>
  objects: (failed?: (error: unknown) => void) => Objects
}

/** A chain of immutable packs and a sharded reachability index for main.
 * Builds of one repository may overlap, in any process: each writes under names
 * of its own, and its head replaces only the head it was built on, so one that
 * lost looks again. */
export let storedPacks = (
  from: History,
  bucket: Bucket,
  key: string,
  current: () => Promise<string | null>,
): StoredPacks => {
  let headKey = key + '/head'
  let archive = key + '/archive/'
  let stood = async (): Promise<
    { head: Head | null; version: string | null }
  > => {
    let at = await bucket.load(headKey)
    return {
      head: at && JSON.parse(decode.decode(at.bytes)),
      version: at?.version ?? null,
    }
  }
  let saved = async () => (await stood()).head
  let legacy = () => legacyPack(bucket, key)
  let segment = async (prefix: string, id: string): Promise<Segment> =>
    JSON.parse(decode.decode(await bucket.get(prefix + id + '/segment')))

  let packed = async (prefix: string, id: string) => {
    let object = await bucket.open(prefix + id + '/pack')
    if (!object) throw new ObjectChanged(headKey)
    return object
  }

  async function* entries(
    held: Head,
    base: Awaited<ReturnType<typeof legacy>>,
  ) {
    let prefix = archive + held.generation + '/'
    let id: string | null = held.segment
    while (id) {
      let part = await segment(prefix, id)
      let object = await packed(prefix, id)
      if (object.size > PACK_HEADER + PACK_TRAILER) {
        yield* await object.read({
          from: PACK_HEADER,
          to: object.size - PACK_TRAILER - 1,
        })
      }
      id = part.previous
    }
    if (base) yield* await base.entries()
  }

  let linksAfter = async (
    tip: string,
    old: Head | null,
    catalog: ReturnType<typeof packIndex> | undefined,
    before: Catalog | undefined,
    priorTip: string | undefined,
  ) => {
    if (priorTip && from.additions) {
      let held = old && catalog
        ? catalog.membership(old.index)
        : (oids: string[]) =>
          Promise.resolve(new Set(oids.filter((oid) => before?.has(oid))))
      let { links, met } = await from.additions(tip, held)
      if (met.has(priorTip)) return { links, append: true }
      return { links: await from.catalog(tip), append: false }
    }
    before ??= old && catalog ? await catalog.catalog(old.index) : undefined
    let links = await from.catalog(tip, before)
    let append = !!before && [...before.keys()].every((oid) => links.has(oid))
    if (append && before) {
      for (let oid of before.keys()) links.delete(oid)
    }
    return { links, append }
  }

  // Whether the pack it built was published: not where the ref or the head
  // (`version`) moved meanwhile.
  let make = async (
    tip: string,
    old: Head | null,
    prior: Awaited<ReturnType<typeof legacy>>,
    version: string | null,
  ): Promise<boolean> => {
    let before = await prior?.catalog()
    let readIndex = old && packIndex(bucket, archive + old.generation + '/')
    let { links, append } = await linksAfter(
      tip,
      old,
      readIndex ?? undefined,
      before,
      old?.tip ?? prior?.tip,
    )
    let build = mint()
    let generation = append && old ? old.generation : build
    let prefix = archive + generation + '/'
    let index = generation == old?.generation && readIndex
      ? readIndex
      : packIndex(bucket, prefix)
    let inherited = append && before ? new Map([...before, ...links]) : links
    let written = await index.write(
      build,
      inherited,
      append ? old?.index : undefined,
    )
    await bucket.put(prefix + build + '/pack', {
      stream: from.packObjects([...links.keys()]),
    })
    let part: Segment = { previous: append ? old?.segment ?? null : null }
    await bucket.put(
      prefix + build + '/segment',
      encode.encode(JSON.stringify(part)),
    )

    let next: Head = {
      tip,
      generation,
      segment: build,
      index: written,
      count: links.size + (append ? old?.count ?? before?.size ?? 0 : 0),
      added: links.size,
      previousTip: append ? old?.tip ?? prior?.tip : undefined,
      legacyTip: append ? old?.legacyTip ?? prior?.tip : undefined,
    }
    // A write the bucket took but could not say so is refused the second time,
    // so a refusal is checked against the head that stands.
    let published = await current() == tip &&
      (await bucket.swap(
        headKey,
        encode.encode(JSON.stringify(next)),
        version,
      ) || (await saved())?.segment == build)
    if (!published) {
      await bucket.delete(await bucket.list(prefix + build + '/'))
    }
    return published
  }

  let refresh = (tip: string) =>
    anew(async () => {
      for (;;) {
        if (await current() != tip) return
        let { head: old, version } = await stood()
        let build = async () => {
          let prior = old?.legacyTip || !old ? await legacy() : null
          // An older Worker can still replace the legacy key during rollout.
          // Its replacement cannot be combined with an already published delta.
          if (old?.legacyTip && prior?.tip != old.legacyTip) {
            return await make(tip, null, null, version)
          }
          return (old?.tip ?? prior?.tip) == tip ||
            await make(tip, old, old ? null : prior, version)
        }
        let done = await build().catch(async (error) => {
          // A repack removes the packs this build was reading.
          if ((await stood()).version == version) throw error
          return false
        })
        if (done) return
      }
    })

  return {
    refresh,
    repack: async (tip) => {
      for (;;) {
        // Listed before the build: a build that starts on the new head is not
        // among these, and one that started before it cannot publish.
        let { version } = await stood()
        let old = await bucket.list(archive)
        let at = tip && await current()
        if (!at) return await bucket.delete([headKey, key, ...old])
        if (await make(at, null, null, version)) {
          return await bucket.delete([key, ...old])
        }
      }
    },
    holds: (oids) =>
      anew(async () => {
        let tip = await current()
        if (!tip || !oids.length) return new Set<string>()
        await refresh(tip)
        let old = await saved()
        if (old?.tip == tip) {
          return await packIndex(bucket, archive + old.generation + '/')
            .membership(old.index)(oids)
        }
        let prior = old ? null : await legacy()
        if (prior?.tip != tip) {
          throw new Error(`git: no stored index describes ${tip}`)
        }
        let links = await prior.catalog()
        return new Set(oids.filter((oid) => links.has(oid)))
      }),
    objects: (failed): Objects => ({
      ...from,
      pack: async (wants, haves = []) => {
        let [tip] = wants
        let stored = wants.length == 1 && tip == await current()
          ? await anew(async () => {
            let old = await saved()
            let prior = old ? null : await legacy()
            if (haves.length) {
              if (
                old?.tip == tip && haves.length == 1 &&
                haves[0] == old.previousTip
              ) {
                let prefix = archive + old.generation + '/'
                return (await packed(prefix, old.segment)).read()
              }
              let links = old
                ? await packIndex(
                  bucket,
                  archive + old.generation + '/',
                ).catalog(old.index)
                : await prior?.catalog()
              if (!links) return null
              if ((old?.tip ?? prior?.tip) != tip) {
                links = await from.catalog(tip, links)
              }
              if (!haves.every((oid) => links.has(oid))) return null
              let held = reachable(links, haves)
              return from.packObjects(
                [...links.keys()].filter((oid) => !held.has(oid)),
              )
            }
            if (prior?.tip == tip) return await prior.pack()
            let base = old?.legacyTip ? await legacy() : null
            if (
              old?.tip != tip || (old.legacyTip && base?.tip != old.legacyTip)
            ) {
              await refresh(tip)
              old = await saved()
              base = old?.legacyTip ? await legacy() : null
            }
            if (
              old?.tip != tip || (old.legacyTip && base?.tip != old.legacyTip)
            ) return null
            if (old.added == old.count) {
              let prefix = archive + old.generation + '/'
              return (await packed(prefix, old.segment)).read()
            }
            return pack(old.count, [], {
              count: old.count,
              entries: fromChunks(entries(old, base)),
            })
          }).catch((error) => void failed?.(error))
          : null
        return stored ?? from.pack(wants, haves)
      },
    }),
  }
}
