// A release names immutable bytes already stored: its index maps each path to
// the bytes' content address (@yaks/platform/versions `addressed`), and a deploy writes
// that index, beside what its compile made, before the app row selects it.
import type { Space } from './directory-types.ts'
import type { App } from './directory-types.ts'
import {
  gathered,
  type Objects,
  openedOf,
  prefixed,
  type Put,
  readOnce,
  stage,
} from '@yaks/blob'
import { lanes } from '@yaks/fp'
import { digest } from '@yaks/graph/sha256'
import {
  type Asset,
  type Assets,
  fingerprints,
  IMPORTS,
  PACKAGES,
  plainAssets,
} from './fingerprint.ts'
import { type Hashed, ownAddress } from './hashed.ts'
import { rootOf, script, type Serving, serving } from './files.ts'
import {
  type Drafting,
  linkFor,
  RECORD as PREVIEW_RECORD,
  starting,
  stateOf,
} from './preview.ts'
import { elapsed } from '@yaks/workerd/hops'
import { addressed, BUILT, type Files, own, SHA } from './versions.ts'
import {
  checkedIndex,
  conflictLine,
  decode,
  encode,
  type File,
  type Index,
  META,
  type ServingIndex,
} from './release-index.ts'
import { inFlight, sharing } from '@yaks/workerd/shared'

type Named = Pick<File, 'key'> & Partial<File>

