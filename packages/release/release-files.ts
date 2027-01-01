// A release names immutable bytes already stored: its index maps each path to
// the bytes' content address (@yaks/platform/versions `addressed`), and a deploy writes
// that index, beside what its compile made, before the app row selects it.
import type { Space } from '@yaks/platform/directory-types'
import type { App } from '@yaks/platform/directory-types'
import {
  gathered,
  type Objects,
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
} from '@yaks/platform/fingerprint'
import { JOINED, joinedSheets } from '@yaks/platform/joined-sheets'
import { type Hashed, ownAddress } from '@yaks/esbuild/hashed'
import { rootOf, script, type Serving } from '@yaks/platform/file-rules'
import {
  buildOf,
  type Drafting,
  linkFor,
  RECORD as PREVIEW_RECORD,
  starting,
  stateOf,
} from './preview.ts'
import { addressed, BUILT, type Files, own, SHA } from '@yaks/platform/versions'
import {
  assetsIn,
  assetsOf,
  atRelease,
  filesOf,
  indexAt,
  release,
  releaseFiles,
  written,
} from '@yaks/platform/release-objects'
export {
  assetsIn,
  atRelease,
  filesOf,
  releaseFiles,
  servingIn,
} from '@yaks/platform/release-objects'
import {
  checkedIndex,
  conflictLine,
  type File,
  type Index,
  type ServingIndex,
} from '@yaks/platform/release-index'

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
// (@yaks/serving/release-file): not the compile's own records, nor a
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
  // Each sheet joined with what it imports, a file no address but its bytes'
  // serves; those of the release these files came from go first.
  for (let path of Object.keys(files)) {
    if (path.startsWith(BUILT + JOINED)) delete files[path]
  }
  let joined = await joinedSheets(assets, read, write, prior)
  for (let [path, { sha }] of Object.entries(joined)) files[BUILT + path] = sha
  Object.assign(assets, joined)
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
    let key = path == IMPORTS ? path : Object.hasOwn(joined, path) ||
        path.startsWith('__packages/') && Object.hasOwn(files, BUILT + path)
      ? BUILT + path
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
    swap: async (key, bytes, version) => {
      let sha = named(key)
      if (sha === undefined) return raw.swap(key, bytes, version)
      if ((sha?.slice(0, 24) ?? null) != version) return false
      await put(key.slice(at.length), bytes)
      return true
    },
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

// `raw` whose whole files at content addresses are written behind the work that
// makes them, side by side: each put answers at once, a read of one still on
// its way waits for it, and `landed` answers once every one is stored, or
// throws what stopped one. After that a put is waited on as any other.
let writingBehind = (raw: Objects) => {
  let going = new Map<string, Promise<unknown>>()
  let done = false
  let after = <T>(key: string, work: () => Promise<T>): Promise<T> => {
    let writing = going.get(key)
    return writing ? writing.then(work) : work()
  }
  let objects: Objects = {
    ...raw,
    read: (key) => after(key, () => raw.read(key)),
    load: (key) => after(key, () => raw.load(key)),
    open: (key) => after(key, () => raw.open(key)),
    get: (key) => after(key, () => raw.get(key)),
    has: (key) => after(key, () => raw.has(key)),
    put: (key, bytes) => {
      if (done || !key.startsWith(SHA) || !(bytes instanceof Uint8Array)) {
        return raw.put(key, bytes)
      }
      if (!going.has(key)) {
        let writing = raw.put(key, bytes)
        writing.catch(() => {})
        going.set(key, writing)
      }
      return Promise.resolve()
    },
  }
  let landed = async () => {
    done = true
    await Promise.all(going.values())
  }
  return { objects, landed }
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
 * state's own rewritten files are never taken as already stored. `behind`
 * stores what the compile makes beside the work that follows it, all of it
 * before the index: for a preview, whose files nothing else reads until then. A
 * release's commit reads its files from the bucket beside `finish`.
 */
export let staged = (
  raw: Objects,
  from: Files,
  prefix: string,
  incoming?: ReadonlyMap<string, Uint8Array<ArrayBuffer>>,
  built: Index | null = null,
  released: Index | null = null,
  behind = false,
): Staged => {
  // Bytes at a content address never change, so every reader of this release
  // (its references, its modules, its compile and its index) shares one read
  // of each: read four times over, a release of 150 new scripts queued 600
  // reads behind a Worker's six connections. A push's bytes are in hand.
  let writes = behind ? writingBehind(raw) : null
  let reader = readOnce(writes?.objects ?? raw, (key) => key.startsWith(SHA), {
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
    // The index names only bytes that are stored.
    await writes?.landed()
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
  toolkit: string,
): Promise<{ files: Files; built: Index | null }> => {
  let source = stateOf(space.store, app.eid, linkFor(app, of), drafted)
  let built = await atRelease(raw, buildOf(source, toolkit)) ??
    await atRelease(raw, source)
  return { files: starting(files, built && filesOf(built), drafted), built }
}
