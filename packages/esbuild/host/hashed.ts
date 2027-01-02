// A release's scripts as modules of their own (D-499), whichever host makes
// it: each script compiled alone under its compiled name, those a release
// compiles kept together in one batch (@yaks/esbuild/file), each package its
// lock pins and each toolkit package it names compiled once, one module per
// export entry, and what its pages' import map names for the bare specifiers they import. yaks.app compiles
// through its compiler Worker and keeps in its bucket (./app-compiler.ts
// `compiling`); `yak release serve` compiles in its own process and keeps on
// disk (@yaks/release/released). A host says how in `Modules`; everything else here
// is the same on both.
import {
  type Catalog,
  lockfile,
  packageFor,
  packageOf,
  pins,
  REACT,
  type Seed,
  seed,
  toolkitText,
  wanted as installing,
} from '../mod.ts'
import type { Toolkit } from '../compile.ts'
import { dependencies } from '../dependencies.ts'
import {
  addressOf,
  APP_MODULES,
  appModules,
  bareMap,
  type Compile,
  compiledFiles,
  type FileOptions,
  heldIn,
  type Kept,
  keptBatch,
  keptIn,
  type KeptPackage,
  keptPackage,
  looseImports,
  moduleHref,
  moduleQuery,
  MODULES,
  MODULES_AT,
  packageKey,
  packageLater,
  packageLinks,
  packageName,
  scriptLater,
  scriptLinks,
  Unexported,
} from '../file.ts'
import {
  type Linking,
  linkWorkers,
  resolver,
  serverUpload,
  type Upload,
} from '../link.ts'
import type { Packed, PackJob } from '../pack.ts'
import { reached } from '../file.ts'
import { type Assets, IMPORTS, type Pack, type Packing } from './built.ts'
import { keptPack, packKey, PACKS, Unpacked } from './packs.ts'
import { restartedAt, workerPacks } from './worker-packs.ts'
import { publicTextModules, TEXT } from './text-modules.ts'
export type { Pack, Packing } from './built.ts'
import { type Files, LOCK, own, script } from './built.ts'
import { refuse } from '@yaks/tools/arguments'
import { pageLoads, unservedIn } from '../unserved.ts'

/** How a host compiles and keeps modules. */
export type Modules = {
  /** one file compiled (@yaks/esbuild/strip `compiled`, or a host that
   * runs it) */
  compile: Compile
  /** where every app's modules and package records are kept, by key */
  store: Kept & { has: (key: string) => Promise<boolean> }
  /** one package version compiled alone (@yaks/esbuild/compile
   * `compilePackage`, or a host that runs it); a `subpath` no export of it
   * names throws `Unexported` */
  pack: (
    job: { name: string; version: string; toolkit?: Toolkit; subpath?: string },
  ) => Promise<KeptPackage & { modules: Record<string, string> }>
  /** the toolkit packages this host compiles @yaks dependencies from: those
   * `roots` reach at least, and any that supplies a renderer, or every one
   * where no roots are given */
  catalog: (roots?: Iterable<string>) => Promise<Catalog>
  /** each npm package `want` names (name to range), and each it needs, at
   * the version an install would choose (@yaks/esbuild/resolve
   * `resolved`); none where the host asks no registry */
  resolve?: (want: Record<string, string>) => Promise<Record<string, string>>
  /** a page's modules packed (@yaks/esbuild/pack `packModules`, or a host
   * that runs it); none where the host packs nothing. Throws `Unpacked`
   * for modules a pack would not load as they load alone. */
  bundle?: (job: PackJob['pack']) => Promise<Packed>
  /** where the host serves what it keeps (`MODULES_AT` under it): the
   * platform's one origin, or nothing for addresses on the page's own */
  origin: string
  /** the paths of a release's source that anyone may load, as the host's
   * serving rules read them: the app's text imports of these become shared
   * modules, and the rest stay with its server */
  published: (
    files: Files,
    read: (path: string) => Promise<string | null>,
  ) => Promise<ReadonlySet<string>>
  /** the paths of the HTML files a release serves, as the same rules read
   * them, whose imports the release must be able to answer */
  pages: (
    files: Files,
    read: (path: string) => Promise<string | null>,
  ) => Promise<string[]>
}

/** The refusal of a release whose `named` files do not compile, for the
 * reasons in `errors`, whichever way it is built. */
export let uncompiled = (named: string, errors: string[]): Error => {
  let said = errors.join('\n')
  return refuse(
    'arguments',
    `could not compile ${named}:\n${said}\n` +
      (/@yaks\/(?:ui|ux)\b/.test(said)
        ? 'For shared parts and their import paths, call guide {"page":"kits"} or open https://yaks.app/docs/kits.md#component-lookup.\n'
        : '') +
      'The draft remains private; the last release still serves.',
  )
}

// The name package.json gives the app, which its lock repeats.
let nameOf = (pkg: string | null): string | undefined => {
  try {
    let name = pkg == null ? undefined : JSON.parse(pkg)?.name
    return typeof name == 'string' ? name : undefined
  } catch {
    return undefined
  }
}

/** A release's scripts as modules of their own: each script's compiled
 * module name, by its path from the app's root, and what its pages' map
 * names for bare specifiers. `subpaths` are the specifiers no package
 * export names that its modules import (`subpathsOf`), carried to the next
 * release, which reads only the scripts no release before compiled. */
export type Hashed = {
  modules: Record<string, string>
  imports: Record<string, string>
  subpaths: string[]
  /** What the map was made of: each package by its key, and the renderer's
   * aliases. A release made of the same takes the map of the one before. */
  basis: string
  /** Its packages are another release's, as that one compiled them: a
   * publication's, taken by a copy of it. Given on the release before, this
   * one takes them so, whatever the catalog holds now. */
  pinned?: boolean
  /** What each module imports statically, which a page preloads: each
   * script by `./<path>` (`scriptLinks`), and each package module by its
   * address (`packageLinks`). */
  graph: Record<string, string[]>
  /** What else each module may load (./fingerprint.ts `Asset.later`). */
  later?: Record<string, string[]>
  /** How its module workers were linked (@yaks/esbuild/link). */
  linking?: Linking
  /** Where the compiled modules its server source reached are kept together
   * (`serverModules`), which the next release's upload reads at once. */
  server?: string
  /** Each of its modules kept in a batch (@yaks/esbuild/file `keptBatch`),
   * by name, and that batch: those it compiled, kept in its own, and those
   * the release before kept in one. A module not named here is kept alone. */
  batches?: Record<string, string>
  /** Each path from the app's root its scripts import that names no script
   * but one a compile finds (`lib/n` for lib/n.ts, @yaks/esbuild/file
   * `looseImports`), which the page's map names at that script's module. */
  loose?: Record<string, string>
  /** The package-lock.json the release carries in place of its own, where
   * that pinned too little: what it pinned that its package.json still
   * allows, and the rest as the registry resolves it. */
  lock?: string
  /** Each stylesheet a toolkit module links when it runs, by the module's
   * address in the map (`sheetsOf`), which a page reaching it links in its
   * head (@yaks/serving/asset-url `assetMaps`). */
  sheets?: Record<string, string[]>
}

