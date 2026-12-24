import { mimeOf } from '@yaks/blob'
import { parse } from 'es-module-lexer/js'
import { cssUrls } from './css-urls.ts'
import {
  decoded,
  inside,
  rootOf,
  script,
  type Serving,
  WORKER,
} from './file-rules.ts'
import { BUILT, type Files } from './versions.ts'

/** The bytes a browser receives at a served path, and the original file
 * bytes a private app's worker can authorize at that path. */
export type Asset = {
  sha: string
  original: string
  type: string
  public?: true
  /** Local paths consulted when rewriting a stylesheet or module. */
  links?: string[]
  /** The compiled module a script loads as (@yaks/esbuild/file), at its own
   * path, its imports as written: a script that has one is never
   * rewritten. */
  module?: string
  /** At `IMPORTS`: what a page's import map names for bare specifiers. */
  imports?: Record<string, string>
  /** At `IMPORTS`: the specifiers no package export names that the
   * release's modules import, each compiled alone. */
  subpaths?: string[]
  /** At `IMPORTS`: the packages and aliases the map was made of. */
  basis?: string
  /** At `IMPORTS`: its packages are another release's, as that one compiled
   * them (./hashed.ts `Hashed.pinned`), so a toolkit that moves on leaves
   * this release as it is. */
  pinned?: boolean
  /** At `IMPORTS`: what each module imports statically, which a page
   * preloads: each script by `./<path>`, each package module by address. */
  graph?: Record<string, string[]>
  /** At `IMPORTS`: what a module may load beside its static imports, by its
   * node as in `graph`, where it may load any: what it imports by
   * `import()`, an address from the origin's root, and `*`, anything, for a
   * computed specifier; a package's entry, every bare specifier its package
   * imports (@yaks/esbuild/file `scriptLater`, `packageLater`). A page's map
   * names what its scripts reach over both; a release from before it was
   * kept names everything. */
  later?: Record<string, string[]>
  /** At `IMPORTS`: how the release's module workers were linked
   * (@yaks/esbuild/link `Linking`), which the next release reads. */
  linking?: {
    workers: Record<string, string>
    starts: Record<string, string[]>
    specs: Record<string, string[]>
    linked: Record<string, string>
    starters?: Record<string, { compiled: string; named: string }>
  }
  /** At `IMPORTS`: where the modules its server source reached are kept
   * together (./hashed.ts `serverModules`), which the next release reads. */
  server?: string
  /** At `IMPORTS`: each module the release keeps in a batch, by name, and
   * that batch (./hashed.ts `Hashed.batches`), which a page names beside the
   * module it loads (@yaks/esbuild/file `moduleQuery`). */
  batches?: Record<string, string>
  /** At `IMPORTS`: each path the release's scripts import that names no
   * script but one a compile finds, with that script (./hashed.ts
   * `Hashed.loose`), which a page's map names at its module. */
  loose?: Record<string, string>
  /** At `IMPORTS`: each stylesheet a toolkit module links when it runs, by
   * its node as in `graph` (./hashed.ts `Hashed.sheets`), which a page whose
   * scripts reach it links in its head. */
  sheets?: Record<string, string[]>
  /** At `IMPORTS`, for one page: its modules packed (./hashed.ts
   * `packFor`), which its scripts load in place of their own modules. */
  pack?: Pack
}
export type Assets = Record<string, Asset>

/** A page's modules packed after its release went live (@yaks/esbuild/pack):
 * the file each of its scripts became, each file's compiled name, what each
 * imports statically, another file by `./<file>` or a bare specifier, and
 * what else each may load (`later`, as at `Asset.later`), which a pack from
 * before it was kept does not say. Every file is served at the app's root
 * with `?v=` naming it. */
export type Pack = {
  entries: Record<string, string>
  files: Record<string, string>
  links: Record<string, string[]>
  later?: Record<string, string[]>
}

/** A pack record: the pack, or why the page's modules are not packed, so no
 * page asks again. */
export type Packing = Pack | { refused: string }

/** Where a release's assets say what its pages' import maps name for bare
 * specifiers (`Asset.imports`): a release's own file, never served. */
export let IMPORTS = BUILT + 'imports.json'

export let encoded = (path: string) =>
  path.split('/').map(encodeURIComponent).join('/')

/** Where a release keeps the platform's compiled packages: the toolkit's
 * files (`__packages/@yaks/ui/Button.css`) and npm packages' modules. They
 * are the same public code in every app, so anyone may load them, whatever
 * the app's access, and no app's worker is asked first. */
export let PACKAGES = BUILT + '__packages/'

let scripts = /^(?:text|application)\/javascript\b/
export let moduleAsset = (asset: Asset) => scripts.test(asset.type)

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
) => {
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