let release = (key: string) =>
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
let written = async (raw: Objects, source: string, index: Index) => {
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
let indexAt = (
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

// What a release's index carries the text of: what a first view reads before
// any other file, its pages and the app's wrangler config (files.ts
// `configOf`), the front page first and then nearest the root, at most PACKS
// of them read and PACKED bytes kept. Only bytes that are UTF-8 are carried,
// so the text encodes back to them exactly. On 559 releases, every page and
// config of 99% of them came to under 27 KB.
let PACKED = 64 * 1024
let PACKS = 32
let FIRST = /(?:^|\/)[^/]+\.html?$|^wrangler\.jsonc?$|^copy\.json$/i
let utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
let encodeText = new TextEncoder()
let textOf = (bytes: Uint8Array) => {
  try {
    return utf8.decode(bytes)
  } catch {
    return null
  }
}
let ranked = (path: string) =>
  path == PREVIEW_RECORD ? [0, 0] as const : [
    path.split('/').length,
    /(?:^|\/)index\.html$/.test(path) ? 0 : 1,
  ] as const

/** The index with the text of the files a first view reads, as far as
 * PACKED goes: each is read once here, so a reader of the index has it. */
export let packed = async (
  raw: Objects,
  index: Index,
  previous: Index | null = null,
  texts: Record<string, string> = {},
): Promise<Index> => {
  let paths = Object.keys(index).filter((path) =>
    path == PREVIEW_RECORD || FIRST.test(path)
  )
    .sort((a, b) => {
      let [x, y] = [ranked(a), ranked(b)]
      return x[0] - y[0] || x[1] - y[1] || (a < b ? -1 : 1)
    })
    .slice(0, PACKS)
  let read = await Promise.all(paths.map((path) => {
    let prior = previous?.[path]
    let text = Object.hasOwn(texts, path)
      ? texts[path]
      : prior?.key == index[path].key
      ? prior.text
      : undefined
    return text == null ? raw.read(index[path].key) : encodeText.encode(text)
  }))
  let room = PACKED
  let out = { ...index }
  paths.forEach((path, i) => {
    let text = read[i] && read[i].byteLength <= room ? textOf(read[i]) : null
    if (text == null) return
    room -= read[i]!.byteLength
    out[path] = { ...index[path], text }
  })
  return out
}

/** The files a release names, path to sha, its index read once per isolate;
 * null where it has none: a source no deploy finished, or one an erasure
 * already swept. */
export let filesIn = async (
  raw: Objects,
  source: string,
  read?: Objects['read'],
  carried?: ServingIndex,
): Promise<Files | null> => {
  let index = carried?.index ?? await indexAt(raw, `${source}/`, read)
  return index && filesOf(index)
}

// A release's assets by served path. The platform's compiled packages are
// anyone's in every release, those made before that was said too.
let assetsOf = (index: Index): Assets =>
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

// This app's retained content addresses. The marker holds the media type so
// a caller cannot turn an arbitrary bucket hash into a served file.
export let assetKey = (root: string, path: string, sha: string): string =>
  `${root}.assets/${sha}/${path}`

/**
 * The assets of `previous`, the release leaving, that `assets` no longer
 * serves, kept under `root` (the app's releases, `releasesPrefix`) for the
 * pages already open on it: each a pointer naming that release, which
 * `keptAsset` reads. What both releases serve is still the live release's,
 * so a release writes only what changed, never a pointer per asset: one of
 * every image the app holds was a put each, nine seconds of an on-page Save
 * (T-3600).
 */
export let departed = async (
  raw: Objects,
  root: string,
  previous: string | null | undefined,
  assets: Assets,
): Promise<void> => {
  if (!previous || !release(previous + '/')) return
  let prior = await assetsIn(raw, previous)
  // A script's module is loaded by its own name (`moduleHref`), never here.
  let gone = Object.entries(prior).filter(([path, asset]) =>
    !asset.module && assets[path]?.sha != asset.sha
  )
  await lanes(16)(
    gone,
    async ([path, { public: _, links: _links, ...asset }]) => {
      await raw.put(
        assetKey(root, path, asset.sha),
        new TextEncoder().encode(
          JSON.stringify({ ...asset, source: previous }),
        ),
      )
    },
  )
}

export let keptAsset = async (
  raw: Objects,
  root: string,
  path: string,
  sha: string,
): Promise<(Asset & { source: string }) | null> => {
  let bytes = await raw.read(assetKey(root, path, sha))
  return bytes ? JSON.parse(utf8.decode(bytes)) : null
}

let TEXT = 4 * 1024 * 1024
let sourceText = async (raw: Objects, sha: string) => {
  let file = await raw.open(addressed(sha))
  if (!file) throw new Error(`Missing release bytes ${sha}`)
  if (file.size > TEXT) return null
  return textOf(await gathered({ size: file.size, stream: await file.read() }))
}

// A page script a compile kept, served at its source's own address
// (@yaks/platform/release-file): not the compile's own records, nor a
// package's files.
let builtScript = (path: string) =>
  path.startsWith(BUILT) && script.test(path) &&
  !/^(?:\.|__packages\/)/.test(path.slice(BUILT.length))

let withAssets = async (
  raw: Objects,
  files: Files,
  config: Serving,
  previous: Index | null,
  hashed?: Hashed,
) => {
  let prior = previous ? assetsOf(previous) : {}
  // Every file the release before named is stored, as is what it served, but
  // for what a script's own address serves (`ownFile`).
  let pinned = new Set([
    ...Object.values(previous ?? {}).map(({ sha }) => sha),
    ...Object.values(prior).flatMap(({ sha, module }) => module ? [] : [sha]),
  ])
  let scans = new Map<string, Promise<number | null>>()
  let read = async (sha: string) => {
    let text = await sourceText(raw, sha)
    if (text != null) scans.set(addressed(sha), conflictLine([text]))
    return text
  }
  let write = async (text: string) => {
    let bytes = new TextEncoder().encode(text)
    let sha = await digest(bytes)
    if (!pinned.has(sha)) await raw.put(addressed(sha), bytes)
    return sha
  }
  // A release of modules serves each script's own address as what it runs,
  // which `releaseFiles` makes from the index (`ownFile`): never a bundle an
  // older release compiled, which its files carry on until replaced.
  if (hashed) {
    for (let path of Object.keys(files)) {
      if (builtScript(path)) delete files[path]
    }
  }
  let assets = await fingerprints(
    files,
    config,
    read,
    write,
    prior,
    hashed?.modules,
  )
  // What the pages' maps name for bare specifiers, a file of the release's
  // own that no address serves.
  if (hashed) {
    let { imports, subpaths, basis, graph, later, linking, server, loose } =
      hashed
    let { batches, sheets, pinned } = hashed
    files[IMPORTS] = await write(
      JSON.stringify({
        imports,
        subpaths,
        basis,
        pinned,
        graph,
        later,
        linking,
        server,
        loose,
        batches,
        sheets,
      }),
    )
    assets[IMPORTS] = {
      sha: files[IMPORTS],
      original: files[IMPORTS],
      type: 'application/importmap+json',
      imports,
      subpaths,
      basis,
      ...pinned ? { pinned } : {},
      graph,
      ...later ? { later } : {},
      ...linking ? { linking } : {},
      ...server ? { server } : {},
      ...loose ? { loose } : {},
      ...batches ? { batches } : {},
      ...sheets && Object.keys(sheets).length ? { sheets } : {},
    }
  }
  let folder = rootOf('', config)
  let index: Index = Object.fromEntries(
    Object.entries(files).map((
      [path, sha],
    ) => [path, { key: addressed(sha), sha }]),
  )
  for (let [path, asset] of Object.entries(assets)) {
    let key = path == IMPORTS ||
        path.startsWith('__packages/') && Object.hasOwn(files, BUILT + path)
      ? path.startsWith('__packages/') ? BUILT + path : path
      : `${folder}/${path}`.slice(1)
    // A module's bytes at its own address are what its index makes of it, so
    // they name it to a cache or a worker handing them on.
    if (asset.module) {
      asset.sha = asset.original = await digest(
        new TextEncoder().encode(ownAddress(key, asset.module, hashed)),
      )
    }
    index[key].asset = { ...asset, path }
  }
  return { index, scans }
}

/** The files a release names, refused for one with no index. */
export let filesAt = async (raw: Objects, source: string): Promise<Files> => {
  let files = await filesIn(raw, source)
  if (!files) throw new Error(`release ${source} has no index`)
  return files
}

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

/**
 * One set of files read under `root`, each path resolved to the bytes its sha
 * names: a key under `root` is a path in `files`, and any other key is the
 * bucket's, read through release indexes as `releaseFiles` reads it. Nothing
 * under `root` is a key in the bucket, so a draft or a release in the making
 * is read without a listing and without a copy. Writes under `root` are the
 * caller's to say (`staged`); here they are refused.
 */
export let viewOf = (
  raw: Objects,
  root: string,
  files: Files,
  put: (path: string, bytes: Put) => Promise<void> = (path) =>
    Promise.reject(new Error(`${root}/${path} is read-only`)),
  drop: (path: string) => void = (path) => {
    throw new Error(`${root}/${path} is read-only`)
  },
): Objects => {
  let others = releaseFiles(raw)
  let at = `${root}/`
  // The sha a key names: undefined for a key outside the root, null for a
  // path the files do not hold.
  let named = (key: string) =>
    key.startsWith(at) ? files[key.slice(at.length)] ?? null : undefined
  let read = (key: string) => {
    let sha = named(key)
    return sha === undefined
      ? others.read(key)
      : sha
      ? raw.read(addressed(sha))
      : Promise.resolve(null)
  }
  return {
    read,
    load: async (key) => {
      let sha = named(key)
      if (sha === undefined) return others.load(key)
      let found = sha ? await raw.load(addressed(sha)) : null
      return found && { ...found, version: sha!.slice(0, 24) }
    },
    open: async (key) => {
      let sha = named(key)
      if (sha === undefined) return others.open(key)
      let found = sha ? await raw.open(addressed(sha)) : null
      return found && { ...found, version: sha!.slice(0, 24) }
    },
    get: async (key) => {
      let bytes = await read(key)
      if (!bytes) throw new Error(`no object at ${key}`)
      return bytes
    },
    has: (key) => {
      let sha = named(key)
      return sha === undefined ? others.has(key) : Promise.resolve(!!sha)
    },
    put: (key, bytes) =>
      key.startsWith(at)
        ? put(key.slice(at.length), bytes)
        : raw.put(key, bytes),
    delete: async (keys) => {
      let all = [keys].flat()
      let outside = all.filter((key) => !key.startsWith(at))
      if (outside.length) await raw.delete(outside)
      for (let key of all) if (key.startsWith(at)) drop(key.slice(at.length))
    },
    list: (prefix) =>
      prefix.startsWith(at) || at.startsWith(prefix)
        ? Promise.resolve(
          Object.keys(files).map((path) => at + path)
            .filter((key) => key.startsWith(prefix)).sort(),
        )
        : others.list(prefix),
    uploaded: (prefix, keep) => raw.uploaded(prefix, keep),
  }
}

// The entries of `index` whose bytes an earlier index already names, with
// what that one knows of them: their text, and that they were checked.
let alike = (index: Index, earlier: (Index | null)[]): Index => {
  let known = new Map<string, File>()
  for (let file of earlier.flatMap((one) => Object.values(one ?? {}))) {
    known.set(file.key, { ...known.get(file.key), ...file })
  }
  return Object.fromEntries(
    Object.entries(index).flatMap(([path, { key }]) =>
      known.has(key) ? [[path, known.get(key)!]] : []
    ),
  )
}

/** A release being staged: its files, what they are named by, and the act
 * that writes its index. */
export type Staged = {
  files: Objects
  manifest: () => Files
  finish: (
    config?: Serving,
    previous?: string | null,
    texts?: Record<string, string>,
    hashed?: Hashed,
    beforePublish?: (assets: Assets) => Promise<void>,
  ) => Promise<{ files: Files; index: Index | null }>
}

/**
 * A release in the making: the files `from` names, read under `prefix`, with
 * what its compile writes there pinned by their bytes and added, and what it
 * drops taken out. Nothing is read or copied to make it: every file it starts
 * with is a sha already stored. Only `finish` makes its index visible, with
 * the texts it carries read beside each other (`packed`), and the app row
 * selects it later still, in `record`. `built` is an index this one carries
 * files of (the draft's preview state, preview.ts `fromPreview`, or the state
 * a preview is built after): what it knows of the same bytes, their text and
 * their check, is not read again. `released` is a release whose fingerprints
 * are kept where no `previous` comes before (a preview's live release): only
 * a release's bytes outlive the sweep (written.ts `pruned`), so a preview
 * state's own rewritten files are never taken as already stored.
 */
export let staged = (
  raw: Objects,
  from: Files,
  prefix: string,
  incoming?: ReadonlyMap<string, Uint8Array<ArrayBuffer>>,
  built: Index | null = null,
  released: Index | null = null,
): Staged => {
  // Bytes at a content address never change, so every reader of this release
  // (its references, its modules, its compile and its index) shares one read
  // of each: read four times over, a release of 150 new scripts queued 600
  // reads behind a Worker's six connections. A push's bytes are in hand.
  let reader = readOnce(raw, (key) => key.startsWith(SHA), {
    seed: new Map(
      [...incoming ?? []].map(([sha, bytes]) => [addressed(sha), bytes]),
    ),
    version: (key) => key.slice(SHA.length),
  })
  let files: Files = { ...from }
  // A put at the content address is the whole write: bytes already there are
  // these bytes, so one call, never a look first, and none for bytes this
  // release already names, all of them stored. Bytes in hand are checked as
  // they are written, so the index never reads them back to check.
  let kept = new Set(Object.values(from))
  let scans = new Map<string, Promise<number | null>>()
  let view = viewOf(reader, prefix, files, async (path, bytes) => {
    let { sha, keep, drop } = await stage(prefixed(reader, SHA), bytes)
    try {
      if (!kept.has(sha)) await keep()
    } finally {
      await drop()
    }
    kept.add(sha)
    if (bytes instanceof Uint8Array) {
      scans.set(addressed(sha), conflictLine([new TextDecoder().decode(bytes)]))
    }
    files[path] = sha
  }, (path) => void delete files[path])
  let manifest = (): Files =>
    Object.fromEntries(
      own(Object.keys(files)).map((path) => [path, files[path]]),
    )
  let finish = async (
    config: Serving = {},
    previous?: string | null,
    texts?: Record<string, string>,
    hashed?: Hashed,
    // Work that needs the final asset names, but not a published index.
    beforePublish?: (assets: Assets) => Promise<void>,
  ): Promise<{ files: Files; index: Index | null }> => {
    let prior = previous ? await atRelease(raw, previous) : null
    let { index: candidate, scans: assetsScans } = await withAssets(
      reader,
      files,
      config,
      prior ?? released,
      hashed,
    )
    let seen = alike(candidate, [prior, built, released])
    let assets = assetsOf(candidate)
    let [index] = await Promise.all([
      packed(reader, candidate, seen, texts).then((index) =>
        checkedIndex(reader, index, seen, new Map([...scans, ...assetsScans]))
      ),
      beforePublish?.(assets),
    ])
    await Promise.all([
      written(raw, prefix, index),
      departed(
        raw,
        prefix.slice(0, prefix.lastIndexOf('/') + 1),
        previous,
        assets,
      ),
    ])
    return { files: manifest(), index }
  }
  return { files: view, manifest, finish }
}

/**
 * A release of a draft's files, starting from what the draft's preview built
 * of exactly those files: its compiled pages, worker and compile cache, and
 * the lock it compiled with where the release has the draft's manifest and
 * lock, named by the shas already stored, so the release's compile finds them
 * current and asks the compiler nothing. Where the preview has not finished
 * building these files, the release starts from `files` alone and compiles as
 * it would. `built` is the preview state's index, whose texts and checks of
 * the same bytes the release takes (`staged`).
 */
export let fromPreview = async (
  raw: Objects,
  space: Pick<Space, 'store'>,
  app: App,
  of: Drafting,
  drafted: Files,
  files: Files,
): Promise<{ files: Files; built: Index | null }> => {
  let built = await atRelease(
    raw,
    stateOf(space.store, app.eid, linkFor(app, of), drafted),
  )
  return { files: starting(files, built && filesOf(built), drafted), built }
}
