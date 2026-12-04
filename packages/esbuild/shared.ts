// Browser packages compiled apart from app entries: toolkit packages, Preact
// and Signals, and each npm package more than one of a page's consumers would
// otherwise carry (./common.ts), trimmed to the exports of it they use
// (./used.ts). A dependency group's URL names all its emitted bytes and
// resources; package cycles share a splitting build so there is one instance
// and no cycle between content-addressed URLs. Completed groups are retained
// under a byte budget across compiler jobs.
import { analysisCache } from './analysis.ts'
import { parse } from 'es-module-lexer/js'
import {
  bundle,
  type Input,
  type Options,
  packaged,
  type Source,
  Stopped,
} from './bundle.ts'
import { type Common, common } from './common.ts'
import { packageOf } from './graph.ts'
import { homes } from './home.ts'
import type { Files } from './npm.ts'
import {
  type Catalog,
  located,
  moved,
  packageFor,
  type Seed,
} from './platform.ts'
import { type Shelves, under } from './shelf.ts'
import { phase, type Report } from './timing.ts'
import { offered, used } from './used.ts'
import { initSync, parse as cjs } from 'cjs-module-lexer'
import { posix } from 'node:path'

let singletons = [
  'preact',
  '@preact/signals',
  '@preact/signals-core',
  'react',
  'react-dom',
]

let production: Options = {
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
}

/** Shared modules by path, the URL of each specifier, and the tarball each
 * npm package home they name is filled from, by its SHA-256. */
type Shared = {
  files: Record<string, string>
  urls: Record<string, string>
  tarballs: Record<string, string>
}
type Cached = Shared & { reads: string[]; fingerprint: string }
let held = new Map<string, Cached>()
let bytes = 0
let LIMIT = 16 << 20
let size = (group: Shared) =>
  Object.values(group.files).reduce((sum, text) => sum + text.length * 2, 0)
let keep = (key: string, group: Cached) => {
  if (held.has(key)) {
    bytes -= size(held.get(key)!)
    held.delete(key)
  }
  let n = size(group)
  if (n > LIMIT) return
  while (bytes + n > LIMIT) {
    let oldest = held.keys().next().value!
    bytes -= size(held.get(oldest)!)
    held.delete(oldest)
  }
  held.set(key, group)
  bytes += n
}

let sorted = (value: Record<string, unknown>) =>
  Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
let digest = async (value: unknown) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify(value)),
      ),
    ),
  ].map((n) => n.toString(16).padStart(2, '0')).join('')

// Tarjan's dependency order: dependencies precede their consumers, with each
// strongly connected component emitted as a single group.
let groups = (names: string[], deps: (name: string) => string[]) => {
  let next = 0
  let indices = new Map<string, number>(), low = new Map<string, number>()
  let stack: string[] = [], pending = new Set<string>(), out: string[][] = []
  let visit = (name: string) => {
    indices.set(name, next)
    low.set(name, next++)
    stack.push(name)
    pending.add(name)
    for (let dep of deps(name)) {
      if (!indices.has(dep)) {
        visit(dep)
        low.set(name, Math.min(low.get(name)!, low.get(dep)!))
      } else if (pending.has(dep)) {
        low.set(name, Math.min(low.get(name)!, indices.get(dep)!))
      }
    }
    if (low.get(name) != indices.get(name)) return
    let group: string[] = [], dep: string
    do {
      dep = stack.pop()!
      pending.delete(dep)
      group.push(dep)
    } while (dep != name)
    out.push(group.sort())
  }
  for (let name of names.sort()) if (!indices.has(name)) visit(name)
  return out
}

