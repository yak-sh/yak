// A release's immutable index and the objects its files name.
import { type Objects, openedOf } from '@yaks/blob'
import { type Assets, IMPORTS, PACKAGES, plainAssets } from './fingerprint.ts'
import { ownAddress } from '@yaks/esbuild/hashed'
import { type Serving, serving } from './file-rules.ts'
import { BUILT, type Files } from './versions.ts'
import {
  decode,
  encode,
  type File,
  type Index,
  META,
  type ServingIndex,
} from './release-index.ts'
import { elapsed } from '@yaks/workerd/hops'
import { inFlight, sharing } from '@yaks/workerd/shared'

let utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
let textOf = (bytes: Uint8Array) => {
  try {
    return utf8.decode(bytes)
  } catch {
    return null
  }
}

type Named = Pick<File, 'key'> & Partial<File>

export let release = (key: string): string | undefined =>
  /^([^/]+)\/\.releases\/[^/]+\/[^/]+\//.exec(key)?.[0]

// A release's bytes never change, so neither does its index: an isolate keeps
// the ones it has read, per store, and the next reader of that release (the
// edit after a deploy, a rollback, a page's file) asks the bucket for its
// bytes alone. Each read of an index was a round trip in front of the bytes
// (T-123988). Kept up to HELD bytes of heap, the oldest let go first: an index
// carries texts (`packed`), and an app of a thousand files names them all.
// Parsed, an index takes HEAP times its encoded bytes (1.7 on 40 of
// yak-blobs' releases), and it is the heap the isolate's limit counts.
let HELD = 16 * 2 ** 20
let HEAP = 2
let heapOf = (bytes: Uint8Array) => HEAP * bytes.byteLength
type Held = Map<string, { index: Index; size: number }>
let held = new WeakMap<Objects, Held>()
let cache = (raw: Objects) => {
  let kept: Held = held.get(raw) ?? new Map()
  held.set(raw, kept)
  return kept
}
let trim = (all: Held) => {
  let total = 0
  for (let { size } of all.values()) total += size
  for (let [old, { size }] of all) {
    if (total <= HELD) break
    all.delete(old)
    total -= size
  }
}
// An index this isolate has just written is the one a read would find.
export let written = async (
  raw: Objects,
  source: string,
  index: Index,
): Promise<void> => {
  let bytes = encode(index)
  await raw.put(source + META, bytes)
  let all = cache(raw)
  all.set(`${source}/`, { index, size: heapOf(bytes) })
  trim(all)
}
// A read under way is shared within its request (@yaks/workerd/shared); what lands
// is kept as a value for every request after, unless `keep` is false: a
// reader passing through every release once (the daily sweep, written.ts
// `pruned`) would otherwise fill the cache with indexes nobody reads next and
// hold them for the isolate's life.
export let indexAt = (
  raw: Objects,
  prefix: string,
  read = raw.read,
  keep = true,
): Promise<Index | null> => {
  let all = cache(raw)
  let found = all.get(prefix)
  if (found) return Promise.resolve(found.index)
  return inFlight(all, prefix, () =>
    elapsed('index_wait', async () => {
      let bytes = await read(prefix.slice(0, -1) + META)
      let index = bytes ? decode(bytes) : null
      if (keep && bytes && index) {
        all.set(prefix, { index, size: heapOf(bytes) })
        trim(all)
      }
      return index
    }))
}

// A release's assets by served path. The platform's compiled packages are
// anyone's in every release, those made before that was said too.
export let assetsOf = (index: Index): Assets =>
  Object.fromEntries(
    Object.entries(index).flatMap(([key, { asset }]) =>
      asset
        ? [[
          asset.path,
          key.startsWith(PACKAGES)
            ? { ...asset, public: true as const }
            : asset,
        ]]
        : []
    ),
  )

// Older indexes still pin the original files. Their documents, stylesheets
// and scripts keep their release URLs, where relative references work.
let configOf = async (raw: Objects, index: Index): Promise<Serving> => {
  let config = index['wrangler.jsonc'] ?? index['wrangler.json']
  let text = config?.text ?? (config && textOf(await raw.get(config.key)))
  return text ? serving(text) : {}
}

let unrewritten = async (raw: Objects, index: Index): Promise<Assets> =>
  plainAssets(filesOf(index), await configOf(raw, index))

