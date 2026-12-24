// What a release keeps of what was compiled for it, as the compile writes it
// and serving reads it: where the compiled files are, which of an app's files
// are its own source, and what each served path is. Pure data and names, so
// a host reading a release loads no compiler.

/** A version's file set: the path the app serves it at, and the name of its
 * bytes. */
export type Files = Record<string, string>

/** Where a compiled page script is kept, by its source's path: served at the
 * source's address, and made again by every deploy. */
export let BUILT = 'esbuild/'

export let LOCK = 'package-lock.json'

// What the platform keeps beside an app's files, under the app's own prefix:
// the bytes a page uploaded and the page scripts a deploy compiled (`BUILT`).
// Neither is a file anyone wrote, so neither is listed or carried by an
// install.
let KEPT = ['blobs/', BUILT]

/** Whether a path belongs to the app's source tree. */
export let owned = (path: string): boolean =>
  !KEPT.some((prefix) => path.startsWith(prefix))

/** The app's own files among its keys: what a person wrote and what the app
 * serves. */
/// own(['index.html', 'blobs/ab', 'esbuild/app.js', 'app.ts']) -> ['index.html', 'app.ts']
export let own = (paths: string[]): string[] => paths.filter(owned)

/** The server source an app's config names when it names none. */
export let WORKER = 'worker.js'

// The server source an app wrote in TypeScript, which app_deploy compiles
// (./app-compiler.ts). worker.js is read first when an app has both.
export let TYPED: string = 'worker.ts'

/** The app's server source: the one its config names, else worker.js, else
 * worker.ts when that is the one the app has. */
export let sourceOf = (
  config: { main?: string },
  has: (path: string) => boolean,
): string => config.main ?? (!has(WORKER) && has(TYPED) ? TYPED : WORKER)

/** Extensions eligible for the browser compiler. */
export let script = /\.(?:js|mjs|ts|mts|tsx|jsx)$/

/** Where a release's assets say what its pages' import maps name for bare
 * specifiers (`Asset.imports`): a release's own file, never served. */
export let IMPORTS = BUILT + 'imports.json'

/** Where a release keeps the platform's compiled packages: the toolkit's
 * files (`__packages/@yaks/ui/Button.css`) and npm packages' modules. They
 * are the same public code in every app, so anyone may load them, whatever
 * the app's access, and no app's worker is asked first. */
export let PACKAGES = BUILT + '__packages/'

/** A compiler-owned public resource, named by its package's content hash: a
 * pack's file under `/__packages/`, or a package module or its resource
 * under `/__m/` (@yaks/esbuild/file `MODULES_AT`). */
/// packagePath(`/__packages/${'a'.repeat(64)}/pack.js`) -> true
/// packagePath(`/__m/${'a'.repeat(64)}.js`) -> true
/// packagePath(`/__m/${'a'.repeat(64)}/fonts/a.woff2`) -> true
/// packagePath(`/__m/${'a'.repeat(64)}.html`) -> false
/// packagePath(`/__m/${'a'.repeat(64)}/../x.js`) -> false
export let packagePath = (path: string): boolean =>
  /^\/__(?:packages\/[a-f0-9]{64}\/.+|m\/[a-f0-9]{64}(?:\.(?:js|css)|\/.+))$/
    .test(path) &&
  !/[\\?#%]/.test(path) &&
  !path.slice(1).split('/').some((p) => !p || p == '.' || p == '..')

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

/** A release as a host reads it, lent to what asks about one that is
 * serving. */
export type Released = {
  /** each path the release holds, with what it serves there; null where
   * there is no such release */
  index: () => Promise<Readonly<Record<string, { asset?: Asset }>> | null>
  /** one of its files, by path */
  read: (path: string) => Promise<Uint8Array | null>
}