/** Each stylesheet the toolkit packages of `packages` link when one of their
 * modules runs (@yaks/esbuild `Toolkit.sheets`), by that module's address
 * in `imports`, each at its file in its package's home under `MODULES_AT`
 * on `origin`, where the module's own `import.meta.url` finds it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { packageKey, packageName } from '@yaks/esbuild/file'
 * let kit = { files: {}, dependencies: {}, version: 'v', sheets: { './stock': ['./k.css'] } }
 * let base = await packageName(packageKey('@yaks/ui', 'v'))
 * assertEquals(
 *   await sheetsOf([['@yaks/ui', 'v', kit]], { '@yaks/ui/stock': 'https://y/__m/s.js' }, 'https://y'),
 *   { 'https://y/__m/s.js': [`https://y/__m/${base}/k.css`] },
 * )
 * ```
 */
export let sheetsOf = async (
  packages: Pinned[],
  imports: Record<string, string>,
  origin: string,
): Promise<Record<string, string[]>> => {
  let out: Record<string, string[]> = {}
  for (let [name, version, toolkit] of packages) {
    let declared = Object.entries(toolkit?.sheets ?? {})
    if (!declared.length) continue
    let base = await packageName(packageKey(name, version))
    for (let [subpath, files] of declared) {
      let at = imports[subpath == '.' ? name : name + subpath.slice(1)]
      if (!at) continue
      out[at] = files.map((file) =>
        `${origin}${MODULES_AT}${base}/${file.replace(/^\.\//, '')}`
      )
    }
  }
  return out
}

// What names a module in a server upload's pack, by its node in a release's
// graph (@yaks/esbuild/link): an app's script by its module's name, a package
// module by its file under `MODULES_AT`.
let moduleKey = (node: string, name: string) =>
  node.startsWith('./')
    ? `${APP_MODULES}${name}.js`
    : MODULES + node.slice(node.lastIndexOf('/') + 1)

let decoded = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

// A kept package module's compiled text, by its file under `MODULES_AT`.
let packageText = async (modules: { store: Kept }, file: string) => {
  let bytes = await modules.store.read(MODULES + file)
  if (!bytes) throw new Error(`compiled module ${MODULES}${file} is missing`)
  return decoded(bytes)
}

// Each kept module's compiled text by its node in a release's graph, as one
// piece of work reads them: an app's script from where the release keeps it
// (`Hashed.batches`), each batch read once, a package module by its file.
let moduleTexts = (
  modules: { store: Kept },
  batches?: Record<string, string>,
) => {
  let own = appModules(modules.store)
  return async (node: string, name: string) => {
    if (!node.startsWith('./')) {
      return packageText(modules, node.slice(node.lastIndexOf('/') + 1))
    }
    let text = await own(heldIn(batches, name))
    if (text == null) throw new Error(`compiled module ${name} is missing`)
    return text
  }
}

/** Where a server upload's modules are kept together (`Hashed.server`). */
export let SERVER_UPLOADS = 'server-uploads/'

// What names a file the upload holds as its value (a stylesheet or JSON its
// source imports with its type) in that pack: the address of its bytes.
let SOURCES = 'sources/'

// The modules an upload read, kept as one. A key names one text forever, so
// a pack is never stale, only short of what a later release reaches. One
// read of it stands in for hundreds of reads of a module at a time, each a
// round trip behind the module that imports it. One that cannot be read is
// read past, a module at a time.
let packAt = async (modules: { store: Pick<Kept, 'read'> }, key?: string) => {
  let bytes = key ? await modules.store.read(key).catch(() => null) : null
  return bytes ? JSON.parse(decoded(bytes)) as Record<string, string> : {}
}

// The compiled text of each package module in `nodes`, by its address, read
// from one object that keeps them together, named by the modules it holds. An
// edit to an app's own scripts names the same ones, so its pack reads that
// object where it read each of them (329 for Vale, 3.7 s; T-13039). The first
// pack to name them reads each alone and keeps them.
let packageTexts = async (
  modules: { store: Kept },
  nodes: string[],
): Promise<Record<string, string>> => {
  if (!nodes.length) return {}
  let fileOf = (node: string) => node.slice(node.lastIndexOf('/') + 1)
  let files = [...new Set(nodes.map(fileOf))].sort()
  let key = `${PACKS}packages/${await addressOf(files.join('\n'))}.json`
  let texts = await packAt(modules, key)
  if (!files.every((file) => Object.hasOwn(texts, file))) {
    texts = Object.fromEntries(
      await Promise.all(
        files.map(async (file) => [file, await packageText(modules, file)]),
      ),
    )
    await modules.store.put(
      key,
      new TextEncoder().encode(JSON.stringify(texts)),
    )
  }
  return Object.fromEntries(nodes.map((node) => [node, texts[fileOf(node)]]))
}

