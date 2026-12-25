import { type Asset, type Assets, PACKAGES } from '@yaks/esbuild/built'
export {
  type Asset,
  type Assets,
  IMPORTS,
  type Pack,
  PACKAGES,
  type Packing,
} from '@yaks/esbuild/built'
import { mimeOf } from '@yaks/blob'
import { parse } from 'es-module-lexer/js'
import { cssUrls } from './css-urls.ts'
import {
  decoded,
  inside,
  rootOf,
  script,
  type Serving,
  serving,
  WORKER,
} from './file-rules.ts'
import { BUILT, type Files } from './versions.ts'

export let encoded = (path: string): string =>
  path.split('/').map(encodeURIComponent).join('/')

let scripts = /^(?:text|application)\/javascript\b/
export let moduleAsset = (asset: Asset): boolean => scripts.test(asset.type)

/// publicPath({ assets: { public: ['room.ts', 'theme/'] } }, 'room.ts') -> true
/// publicPath({ assets: { public: ['room.ts', 'theme/'] } }, 'theme/kit.css') -> true
/// publicPath({ assets: { public: ['room.ts'] } }, 'owner.ts') -> false
/// publicPath({ assets: { public: ['api/'] } }, 'api/x.js') -> false
/// publicPath({ main: 'w.js', assets: { public: ['w.js'] } }, 'w.js') -> false
/** Whether the release's config gives the file at served `path` (below its
 * serving folder) to everyone (wrangler's `assets.public`): never the worker
 * or the app's API, whatever the list says. */
export let publicPath = (config: Serving, path: string): boolean =>
  path != (config.main ?? WORKER) && !path.startsWith('api/') &&
  !!config.assets?.public?.some((entry) =>
    entry.endsWith('/') ? path.startsWith(entry) : path == entry
  )

// The serving folder and compiled output use the same paths as the files
// door. The configured worker and the platform's private files stay inside.
export let browserFiles = (
  files: Files,
  config: Serving,
  modules: Record<string, string> = {},
): Map<string, Asset> => {
  let root = rootOf('', config).slice(1)
  let folder = root ? root + '/' : ''
  let keys = new Map<string, Asset>()
  for (let [key, sha] of Object.entries(files)) {
    let resource = key.startsWith(PACKAGES)
    let path = resource ? key.slice(BUILT.length) : key.slice(folder.length)
    // At a package's path the compiler's file is served, never the app's.
    let shadowed = !resource && (BUILT + path).startsWith(PACKAGES) &&
      Object.hasOwn(files, BUILT + path)
    if (
      !resource && (!key.startsWith(folder) || key.startsWith(BUILT)) ||
      shadowed || key == (config.main ?? WORKER) || inside('/' + path) ||
      path.startsWith('api/') || decoded('/' + encoded(path)) == null
    ) continue
    let module = !resource && script.test(path) ? modules[key] : undefined
    let built = !resource && script.test(path) && files[BUILT + key]
    let type = mimeOf(built || module ? 'compiled.js' : path)
    if (type.startsWith('text/html')) continue
    let original = built || sha
    let open = publicPath(config, path)
    keys.set(path, {
      sha: original,
      original,
      type,
      ...open ? { public: true } : {},
      ...module ? { module } : {},
    })
  }
  return keys
}

let rewritten = (asset: Asset): boolean =>
  asset.type.startsWith('text/css') || moduleAsset(asset) && !asset.module

/** Files whose stored content address also names the browser's bytes. */
export let plainAssets = (files: Files, config: Serving): Assets =>
  Object.fromEntries(
    [...browserFiles(files, config)].filter(([, asset]) => !rewritten(asset)),
  )

// References in a fingerprinted file work at any mount, including a
// sandbox's token. Climb to the common assets directory to name a sibling.
let up = (path: string) => '../'.repeat(path.split('/').length)
let origin = 'https://app.invalid'