// Every concrete browser export is an entry of the same splitting build.
// This retains module identity even when consumers import different subpaths.
let exports = (fs: Pick<Files, 'read'>, name: string) => {
  let pkg = JSON.parse(fs.read(`node_modules/${name}/package.json`)!)
  let keys = typeof pkg.exports == 'object' && pkg.exports != null &&
      Object.keys(pkg.exports).some((key) => key.startsWith('.'))
    ? Object.keys(pkg.exports)
    : ['.']
  // Preact also exports SSR adapters whose optional renderer peer belongs to
  // server consumers. They cannot be entries of a browser build.
  if (name == 'preact') {
    keys = keys.filter((key) => !key.startsWith('./compat/server'))
  }
  if (name == 'react-dom') {
    keys = keys.filter((key) => !/^\.\/(?:server|static)\./.test(key))
  }
  let out: Record<string, string> = {}
  for (let key of keys.sort()) {
    if (key.includes('*')) {
      throw new Error(
        `${name}: shared browser exports must name concrete paths`,
      )
    }
    let spec = key == '.' ? name : name + key.slice(1)
    let path = packaged(fs, spec)
    if (path && !path.endsWith('.json')) out[spec] = path
  }
  return out
}

// React's browser entries are CommonJS. A shared ESM needs its names declared
// statically, including those forwarded by the package's CommonJS entry.
let commonJS = (fs: Pick<Files, 'read'>, path: string): string => {
  initSync()
  let names = new Set<string>()
  let seen = new Set<string>()
  let visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    let source = fs.read(file)
    if (source == null) return
    let { exports, reexports } = cjs(source)
    for (let name of exports) {
      if (name != 'default' && name != '__esModule') names.add(name)
    }
    for (let next of reexports) {
      if (next.startsWith('.')) visit(posix.join(posix.dirname(file), next))
    }
  }
  visit(path)
  return [
    `import value from ${JSON.stringify('/' + path)}`,
    'export default value',
    ...[...names].sort().map((name, i) =>
      `let n${i} = value[${JSON.stringify(name)}]; export { n${i} as ${
        JSON.stringify(name)
      } }`
    ),
  ].join('\n')
}

// The module a shared npm specifier is built from: the exports of it that the
// page's consumers use, and no more, the way a bundled copy kept only those.
let picked = (spec: string, names: string[]) =>
  names.length
    ? `export { ${names.map((n) => JSON.stringify(n)).join(', ')} } ` +
      `from ${JSON.stringify(spec)}`
    : `import ${JSON.stringify(spec)}`

/** What a page shares beyond its toolkit packages, Preact and Signals: each
 * npm package's entry modules, by specifier, and the shared packages each
 * consumer's build imports. */
type Carried = {
  modules: Record<string, Record<string, string>>
  uses: Common['uses']
}

let analysis = analysisCache<Carried>(4 << 20, digest)

// The toolkit's half of the analysis, kept apart from the pages' and by
// package: a page edit reads the pages again and no toolkit entry, and a
// change to one toolkit package reads that package's entries again and no
// other's. Of each package, its module graph and the exports of each shared
// specifier its entries use; of the specifiers, every export each has.
let kitGraphs = analysisCache<Record<string, Input>>(16 << 20, digest)
let kitUses = analysisCache<Record<string, string[]>>(4 << 20, digest)
let offers = analysisCache<Record<string, string[]>>(4 << 20, digest)