/** The modules an app's server source (`main`) reaches, from a release's
 * scripts as `hashedModules` made them, compiled one by one and linked by
 * name for a Worker's upload (@yaks/esbuild/link `serverUpload`), and where
 * their compiled texts are kept together (`server`). `previous` is where the
 * release before kept its own: what it holds is not read again a module at a
 * time. Undefined when the source uploads as written; null when it needs the
 * compiler's container.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { compiled } from '@yaks/esbuild/strip'
 * import { addressOf } from '@yaks/esbuild/file'
 * let kept = new Map<string, Uint8Array>(), reads: string[] = []
 * let modules = {
 *   compile: compiled,
 *   store: {
 *     read: async (key: string) => (reads.push(key), kept.get(key) ?? null),
 *     put: async (key: string, bytes: Uint8Array) => void kept.set(key, bytes),
 *     has: async (key: string) => kept.has(key),
 *   },
 *   pack: () => Promise.reject(new Error('no packages')),
 *   catalog: async () => ({}),
 *   origin: '',
 *   published: () => Promise.resolve(new Set<string>()),
 *   pages: () => Promise.resolve([]),
 * }
 * let release = async (files: Record<string, string>, previous?: string) => {
 *   let manifest = Object.fromEntries(
 *     await Promise.all(
 *       Object.entries(files).map(async ([p, t]) => [p, await addressOf(t)]),
 *     ),
 *   )
 *   let read = async (path: string) => files[path]
 *   let hashed = (await hashedModules(modules, manifest, read))!
 *   reads.length = 0
 *   return (await serverModules(
 *     modules, hashed, 'worker.ts', manifest, read, previous,
 *   ))!
 * }
 * let files = {
 *   'worker.ts': "import { n } from './lib/n.ts'\nexport default n",
 *   'lib/n.ts': 'export let n: number = 1',
 * }
 * let first = await release(files)
 * // Both modules are read from the one batch their release kept.
 * assertEquals(reads.length, 1)
 * // An edit to the worker reads the pack and the worker's new module.
 * let next = await release(
 *   { ...files, 'worker.ts': files['worker.ts'] + ' + 1' },
 *   first.server,
 * )
 * assertEquals(reads, [first.server, reads[1]])
 * assertEquals(
 *   next.modules.find((m) => m.name == 'lib/n.ts')!.code,
 *   'export let n = 1',
 * )
 * ```
 */
export let serverModules = async (
  modules: Modules,
  hashed: Hashed,
  main: string,
  files: Files,
  read: (path: string) => Promise<string>,
  previous?: string,
): Promise<(Upload & { server: string }) | null | undefined> => {
  let pack = await packAt(modules, previous)
  let text = moduleTexts(modules, hashed.batches)
  let used: Record<string, string> = {}
  let asked = new Map<string, Promise<string>>()
  let once = (key: string, get: () => Promise<string>) => {
    let got = asked.get(key)
    if (!got) {
      got = Object.hasOwn(pack, key) ? Promise.resolve(pack[key]) : get()
      got.catch(() => {})
      asked.set(key, got)
    }
    return got
  }
  let module = (node: string, name: string) =>
    once(moduleKey(node, name), () => text(node, name))
  // The release's graph says what the source reaches, so its modules are
  // asked for at once. The walk below learns of each only from the module
  // importing it, a round trip a level. An upload carries what the app's own
  // scripts load by `import()` too.
  let links = { ...hashed.graph }
  for (let [node, later] of Object.entries(hashed.later ?? {})) {
    if (node.startsWith('./')) links[node] = [...links[node] ?? [], ...later]
  }
  for (let node of reached(links, hashed.imports, [`./${main}`])) {
    let own = node.startsWith('./')
    let name = own ? hashed.modules[node.slice(2)] : ''
    if (own ? name : node.includes(MODULES_AT)) module(node, name)
  }
  let upload = await serverUpload(
    main,
    hashed,
    new Set(own(Object.keys(files))),
    async (node, name) =>
      used[moduleKey(node, name)] = await module(node, name),
    async (path) => {
      let key = `${SOURCES}${files[path]}`
      return used[key] = await once(key, () => read(path))
    },
    async (spec) => {
      let name = packageOf(spec)
      return name ? toolkitText(await modules.catalog([name]), spec) : undefined
    },
  )
  if (!upload) return upload
  let keys = Object.keys(used).sort()
  let server = `${SERVER_UPLOADS}${await addressOf(keys.join('\n'))}.json`
  if (server != previous) {
    await modules.store.put(
      server,
      new TextEncoder().encode(
        JSON.stringify(Object.fromEntries(keys.map((key) => [key, used[key]]))),
      ),
    )
  }
  return { ...upload, server }
}

/** Each file's compiled module name, compiling only what the release
 * before (`previous`) did not use, and keeping what compiled as one batch
 * (@yaks/esbuild/file `keptBatch`): one write, however many compiled.
 * `batches` says where each module kept in a batch is, the release before's
 * carried; `fresh` is each module compiled now, by name. */
export let compiledModules = async (
  modules: Modules,
  files: Parameters<typeof compiledFiles>[0],
  options: FileOptions = {},
  previous?: Pick<Hashed, 'modules' | 'batches'> | null,
  linkText?: (path: string, code: string) => Promise<string | undefined>,
): Promise<{
  names: Map<string, string>
  fresh: Map<string, string>
  batches: Record<string, string>
}> => {
  let known = new Set(Object.values(previous?.modules ?? {}))
  // A script that does not parse is the app's to fix: its compile refuses
  // with where, as the bundle compile's does, rather than failing as ours.
  let compile: Compile = async (path, source, options) => {
    try {
      return await modules.compile(path, source, options)
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e
      throw refuse('arguments', `${path} does not parse: ${e.message}`)
    }
  }
  let { names, fresh: compiled } = await compiledFiles(files, compile, {
    known,
    options,
  })
  let fresh = new Map<string, string>()
  await Promise.all([...names].map(async ([path, name]) => {
    let code = compiled.get(name)
    if (code == null) return
    let linked = await linkText?.(path, code)
    if (linked != null) {
      name = await addressOf(`text imports\0${linked}`)
      names.set(path, name)
    }
    fresh.set(name, linked ?? code)
  }))
  let batch = await keptBatch(modules.store, fresh)
  let batches: Record<string, string> = {}
  for (let name of names.values()) {
    let at = fresh.has(name) ? batch : previous?.batches?.[name]
    if (at) batches[name] = at
  }
  return { names, fresh, batches }
}

/** A package version's entries, specifier to module file under
 * `MODULES_AT`, compiled once for the platform the first time anything
 * names it: an npm package at an exact version, or a toolkit package at its
 * version, with its sources from a catalog. */
export let packageEntries = (
  modules: Modules,
  name: string,
  version: string,
  toolkit?: Toolkit,
  subpath?: string,
): Promise<KeptPackage> =>
  keptPackage(
    modules.store,
    packageKey(name, version, subpath),
    () => modules.pack({ name, version, toolkit, subpath }),
    MODULES,
  )