/** How a release serves its files: the wrangler config it was made with. */
export let servingIn = async (
  raw: Objects,
  source: string,
  read?: Objects['read'],
  carried?: ServingIndex,
): Promise<Serving> => {
  if (carried) return carried.config
  let index = await indexAt(raw, `${source}/`, read)
  return index ? configOf(raw, index) : {}
}

let assetsByIndex = new WeakMap<Index, Assets>()
export let assetsIn = async (
  raw: Objects,
  source: string,
  read?: Objects['read'],
  carried?: ServingIndex,
): Promise<Assets> => {
  let index = carried?.index ?? await indexAt(raw, `${source}/`, read)
  return index
    ? sharing(assetsByIndex, index, () => {
      let assets = assetsOf(index)
      return Object.keys(assets).length
        ? Promise.resolve(assets)
        : carried
        ? Promise.resolve(plainAssets(filesOf(index), carried.config))
        : unrewritten(raw, index)
    })
    : {}
}

/** A release's index: kept for the next reader, or with `keep: false` read
 * once and let go. */
export let atRelease = (
  raw: Objects,
  source: string,
  { keep = true, read = raw.read }: { keep?: boolean; read?: Objects['read'] } =
    {},
): Promise<Index | null> => indexAt(raw, `${source}/`, read, keep)

// What a release of modules serves at a script's own address, in the compiled
// page script's place: a file its index makes, that no object holds.
let ownFile = (files: Index, path: string): Named | null => {
  if (!path.startsWith(BUILT)) return null
  let source = path.slice(BUILT.length)
  let asset = Object.hasOwn(files, source) ? files[source].asset : undefined
  return asset?.module
    ? {
      key: '',
      sha: asset.original,
      text: ownAddress(source, asset.module, files[IMPORTS]?.asset),
    }
    : null
}

// The bucket's keys, with a key under a release read through that release's
// index: a path there names the bytes at their content address, and their
// text where the index carries it, so those bytes are never asked for.
export let releaseFiles = (
  blobs: Objects,
  indexRead?: Objects['read'],
  view?: (source: string) => ServingIndex | undefined,
): Objects => {
  let index = async (prefix: string) =>
    view?.(prefix.slice(0, -1))?.index ??
      await indexAt(blobs, prefix, indexRead)
  // The file a key names: the bucket's own key outside a release, and null
  // for a path its release does not hold.
  let named = async (key: string): Promise<Named | null> => {
    let prefix = release(key)
    if (!prefix) return { key }
    let files = await index(prefix)
    let path = key.slice(prefix.length)
    if (!files) return null
    return Object.hasOwn(files, path) ? files[path] : ownFile(files, path)
  }
  let versioned = <T extends { version: string }>(file: Named, found: T) =>
    file.sha ? { ...found, version: file.sha.slice(0, 24) } : found
  let carried = (file: Named) =>
    file.text == null ? null : new TextEncoder().encode(file.text)
  let read = async (key: string) => {
    let file = await named(key)
    return file && (carried(file) ?? blobs.read(file.key))
  }
  return {
    read,
    load: async (key) => {
      let file = await named(key)
      if (!file) return null
      let bytes = carried(file)
      let found = bytes ? { bytes, version: '' } : await blobs.load(file.key)
      return found && versioned(file, found)
    },
    open: async (key) => {
      let file = await named(key)
      if (!file) return null
      let bytes = carried(file)
      let object = bytes ? openedOf(bytes) : await blobs.open(file.key)
      return object && versioned(file, object)
    },
    get: async (key) => {
      let bytes = await read(key)
      if (!bytes) throw new Error(`no object at ${key}`)
      return bytes
    },
    has: async (key) => {
      let file = await named(key)
      return !!file && (file.text != null || await blobs.has(file.key))
    },
    put: (key, bytes) => blobs.put(key, bytes),
    swap: (key, bytes, version) => blobs.swap(key, bytes, version),
    publish: blobs.publish,
    delete: (key) => blobs.delete(key),
    list: async (prefix) => {
      let root = release(prefix)
      if (!root) return blobs.list(prefix)
      return Object.keys(await index(root) ?? {})
        .filter((path) => (root + path).startsWith(prefix))
        .map((path) => root + path).sort()
    },
    uploaded: (prefix, keep) => blobs.uploaded(prefix, keep),
  }
}

/** The files a release index names, path to sha. */
export let filesOf = (index: Index): Files =>
  Object.fromEntries(
    Object.entries(index).map(([path, file]) => [path, file.sha]),
  )
