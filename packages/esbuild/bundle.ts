// One esbuild build over a compile's files (./npm.ts `Files`), the way
// @cloudflare/worker-bundler 0.2.4 ran it, so an app compiles to the bytes it
// compiled to when yak-esbuild ran worker-bundler in workerd: the same esbuild
// release (0.28.1), options, namespace and resolution. esbuild here is native,
// a process of its own beside this one, where worker-bundler ran it as
// WebAssembly inside the isolate.
//
// Every file a build reads comes out of the files, in the `virtual` namespace
// (an error names `virtual:main.ts`, and ./said.ts strips it). A relative
// import tries the path, then each extension, then an index file. A package
// import reads the package's package.json: its `exports` for the target
// environment and import kind, then `module` and `main`, then an index file. An
// import that resolves to nothing, or a `cloudflare:` one, is left an import,
// for ./compile.ts to judge.
import * as esbuild from 'esbuild'
import { legacy, resolve } from 'resolve.exports'
import { owner } from './common.ts'
import { packageOf, TRIES } from './graph.ts'
import { moved as rewrite } from './module-url.ts'

/** What a build reads: a path's text, or null when there is no such file. */
export type Source = { read(path: string): string | null }

/** How an entry is built. */
export type Options = {
  /** Built for Node's built-ins (a worker with `nodejs_compat`), else for a
   * browser. */
  node?: boolean
  minify?: boolean
  /** Keep what esbuild parsed for the next build of the same entries, which
   * then parses only the files whose text changed. The output is the same. */
  keep?: boolean
  define?: Record<string, string>
  /** An import kept outside the bundle, possibly with a new address. */
  external?: (
    specifier: string,
    importer: string,
    attributes: Record<string, string>,
  ) => string | undefined
  /** A package import read from another of the build's files, by path,
   * asked with how it is imported. */
  alias?: (
    specifier: string,
    importer: string,
    kind: esbuild.ImportKind,
  ) => string | undefined
  /** Bare package imports redirected before external and package resolution. */
  packages?: Readonly<Record<string, string>>
  /** The package supplying automatic JSX for an app's source. */
  jsxImportSource?: string
  /** The expression for a package module's initial `import.meta.url`, asked
   * with the path of a module that uses it, or none to leave it alone. */
  moved?: (path: string) => string | undefined
  /** Also answer the module graph the build read, as `Built.inputs`, and
   * each emitted file's exports, as `Built.exports`. */
  graph?: boolean
  /** How every file is read, whatever its extension says: `js` for files
   * already compiled from their TypeScript and JSX. */
  loader?: esbuild.Loader
}

/** One file a build read: whether esbuild read it as an ES module or as
 * CommonJS, and each import, by the file it resolved to and the specifier it
 * was written as. An import left unresolved is `external`. */
export type Input = {
  format?: 'esm' | 'cjs'
  imports: {
    path: string
    kind: esbuild.ImportKind
    original?: string
    external?: boolean
  }[]
}

/** esbuild's process ended under a build. That is the compiler's room, not
 * the app's code: a process killed for memory ends this way, and so does one
 * stopped with the container it runs in. */
export class Stopped extends Error {
  override name = 'Stopped'
}

/** Built entries: the first module, every emitted file, warnings, and, when
 * the build was asked for its graph, the files read, by path, and the names
 * each emitted file exports, by file. */
export type Built = {
  code: string
  files: Record<string, string>
  warnings: string[]
  inputs?: Record<string, Input>
  exports?: Record<string, string[]>
}

let PACKAGE_TRIES = [...TRIES, '.json']