// What the pages share beyond the packages already shared, read from a build
// of each consumer's entries: the pages', and each toolkit package's, with the
// other toolkit packages left outside, since each is a consumer of its own.
// Only a toolkit package depending on an npm package can carry one beside the
// pages, so the builds run only then. A build that fails shares nothing more:
// the failing entry's own build says why.
let carried = async (
  fs: Files,
  pages: string[],
  stops: string[],
  catalog: Catalog,
  setup: Seed,
  timing?: Report,
  shelves?: Shelves,
): Promise<Carried> => {
  let toolkits = Object.keys(setup.platform)
  let options = {
    ...production,
    packages: setup.aliases,
    jsxImportSource: setup.jsxImportSource,
  }
  let npm = toolkits.some((name) =>
    Object.entries(catalog[name].dependencies).some(([dep, version]) =>
      version != 'platform' && !singletons.includes(dep)
    )
  )
  if (!npm) return { modules: {}, uses: {} }
  let kit = [
    toolkits.map((name) => [name, catalog[name].dependencies]),
    options,
  ]
  // The toolkit packages a consumer's build leaves outside: all but itself.
  let outside = (self: string) =>
    new Set(toolkits.filter((name) => name != self))
  // What decides a toolkit package's half, beside the sources it reads.
  let own = (name: string) => [
    name,
    catalog[name].dependencies,
    [...outside(name)].sort(),
    options,
  ]
  let shelf = shelves && under(shelves.builds, 'analysis')
  let graphOf = (source: Source, self: string, files: string[]) =>
    bundle(
      source,
      Object.fromEntries(files.map((path, i) => [`entry-${i}`, path])),
      {
        ...options,
        minify: false,
        graph: true,
        external: (spec) =>
          outside(self).has(packageOf(spec) ?? '') ? spec : undefined,
      },
    ).then((built) => built.inputs!)
  try {
    let key = await digest([pages, stops, ...kit])
    return await analysis(key, (path) => fs.read(path), async (source) => {
      let kits = Object.fromEntries(
        toolkits.map((name) => [name, Object.values(exports(source, name))]),
      )
      let consumers = { '': pages, ...kits }
      let graph = phase(timing, 'carried')
      let found: Common
      try {
        let graphs = await Promise.all([
          graphOf(source, '', pages),
          ...toolkits.map(async (name) =>
            kitGraphs(
              await digest(['graph', ...own(name)]),
              source.read,
              (kept) => graphOf(kept, name, kits[name]),
              { shelf },
            )
          ),
        ])
        found = common(Object.assign({}, ...graphs), consumers, new Set(stops))
      } finally {
        graph()
      }
      let trimmed = phase(timing, 'used')
      let names: Record<string, string[]>
      try {
        let specs: Record<string, string> = Object.assign(
          {},
          ...Object.values(found.entries),
        )
        let all = await offers(
          await digest(['offered', specs]),
          source.read,
          (kept) => offered(kept, specs),
          { shelf },
        )
        let uses = await Promise.all([
          used(source, pages, specs, options, all, outside('')),
          ...toolkits.map(async (name) =>
            kitUses(
              await digest(['used', specs, ...own(name)]),
              source.read,
              (kept) =>
                used(kept, kits[name], specs, options, all, outside(name)),
              { shelf },
            )
          ),
        ])
        names = Object.fromEntries(
          Object.keys(specs).map((spec) => [
            spec,
            all[spec].filter((name) =>
              uses.some((u) => u[spec].includes(name))
            ),
          ]),
        )
      } finally {
        trimmed()
      }
      let modules = Object.fromEntries(
        Object.entries(found.entries).map(([name, specs]) => [
          name,
          Object.fromEntries(
            Object.keys(specs).map((spec) => [spec, picked(spec, names[spec])]),
          ),
        ]),
      )
      return { modules, uses: found.uses }
    }, { shelf })
  } catch (e) {
    if (e instanceof Stopped) throw e
    return { modules: {}, uses: {} }
  }
}

/** Compile browser toolkit packages, Preact, Signals and the npm packages more
 * than one of the pages' consumers imports, per source/dependency identity.
 * All returned paths live under the host's `__packages/` root. */
let builds = async (
  fs: Files,
  setup: Seed,
  catalog: Catalog,
  origin: string,
  pages: string[] = [],
  options: { timing?: Report; shelves?: Shelves } = {},
): Promise<Shared> => {
  let { timing, shelves } = options
  let names = Object.keys(setup.platform)
  for (let name of singletons) {
    if (fs.read(`node_modules/${name}/package.json`) != null) names.push(name)
  }
  let npm = await carried(fs, pages, names, catalog, setup, timing, shelves)
  names.push(...Object.keys(npm.modules))
  names.sort()
  // Every group at once, by what decides them that is not read from `fs`:
  // the toolkit's sources as the catalog has them, not as it names them.
  let key = await digest([
    names,
    npm,
    names.map((name) => catalog[name] ?? null),
    setup.aliases,
    origin,
  ])
  return await outputs(
    key,
    (path) => fs.read(path),
    (source) =>
      grouped(
        { read: source.read, tarball: (name) => fs.tarball(name) },
        setup,
        catalog,
        origin,
        names,
        npm,
        timing,
      ),
    {
      shelf: shelves && under(shelves.builds, 'groups'),
      looked: timing && ((hit, ms) => {
        timing('cache', ms)
        if (hit) timing('hits', 1)
      }),
    },
  )
}