let local = (ref: string, path: string) => {
  if (!ref || /^(?:#|\/\/|[a-z][a-z0-9+.-]*:)/i.test(ref)) return null
  let url = URL.parse(ref, origin + '/' + encoded(path))
  if (!url || url.origin != origin) return null
  let name = decoded(url.pathname)?.slice(1)
  return name == null ? null : { name, url }
}

type Link = { from: number; to: number; ref: string; literal: boolean }
let links = (code: string): Link[] | null => {
  let imports
  try {
    imports = parse(code)[0]
  } catch {
    return null
  }
  // Runtime URL resolution uses the release's original directory tree.
  if (imports.some(({ d, n }) => d == -2 || d >= 0 && n == null)) return null
  return imports.flatMap(({ s, e, n, d }) =>
    n && /^\.{0,2}\//.test(n)
      ? [{ from: s, to: e, ref: n, literal: d >= 0 }]
      : []
  )
}

let scriptUrls = (code: string, refs: Link[], move: (ref: string) => string) =>
  refs.reduceRight((body, { from, to, ref, literal }) => {
    let next = move(ref)
    if (next == ref) return body
    let quoted = JSON.stringify(next)
    let specifier = quoted.slice(1, -1)
    if (code[from - 1] == "'") specifier = specifier.replaceAll("'", "\\'")
    return body.slice(0, from) + (literal ? quoted : specifier) +
      body.slice(to)
  }, code)

/** Name the browser's files bottom-up. Only CSS and JS need to be read.
 * Cycles and scripts that resolve paths at runtime keep the release tree.
 * A script `modules` names, by its path from the app's root, is that
 * compiled module, its imports as written, and is not read. */
// How many reads go ahead of the walk: as many as a Worker keeps open at once.
let AHEAD = 6

export let fingerprints = async (
  files: Files,
  config: Serving,
  read: (sha: string) => Promise<string | null>,
  write: (text: string) => Promise<string>,
  previous: Assets = {},
  modules: Record<string, string> = {},
): Promise<Assets> => {
  let candidates = browserFiles(files, config, modules)
  let unchanged = (path: string, file: Asset) => {
    let prior = Object.hasOwn(previous, path) ? previous[path] : undefined
    return prior?.original == file.original && prior.type == file.type
      ? prior
      : undefined
  }
  // Each stylesheet and module is read for what it links, in the order the
  // walk below asks for them, a few ahead of it: read one after another,
  // each was a trip to the bucket in turn on every release (T-3600).
  let order = [
    ...new Set(
      [...candidates].filter(([path, file]) =>
        rewritten(file) && !unchanged(path, file)?.links
      ).map(([, file]) => file.sha),
    ),
  ]
  let ahead = new Map<string, Promise<string | null>>()
  let taken = new Set<string>()
  let next = 0
  let fill = () => {
    for (; next < order.length && ahead.size < AHEAD; next++) {
      let sha = order[next]
      if (taken.has(sha)) continue
      let reading = read(sha)
      reading.catch(() => {})
      ahead.set(sha, reading)
    }
  }
  let sourceOf = (sha: string) => {
    let held = ahead.get(sha)
    ahead.delete(sha)
    taken.add(sha)
    fill()
    return held ?? read(sha)
  }
  fill()
  let settled = new Map<string, Asset | null>()
  let pending = new Set<string>()
  let follow = async (path: string): Promise<Asset | null> => {
    if (settled.has(path)) return settled.get(path)!
    let file = candidates.get(path)!
    if (pending.has(path)) return null
    pending.add(path)
    let result = await fingerprint(file, path, follow)
    pending.delete(path)
    settled.set(path, result)
    return result
  }
  let fingerprint = async (
    file: Asset,
    path: string,
    follow: (path: string) => Promise<Asset | null>,
  ): Promise<Asset | null> => {
    let css = file.type.startsWith('text/css')
    if (!rewritten(file)) return file
    let prior = unchanged(path, file)
    let linksStillMatch = async (paths: string[]) => {
      for (let name of paths) {
        let before = Object.hasOwn(previous, name) ? previous[name] : undefined
        if (!candidates.has(name)) {
          if (before) return false
        } else {
          let after = await follow(name)
          if (!after || after.sha != before?.sha) return false
        }
      }
      return true
    }
    if (prior?.links && await linksStillMatch(prior.links)) {
      return { ...file, sha: prior.sha, links: prior.links }
    }
    let source = await sourceOf(file.sha)
    if (source == null) return null
    let refs = css ? [] : links(source)
    if (refs == null) return null
    let rewrite = (move: (ref: string) => string) =>
      css ? cssUrls(source, move) : scriptUrls(source, refs, move)
    let found = new Map<string, ReturnType<typeof local>>()
    rewrite((ref) => {
      found.set(ref, local(ref, path))
      return ref
    })
    let moved = new Map<string, string>()
    let depends = new Set<string>()
    for (let [ref, match] of found) {
      if (!match) continue
      let { name, url } = match
      depends.add(name)
      let tail = url.search + url.hash
      if (candidates.has(name)) {
        let dep = await follow(name)
        if (!dep) return null
        moved.set(ref, up(path) + dep.sha + url.pathname + tail)
      } else if (!ref.startsWith('/')) {
        moved.set(ref, up(path) + '../..' + url.pathname + tail)
      }
    }
    let text = rewrite((ref) => moved.get(ref) ?? ref)
    return {
      ...file,
      sha: text == source ? file.sha : await write(text),
      links: [...depends],
    }
  }
  for (let path of candidates.keys()) await follow(path)
  return Object.fromEntries(
    [...settled].flatMap(([path, asset]) => asset ? [[path, asset]] : []),
  )
}

// A release's wrangler config, and the folder it serves, as a prefix of its
// source's paths.
let configured = async (read: (path: string) => Promise<string | null>) => {
  let config = serving(
    await read('wrangler.jsonc') ?? await read('wrangler.json') ?? '',
  )
  let root = rootOf('', config).slice(1)
  return { config, folder: root ? root + '/' : '' }
}

/** The HTML files a release serves, by their paths in its source
 * (@yaks/esbuild/hashed `Modules.pages`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let files = { 'wrangler.jsonc': 'w', 'www/index.html': 'a', 'old.html': 'b' }
 * let text = '{"assets": {"directory": "www"}}'
 * let read = (path: string) =>
 *   Promise.resolve(path == 'wrangler.jsonc' ? text : null)
 * assertEquals(await pages(files, read), ['www/index.html'])
 * ```
 */
export let pages = async (
  files: Files,
  read: (path: string) => Promise<string | null>,
): Promise<string[]> => {
  let { folder } = await configured(read)
  return Object.keys(files).filter((path) =>
    /\.html?$/i.test(path) && path.startsWith(folder) &&
    !path.startsWith(BUILT) && !path.startsWith('node_modules/')
  )
}

/** The paths of a release's source that anyone may load, as its wrangler
 * config's `assets.public` says: what a compile shares as modules of their
 * values (@yaks/esbuild/hashed `Modules.published`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let files = { 'wrangler.jsonc': 'w', 'a.css': 'a', 'b.txt': 'b' }
 * let text = '{"assets": {"public": ["a.css"]}}'
 * let read = (path: string) =>
 *   Promise.resolve(path == 'wrangler.jsonc' ? text : null)
 * assertEquals(await published(files, read), new Set(['a.css']))
 * ```
 */
export let published = async (
  files: Files,
  read: (path: string) => Promise<string | null>,
): Promise<ReadonlySet<string>> => {
  let { config, folder } = await configured(read)
  return new Set([...browserFiles(files, config)].flatMap(([path, asset]) => {
    let source = folder + path
    return asset.public && files[source] == asset.original ? [source] : []
  }))
}