// A path, else the path with each extension, else its index file.
let tried = (files: Source, path: string, tries: string[]) => {
  path = path.replace(/^\.\//, '').replace(/\/+/g, '/').replace(/\/$/, '')
  return [
    path,
    ...tries.map((ext) => path + ext),
    ...tries.map((ext) => `${path}/index${ext}`),
  ].find((p) => files.read(p) != null)
}

// `dir` joined to a relative path, `..` popping a segment.
let joined = (dir: string, path: string) => {
  let parts = dir ? dir.split('/') : []
  for (let part of path.split('/')) {
    if (part == '..') parts.pop()
    else if (part != '.') parts.push(part)
  }
  return parts.join('/')
}

let inside = (name: string, path: string) =>
  `node_modules/${name}/${path.replace(/^\.?\//, '')}`

/** The file a package import names, or undefined when the package is not
 * installed or names no file. Throws for a package.json that is not JSON. */
export let packaged = (
  files: Source,
  spec: string,
  { node = false, require = false }: { node?: boolean; require?: boolean } = {},
) => {
  let name = packageOf(spec)
  if (!name) return
  let manifest = files.read(`node_modules/${name}/package.json`)
  if (manifest == null) return
  let pkg = JSON.parse(manifest)
  let subpath = spec.slice(name.length + 1)
  try {
    let [hit] = resolve(pkg, subpath ? `./${subpath}` : '.', {
      browser: !node,
      require,
    }) ?? []
    if (hit && files.read(inside(name, hit)) != null) return inside(name, hit)
  } catch {
    // An exports map hides paths it does not declare.
  }
  if (pkg.exports != null) return
  let main = subpath ? undefined : legacy(pkg, { fields: ['module', 'main'] })
  if (typeof main == 'string' && files.read(inside(name, main)) != null) {
    return inside(name, main)
  }
  return tried(
    files,
    `node_modules/${name}${subpath ? `/${subpath}` : ''}`,
    PACKAGE_TRIES,
  )
}

// esbuild types a `.js`, `.jsx`, `.ts` or `.tsx` file by the `type` of the
// package.json above it only when its own resolver found the file; a file a
// plugin found it types by its extension alone. The type decides what an ES
// module's default import of CommonJS reads: `module.exports` from a module
// Node types as an ES module, as Node reads it, and otherwise the
// `exports.default` that CommonJS transpiled from an ES module claims with
// `__esModule`, often nothing. tslib's ES module entry, `modules/index.js`
// under `"type": "module"`, imports `../tslib.js` by default and destructures
// it. So a package file Node types as an ES module is named to esbuild with
// `.mjs` after its path, and every path esbuild hands back is its own again.
// An app's own files keep the reading they were written for.
let TYPED = /\.(?:js|jsx|ts|tsx)$/
let MJS = '.mjs'

/** The name esbuild reads a package's file by: its path, with `.mjs` after it
 * when the nearest package.json within the package says `"type": "module"`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let files = {
 *   'package.json': '{"type":"module"}',
 *   'node_modules/tslib/package.json': '{}',
 *   'node_modules/tslib/modules/package.json': '{"type":"module"}',
 *   'node_modules/@yaks/kit/package.json': '{"type":"module"}',
 * }
 * let fs = { read: (path: string) => files[path as keyof typeof files] ?? null }
 * let names = (paths: string[]) => paths.map((path) => typedName(fs, path))
 * assertEquals(
 *   names([
 *     'node_modules/tslib/modules/index.js',
 *     'node_modules/tslib/tslib.js',
 *     'node_modules/@yaks/kit/a/mod.ts',
 *     'node_modules/@yaks/kit/style.css',
 *     'node_modules/@yaks/kit/b.cjs',
 *     'main.js',
 *   ]),
 *   [
 *     'node_modules/tslib/modules/index.js.mjs',
 *     'node_modules/tslib/tslib.js',
 *     'node_modules/@yaks/kit/a/mod.ts.mjs',
 *     'node_modules/@yaks/kit/style.css',
 *     'node_modules/@yaks/kit/b.cjs',
 *     'main.js',
 *   ],
 * )
 * assertEquals(
 *   plain(fs, 'node_modules/tslib/modules/index.js.mjs'),
 *   'node_modules/tslib/modules/index.js',
 * )
 * assertEquals(plain(fs, 'node_modules/tslib/x.mjs'), 'node_modules/tslib/x.mjs')
 * ```
 */
export let typedName = (files: Source, path: string): string => {
  let name = owner(path)
  if (!name || !TYPED.test(path)) return path
  let top = `node_modules/${name}`
  for (
    let dir = path.slice(0, path.lastIndexOf('/'));
    dir.startsWith(top);
    dir = dir.slice(0, dir.lastIndexOf('/'))
  ) {
    let manifest = files.read(`${dir}/package.json`)
    if (manifest == null) continue
    try {
      return JSON.parse(manifest).type == 'module' ? path + MJS : path
    } catch {
      return path
    }
  }
  return path
}

/** The path a name esbuild reads by stands for ({@link typedName}). */
export let plain = (files: Source, name: string): string => {
  let path = name.slice(0, -MJS.length)
  return name.endsWith(MJS) && typedName(files, path) == name ? path : name
}

let loader = (path: string): esbuild.Loader =>
  /\.[mc]?ts$/.test(path)
    ? 'ts'
    : path.endsWith('.tsx')
    ? 'tsx'
    : path.endsWith('.jsx')
    ? 'jsx'
    : path.endsWith('.json')
    ? 'json'
    : path.endsWith('.css')
    ? 'css'
    : 'js'

let virtual = (
  files: Source,
  { external, alias, packages, moved, node = false, loader: every }: Options,
): esbuild.Plugin => ({
  name: 'virtual-fs',
  setup(build) {
    let found = (path: string) => ({
      path: typedName(files, path),
      namespace: 'virtual',
    })
    let left = (path: string) => ({ path, external: true })
    build.onResolve(
      { filter: /.*/ },
      ({ kind, path, resolveDir, importer: name, with: attributes }) => {
        let importer = plain(files, name)
        if (kind == 'entry-point') return found(path)
        path = packages?.[path] ?? path
        let other = alias?.(path, importer, kind)
        if (other) return found(other)
        let url = external?.(path, importer, attributes)
        if (url) return left(url)
        if (path.startsWith('.')) {
          let hit = tried(
            files,
            joined(resolveDir.replace(/^\//, ''), path),
            TRIES,
          )
          return hit ? found(hit) : left(path)
        }
        if (path.startsWith('/')) {
          return files.read(path.slice(1)) != null
            ? found(path.slice(1))
            : left(path)
        }
        if (path.startsWith('cloudflare:')) return left(path)
        try {
          let hit = packaged(files, path, {
            node,
            require: kind == 'require-call' || kind == 'require-resolve',
          })
          if (hit) return found(hit)
        } catch {
          // A package.json that is not JSON resolves nothing.
        }
        return left(path)
      },
    )
    build.onLoad({ filter: /.*/, namespace: 'virtual' }, (args) => {
      let path = plain(files, args.path)
      let contents = files.read(path)
      if (contents == null) {
        return { errors: [{ text: `File not found: ${path}` }] }
      }
      if (
        moved && path.startsWith('node_modules/') &&
        /\.[mc]?[jt]sx?$/.test(path)
      ) {
        try {
          contents = rewrite(contents, () => moved(path))
        } catch {
          // esbuild names the syntax error.
        }
      }
      return {
        contents,
        loader: args.with.type == 'text' ? 'text' : every ?? loader(path),
        resolveDir: path.slice(0, Math.max(0, path.lastIndexOf('/'))),
      }
    })
  },
})

// What esbuild's JS API rejects with once its process is gone: "was stopped"
// for the builds it was running, "is no longer running" for any after.
let GONE = /^The service (?:was stopped|is no longer running)/

/** Build one entry into an ES module, or named entries with shared chunks.
 * Throws esbuild's
 * failure, whose `errors` ./said.ts reads, or {@link Stopped}, after which
 * the next build starts esbuild afresh. */
export let bundle = async (
  files: Source,
  entry: string | Record<string, string>,
  options: Options = {},
): Promise<Built> => {
  let paths = typeof entry == 'string' ? [entry] : Object.values(entry)
  if (!paths.length) throw new Error('nothing to build: no entries')
  for (let path of paths) {
    if (files.read(path) == null) throw new Error(`${path}: no such file`)
  }
  try {
    return await built(files, entry, options)
  } catch (e) {
    if (!GONE.test((e as Error)?.message)) throw e
    await stop()
    throw new Stopped(`esbuild's process ended while building ${entry}`)
  }
}

// An emitted file's name, as `Built.files` keys it.
let named = (path: string) => path.slice(path.lastIndexOf('/') + 1)

let config = (
  files: Source,
  entry: string | Record<string, string>,
  options: Options,
) => {
  let { node = false, minify = false, define, graph = false } = options
  return {
    entryPoints: typeof entry == 'string' ? [entry] : entry,
    bundle: true,
    write: false,
    format: 'esm',
    platform: node ? 'node' : 'browser',
    target: 'es2022',
    // How a module is imported is part of what it imports: an import kept
    // outside the bundle keeps its `with { type: 'json' }`, which es2022 alone
    // would drop, and a browser then loads the JSON as a script and refuses it.
    supported: { 'import-attributes': true },
    ...options.jsxImportSource
      ? { jsx: 'automatic' as const, jsxImportSource: options.jsxImportSource }
      : {},
    minify,
    plugins: [virtual(files, options)],
    ...typeof entry == 'string'
      ? { outfile: 'bundle.js' }
      : { outdir: '/output', splitting: true, chunkNames: 'chunk-[hash]' },
    // A plugin's relative resolveDir is taken from here, as esbuild-wasm took
    // it from its own root: `node_modules/x/dist` is `/node_modules/x/dist`.
    absWorkingDir: '/',
    // Errors and warnings come back in the answer; nothing is printed.
    logLevel: 'silent',
    metafile: graph,
    ...define ? { define } : {},
  } satisfies esbuild.BuildOptions
}

type Out = esbuild.BuildResult<{ write: false }>
type Keeping = {
  build: (files: Source, options: Options) => Promise<Out>
  drop: () => void
}

// One esbuild context, reading whatever files and options its build is given.
// esbuild answers a rebuild asked for during another with that one's output,
// so each waits for the one before.
let keeping = (
  entry: string | Record<string, string>,
  first: Options,
): Keeping => {
  let files: Source
  let options: Options
  let context: Promise<esbuild.BuildContext<{ write: false }>> | undefined
  let last: Promise<unknown> = Promise.resolve()
  let turn = <T>(work: () => Promise<T>) => {
    let next = last.then(work)
    last = next.catch(() => {})
    return next
  }
  let open = () =>
    esbuild.context(config({ read: (path) => files.read(path) }, entry, {
      ...first,
      alias: (...asked) => options.alias?.(...asked),
      external: (...asked) => options.external?.(...asked),
    }))
  return {
    build: (f, o) =>
      turn(async () => {
        files = f
        options = o
        return await (await (context ??= open())).rebuild()
      }),
    drop: () => void turn(async () => (await context)?.dispose()),
  }
}

// The contexts kept, the last used last.
let KEPT = 4
let contexts = new Map<string, Keeping>()
let rebuilt = (
  files: Source,
  entry: string | Record<string, string>,
  options: Options,
): Promise<Out> => {
  let { node, minify, define, graph, jsxImportSource, loader } = options
  let key = JSON.stringify([
    entry,
    { node, minify, define, graph, jsxImportSource, loader },
  ])
  let one = contexts.get(key) ?? keeping(entry, options)
  contexts.delete(key)
  contexts.set(key, one)
  for (let [old, { drop }] of contexts) {
    if (contexts.size <= KEPT) break
    contexts.delete(old)
    drop()
  }
  return one.build(files, options)
}

let built = async (
  files: Source,
  entry: string | Record<string, string>,
  options: Options,
): Promise<Built> => {
  let out =
    await (options.keep
      ? rebuilt(files, entry, options)
      : esbuild.build(config(files, entry, options))).catch((e) => {
        for (let m of [...e?.errors ?? [], ...e?.warnings ?? []]) {
          placed(files, m)
        }
        throw e
      })
  out.warnings.forEach((w) => placed(files, w))
  return {
    code: out.outputFiles[0].text,
    files: Object.fromEntries(
      out.outputFiles.map((file) => [named(file.path), file.text]),
    ),
    warnings: out.warnings.map((w) => w.text),
    ...out.metafile
      ? {
        inputs: inputs(files, out.metafile),
        exports: Object.fromEntries(
          Object.entries(out.metafile.outputs).map((
            [path, { exports }],
          ) => [named(path), exports]),
        ),
      }
      : {},
  }
}

// A path esbuild names, in the `virtual:` namespace every file is read in,
// as the path it stands for.
let bare = (files: Source, path: string) =>
  plain(files, path.replace(/^virtual:/, ''))

// A message's file as the path it stands for, keeping its namespace for
// ./said.ts.
let placed = (files: Source, message: esbuild.Message) => {
  let at = message.location
  if (at?.file.startsWith('virtual:')) {
    at.file = `virtual:${bare(files, at.file)}`
  }
}

let inputs = (files: Source, meta: esbuild.Metafile) =>
  Object.fromEntries(
    Object.entries(meta.inputs).map(([path, input]) => [bare(files, path), {
      format: input.format,
      imports: input.imports.map((i) => ({ ...i, path: bare(files, i.path) })),
    }]),
  )

/** Stop esbuild's process, which otherwise outlives the last build. */
export let stop = (): Promise<void> => {
  contexts.clear()
  return esbuild.stop()
}