// What every shared group of a compile is, kept whole: a container that
// starts takes it from the shelf in one read rather than one per group.
let outputs = analysisCache<Shared>(16 << 20, digest)

// Each group, in dependency order, from memory where its sources are
// unchanged, or built.
let grouped = async (
  fs: Pick<Files, 'read' | 'tarball'>,
  setup: Seed,
  catalog: Catalog,
  origin: string,
  names: string[],
  npm: Carried,
  timing?: Report,
): Promise<Shared> => {
  let has = new Set(names)
  let deps = (name: string) => {
    let pkg = JSON.parse(fs.read(`node_modules/${name}/package.json`)!)
    return [
      ...new Set([
        ...Object.keys({
          ...pkg.dependencies,
          ...pkg.peerDependencies,
          ...catalog[name]?.dependencies,
          // React DOM's CommonJS imports React synchronously. Put both
          // behind the same browser module graph and one React instance.
          ...name == 'react' && { 'react-dom': '*' },
        }),
        ...npm.uses[name] ?? [],
      ]),
    ].flatMap((dep) => packageFor(setup, dep) ?? [])
      .filter((dep, i, all) => has.has(dep) && all.indexOf(dep) == i).sort()
  }
  let result: Shared = { files: {}, urls: {}, tarballs: {} }
  for (let group of groups(names, deps)) {
    let own = new Set(group)
    // Each entry by specifier, and the entry modules written here, by path.
    let entries: Record<string, string> = {}
    let picks: Record<string, string> = {}
    for (let name of group) {
      if (!npm.modules[name]) {
        for (let [spec, file] of Object.entries(exports(fs, name))) {
          if (name == 'react' || name == 'react-dom') {
            let entry = entries[spec] = `__picked/${spec}.js`
            picks[entry] = commonJS(fs, file)
          } else entries[spec] = file
        }
      }
      for (let [spec, source] of Object.entries(npm.modules[name] ?? {})) {
        entries[spec] = `__picked/${spec}.js`
        picks[entries[spec]] = source
      }
    }
    let resources: Record<string, string> = {}
    let sources: Record<string, string> = {}
    for (let name of group) {
      for (let [path, source] of Object.entries(catalog[name]?.files ?? {})) {
        sources[`node_modules/${name}/${path}`] = source
      }
      for (
        let [path, text] of Object.entries(catalog[name]?.resources ?? {})
      ) {
        resources[`resources/${name}/${path}`] = text
      }
    }
    // npm pins are scoped to this group's dependency closure: an unrelated
    // app dependency does not change the toolkit's URL or its cache identity.
    let pins: Record<string, string> = {}
    let visit = (name: string) => {
      if (has.has(name) && !own.has(name) || name in pins) return
      let text = fs.read(`node_modules/${name}/package.json`)
      if (!text) return
      pins[name] = text
      let pkg = JSON.parse(text)
      for (let dep of Object.keys(pkg.dependencies ?? {})) visit(dep)
    }
    for (let name of group) visit(name)
    let dependencies: Record<string, string> = {}
    for (let name of group) {
      for (let dep of deps(name)) {
        if (own.has(dep)) continue
        for (let [spec, url] of Object.entries(result.urls)) {
          if (packageOf(spec) == dep) dependencies[spec] = url
        }
      }
    }
    let key = await digest([
      sorted(entries),
      sorted(picks),
      sorted(sources),
      sorted(resources),
      sorted(pins),
      sorted(dependencies),
      setup.aliases,
      origin,
    ])
    let rewritten = located(
      sources,
      'module.js',
      (path) => `./resources/${path.slice('node_modules/'.length)}`,
    )
    let reads = new Set<string>()
    let files = {
      read: (path: string) => {
        reads.add(path)
        return picks[path] ??
          (path.startsWith('node_modules/') &&
              !path.split('/').includes('..')
            ? rewritten[path] ?? fs.read(path)
            : null)
      },
    }
    let fingerprint = (paths: string[]) =>
      digest(paths.map((path) => [
        path,
        files.read(path),
      ]))
    let caching = phase(timing, 'cache')
    let cached = held.get(key)
    let hit
    try {
      hit = cached && cached.fingerprint == await fingerprint(cached.reads)
    } finally {
      caching()
    }
    timing?.(hit ? 'hits' : 'misses', 1)
    if (cached && hit) {
      held.delete(key)
      held.set(key, cached)
      Object.assign(result.files, cached.files)
      Object.assign(result.urls, cached.urls)
      Object.assign(result.tarballs, cached.tarballs)
      continue
    }
    reads.clear()
    let specs = Object.keys(entries).sort()
    let points = Object.fromEntries(specs.map((spec, i) => [
      `entry-${i}`,
      entries[spec],
    ]))
    // An npm package module is served from its package's home.
    let home = homes((name) => fs.tarball(name), origin)
    let built = await bundle(files, points, {
      ...production,
      packages: setup.aliases,
      moved: home.moved,
      external: (spec) => {
        let name = packageOf(spec)
        if (!name || !name.startsWith('@yaks/') && !has.has(name)) return
        if (own.has(name)) {
          if (packaged(fs, spec)) return
          throw new Error(
            `${spec}: missing browser export in the platform catalog`,
          )
        }
        let url = result.urls[spec]
        if (url) return url
        throw new Error(
          `${spec}: missing browser package or export in the platform catalog`,
        )
      },
    })
    for (let [path, text] of Object.entries(built.files)) {
      if (!path.endsWith('.js')) continue
      for (let imp of parse(text)[0]) {
        if (
          imp.n?.startsWith('.') &&
          !(imp.n.replace(/^\.\//, '') in built.files)
        ) {
          throw new Error(
            `${group.join(', ')} imports ${imp.n}, which names no emitted file`,
          )
        }
        if (imp.n?.startsWith('/')) {
          throw new Error(
            `${group.join(', ')} imports ${imp.n}, which names no emitted file`,
          )
        }
        if (imp.n && packageOf(imp.n)) {
          throw new Error(
            `${group.join(', ')} imports ${imp.n}, which is not installed`,
          )
        }
      }
    }
    let outputs: Record<string, string> = {
      ...built.files,
      ...resources,
      // Distinct packages with identical code still own distinct module state.
      'modules.json': JSON.stringify(
        Object.fromEntries(specs.map((spec, i) => [
          spec,
          `entry-${i}.js`,
        ])),
      ),
    }
    let hash = await digest(sorted(outputs))
    let prefix = `__packages/${hash}/`
    let compiled: Shared = {
      files: Object.fromEntries(
        Object.entries(outputs).map(([path, text]) => [
          prefix + path,
          text,
        ]),
      ),
      urls: Object.fromEntries(specs.map((spec, i) => [
        spec,
        `${origin}/${prefix}entry-${i}.js`,
      ])),
      tarballs: home.tarballs,
    }
    let paths = [...reads].sort()
    keep(key, {
      ...compiled,
      reads: paths,
      fingerprint: await fingerprint(paths),
    })
    Object.assign(result.files, compiled.files)
    Object.assign(result.urls, compiled.urls)
    Object.assign(result.tarballs, compiled.tarballs)
  }
  return result
}

/** Forget every shared group and analysis memory holds, as a container that
 * restarts does. */
export let forget = (): void => {
  held.clear()
  bytes = 0
  analysis.clear()
  kitGraphs.clear()
  kitUses.clear()
  offers.clear()
  outputs.clear()
}

/** Compile shared groups. `groups` excludes carried/used, and includes the
 * `cache` subset; the callback also reports group cache hit/miss counts. */
export let shared = async (
  fs: Files,
  setup: Seed,
  catalog: Catalog,
  origin: string,
  pages: string[] = [],
  options: { timing?: Report; shelves?: Shelves } = {},
): Promise<Shared> => {
  if (!options.timing) {
    return await builds(fs, setup, catalog, origin, pages, options)
  }
  let at = performance.now(), discovery = 0
  try {
    return await builds(fs, setup, catalog, origin, pages, {
      shelves: options.shelves,
      timing: (name, value) => {
        if (name == 'carried' || name == 'used') discovery += value
        options.timing!(name, value)
      },
    })
  } finally {
    options.timing('groups', Math.max(0, performance.now() - at - discovery))
  }
}

/** Replace a browser package import, refusing a toolkit import that cannot be
 * served: a package the app's package.json does not declare, or an export
 * the platform's copy of a declared one does not have, such as one newer than
 * the platform serving the app. Ordinary npm imports remain part of the
 * app's entry. */
export let external = (urls: Shared['urls']): Options['external'] => (spec) => {
  let url = urls[spec]
  if (url) return url
  let name = packageOf(spec) ?? ''
  if (!spec.startsWith('@yaks/') && !singletons.includes(name)) return
  let served = Object.keys(urls).filter((s) => packageOf(s) == name).sort()
  throw new Error(
    served.length
      ? `${spec}: the platform's ${name} has no such browser export; it ` +
        `exports ${served.join(', ')}. Import one of those, or deploy ` +
        `again once the platform's ${name} exports it`
      : `${spec}: missing browser package in the platform catalog; declare ` +
        `${name} in package.json dependencies`,
  )
}

// A shared module's path under `__packages/`, or '' for another URL.
let pathIn = (origin: string) => (url: string) =>
  url.startsWith(`${origin}/`) ? url.slice(origin.length + 1) : ''

// What a shared module exports, through its `export*from`s.
let exported = (files: Shared['files'], origin: string) => {
  let pathOf = pathIn(origin)
  let exportsOf = (url: string, seen = new Set<string>()): Set<string> => {
    let text = files[pathOf(url)]
    let names = new Set<string>()
    if (text == null || seen.has(url)) return names
    seen.add(url)
    let [imports, exports] = parse(text)
    for (let e of exports) names.add(e.n)
    for (let i of imports) {
      if (i.d != -1 || !i.n) continue
      if (!/^export\s*\*\s*from/.test(text.slice(i.ss, i.se))) continue
      for (let n of exportsOf(new URL(i.n, url).href, seen)) {
        if (n != 'default') names.add(n)
      }
    }
    return names
  }
  return exportsOf
}

/// unexported('import{a,b as c}from"https://o/__packages/h/e.js"', { '__packages/h/e.js': 'let a,x;export{a,x as b}' }, 'https://o') -> []
/// unexported('import{show}from"https://o/__packages/h/e.js"', { '__packages/h/e.js': 'export*from"./c.js"', '__packages/h/c.js': 'export let a,b' }, 'https://o', { '@yaks/cli/answer': 'https://o/__packages/h/e.js' }) -> ['imports show from @yaks/cli/answer, which does not export it; it exports a, b']
/** The names a compiled page imports from shared modules that those modules
 * do not export, each as an error line naming what the module does export, so
 * the caller can pick the name it meant. esbuild leaves a shared import
 * external and never checks it, and a browser refuses to link a page naming
 * one, so the whole page's script stops; the compile refuses it instead, and
 * the last release keeps serving. A namespace or dynamic import names
 * nothing to check. */
export let unexported = (
  code: string,
  files: Shared['files'],
  origin: string,
  urls: Shared['urls'] = {},
): string[] => {
  let specs = new Map(Object.entries(urls).map(([spec, url]) => [url, spec]))
  let pathOf = pathIn(origin)
  let exportsOf = exported(files, origin)
  return parse(code)[0].flatMap((i) => {
    let url = i.n
    if (i.d != -1 || !url || files[pathOf(url)] == null) return []
    let clause = code.slice(i.ss, i.se).replace(/\s*from\s*["'][^]*$/, '')
      .replace(/^(import|export)\s*/, '')
    if (/^["']|\*/.test(clause)) return []
    let names = [
      ...(/^[\w$]+/.test(clause) ? ['default'] : []),
      ...(/\{([^}]*)\}/.exec(clause)?.[1].split(',') ?? [])
        .map((n) => n.trim().split(/\s+as\s+/)[0])
        .filter(Boolean),
    ]
    let has = exportsOf(url)
    let them = [...has].sort((a, b) => a.localeCompare(b)).join(', ')
    return names.filter((n) => !has.has(n))
      .map((n) =>
        `imports ${n} from ${specs.get(url) ?? url}, which does not export it` +
        (them ? `; it exports ${them}` : '')
      )
  })
}

/// flat('import"https://o/__packages/a/e.js"', { '__packages/a/e.js': 'import"./c.js"', '__packages/a/c.js': '' }, 'https://o') -> 'import"https://o/__packages/a/e.js"\nimport"https://o/__packages/a/c.js";'
/// flat('let n = 1', {}, 'https://o') -> 'let n = 1'
/** A page entry that also imports every shared module its own imports reach:
 * the whole graph a browser links before the page runs, to judge it as one
 * (./compile.ts `browserless`). The entry's own imports come first, and they
 * already reach everything it adds, so nothing runs in another order.
 * Dynamic imports stay lazy. */
export let flat = (
  code: string,
  files: Shared['files'],
  origin: string,
): string => {
  let statics = (text: string, at?: string) =>
    parse(text)[0].flatMap((i) => {
      if (i.d != -1 || !i.n) return []
      try {
        return [new URL(i.n, at).href]
      } catch {
        return []
      }
    })
  let own = statics(code)
  let reached = new Set(own)
  for (let url of reached) {
    let path = url.startsWith(`${origin}/`) ? url.slice(origin.length + 1) : ''
    let text = files[path]
    if (text != null) { for (let dep of statics(text, url)) reached.add(dep) }
  }
  let added = [...reached].filter((url) => !own.includes(url))
  return added.length
    ? `${code}\n${added.map((url) => `import${JSON.stringify(url)};`).join('')}`
    : code
}

// A name as an import or export clause writes it: bare, or quoted.
let written = (name: string) =>
  /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name)

// The name the pack exports module `i`'s export `name` by. A name ends at its
// last `$`, so two modules' names never meet.
let aliasOf = (name: string, i: number) => written(`${name}$${i}`)

// A name as a clause writes it, bare or quoted, as the name itself.
let unquoted = (name: string) => /^["']/.test(name) ? JSON.parse(name) : name

/// repointed('import"U"', 'P', 0, new Set()) -> 'import"P"'
/// repointed('import d,{a as b,c}from"U"', 'P', 2, new Set()) -> 'import{default$2 as d,a$2 as b,c$2 as c}from"P"'
/// repointed('import*as n from"U"', 'P', 1, new Set()) -> 'import{$1 as n}from"P"'
/// repointed('export*from"U"', 'P', 3, new Set(['a', 'default'])) -> 'export{a$3 as a}from"P"'
/// repointed('export*as n from"U"', 'P', 3, new Set()) -> 'export{$3 as n}from"P"'
/** An import or export statement of shared module `i`, importing the same
 * bindings from the pack at `url`. `names` are what the module exports, for
 * an `export*from`. */
export let repointed = (
  statement: string,
  url: string,
  i: number,
  names: Set<string>,
): string => {
  let to = JSON.stringify(url)
  let [, verb, clause] =
    /^(import|export)\s*([^]*?)\s*(?:from\s*)?["'][^"']*["']\s*;?$/
      .exec(statement)!
  if (!clause) return `import${to}`
  if (clause == '*') {
    let all = [...names].filter((n) => n != 'default')
      .map((n) => `${aliasOf(n, i)} as ${written(n)}`)
    return `export{${all.join(',')}}from${to}`
  }
  let picked: string[] = []
  let first = /^([\w$]+)\s*(?:,\s*|$)/.exec(clause)
  if (first) {
    picked.push(`${aliasOf('default', i)} as ${first[1]}`)
    clause = clause.slice(first[0].length)
  }
  let star = /^\*\s*as\s+([\w$]+)$/.exec(clause)
  if (star) picked.push(`$${i} as ${star[1]}`)
  let list = /^\{([^}]*)\}$/.exec(clause)?.[1] ?? ''
  for (let part of list.split(',').map((p) => p.trim()).filter(Boolean)) {
    let [name, local = name] = part.split(/\s+as\s+/)
    picked.push(`${aliasOf(unquoted(name), i)} as ${local}`)
  }
  return `${verb}{${picked.join(',')}}from${to}`
}

/** The packed pages and the pack's files. */
type Packed = { pages: Record<string, string>; files: Shared['files'] }

/** Link every shared module the pages import into one pack, and point the
 * pages at it. A shared group is a graph of small modules, the splitting
 * build that keeps one instance of each, and a cold page asked for every one
 * of them: 95 files for a form. The pack is one file. Each module keeps its
 * identity: the pages import the one pack, in which each module is one
 * module whose `import.meta.url` is still its own URL, so `new
 * URL('./Button.css', import.meta.url)` loads what it did. The pack is named
 * by its bytes, like a group, so a release that changes only the app's own
 * code keeps it, and apps importing the same shared modules share it.
 * Modules evaluate in the order the pages first import them, and one
 * imported lazily, by a page or a shared module, evaluates when the import
 * runs; its bytes come with the pack, since splitting them out split the
 * pack into a chunk for each set of lazy imports reaching its code. */
export let pack = async (
  pages: Record<string, string>,
  files: Shared['files'],
  origin: string,
): Promise<Packed> => {
  let pathOf = pathIn(origin)
  let exportsOf = exported(files, origin)
  let shared = (i: { n?: string; d: number }) =>
    i.d != -2 && !!i.n && files[pathOf(i.n)] != null
  let order: string[] = [], eager = new Set<string>()
  for (let code of Object.values(pages)) {
    for (let i of parse(code)[0].filter(shared)) {
      if (!order.includes(i.n!)) order.push(i.n!)
      if (i.d == -1) eager.add(i.n!)
    }
  }
  if (!order.length) return { pages, files: {} }
  let entry = order.map((url, i) => {
    let at = JSON.stringify(url)
    if (!eager.has(url)) return `export let $${i}=()=>import(${at});`
    let names = [...exportsOf(url)].map((n) =>
      `${written(n)} as ${aliasOf(n, i)}`
    )
    return `export*as $${i} from${at};export{${names.join(',')}}from${at};`
  }).join('\n')
  let ENTRY = '__pack.js'
  let built = await bundle(
    {
      read: (path) => {
        if (path == ENTRY) return entry
        let text = files[path]
        if (text == null || !path.endsWith('.js')) return text ?? null
        // A module keeps reading the URL it is served from in its group.
        return moved(text, () => JSON.stringify(`${origin}/${path}`))
      },
    },
    ENTRY,
    {
      minify: true,
      alias: (spec) => files[pathOf(spec)] != null ? pathOf(spec) : undefined,
    },
  )
  let prefix = `__packages/${await digest([['pack.js', built.code]])}/`
  let url = `${origin}/${prefix}pack.js`
  let repoint = (code: string) => {
    for (let i of parse(code)[0].filter(shared).toReversed()) {
      let n = order.indexOf(i.n!)
      let to = i.d == -1
        ? repointed(code.slice(i.ss, i.se), url, n, exportsOf(i.n!))
        : `import(${JSON.stringify(url)}).then(m=>m.$${n}${
          eager.has(i.n!) ? '' : '()'
        })`
      code = code.slice(0, i.ss) + to + code.slice(i.se)
    }
    return code
  }
  return {
    pages: Object.fromEntries(
      Object.entries(pages).map(([path, code]) => [path, repoint(code)]),
    ),
    files: { [`${prefix}pack.js`]: built.code },
  }
}