// Each bare specifier a script imports by a literal, as a lexer that reads
// TypeScript too would find it, or an import in a comment, which names a
// module nobody compiles. One imported with its type (`with { type: 'text' }`)
// is a value, no module, which no map names.
let BARE =
  /\b(?:from|import)\s*\(?\s*(['"])([^'"./\s][^'"\s]*)\1(?!\s*with\s*\{)/g
let SCRIPTED = /\.(?:[mc]?[jt]sx?)$/

/** The bare specifiers `files`' scripts import.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   [...bareIn({
 *     'main.ts': "import { O } from 'three/addons/O.js'\n" +
 *       "import './view.ts'; let x = import('preact')\n" +
 *       "import s from '@yaks/ui/base.css' with { type: 'text' }",
 *     'style.css': "@import 'kit';",
 *     'node_modules/three/x.js': "import 'nope'",
 *   })],
 *   ['three/addons/O.js', 'preact'],
 * )
 * ```
 */
export let bareIn = (files: Record<string, string>): Set<string> =>
  new Set(
    Object.entries(files).flatMap(([path, text]) =>
      SCRIPTED.test(path) && !path.startsWith('node_modules/')
        ? [...text.matchAll(BARE)].map(([, , spec]) => spec)
        : []
    ),
  )

/** A package a release uses: its name, its version, and its sources where
 * it is a toolkit package. */
export type Pinned = [name: string, version: string, toolkit?: Toolkit]

// Each package of a release's import map at its version: its `basis` names
// every one, transitive dependencies too, as a packageKey(name, version).
let packagesIn = (basis: string): Record<string, string> => {
  let [keys]: [string[]] = JSON.parse(basis)
  return Object.fromEntries(keys.map((key) => {
    let at = key.lastIndexOf('@')
    return [key.slice(0, at), key.slice(at + 1)]
  }))
}

// What `seed` says of an app whose packages are taken as `basis` has them:
// its aliases and its JSX, and nothing to install.
let heldSetup = (basis: string, pkg: string | null): Seed => {
  let [, aliases]: [string[], Record<string, string> | null] = JSON.parse(basis)
  let roots = JSON.parse(pkg ?? '{}').dependencies ?? {}
  return {
    files: {},
    assets: {},
    dependencies: {},
    platform: {},
    notes: [],
    aliases: aliases ?? undefined,
    jsxImportSource: aliases || roots.preact && !roots.react
      ? 'preact'
      : roots.react
      ? 'react'
      : undefined,
  }
}

// Whether these packages hold React and React DOM at two versions, which
// React refuses to draw with.
let splitReact = (versions: Record<string, string>) => {
  let [react, dom] = REACT.map((name) => versions[name])
  return !!react && !!dom && react != dom
}

/** Whether a release's `basis` holds React and React DOM at two versions that
 * making it again would bring to one. A release made since installs put the
 * two at one version says in its basis when the app's own ranges keep them
 * apart, so it is not made again for nothing.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let split = ['react@19.3.0', 'react-dom@19.3.1']
 * assertEquals(repairable(JSON.stringify([split, null])), true)
 * assertEquals(repairable(JSON.stringify([split, null, 'apart'])), false)
 * assertEquals(
 *   repairable(JSON.stringify([['react@19.3.0', 'react-dom@19.3.0'], null])),
 *   false,
 * )
 * ```
 */
export let repairable = (basis: string): boolean =>
  JSON.parse(basis)[2] != 'apart' && splitReact(packagesIn(basis))

/** Toolkit packages pinned in a release's import map. */
export let pinnedToolkit = (basis: string): Record<string, string> =>
  Object.fromEntries(
    Object.entries(packagesIn(basis)).filter(([name]) =>
      name.startsWith('@yaks/')
    ),
  )

/** Each specifier `wanted` names that is no entry of its package (a pattern
 * export's, `three/addons/controls/OrbitControls.js`, or a file of a package
 * with no exports, `lucide/dist/esm/icons/plus.mjs`), compiled alone, and
 * each one the modules it compiles to import in turn, so every module a page
 * reaches is in its map. `kept` are `packages`' own compiles. A specifier of
 * no package here, or one its package keeps from importers, names nothing.
 * `alone` compiles one at a time, for a host whose compiles share one
 * process. */
export let subpathsOf = async (
  modules: Modules,
  packages: Pinned[],
  kept: (KeptPackage | undefined)[],
  wanted: Iterable<string>,
  alone = false,
): Promise<[string, KeptPackage][]> => {
  let seen = new Set<string>()
  let found: [string, KeptPackage][] = []
  let compile = async (spec: string) => {
    let at = packages.findIndex(([name]) => name == packageOf(spec))
    if (at < 0 || !kept[at] || spec in kept[at]!.entries) return
    let [name, version, toolkit] = packages[at]
    try {
      return await packageEntries(modules, name, version, toolkit, spec)
    } catch (e) {
      if (e instanceof Unexported) return
      throw e
    }
  }
  let next = [...wanted, ...kept.flatMap((k) => k?.imports ?? [])]
  while (next.length) {
    let round = [...new Set(next)].filter((spec) => !seen.has(spec))
    for (let spec of round) seen.add(spec)
    let got: (KeptPackage | undefined)[] = []
    if (alone) { for (let spec of round) got.push(await compile(spec)) }
    else got = await Promise.all(round.map(compile))
    next = []
    round.forEach((spec, i) => {
      if (!got[i]) return
      found.push([spec, got[i]!])
      next.push(...got[i]!.imports)
    })
  }
  return found.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
}

/** Each of `packages` compiled once for the platform and kept, at once
 * (`packageEntries`). */
let keptPackages = (modules: Modules, packages: Pinned[]) =>
  Promise.all(
    packages.map(([name, version, toolkit]) =>
      packageEntries(modules, name, version, toolkit)
    ),
  )

/** The toolkit packages a release of `pkg` (its package.json) uses, each
 * compiled and kept as that release would keep it. A toolkit package's
 * version is its source's digest, so a platform release that changes one
 * leaves it to be compiled; this does that at the platform's release, before
 * an app's deploy waits on it. One kept already costs a read, and one the
 * host's catalog does not hold is no toolkit of its to keep.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let kept = new Map<string, Uint8Array>(), packed: string[] = []
 * let toolkit = {
 *   files: { 'package.json': '{}' },
 *   dependencies: {},
 *   version: 'sha256:' + 'a'.repeat(64),
 * }
 * let modules = {
 *   compile: (_: string, source: string) => source,
 *   store: {
 *     read: async (key: string) => kept.get(key) ?? null,
 *     put: async (key: string, bytes: Uint8Array) => void kept.set(key, bytes),
 *     has: async (key: string) => kept.has(key),
 *   },
 *   pack: async ({ name }: { name: string }) => (packed.push(name), {
 *     entries: { [name]: 'm.js' }, modules: { 'm.js': '' }, imports: [],
 *     links: {},
 *   }),
 *   catalog: async () => ({ '@yaks/ui': toolkit, '@yaks/cli': toolkit }),
 *   origin: '',
 *   published: () => Promise.resolve(new Set<string>()),
 *   pages: () => Promise.resolve([]),
 * }
 * let pkg = JSON.stringify({
 *   dependencies: { '@yaks/ui': 'platform', '@yaks/ux': 'platform' },
 * })
 * await keptToolkit(modules, pkg)
 * await keptToolkit(modules, pkg)
 * assertEquals(packed, ['@yaks/ui'])
 * ```
 */
export let keptToolkit = async (
  modules: Modules,
  pkg: string,
): Promise<void> => {
  let named: Record<string, string> = JSON.parse(pkg).dependencies ?? {}
  let catalog = await modules.catalog(Object.keys(named))
  let dependencies = Object.fromEntries(
    Object.entries(named).filter(([name]) => Object.hasOwn(catalog, name)),
  )
  let { platform } = seed(
    { 'package.json': JSON.stringify({ dependencies }) },
    catalog,
  )
  await keptPackages(
    modules,
    Object.entries(platform).map(([name, version]) =>
      [name, version, catalog[name]] as Pinned
    ),
  )
}

// A graph's package modules, which are keyed by address, not `./<path>`.
let packagesOf = (graph: Record<string, string[]> = {}) =>
  Object.fromEntries(
    Object.entries(graph).filter(([key]) => !key.startsWith('./')),
  )

// A release with each script by its compiled module's name, as the next one
// compares them, where its pages load one that names the workers it starts.
let asCompiled = (hashed: Hashed): Hashed => ({
  ...hashed,
  modules: {
    ...hashed.modules,
    ...Object.fromEntries(
      Object.entries(hashed.linking?.starters ?? {})
        .map(([path, { compiled }]) => [path, compiled]),
    ),
  },
})

/** Compile `files`' scripts one at a time, read by path with `read`, those
 * compiled now kept as one batch, and the packages its lock pins and the
 * toolkit packages it names, each once for the platform. `previous` is what
 * the release before kept, whose modules are taken at their word. Null when the
 * release has no scripts, so no map, or when the lock does not pin every
 * package the app names: they are installed first, which a release of
 * modules does not do. */
/** The paths of a release's own scripts, which `hashedModules` makes modules
 * of: none means it makes none. */
export let scriptsIn = (files: Files): string[] =>
  own(Object.keys(files)).filter((path) =>
    script.test(path) && !path.startsWith('node_modules/')
  )

export let hashedModules = async (
  modules: Modules,
  files: Files,
  read: (path: string) => Promise<string | null>,
  before: Hashed | null = null,
): Promise<Hashed | null> => {
  let previous = before && asCompiled(before)
  let text = async (path: string) => {
    if (!Object.hasOwn(files, path)) return null
    let got = await read(path)
    if (got == null) throw new Error(`release bytes of ${path} are missing`)
    return got
  }
  let scripts = scriptsIn(files)
  if (!scripts.length) return null
  let [pkg, lock] = await Promise.all([text('package.json'), text(LOCK)])
  // Packages taken as `held` compiled them ask neither catalog nor registry,
  // so what has changed or gone since does not reach this release.
  let held = previous?.pinned ? previous : null
  let catalog = await modules.catalog(
    Object.keys(held ? packagesIn(held.basis) : dependencies(pkg)),
  )
  let setup = held
    ? heldSetup(held.basis, pkg)
    : seed(pkg == null ? {} : { 'package.json': pkg }, catalog)
  let pinned = held ? packagesIn(held.basis) : pins(lock)
  // A package the lock does not pin, or pins outside the range package.json
  // now asks for, is pinned as an install would pin it, and what it needs
  // beside it; a pin the lock holds stands.
  let want = installing(setup.dependencies, pinned)
  let asked = Object.fromEntries(
    Object.entries(want).filter(([name, v]) => pinned[name] != v),
  )
  let made: string | undefined
  if (Object.keys(asked).length) {
    if (!modules.resolve) return null
    let kept = Object.fromEntries(
      Object.entries(pinned).filter(([name]) => !Object.hasOwn(asked, name)),
    )
    pinned = { ...await modules.resolve(asked), ...kept }
    if (Object.keys(asked).some((name) => !pinned[name])) return null
    made = lockfile(nameOf(pkg), setup.dependencies, pinned)
  }
  let packages: Pinned[] = held
    ? Object.entries(pinned).map(([name, v]) => [name, v, catalog[name]])
    : [
      ...Object.entries(pinned),
      ...Object.entries(setup.platform).map(([name, version]) =>
        [name, version, catalog[name]] as Pinned
      ),
    ]
  let basis = held?.basis ?? JSON.stringify([
    packages.map(([name, version]) => packageKey(name, version)).sort(),
    setup.aliases,
    ...splitReact(pinned) ? ['apart'] : [],
  ])
  let standing = previous?.basis == basis ? previous : null
  let keep = () => keptPackages(modules, packages)
  // Each package's record is read while the app's own scripts compile: it
  // depends on none of them. Packages the release before mapped need none.
  let keeping = standing ? null : keep()
  keeping?.catch(() => {})
  let options = { jsxImportSource: setup.jsxImportSource }
  let pages = modules.pages(files, text).then((paths) =>
    Promise.all(paths.map(async (path) => pageLoads(path, (await text(path))!)))
  )
  pages.catch(() => {})
  let valueModules = publicTextModules(
    modules,
    Object.fromEntries(
      packages.flatMap(([name, , toolkit]) => toolkit ? [[name, toolkit]] : []),
    ),
    files,
    text,
    previous?.imports,
  )
  let { names: named, fresh: output, batches } = await compiledModules(
    modules,
    scripts.map((path) => ({
      path,
      address: files[path],
      read: async () => (await text(path))!,
    })),
    options,
    previous,
    valueModules.link,
  )
  let values = await valueModules.keep()
  let fresh = await Promise.all(
    scripts.filter((path) => output.has(named.get(path)!))
      .map(async (path) => [path, (await text(path))!] as const),
  )
  let wanted = bareIn(Object.fromEntries(fresh))
  // Each script's static imports, from its compiled module: those the
  // release before read, where the script is the same at the same path, and
  // the rest from what compiled now, or compiled again where the release
  // before compiled it.
  let texts = new Map(fresh)
  let all = new Set(scripts)
  // And each path a script imports that a compile finds a script at
  // (`./lib/n` for lib/n.ts), which the map names: the release before's
  // still found where it read the same script, made with `loose` beside it.
  let loose: Record<string, string> = Object.fromEntries(
    Object.entries(previous?.loose ?? {}).filter(([path, at]) =>
      all.has(at) && !all.has(path)
    ),
  )
  // And what else each may load (`Hashed.later`), read the same way.
  let ownLater: Record<string, string[]> = {}
  let ownGraph = Object.fromEntries(
    await Promise.all(scripts.map(async (path) => {
      let node = `./${path}`
      let was = previous?.graph?.[node]
      if (
        was && previous!.loose && previous!.later &&
        previous!.modules[path] == named.get(path)
      ) {
        let later = previous!.later[node]
        if (later) ownLater[node] = later
        return [node, was] as const
      }
      let js = output.get(named.get(path)!) ?? await modules.compile(
        path,
        texts.get(path) ?? (await text(path))!,
        options,
      )
      Object.assign(loose, looseImports(path, js, all))
      let later = scriptLater(path, js, all)
      if (later.length) ownLater[node] = later
      return [node, scriptLinks(path, js, all)] as const
    })),
  )
  // Each module worker its scripts start, linked, since no map reaches one.
  // Its pages load what starts one as the module naming it so.
  let linked = async (hashed: Hashed): Promise<Hashed> => {
    let linking = await linkWorkers(hashed, {
      source: async (path) => texts.get(path) ?? (await text(path))!,
      read: moduleTexts(modules, batches),
      keep: (node) =>
        keptIn(modules.store, node.startsWith('./') ? APP_MODULES : MODULES),
      previous,
    })
    // What its pages import that their map cannot name refuses the release,
    // read from the compiled modules, where a comment or a type is no import.
    let within = resolver(all, {})
    let unserved = unservedIn(
      await pages,
      Object.keys(hashed.imports),
      (path) => [
        ...ownGraph[`./${path}`] ?? [],
        ...ownLater[`./${path}`] ?? [],
      ],
      (path) =>
        (linking.starts[`./${path}`] ?? []).flatMap((spec) =>
          within(`./${path}`, spec)?.slice(2) ?? []
        ),
    )
    if (unserved.length) {
      throw uncompiled(
        [...new Set(unserved.map(([file]) => file))].join(', '),
        unserved.map(([file, why]) => `${file}: ${why}`),
      )
    }
    let starters = Object.entries(linking.starters ?? {})
    return {
      ...hashed,
      modules: {
        ...hashed.modules,
        ...Object.fromEntries(
          starters.map(([path, { named }]) => [path, named]),
        ),
      },
      loose,
      batches,
      ...made ? { lock: made } : {},
      linking,
    }
  }
  // The release keeps the graph its scripts reach, every module in it with
  // its own entry, a leaf's empty, so one missing was never reached.
  let reach = (graph: Record<string, string[]>, imports: Hashed['imports']) =>
    reached(graph, imports, Object.keys(ownGraph))
  // A specifier of no package here (`cloudflare:workers`, `node:fs`) maps to
  // nothing whichever way the release is made, so it leaves the map standing.
  let names = new Set(packages.map(([name]) => name))
  let unmapped = (spec: string) => !names.has(packageFor(setup, spec) ?? '')
  if (
    standing?.later &&
    [...wanted].every((spec) => spec in standing.imports || unmapped(spec))
  ) {
    let imports = {
      ...Object.fromEntries(
        Object.entries(standing.imports).filter(([spec]) =>
          !spec.startsWith(TEXT)
        ),
      ),
      ...values.imports,
    }
    let graph = { ...packagesOf(standing.graph), ...ownGraph, ...values.graph }
    let nodes = reach(graph, imports)
    if (nodes.every((node) => graph[node])) {
      return linked({
        ...standing,
        modules: Object.fromEntries(named),
        imports,
        sheets: held
          ? held.sheets
          : await sheetsOf(packages, imports, modules.origin),
        graph: Object.fromEntries(nodes.map((node) => [node, graph[node]])),
        later: { ...packagesOf(standing.later), ...ownLater },
      })
    }
  }
  // Scripts that reach past what `held` maps: made as any release is.
  if (held) return hashedModules(modules, files, read)
  let kept = await (keeping ?? keep())
  let subpaths = await subpathsOf(modules, packages, kept, [
    ...wanted,
    ...previous?.subpaths ?? [],
  ])
  let compiled = [...kept, ...subpaths.map(([, got]) => got)]
  let imports = {
    ...bareMap(compiled, setup.aliases, modules.origin),
    ...values.imports,
  }
  let graph = {
    ...packageLinks(compiled, modules.origin),
    ...ownGraph,
    ...values.graph,
  }
  return linked({
    modules: Object.fromEntries(named),
    imports,
    subpaths: subpaths.map(([spec]) => spec),
    basis,
    graph: Object.fromEntries(
      reach(graph, imports).map((node) => [node, graph[node] ?? []]),
    ),
    later: { ...packageLater(compiled, modules.origin), ...ownLater },
    sheets: await sheetsOf(packages, imports, modules.origin),
  })
}

/** A release's modules as its pages' maps read them (@yaks/serving/asset-url
 * `assetMaps`): each script under `folder`, the folder the app serves, by
 * its path from there, and what the maps name at `IMPORTS`. A host that
 * fingerprints its release's other files too (yaks.app) writes the same.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let hashed = {
 *   modules: { 'public/main.ts': 'a', 'tools/x.ts': 'b' },
 *   imports: { preact: '/__m/p.js' }, subpaths: [], basis: '', graph: {},
 * }
 * let assets = hashedAssets(hashed, 'public')
 * assertEquals(assets['main.ts'].module, 'a')
 * assertEquals(Object.keys(assets).length, 2)
 * ```
 */
export let hashedAssets = (hashed: Hashed, folder = ''): Assets => {
  let trimmed = folder.replace(/^[./]+/, '').replace(/\/$/, '')
  let under = trimmed ? trimmed + '/' : ''
  let assets: Assets = {}
  for (let [path, module] of Object.entries(hashed.modules)) {
    if (!path.startsWith(under)) continue
    assets[path.slice(under.length)] = {
      sha: module,
      original: module,
      type: 'text/javascript; charset=utf-8',
      module,
    }
  }
  let { imports, subpaths, basis, graph, later, linking, server, loose } =
    hashed
  let { batches, sheets, pinned } = hashed
  assets[IMPORTS] = {
    sha: '',
    original: '',
    type: 'application/importmap+json',
    imports,
    subpaths,
    basis,
    ...pinned ? { pinned } : {},
    graph,
    ...later ? { later } : {},
    ...linking ? { linking } : {},
    ...server ? { server } : {},
    ...loose && Object.keys(loose).length ? { loose } : {},
    ...batches && Object.keys(batches).length ? { batches } : {},
    ...sheets && Object.keys(sheets).length ? { sheets } : {},
  }
  return assets
}

/** What the own address (`/main.ts`, with no `?v=`) of the script at `path`
 * from the app's root loads in a release of modules: `module`, its compiled
 * module at `?v=`, whose imports the page's map resolves, or for a module
 * worker, which no map reaches, its linked module. `held` is what the release
 * keeps at `IMPORTS`. All of it is in the release's index, so a host makes
 * this text as it is asked for and stores none: an object a script held a
 * deploy of 335 scripts past its deadline (bug a3aabb6b).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(64))
 * let held = {
 *   batches: { [a]: c },
 *   linking: { workers: { 'w/grow.ts': c }, starts: {}, specs: {}, linked: {} },
 * }
 * assertEquals(
 *   ownAddress('main.ts', a, held),
 *   `export * from "./main.js?v=${a}&in=${c}"\n` +
 *     `import * as own from "./main.js?v=${a}&in=${c}"\n` +
 *     `export default own.default\n`,
 * )
 * assertEquals(
 *   ownAddress('w/grow.ts', b, held),
 *   `import "./grow.ts?v=${c}"\n`,
 * )
 * ```
 */
export let ownAddress = (
  path: string,
  module: string,
  { batches, linking }: Pick<Hashed, 'batches' | 'linking'> = {},
): string => {
  let beside = `./${path.split('/').pop()}`
  let workers = linking?.workers ?? {}
  let href = JSON.stringify(moduleHref(beside, heldIn(batches, module)))
  // `export *` leaves out a default export. It is read off the namespace, where
  // a module without one has `undefined`; `export { default }` would not load.
  // As linked modules name each other (@yaks/esbuild/link).
  return Object.hasOwn(workers, path)
    ? `import ${
      JSON.stringify(beside + moduleQuery({ name: workers[path] }))
    }\n`
    : `export * from ${href}\nimport * as own from ${href}\nexport default own.default\n`
}

/** A stage of work as a host's clock times it: its name, the work, and
 * what it was of (a page's roots). */
export type Staged = <T>(
  stage: string,
  work: () => Promise<T>,
  of?: string,
) => Promise<T>

/** The pack of the modules a page loads from `roots` in its release's
 * `assets` (`packsFor`): the one kept under `packKey`, else made now. Null
 * where the host packs nothing.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { keptPack, packKey } from '@yaks/esbuild/packs'
 * let kept = new Map<string, Uint8Array>()
 * let text = (s: string) => new TextEncoder().encode(s)
 * kept.set('app-modules/m.js', text("import './n.ts'"))
 * kept.set('app-modules/n.js', text('export let n = 1'))
 * let modules = {
 *   store: {
 *     read: async (key: string) => kept.get(key) ?? null,
 *     put: async (key: string, bytes: Uint8Array) => void kept.set(key, bytes),
 *   },
 *   bundle: async ({ roots, modules }: { roots: string[], modules: Record<string, string> }) => ({
 *     entries: { [roots[0]]: 'pack-0.js' },
 *     files: { 'pack-0.js': Object.values(modules).join('\n') },
 *     links: { 'pack-0.js': [] },
 *   }),
 * }
 * let a = { sha: '', original: '', type: '' }
 * let assets = { 'main.ts': { ...a, module: 'm' }, 'n.ts': { ...a, module: 'n' } }
 * let pack = await packFor(modules, ['main.ts'], assets)
 * assertEquals(await keptPack(modules, await packKey(['main.ts'], assets)), pack)
 * let file = pack && 'files' in pack ? pack.files['pack-0.js'] : ''
 * assertEquals(kept.has(`app-modules/${file}.js`), true)
 * ```
 */
export let packFor = async (
  modules: { store: Kept; bundle?: Modules['bundle'] },
  roots: string[],
  assets: Assets,
): Promise<Packing | null> => (await packsFor(modules, [roots], assets))[0]

/** The packs of several pages of one release, each page by its `roots`: a
 * page's kept under `packKey` where one is, and the rest made together in
 * one compile (@yaks/esbuild/pack), its files each kept under its own name,
 * as an app's compiled module is kept, and each page's record last, naming
 * its own entries and the files they reach (`pageOf`). A page reads its
 * record (`keptPack`) and loads its pack once one is kept. One compile of
 * every page reads and minifies the modules they share once, where a compile
 * a page made the container do that work a page at a time, all at once.
 * Modules that will not pack together are packed a page at a time, so one
 * page's refusal is its own. The module workers the release starts are packed
 * first, and the pages' packs start those (./worker-packs.ts). Null for each
 * where the host packs nothing.
 * `time` hears the read of the modules (`pack_read`), the compile
 * (`pack_bundle`) and the keeping of its files (`pack_keep`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { IMPORTS } from '@yaks/esbuild/built'
 * let reads: string[] = [], bundled: string[][] = []
 * let store = {
 *   read: async (key: string) => {
 *     reads.push(key)
 *     return key.startsWith('packs/') ? null : new TextEncoder().encode('')
 *   },
 *   put: async () => {},
 * }
 * let packs = await packsFor({
 *   store,
 *   bundle: async ({ roots }) => {
 *     bundled.push(roots)
 *     return {
 *       entries: { 'main.ts': 'pack-0.js', 'other.ts': 'pack-1.js' },
 *       files: { 'pack-0.js': 'a', 'pack-1.js': 'b', 'chunk.js': 'c' },
 *       links: { 'pack-0.js': ['./chunk.js'], 'pack-1.js': [], 'chunk.js': [] },
 *     }
 *   },
 * }, [['main.ts'], ['other.ts']], {
 *   'main.ts': { sha: '', original: '', type: '', module: 'm' },
 *   'other.ts': { sha: '', original: '', type: '', module: 'n' },
 *   [IMPORTS]: { sha: '', original: '', type: '', graph: { '/__m/dep.js': [] } },
 * })
 * assertEquals(bundled, [['main.ts', 'other.ts']])
 * assertEquals(packs.map((p) => p && 'files' in p && Object.keys(p.files)), [
 *   ['pack-0.js', 'chunk.js'],
 *   ['pack-1.js'],
 * ])
 * ```
 */
export let packsFor = async (
  modules: {
    store: Kept & { has?: (key: string) => Promise<boolean> }
    bundle?: Modules['bundle']
  },
  pages: string[][],
  assets: Assets,
  time: Staged = (_, work) => work(),
): Promise<(Packing | null)[]> => {
  let { bundle } = modules
  if (!bundle) return pages.map(() => null)
  let keys = await Promise.all(pages.map((roots) => packKey(roots, assets)))
  let kept = await Promise.all(keys.map((key) => keptPack(modules, key)))
  let cold = pages.filter((_, i) => !kept[i])
  if (!cold.length) return kept
  let imports = assets[IMPORTS]?.imports ?? {}
  // Each page's pack starts its workers' packs, made while its modules are read.
  let packing = workerPacks(
    {
      store: modules.store,
      bundle: (job) =>
        time('pack_bundle', () => bundle(job), `worker ${job.roots.join(' ')}`),
    },
    assets[IMPORTS]?.linking,
    imports,
    moduleTexts(modules),
  )
  let reading = time('pack_read', () => {
    let text = moduleTexts(modules, assets[IMPORTS]?.batches)
    let all = (texts: Promise<[string, string]>[]) =>
      Promise.all(texts).then(Object.fromEntries) as Promise<
        Record<string, string>
      >
    return Promise.all([
      all(
        Object.entries(assets).flatMap(([path, { module }]) =>
          module ? [text(`./${path}`, module).then((code) => [path, code])] : []
        ),
      ),
      packageTexts(
        modules,
        Object.keys(assets[IMPORTS]?.graph ?? {}).filter((node) =>
          node.includes(MODULES_AT)
        ),
      ),
    ])
  })
  let [workers, [texts, packages]] = await Promise.all([packing, reading])
  for (let path in texts) texts[path] = restartedAt(texts[path], workers)
  // The files of one compile of `of`, each kept under its own name.
  let made = async (of: string[][]): Promise<Pack> => {
    let roots = [...new Set(of.flat())].sort()
    let packed = await time(
      'pack_bundle',
      () => bundle({ roots, modules: texts, packages, imports }),
      roots.join(' '),
    )
    let files = Object.fromEntries(
      await time('pack_keep', () =>
        Promise.all(
          Object.entries(packed.files).map(async ([file, text]) => {
            let name = await addressOf(text)
            let key = `${APP_MODULES}${name}.js`
            // Named by its text, so one kept already is this one: an edit
            // leaves most of a pack's files as they were.
            if (!await modules.store.has?.(key)) {
              await modules.store.put(key, new TextEncoder().encode(text))
            }
            return [file, name] as const
          }),
        )),
    )
    return { ...packed, files }
  }
  let refused = (e: unknown) => {
    if (e instanceof Unpacked) return { refused: e.message }
    throw e
  }
  let alone = (roots: string[]) =>
    made([roots]).then((pack) => pageOf(roots, pack), refused)
  let packs: Packing[] = cold.length == 1
    ? [await alone(cold[0])]
    : await made(cold).then(
      (pack) => cold.map((roots) => pageOf(roots, pack)),
      (e) => {
        refused(e)
        return Promise.all(cold.map(alone))
      },
    )
  let next = 0
  return await Promise.all(kept.map(async (had, i) => {
    if (had) return had
    let record = packs[next++]
    await modules.store.put(
      `${PACKS}${keys[i]}.json`,
      new TextEncoder().encode(JSON.stringify(record)),
    )
    return record
  }))
}

/// pageOf(['a.ts'], { entries: { 'a.ts': 'pack-0.js', 'b.ts': 'pack-1.js' }, files: { 'pack-0.js': 'x', 'pack-1.js': 'y', 'c.js': 'z', 'd.js': 'w' }, links: { 'pack-0.js': ['./c.js', 'preact'], 'pack-1.js': ['./c.js'], 'c.js': [], 'd.js': [] }, later: { 'c.js': ['./d.js'] } }) -> { entries: { 'a.ts': 'pack-0.js' }, files: { 'pack-0.js': 'x', 'c.js': 'z', 'd.js': 'w' }, links: { 'pack-0.js': ['./c.js', 'preact'], 'c.js': [], 'd.js': [] }, later: { 'c.js': ['./d.js'] } }
/** A page's part of a pack made for several: its own roots' entries, and
 * the files they reach by import or `import()`. */
export let pageOf = (roots: string[], pack: Pack): Pack => {
  let reach = new Set<string>()
  let next = roots.map((root) => pack.entries[root])
  while (next.length) {
    let file = next.pop()!
    if (reach.has(file) || !Object.hasOwn(pack.files, file)) continue
    reach.add(file)
    for (let to of [...pack.links[file] ?? [], ...pack.later?.[file] ?? []]) {
      if (to.startsWith('./')) next.push(to.slice(2))
    }
  }
  let held = <V>(of: Record<string, V>) =>
    Object.fromEntries(Object.entries(of).filter(([file]) => reach.has(file)))
  return {
    entries: Object.fromEntries(
      roots.map((root) => [root, pack.entries[root]]),
    ),
    files: held(pack.files),
    links: held(pack.links),
    ...pack.later ? { later: held(pack.later) } : {},
  }
}
